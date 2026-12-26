-- @infrabyx/config 0015: a product's own approval may carry the value of a governed key when the
-- registry names its action for that key (`approvalActions`; Finbyx PR-FBX-1011; IPB-07-36, IPB-02
-- (defence in depth); R1-D-648). Expand-only.
--   * `setting_rule.actions`: the further actions. Empty on every rule already loaded and for every key
--     that names none, so the guard goes on accepting `settings.setting.change` alone until
--     `infrabyx-migrate --settings` runs again.
--   * `setting_request_approved` keeps every check of config/0010 for both kinds: the state, the
--     cooling-off delay, the number of approvals, key, tier, scope, value and one use. A request of a
--     named action must also hold a payload that can be read here: a sealed one is refused, because its
--     key and value cannot be compared.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table config.setting_rule add column actions text[] not null default '{}'::text[];
alter table config.setting_rule add constraint setting_rule_actions_check
  check (cardinality(actions) <= 8 and array_position(actions, null) is null);
comment on column config.setting_rule.actions is 'dataclass:INTERNAL';

-- Whether the rule of a key (the exact one, else the first pattern that matches) names `p_action`.
create function config.setting_rule_allows_action(p_key text, p_action text) returns boolean
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select coalesce((
      select p_action = any (r.actions)
        from config.setting_rule r
       where (r.key = p_key and not r.is_pattern) or (r.is_pattern and p_key ~ r.key)
       order by r.is_pattern, r.position limit 1), false)
  $$;
revoke all on function config.setting_rule_allows_action(text, text) from public;
grant execute on function config.setting_rule_allows_action(text, text) to app_rw, app_ro, app_migrate;

create or replace function config.setting_request_approved(
    p_request text, p_version text, p_key text, p_tier text, p_scope_id text, p_value jsonb)
  returns boolean
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select exists (
      select 1
        from tenancy.approval_request a
       where a.id = p_request
         and (a.action = 'settings.setting.change'
              -- A product writes its own payload: a value it leaves out is not an approved removal.
              or (a.payload ?& array['key', 'tier', 'scopeId', 'value']
                  and config.setting_rule_allows_action(p_key, a.action)))
         and a.expired_at is null
         and (a.state = 'executed'
              or (a.state = 'approved' and (a.delay_until is null or a.delay_until <= now())))
         and (select count(*) from tenancy.approval_decision d
               where d.request_id = a.id and d.decision = 'approve') >= a.required_checkers
         -- The payload is what the checkers saw. It is null only where a product seals it.
         and (a.payload is null or (
               a.payload ->> 'key' = p_key and a.payload ->> 'tier' = p_tier
               and a.payload ->> 'scopeId' is not distinct from p_scope_id
               and coalesce(a.payload -> 'value', 'null'::jsonb) = coalesce(p_value, 'null'::jsonb)
               -- Absent on a request raised before config/0007, and on a product's own.
               and coalesce(a.payload ->> 'versionId', p_version) = p_version))
         and not exists (select 1 from config.setting_version o
                          where o.mc_request_id = a.id and o.id <> p_version)
    )
  $$;
