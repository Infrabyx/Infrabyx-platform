-- @infrabyx/config 0017: the CLIENT setting tier between UNIT and USER (common part C6; R1-D-727): one
-- client, customer or lender of the tenant may have its own value of a key. It belongs to one tenant like a
-- PRODUCT row. Expand-only: the tier checks of the value, change and version tables admit it, and their scope
-- rules require `tenant_id` and `scope_id` for it. No existing row changes; RLS is unchanged (the rows follow
-- app.tenant_id). A key opts in with `client_override` in settings-tree.yaml. The guard's function that asks
-- whether a value switches a setting off (config/0012) gets the new tier in its order and is otherwise the same.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table config.setting_value drop constraint setting_value_tier_check;
alter table config.setting_value add constraint setting_value_tier_check
  check (tier in ('PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT',
                  'CLIENT', 'USER'));
alter table config.setting_value drop constraint setting_value_scope;
alter table config.setting_value add constraint setting_value_scope check (
  (tier = 'PLATFORM' and scope_id is null and tenant_id is null)
  or (tier in ('PLAN', 'BRAND') and scope_id is not null and tenant_id is null)
  or (tier in ('TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT', 'CLIENT', 'USER')
      and scope_id is not null and tenant_id is not null)
);

alter table config.setting_change drop constraint setting_change_tier_check;
alter table config.setting_change add constraint setting_change_tier_check
  check (tier in ('PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT',
                  'CLIENT', 'USER'));
alter table config.setting_change drop constraint setting_change_scope;
alter table config.setting_change add constraint setting_change_scope check (
  (tier = 'PLATFORM' and scope_id is null and tenant_id is null)
  or (tier in ('PLAN', 'BRAND') and scope_id is not null and tenant_id is null)
  or (tier in ('TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT', 'CLIENT', 'USER')
      and scope_id is not null and tenant_id is not null)
);

alter table config.setting_version drop constraint setting_version_tier_check;
alter table config.setting_version add constraint setting_version_tier_check
  check (tier in ('PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT',
                  'CLIENT', 'USER'));
alter table config.setting_version drop constraint setting_version_scope;
alter table config.setting_version add constraint setting_version_scope check (
  (tier = 'PLATFORM' and scope_id is null and tenant_id is null)
  or (tier in ('PLAN', 'BRAND') and scope_id is not null and tenant_id is null)
  or (tier in ('TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT', 'CLIENT', 'USER')
      and scope_id is not null and tenant_id is not null)
);

create or replace function config.setting_switches_off(
  p_key text, p_tier text, p_scope_id text, p_tenant_id text, p_value jsonb) returns boolean
  language plpgsql stable set search_path = pg_catalog, pg_temp
  as $$
  declare
    c_tiers constant text[] := array['PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT',
                                     'BRANCH', 'ROLE', 'UNIT', 'CLIENT', 'USER'];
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
