-- @infrabyx/config 0014: a tenant's own fields (`cst.custom_fields.<record_type>`) need a checker only when
-- a field with personal data is added, changed or taken away (owner answer #353; IPB-07 par. 07.5,
-- IPB-07-40; LawDocs PR-LD-07; R1-D-619). Expand-only: a new kind of rule, `governed_fields`, beside the
-- others, and the two guards of config/0012 with one branch more. Until `infrabyx-migrate --settings`
-- runs again the stored rule stays `governed`, so every such change is refused without an approval, as before.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table config.setting_rule drop constraint setting_rule_rule_check;
alter table config.setting_rule add constraint setting_rule_rule_check
  check (rule in ('open', 'locked', 'governed', 'governed_off', 'governed_fields'));

-- The fields of a definition that hold personal data, in a fixed order. An entry with no class, or a
-- value that is no list, counts as personal. Property order does not matter to jsonb.
create function config.setting_personal_fields(p_value jsonb) returns jsonb
  language sql immutable set search_path = pg_catalog, pg_temp
  as $$
    select case
      when p_value is null or p_value = 'null'::jsonb then '[]'::jsonb
      when jsonb_typeof(p_value) <> 'array' then jsonb_build_array(p_value)
      else (select coalesce(jsonb_agg(e order by e::text collate "C"), '[]'::jsonb)
              from jsonb_array_elements(p_value) e
             where (case when jsonb_typeof(e) = 'object' then e ->> 'pii_class' end) is distinct from 'none')
    end
  $$;
revoke all on function config.setting_personal_fields(jsonb) from public;
grant execute on function config.setting_personal_fields(jsonb) to app_rw, app_migrate;

-- Whether `p_value` (null: removed) at a scope changes a field with personal data there. Runs as the
-- caller, so its row security applies.
create function config.setting_changes_personal_fields(
  p_key text, p_tier text, p_scope_id text, p_value jsonb) returns boolean
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select config.setting_personal_fields(p_value) <> config.setting_personal_fields(
      (select s.value from config.setting_value s
        where s.key = p_key and s.tier = p_tier and s.scope_id is not distinct from p_scope_id))
  $$;
revoke all on function config.setting_changes_personal_fields(text, text, text, jsonb) from public;
grant execute on function config.setting_changes_personal_fields(text, text, text, jsonb) to app_rw, app_migrate;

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
    v_rule := config.setting_rule_of(new.key);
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
      v_rule := config.setting_rule_of(old.key);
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

    v_rule := config.setting_rule_of(new.key);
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
