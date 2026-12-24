-- @infrabyx/config 0012: switching a setting off needs its checker whenever the setting is on at that
-- moment, stored or by default (owner answer #347 (2); IPB-07-36, IPB-02 §02.4.6.1; R1-D-594).
-- Expand-only. For a key where only switching off needs a checker (`mcDeactivate`, rule
-- `governed_off`), a `false` was free where no value was stored, although the setting was on by its
-- default or by a wider scope's value. The service asks for a checker now; the guard of config/0010
-- and config/0011 holds the same rule.
--   * A rule loaded before config/0011 has no `default_on`: for those the default counts as off until
--     `infrabyx-migrate --settings` runs again, and `settingGuardStatus` reports them as differing.
-- Rows already stored are not checked.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- Whether a scope of `p_tier` with no value of its own may be on now: the nearest row that applies for
-- certain (the tenant's, else the platform's, else the default) is on, or a row of a tier in between
-- is. Which plan, brand, entity, product, branch or role applies is not known here, so any such row
-- counts, and for a unit the tenant's other units as well, since units nest. Runs as the caller, so
-- its row security applies.
create function config.setting_inherited_on(p_key text, p_tier text, p_tenant_id text) returns boolean
  language plpgsql stable set search_path = pg_catalog, pg_temp
  as $$
  declare
    c_tiers constant text[] := array['PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT',
                                     'BRANCH', 'ROLE', 'UNIT', 'USER'];
    v_base jsonb;
    v_from integer := 0;
  begin
    select s.value, array_position(c_tiers, s.tier) into v_base, v_from
      from config.setting_value s
     where s.key = p_key and s.tier in ('PLATFORM', 'TENANT')
       and array_position(c_tiers, s.tier) < array_position(c_tiers, p_tier)
       and (s.tenant_id is null or s.tenant_id = p_tenant_id)
     order by 2 desc limit 1;
    if not found then
      v_from := 0;
      select to_jsonb(coalesce(r.default_on, false)) into v_base
        from config.setting_rule r
       where (r.key = p_key and not r.is_pattern) or (r.is_pattern and p_key ~ r.key)
       order by r.is_pattern, r.position limit 1;
    end if;
    return coalesce(v_base = 'true'::jsonb, false) or exists (
      select 1 from config.setting_value s
       where s.key = p_key
         and array_position(c_tiers, s.tier) > v_from
         and (array_position(c_tiers, s.tier) < array_position(c_tiers, p_tier)
              or (p_tier = 'UNIT' and s.tier = 'UNIT'))
         and (s.tenant_id is null or s.tenant_id = p_tenant_id)
         and s.value = 'true'::jsonb);
  end
  $$;
revoke all on function config.setting_inherited_on(text, text, text) from public;
grant execute on function config.setting_inherited_on(text, text, text) to app_rw, app_migrate;

create or replace function config.setting_version_rule_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
  as $$
  declare
    v_rule text;
    v_held jsonb;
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
    if v_rule = 'governed_off' then
      select s.value into v_held from config.setting_value s
       where s.key = new.key and s.tier = new.tier and s.scope_id is not distinct from new.scope_id;
      if not (case
                when v_held is null then
                  new.value is not null and new.value <> 'true'::jsonb
                  and config.setting_inherited_on(new.key, new.tier, new.tenant_id)
                when v_held = 'true'::jsonb then
                  case when new.value is null
                       then config.setting_takeover_off(new.key, new.tier, new.tenant_id)
                       else new.value <> 'true'::jsonb end
                else false end) then
        return new;
      end if;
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
          and not (v_rule = 'governed_off' and old.value = 'true'::jsonb
                   and config.setting_takeover_off(old.key, old.tier, old.tenant_id)))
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
       and not (new.value <> 'true'::jsonb
                and case when tg_op = 'UPDATE' then old.value = 'true'::jsonb
                    else not exists (select 1 from config.setting_value s
                                      where s.key = new.key and s.tier = new.tier
                                        and s.scope_id is not distinct from new.scope_id)
                         and config.setting_inherited_on(new.key, new.tier, new.tenant_id) end) then
      return new;
    end if;
    if not config.setting_change_approved(new.key, new.tier, new.scope_id, new.value) then
      raise exception 'setting_value: % is under maker-checker; no approved request carries this value at %',
        new.key, new.tier using errcode = 'check_violation';
    end if;
    return new;
  end
  $$;
