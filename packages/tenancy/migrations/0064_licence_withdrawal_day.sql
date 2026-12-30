-- A withdrawal of a licence that counts from its day (PR-UDF-177; R1-D-778). Until then the version
-- before it decides. A withdrawal that was recorded before this migration still counts at once: a
-- licence that is off does not come back by an update.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.entitlement add column from_its_day boolean not null default false;
comment on column tenancy.entitlement.from_its_day is 'dataclass:INTERNAL';

-- As tenancy/0062's, but a withdrawal whose day has not come does not decide yet.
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
           case when pg_catalog.now() < h.starts_at then 'NOT_YET'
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

-- As tenancy/0062's `entitlement_lapses_open`, and also a grant that ended before the day of its
-- withdrawal came. A function of its own, because that one belongs to the reader role (tenancy/0051).
create function tenancy.entitlement_lapses_now()
  returns table (tenant_id text, entitlement_id text)
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    select l.tenant_id, l.id from (
      select distinct on (e.tenant_id, e.sku) e.*
        from tenancy.entitlement e
       where not (e.kind = 'REVOKE' and e.from_its_day and tenancy.entitlement_today() < e.valid_from)
       order by e.tenant_id, e.sku, e.version desc) l
     where coalesce(pg_catalog.current_setting('app.scope', true), '') = 'platform'
       and l.kind = 'GRANT' and l.valid_until is not null
       and l.valid_until < tenancy.entitlement_today()
       and not exists (select 1 from tenancy.entitlement_notice n
                        where n.entitlement_id = l.id and n.kind = 'LAPSE')
       and not exists (select 1 from tenancy.hub_entitlement h
                        where h.tenant_id = l.tenant_id and h.sku = l.sku)
     order by l.tenant_id, l.id
  $$;
revoke all on function tenancy.entitlement_lapses_now() from public;
grant execute on function tenancy.entitlement_lapses_now() to app_rw;
grant create on schema tenancy to svc_access_reader;
alter function tenancy.entitlement_lapses_now() owner to svc_access_reader;
revoke create on schema tenancy from svc_access_reader;
