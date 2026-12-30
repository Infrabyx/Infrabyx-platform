-- Expand: a licence that comes from the Operations Hub, and one trial for each workspace (LawDocs
-- PR-LD-69; R1-D-772; Ecosystem Spec §6.27).
--   * `tenancy.hub_entitlement`: each version of each licence the Hub sent, with the Hub's own
--     signature. Written only in the transaction of an inbox that handles the message; the Hub is
--     the source, so there is no second approval here.
--   * `tenancy.trial`: at most one for a workspace, ever.
--   * `tenancy.licence_notice`: what the workspace is told of both.
--   * `tenancy.entitlement_status`: once the Hub has spoken about a SKU, the Hub decides about it;
--     otherwise the platform's own licences (tenancy/0020), and with none of them the trial.
--   * `tenancy.entitlement_limit`, `tenancy.entitlement_module`: one number, one yes or no.
-- All three tables stay empty until a product uses them, and nothing changes before.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.hub_entitlement (
  tenant_id        text        not null references tenancy.tenant (id),
  entitlement_id   text        not null check (entitlement_id ~ '^[A-Za-z0-9_.:-]{3,128}$'),
  version          integer     not null check (version >= 1),
  sku              text        not null check (sku ~ '^[A-Z][A-Z0-9_]{2,63}$'),
  modules          text[]      not null check (cardinality(modules) <= 200),
  limits           jsonb       not null check (jsonb_typeof(limits) = 'object'),
  starts_at        timestamptz not null,
  ends_at          timestamptz check (ends_at is null or ends_at > starts_at),
  contract_ref     text        not null check (contract_ref ~ '^[A-Za-z0-9_.:-]{3,128}$'),
  licence          jsonb       not null check (jsonb_typeof(licence) = 'object'),
  entitlement_jws  text        not null check (length(entitlement_jws) between 5 and 65536),
  signing_kid      text        not null check (length(signing_kid) between 1 and 256),
  source           text        not null check (length(source) between 1 and 512),
  event_id         text        not null check (length(event_id) between 1 and 128),
  recorded_at      timestamptz not null default now(),
  primary key (tenant_id, entitlement_id, version)
);
comment on table tenancy.hub_entitlement is
  'Licences issued by the Operations Hub, each version with its signature (PR-LD-69, R1-D-772).';
comment on column tenancy.hub_entitlement.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.entitlement_id is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.version is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.sku is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.modules is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.limits is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.starts_at is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.ends_at is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.contract_ref is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.licence is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.entitlement_jws is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.signing_kid is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.source is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.event_id is 'dataclass:INTERNAL';
comment on column tenancy.hub_entitlement.recorded_at is 'dataclass:INTERNAL';

create table tenancy.trial (
  tenant_id   text        primary key references tenancy.tenant (id),
  sku         text        not null check (sku ~ '^[A-Z][A-Z0-9_]{2,63}$'),
  modules     text[]      not null check (cardinality(modules) <= 200),
  limits      jsonb       not null check (jsonb_typeof(limits) = 'object'),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz not null,
  started_by  text        not null check (length(started_by) between 1 and 255),
  check (ends_at > starts_at and ends_at <= starts_at + interval '90 days')
);
comment on table tenancy.trial is
  'The one trial of a workspace (PR-LD-69, R1-D-772): the primary key is the rule.';
comment on column tenancy.trial.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.trial.sku is 'dataclass:INTERNAL';
comment on column tenancy.trial.modules is 'dataclass:INTERNAL';
comment on column tenancy.trial.limits is 'dataclass:INTERNAL';
comment on column tenancy.trial.starts_at is 'dataclass:INTERNAL';
comment on column tenancy.trial.ends_at is 'dataclass:INTERNAL';
comment on column tenancy.trial.started_by is 'dataclass:INTERNAL';

