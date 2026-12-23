-- @infrabyx/config 0010: the database refuses a setting value the service would refuse (Equator
-- PR-EQ-030; IPB-07-36, IPB-02 defence in depth; R1-D-548). Expand-only. `SettingsService` already
-- refuses a locked key and routes a key under maker-checker to an approval; this guard holds the same
-- two rules for any other statement of the application role.
--   * `config.setting_rule`: one row per registered key or key pattern, written only by the migration
--     identity (`infrabyx-migrate --settings`, `syncSettingGuard`). Until a product loads its rules
--     the table is empty and the guard refuses nothing, so no existing row, migration or write is
--     affected by this file.
--   * a trigger on `config.setting_value`: a locked key takes no value; a value of a governed key (or
--     its removal) is taken only when the scope's ACTIVE version carries exactly that value and names
--     an approved request for exactly that change. A version is ACTIVE once and a request belongs to
--     one version, so an old approval cannot be used again. Rows already stored are not checked.
--   * a trigger on `config.setting_version` holds a scheduled or active version to the same rules.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table config.setting_rule (
  -- An exact key, or the registry's regular expression of a templated key.
  key         text        primary key check (length(key) between 1 and 300),
  is_pattern  boolean     not null default false,
  -- The registry's order: the first pattern that matches decides, after the exact keys.
  position    integer     not null check (position >= 0),
  -- governed_off: only changing an explicit true needs the approval (`mcDeactivate`).
  rule        text        not null check (rule in ('open', 'locked', 'governed', 'governed_off')),
  synced_at   timestamptz not null default now()
);
comment on column config.setting_rule.key is 'dataclass:INTERNAL';
comment on column config.setting_rule.is_pattern is 'dataclass:INTERNAL';
comment on column config.setting_rule.position is 'dataclass:INTERNAL';
comment on column config.setting_rule.rule is 'dataclass:INTERNAL';
comment on column config.setting_rule.synced_at is 'dataclass:INTERNAL';
alter table config.setting_rule enable row level security;
alter table config.setting_rule force row level security;
create policy setting_rule_read on config.setting_rule for select using (true);
create policy setting_rule_sync on config.setting_rule for all to app_migrate
  using (true) with check (true);
revoke all on config.setting_rule from public;
grant usage on schema config to app_migrate;
grant select on config.setting_rule to app_rw, app_ro;
grant select, insert, update, delete on config.setting_rule to app_migrate;

create function config.setting_rule_of(p_key text) returns text
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select coalesce(
      (select r.rule from config.setting_rule r where r.key = p_key and not r.is_pattern),
      (select r.rule from config.setting_rule r
        where r.is_pattern and p_key ~ r.key order by r.position limit 1),
      'open')
  $$;
revoke all on function config.setting_rule_of(text) from public;
grant execute on function config.setting_rule_of(text) to app_rw, app_ro, app_migrate;

-- Whether `p_request` is an approved `settings.setting.change` request for exactly this version: enough
-- checkers, its cooling-off delay over, the same key, scope and value, and named by no other version.
-- Runs as the caller, so its row security applies.
create function config.setting_request_approved(
    p_request text, p_version text, p_key text, p_tier text, p_scope_id text, p_value jsonb)
  returns boolean
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select exists (
      select 1
        from tenancy.approval_request a
       where a.id = p_request
         and a.action = 'settings.setting.change'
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
               -- Absent on a request raised before config/0007.
               and coalesce(a.payload ->> 'versionId', p_version) = p_version))
         and not exists (select 1 from config.setting_version o
                          where o.mc_request_id = a.id and o.id <> p_version)
    )
  $$;
revoke all on function config.setting_request_approved(text, text, text, text, text, jsonb) from public;
grant execute on function config.setting_request_approved(text, text, text, text, text, jsonb)
  to app_rw, app_migrate;

-- Whether the scope's ACTIVE version carries `p_value` (null: the value is cleared), has reached its
-- instant and names an approved request that no recorded change has used yet. The five minutes allow
-- for an application clock ahead of this one.
create function config.setting_change_approved(p_key text, p_tier text, p_scope_id text, p_value jsonb)
  returns boolean
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select exists (
      select 1
        from config.setting_version v
       where v.key = p_key and v.tier = p_tier and v.scope_id is not distinct from p_scope_id
         and v.status = 'ACTIVE' and not v.backfilled
         and v.value is not distinct from p_value
         and v.effective_from <= clock_timestamp() + interval '5 minutes'
         and config.setting_request_approved(v.mc_request_id, v.id, p_key, p_tier, p_scope_id, p_value)
         and not exists (select 1 from config.setting_change c
                          where c.key = p_key and c.tier = p_tier
                            and c.scope_id is not distinct from p_scope_id
                            and c.mc_request_id = v.mc_request_id)
    )
  $$;
