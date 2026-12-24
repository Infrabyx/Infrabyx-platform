-- @infrabyx/config 0012: switching a setting off needs its checker whenever the setting is on at that
-- moment, stored or by default (owner answer #347 (2); IPB-07-36, IPB-02 §02.4.6.1; R1-D-594).
-- Expand-only. For a key where only switching off needs a checker (`mcDeactivate`, rule
-- `governed_off`), a `false` was free where no value was stored, although the setting was on by its
-- default or by a wider scope's value. The service asks for a checker now; the guard of config/0010
-- and config/0011 holds the same rule.
--   * A rule loaded before config/0011 has no `default_on`: for those the default counts as off until
--     `infrabyx-migrate --settings` runs again, and `settingGuardStatus` reports them as differing.
--   * `config.setting_takeover_off` (config/0011) is no longer used; it stays, because this file only
--     adds.
-- Rows already stored are not checked.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- Whether `p_value` (null: removed) at a scope switches off a setting that is on there. On there: a
-- `true` is stored, or a scheduled one is due (the sweep has not moved it yet), or nothing is stored
-- and what is inherited may be on. What is inherited: the nearest row that applies for certain (the
-- tenant's, else the platform's, else the default), and any row of a tier in between. Which plan,
-- brand, entity, product, branch or role applies is not known here, so any such row counts; units nest
-- and a person can hold several roles, so for those tiers the tenant's other scopes count as well. A
-- removal switches off when what takes over may be off. Runs as the caller, so its row security applies.
create function config.setting_switches_off(
  p_key text, p_tier text, p_scope_id text, p_tenant_id text, p_value jsonb) returns boolean
  language plpgsql stable set search_path = pg_catalog, pg_temp
  as $$
  declare
    c_tiers constant text[] := array['PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT',
                                     'BRANCH', 'ROLE', 'UNIT', 'USER'];
    c_on constant jsonb := 'true'::jsonb;
    v_held    jsonb;
    v_default boolean;
    v_base    jsonb;
    v_from    integer := 0;
    v_seek    boolean;
  begin
    if p_value is not distinct from c_on then
      return false;
    end if;
    select s.value into v_held from config.setting_value s
     where s.key = p_key and s.tier = p_tier and s.scope_id is not distinct from p_scope_id;
    if exists (select 1 from config.setting_version v
                where v.key = p_key and v.tier = p_tier and v.scope_id is not distinct from p_scope_id
                  and v.status = 'SCHEDULED' and v.effective_from <= clock_timestamp() and v.value = c_on) then
      v_held := c_on;
    end if;
    if (v_held is null and p_value is null) or (v_held is not null and v_held <> c_on) then
      return false;
    end if;
    if v_held = c_on and p_value is not null then
      return true;
    end if;
    select r.default_on into v_default
      from config.setting_rule r
     where (r.key = p_key and not r.is_pattern) or (r.is_pattern and p_key ~ r.key)
     order by r.is_pattern, r.position limit 1;
    if v_held = c_on and v_default is null then
      return false;
    end if;
    select s.value, array_position(c_tiers, s.tier) into v_base, v_from
      from config.setting_value s
     where s.key = p_key and s.tier in ('PLATFORM', 'TENANT')
       and array_position(c_tiers, s.tier) < array_position(c_tiers, p_tier)
       and (s.tenant_id is null or s.tenant_id = p_tenant_id)
     order by 2 desc limit 1;
    if not found then
      v_base := to_jsonb(coalesce(v_default, false));
      v_from := 0;
    end if;
    -- Nothing held: one that is on is enough. A true removed: one that is off is enough.
    v_seek := v_held is null;
    return (v_base = c_on) = v_seek
      or exists (
        select 1 from config.setting_value s
         where s.key = p_key
           and array_position(c_tiers, s.tier) > v_from
           and (array_position(c_tiers, s.tier) < array_position(c_tiers, p_tier)
                or (p_tier in ('ROLE', 'UNIT') and s.tier = p_tier
                    and s.scope_id is distinct from p_scope_id))
           and (s.tenant_id is null or s.tenant_id = p_tenant_id)
           and (s.value = c_on) = v_seek)
      or exists (
        select 1 from config.setting_version v
         where v.key = p_key and v.status = 'SCHEDULED' and v.effective_from <= clock_timestamp()
           and (array_position(c_tiers, v.tier) < array_position(c_tiers, p_tier)
                or (p_tier in ('ROLE', 'UNIT') and v.tier = p_tier
                    and v.scope_id is distinct from p_scope_id))
           and (v.tenant_id is null or v.tenant_id = p_tenant_id)
           and coalesce(v.value = c_on, false) = v_seek);
  end
  $$;
revoke all on function config.setting_switches_off(text, text, text, text, jsonb) from public;
grant execute on function config.setting_switches_off(text, text, text, text, jsonb) to app_rw, app_migrate;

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