create table tenancy.licence_notice (
  id           text        primary key check (id ~ '^lcn_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id    text        not null references tenancy.tenant (id),
  source       text        not null check (source in ('HUB', 'TRIAL')),
  licence_id   text        not null check (length(licence_id) between 1 and 128),
  version      integer     not null check (version >= 1),
  kind         text        not null check (kind in ('CHANGED', 'STARTED', 'ENDING', 'ENDED')),
  sku          text        not null check (sku ~ '^[A-Z][A-Z0-9_]{2,63}$'),
  ends_at      timestamptz,
  noticed_at   timestamptz not null default now(),
  unique (tenant_id, source, licence_id, version, kind)
);
comment on table tenancy.licence_notice is
  'What a workspace was told about its Hub licences and its trial (PR-LD-69, R1-D-772).';
comment on column tenancy.licence_notice.id is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.source is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.licence_id is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.version is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.kind is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.sku is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.ends_at is 'dataclass:INTERNAL';
comment on column tenancy.licence_notice.noticed_at is 'dataclass:INTERNAL';

-- The workspace reads its own. A licence is written while an inbox handles a message, a trial by its
-- own action, a notice with either or by the sweep.
alter table tenancy.hub_entitlement enable row level security;
alter table tenancy.hub_entitlement force row level security;
create policy hub_entitlement_read on tenancy.hub_entitlement for select to app_rw, app_ro
  using (tenant_id = current_setting('app.tenant_id', true));
create policy hub_entitlement_write on tenancy.hub_entitlement for insert to app_rw
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    and coalesce(current_setting('app.action', true), '') ~ '^[a-z][a-z0-9_]*\.eco_inbox\.process$');
revoke all on tenancy.hub_entitlement from public;
grant select on tenancy.hub_entitlement to app_rw, app_ro;
grant insert on tenancy.hub_entitlement to app_rw;

alter table tenancy.trial enable row level security;
alter table tenancy.trial force row level security;
create policy trial_read on tenancy.trial for select to app_rw, app_ro
  using (tenant_id = current_setting('app.tenant_id', true));
create policy trial_write on tenancy.trial for insert to app_rw
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    and coalesce(current_setting('app.action', true), '') = 'tenancy.trial.start');
revoke all on tenancy.trial from public;
grant select on tenancy.trial to app_rw, app_ro;
grant insert on tenancy.trial to app_rw;

alter table tenancy.licence_notice enable row level security;
alter table tenancy.licence_notice force row level security;
create policy licence_notice_read on tenancy.licence_notice for select to app_rw, app_ro
  using (tenant_id = current_setting('app.tenant_id', true));
create policy licence_notice_write on tenancy.licence_notice for insert to app_rw
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    and (coalesce(current_setting('app.action', true), '') in ('tenancy.trial.start', 'tenancy.licence.notice')
         or coalesce(current_setting('app.action', true), '') ~ '^[a-z][a-z0-9_]*\.eco_inbox\.process$'));
revoke all on tenancy.licence_notice from public;
grant select on tenancy.licence_notice to app_rw, app_ro;
grant insert on tenancy.licence_notice to app_rw;

-- Rows are only ever added (the function of tenancy/0020).
create trigger hub_entitlement_append_only before update or delete on tenancy.hub_entitlement
  for each row execute function tenancy.entitlement_append_only();
create trigger hub_entitlement_no_truncate before truncate on tenancy.hub_entitlement
  for each statement execute function tenancy.entitlement_append_only();
create trigger trial_append_only before update or delete on tenancy.trial
  for each row execute function tenancy.entitlement_append_only();
create trigger trial_no_truncate before truncate on tenancy.trial
  for each statement execute function tenancy.entitlement_append_only();
create trigger licence_notice_append_only before update or delete on tenancy.licence_notice
  for each row execute function tenancy.entitlement_append_only();
create trigger licence_notice_no_truncate before truncate on tenancy.licence_notice
  for each statement execute function tenancy.entitlement_append_only();

-- Every licence of the transaction's tenant that counts, with its status now. For the functions below
-- only: it runs as its owner, so nobody else may call it.
create function tenancy.licences_that_count()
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
revoke all on function tenancy.licences_that_count() from public;

-- As tenancy/0020's, and now with the Hub's licences and the trial. Of several licences of one SKU
-- the best counts. Its answer for a workspace without either is the one it gave before.
create or replace function tenancy.entitlement_status(p_sku text) returns text
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    select coalesce(
      (select l.status from tenancy.licences_that_count() l where l.sku = p_sku
        order by pg_catalog.array_position(array['ACTIVE', 'NOT_YET', 'LAPSED', 'REVOKED'], l.status)
        limit 1),
      'NONE')
  $$;

-- The ceiling of a meter now: the highest that an active licence gives; they are not added up. 0
-- without an active licence, and also where only a licence that is over named the meter: its end does
-- not lift the ceiling. Null (no ceiling) where no licence of the workspace names it.
create function tenancy.entitlement_limit(p_meter text) returns bigint
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    select case when count(*) filter (where l.status = 'ACTIVE') = 0 then 0
                else coalesce(max((l.limits ->> p_meter)::bigint) filter (where l.status = 'ACTIVE'),
                              case when bool_or(l.status <> 'NOT_YET' and l.limits ? p_meter) then 0 end) end
      from tenancy.licences_that_count() l
  $$;