revoke all on function config.setting_change_approved(text, text, text, jsonb) from public;
grant execute on function config.setting_change_approved(text, text, text, jsonb) to app_rw, app_migrate;

-- A SCHEDULED version whose instant has passed is read as the value in force before the activation
-- job stores it, so a version meets the same rule when it is scheduled or becomes active.
create function config.setting_version_rule_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
  as $$
  declare
    v_rule text;
  begin
    if new.status not in ('SCHEDULED', 'ACTIVE') then
      return new;
    end if;
    if tg_op = 'UPDATE' and new.status = old.status then
      return new;
    end if;
    -- The history of values stored before config/0007 (`backfillVersions`) is never scheduled.
    if new.backfilled and new.status = 'ACTIVE' then
      return new;
    end if;
    v_rule := config.setting_rule_of(new.key);
    if v_rule = 'open' then
      return new;
    end if;
    if v_rule = 'locked' then
      raise exception 'setting_version: % is locked', new.key using errcode = 'check_violation';
    end if;
    if v_rule = 'governed_off' and not (
         new.value is not distinct from 'false'::jsonb
         and exists (select 1 from config.setting_value s
                      where s.key = new.key and s.tier = new.tier
                        and s.scope_id is not distinct from new.scope_id
                        and s.value = 'true'::jsonb)) then
      return new;
    end if;
    if not config.setting_request_approved(
         new.mc_request_id, new.id, new.key, new.tier, new.scope_id, new.value) then
      raise exception 'setting_version: % is under maker-checker; no approved request carries this version at %',
        new.key, new.tier using errcode = 'check_violation';
    end if;
    return new;
  end
  $$;
revoke all on function config.setting_version_rule_guard() from public;
create trigger setting_version_rule_guard before insert or update on config.setting_version
  for each row execute function config.setting_version_rule_guard();

create function config.setting_value_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
  as $$
  declare
    v_rule text;
  begin
    if tg_op = 'UPDATE' then
      if new.key is distinct from old.key or new.tier is distinct from old.tier
         or new.scope_id is distinct from old.scope_id or new.tenant_id is distinct from old.tenant_id then
        if config.setting_rule_of(old.key) <> 'open' or config.setting_rule_of(new.key) <> 'open' then
          raise exception 'setting_value: % is not moved to another key or scope', old.key
            using errcode = 'check_violation';
        end if;
        return new;
      end if;
      if new.value is not distinct from old.value then
        return new;
      end if;
    end if;

    if tg_op = 'DELETE' then
      v_rule := config.setting_rule_of(old.key);
      -- Removing a value of a locked key brings back the registered one. A person's own values go on
      -- a data-protection erasure (config/0004).
      if v_rule <> 'governed'
         or (old.tier = 'USER' and exists (
               select 1 from config.setting_erasure e
                where e.tenant_id = old.tenant_id and e.user_id = old.scope_id))
         or config.setting_change_approved(old.key, old.tier, old.scope_id, null) then
        return old;
      end if;
      raise exception 'setting_value: % is under maker-checker; no approved request clears it at %',
        old.key, old.tier using errcode = 'check_violation';
    end if;

    v_rule := config.setting_rule_of(new.key);
    if v_rule = 'open' then
      return new;
    end if;
    if v_rule = 'locked' then
      raise exception 'setting_value: % is locked', new.key using errcode = 'check_violation';
    end if;
    -- An INSERT that meets a stored row comes back here as its UPDATE.
    if v_rule = 'governed_off'
       and not (tg_op = 'UPDATE' and old.value = 'true'::jsonb and new.value <> 'true'::jsonb) then
      return new;
    end if;
    if not config.setting_change_approved(new.key, new.tier, new.scope_id, new.value) then
      raise exception 'setting_value: % is under maker-checker; no approved request carries this value at %',
        new.key, new.tier using errcode = 'check_violation';
    end if;
    return new;
  end
  $$;
revoke all on function config.setting_value_guard() from public;
create trigger setting_value_guard before insert or update or delete on config.setting_value
  for each row execute function config.setting_value_guard();
