-- @infrabyx/config 0018: a tenant marks a setting "needs two people" (LawDocs PR-LD-67; IPB-07-36, IPB-02
-- (defence in depth); R1-D-741). The mark is a setting of its own, `org.settings.two_people.<key>`, which one
-- person sets and two take off; the guard of config/0012 already holds that. Expand-only:
--   * `setting_rule.markable`: a mark can count for the key. False on every rule already loaded, so nothing
--     changes here until `infrabyx-migrate --settings` runs again; the settings service asks from the start.
--   * `setting_rule_at`: the rule of a key at a tier of a tenant. A marked key counts as `governed`, save a
--     person's own value (USER) and one that no person may change.
--   * the two guards of config/0014 ask it in place of `setting_rule_of`, and are otherwise the same.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table config.setting_rule add column markable boolean not null default false;
comment on column config.setting_rule.markable is 'dataclass:INTERNAL';

-- Runs as the caller, so its row security applies.
create function config.setting_rule_at(p_key text, p_tier text, p_tenant_id text) returns text
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select case
      when config.setting_rule_of(p_key) in ('open', 'governed_off', 'governed_fields')
       and p_tenant_id is not null
       and p_tier in ('TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT', 'CLIENT')
       and coalesce((select r.markable from config.setting_rule r
                      where (r.key = p_key and not r.is_pattern) or (r.is_pattern and p_key ~ r.key)
                      order by r.is_pattern, r.position limit 1), false)
       and exists (
         select 1
           from config.setting_value s,
                lateral (select substr(s.key, length('org.settings.two_people.') + 1) as named) m
          where s.tier = 'TENANT' and s.tenant_id = p_tenant_id and s.value = 'true'::jsonb
            and starts_with(s.key, 'org.settings.two_people.')
            and (p_key = m.named or starts_with(p_key, m.named || '.')))
      then 'governed'
      else config.setting_rule_of(p_key)
    end
  $$;
revoke all on function config.setting_rule_at(text, text, text) from public;
grant execute on function config.setting_rule_at(text, text, text) to app_rw, app_migrate;

create or replace function config.setting_version_rule_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
  as $$
  declare
    v_rule text;
  begin
    -- A due `true` keeps the setting on until the sweep moves it: it is not taken back without the
    -- checker, only passed over when a later version is in force (`SettingsService.withdraw` refuses too).
    if tg_op = 'UPDATE' and old.status = 'SCHEDULED' and new.status in ('WITHDRAWN', 'SUPERSEDED')
       and old.value = 'true'::jsonb and old.effective_from <= clock_timestamp()
       and config.setting_rule_of(old.key) = 'governed_off'
       and not (new.status = 'SUPERSEDED' and exists (
         select 1 from config.setting_version v
          where v.key = old.key and v.tier = old.tier and v.scope_id is not distinct from old.scope_id
            and v.status = 'ACTIVE' and v.effective_from > old.effective_from)) then
      raise exception 'setting_version: % is on by a version that is due; switching it off is under maker-checker',
        old.key using errcode = 'check_violation';
    end if;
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
    v_rule := config.setting_rule_at(new.key, new.tier, new.tenant_id);
    if v_rule = 'open' then
      return new;
    end if;
    if v_rule = 'locked' then
      raise exception 'setting_version: % is locked', new.key using errcode = 'check_violation';
    end if;
    if v_rule = 'governed_fields'
       and not config.setting_changes_personal_fields(new.key, new.tier, new.scope_id, new.value) then
      return new;
    end if;
    if v_rule = 'governed_off'
       and not config.setting_switches_off(new.key, new.tier, new.scope_id, new.tenant_id, new.value) then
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

create or replace function config.setting_value_guard() returns trigger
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
      v_rule := config.setting_rule_at(old.key, old.tier, old.tenant_id);
      -- Removing a value of a locked key brings back the registered one. A person's own values go on
      -- a data-protection erasure (config/0004).
      -- Removing an explicit true of a governed_off key needs the approval when that switches it off.
      if (v_rule <> 'governed'
          and not (v_rule = 'governed_fields'
                   and config.setting_changes_personal_fields(old.key, old.tier, old.scope_id, null))
          and not (v_rule = 'governed_off' and config.setting_switches_off(old.key, old.tier, old.scope_id, old.tenant_id, null)))
         or (old.tier = 'USER' and exists (
               select 1 from config.setting_erasure e
                where e.tenant_id = old.tenant_id and e.user_id = old.scope_id))
         or config.setting_change_approved(old.key, old.tier, old.scope_id, null) then
        return old;
      end if;
      raise exception 'setting_value: % is under maker-checker; no approved request clears it at %',
        old.key, old.tier using errcode = 'check_violation';
    end if;

    v_rule := config.setting_rule_at(new.key, new.tier, new.tenant_id);
    if v_rule = 'open' then
      return new;
    end if;
    if v_rule = 'locked' then
      raise exception 'setting_value: % is locked', new.key using errcode = 'check_violation';
    end if;
    -- A tenant's own fields: only what touches a field with personal data needs the approval.
    if v_rule = 'governed_fields'
       and not config.setting_changes_personal_fields(new.key, new.tier, new.scope_id, new.value) then
      return new;
    end if;
    -- An INSERT that meets a stored row comes back here as its UPDATE.
    if v_rule = 'governed_off'
       and ((tg_op = 'INSERT' and exists (select 1 from config.setting_value s
                                           where s.key = new.key and s.tier = new.tier
                                             and s.scope_id is not distinct from new.scope_id))
            or not config.setting_switches_off(new.key, new.tier, new.scope_id, new.tenant_id, new.value)) then
      return new;
    end if;
    if not config.setting_change_approved(new.key, new.tier, new.scope_id, new.value) then
      raise exception 'setting_value: % is under maker-checker; no approved request carries this value at %',
        new.key, new.tier using errcode = 'check_violation';
    end if;
    return new;
  end
  $$;