revoke all on function tenancy.entitlement_limit(text) from public;
grant execute on function tenancy.entitlement_limit(text) to app_rw, app_ro, app_external;

-- Whether an active licence of the Hub, or the trial, names this module.
create function tenancy.entitlement_module(p_module text) returns boolean
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    select exists (select 1 from tenancy.licences_that_count() l
                    where l.status = 'ACTIVE' and p_module = any (l.modules))
  $$;
revoke all on function tenancy.entitlement_module(text) from public;
grant execute on function tenancy.entitlement_module(text) to app_rw, app_ro, app_external;

-- The platform's own grants that ended, as tenancy/0020's `entitlement_lapses_due` lists them, but not
-- one whose SKU the Hub has taken over. A function of its own: that one belongs to the reader role
-- (tenancy/0051), and only a member of it could replace it.
create function tenancy.entitlement_lapses_open()
  returns table (tenant_id text, entitlement_id text)
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    select l.tenant_id, l.id from (
      select distinct on (e.tenant_id, e.sku) e.*
        from tenancy.entitlement e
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
revoke all on function tenancy.entitlement_lapses_open() from public;
grant execute on function tenancy.entitlement_lapses_open() to app_rw;

-- What the platform's sweep still has to tell: a licence or a trial that ends within p_days, or has
-- ended. Outside a platform context it returns nothing.
create function tenancy.licence_notices_due(p_days integer)
  returns table (tenant_id text, source text, licence_id text, version integer, kind text, sku text,
                 ends_at timestamptz)
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    select d.* from (
      select x.tenant_id, x.source, x.licence_id, x.version,
             case when x.ends_at <= pg_catalog.now() then 'ENDED' else 'ENDING' end as kind, x.sku, x.ends_at
        from (
          select h.tenant_id, 'HUB' as source, h.entitlement_id as licence_id, h.version, h.sku, h.ends_at
            from (select distinct on (e.tenant_id, e.entitlement_id) e.*
                    from tenancy.hub_entitlement e
                   order by e.tenant_id, e.entitlement_id, e.version desc) h
          union all
          select t.tenant_id, 'TRIAL', 'trial', 1, t.sku, t.ends_at from tenancy.trial t
           -- A workspace that bought the SKU is not told that its trial ends.
           where not exists (select 1 from tenancy.hub_entitlement h
                              where h.tenant_id = t.tenant_id and h.sku = t.sku)
             and not exists (select 1 from tenancy.entitlement e
                              where e.tenant_id = t.tenant_id and e.sku = t.sku)) x
       where x.ends_at <= pg_catalog.now() + make_interval(days => p_days)) d
     where coalesce(pg_catalog.current_setting('app.scope', true), '') = 'platform'
       and not exists (select 1 from tenancy.licence_notice n
                        where n.tenant_id = d.tenant_id and n.source = d.source
                          and n.licence_id = d.licence_id and n.version = d.version and n.kind = d.kind)
     order by d.tenant_id, d.source, d.licence_id
  $$;
revoke all on function tenancy.licence_notices_due(integer) from public;
grant execute on function tenancy.licence_notices_due(integer) to app_rw;

-- Both look across workspaces, for the sweep: they belong to the role that can do this and nothing
-- else (tenancy/0051), so they work where the owner of the database is no superuser.
grant select on tenancy.hub_entitlement, tenancy.trial, tenancy.licence_notice to svc_access_reader;
create policy hub_entitlement_reader on tenancy.hub_entitlement
  for select to svc_access_reader using (true);
create policy trial_reader on tenancy.trial for select to svc_access_reader using (true);
create policy licence_notice_reader on tenancy.licence_notice
  for select to svc_access_reader using (true);
grant create on schema tenancy to svc_access_reader;
alter function tenancy.entitlement_lapses_open() owner to svc_access_reader;
alter function tenancy.licence_notices_due(integer) owner to svc_access_reader;
revoke create on schema tenancy from svc_access_reader;

select tenancy.erasure_covers('stay', array[
  'tenancy.hub_entitlement', 'tenancy.trial', 'tenancy.licence_notice'
],
  'the platform''s own record of what was licensed or tried, and until when');
