-- Expand: the end of a licence of the Operations Hub that has no end date, and a meter that its newest
-- version leaves out (Hub PR-OH-57; R1-D-819; Ecosystem Spec §6.27).
--   * A version with `state` "OVER" ends the licence: its status is REVOKED, as for one that moved to
--     another SKU. Writes are refused, reads and exports go on. A higher version can open it again.
--   * `tenancy.entitlement_limit_kept`: as `tenancy.entitlement_limit`, but a meter that an earlier
--     version of an active licence named and the newest leaves out counts as 0, not as without a
--     ceiling. A product calls the one or the other; `tenancy.entitlement_limit` does not change.
-- No table and no row changes; no licence of today has a `state`.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- The function of tenancy/0064 with one line more: the first of the first `case`.
create or replace function tenancy.licences_that_count()
  returns table (source text, licence_id text, sku text, modules text[], limits jsonb, status text)
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    with me as (select pg_catalog.current_setting('app.tenant_id', true) as t),
    hub as (
      select distinct on (h.entitlement_id) h.*
        from tenancy.hub_entitlement h, me where h.tenant_id = me.t
       order by h.entitlement_id, h.version desc),
    hub_skus as (select distinct h.sku from tenancy.hub_entitlement h, me where h.tenant_id = me.t),
    own as (
      select distinct on (e.sku) e.*
        from tenancy.entitlement e, me
       where e.tenant_id = me.t and not exists (select 1 from hub_skus s where s.sku = e.sku)
         and not (e.kind = 'REVOKE' and e.from_its_day and tenancy.entitlement_today() < e.valid_from)
       order by e.sku, e.version desc)
    select 'HUB', h.entitlement_id, h.sku, h.modules, h.limits,
           case when h.licence ->> 'state' = 'OVER' then 'REVOKED'
                when pg_catalog.now() < h.starts_at then 'NOT_YET'
                when h.ends_at is not null and pg_catalog.now() >= h.ends_at then 'LAPSED'
                else 'ACTIVE' end
      from hub h
    union all
    -- The Hub moved a licence to another SKU: the one it had before is over.
    select 'HUB', '', s.sku, '{}'::text[], '{}'::jsonb, 'REVOKED'
      from hub_skus s where not exists (select 1 from hub h where h.sku = s.sku)
    union all
    select 'PLATFORM', o.id, o.sku, '{}'::text[], '{}'::jsonb,
           case when o.kind = 'REVOKE' then 'REVOKED'
                when tenancy.entitlement_today() < o.valid_from then 'NOT_YET'
                when o.valid_until is not null and tenancy.entitlement_today() > o.valid_until then 'LAPSED'
                else 'ACTIVE' end
      from own o
    union all
    select 'TRIAL', 'trial', t.sku, t.modules, t.limits,
           case when pg_catalog.now() >= t.ends_at then 'LAPSED' else 'ACTIVE' end
      from tenancy.trial t, me
     where t.tenant_id = me.t
       and not exists (select 1 from hub_skus s where s.sku = t.sku)
       and not exists (select 1 from own o where o.sku = t.sku)
  $$;

create function tenancy.entitlement_limit_kept(p_meter text) returns bigint
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    with l as (
      select c.status, (c.limits ->> p_meter)::bigint as n,
             c.limits ? p_meter or exists (
               select 1 from tenancy.hub_entitlement h
                where h.tenant_id = pg_catalog.current_setting('app.tenant_id', true)
                  and c.source = 'HUB' and h.entitlement_id = c.licence_id
                  and h.limits ? p_meter) as named
        from tenancy.licences_that_count() c)
    select case when count(*) filter (where status = 'ACTIVE') = 0 then 0
                else coalesce(max(coalesce(n, 0)) filter (where status = 'ACTIVE' and named),
                              case when bool_or(status <> 'NOT_YET' and named) then 0 end) end
      from l
  $$;
revoke all on function tenancy.entitlement_limit_kept(text) from public;
grant execute on function tenancy.entitlement_limit_kept(text) to app_rw, app_ro, app_external;
