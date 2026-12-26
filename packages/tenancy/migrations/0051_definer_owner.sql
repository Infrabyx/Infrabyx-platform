-- @infrabyx/tenancy/0051 — the functions that look past row-level security on purpose keep doing so when
-- the owner of the database is no superuser (R1-D-671).
--
-- They answer one narrow question about a table whose rows the caller may not read: is this emergency
-- access live, is this staff elevation open, which licences have lapsed. Each is SECURITY DEFINER, and
-- until now each belonged to whoever ran the migration. Every table here forces row-level security on its
-- owner too. A superuser is above that; the owner of a managed database (Amazon RDS, Cloud SQL, Azure) is
-- not. There the functions found no row: emergency access and staff elevation were always refused, and no
-- lapse was ever announced. Nothing was opened that should be closed.
--
-- They now belong to a role that can do this and nothing else, as `audit/0003` does for the capture:
-- it cannot sign in, no other role of the platform holds it, and it reads only the columns they need.
-- Expand-only; the functions' text and who may call them stay as they are.
set lock_timeout = '5s';
set statement_timeout = '60s';

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'svc_access_reader') then
    create role svc_access_reader nologin nosuperuser nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end
$$;

grant usage on schema tenancy to svc_access_reader;
grant select on tenancy.breakglass_grant, tenancy.breakglass_tenant_approval, tenancy.elevation_grant
  to svc_access_reader;
grant select, insert, update on tenancy.breakglass_use to svc_access_reader;
grant select on tenancy.entitlement, tenancy.entitlement_notice to svc_access_reader;
grant select (id, status) on tenancy.user to svc_access_reader;
grant select (user_id, tenant_id) on tenancy.membership to svc_access_reader; -- the policy of `user` asks
grant execute on function tenancy.entitlement_today() to svc_access_reader;

create policy breakglass_grant_reader on tenancy.breakglass_grant
  for select to svc_access_reader using (true);
create policy breakglass_tenant_approval_reader on tenancy.breakglass_tenant_approval
  for select to svc_access_reader using (true);
create policy elevation_grant_reader on tenancy.elevation_grant
  for select to svc_access_reader using (true);
create policy user_reader on tenancy.user for select to svc_access_reader using (true);
create policy entitlement_reader on tenancy.entitlement for select to svc_access_reader using (true);
create policy entitlement_notice_reader on tenancy.entitlement_notice
  for select to svc_access_reader using (true);

alter function tenancy.breakglass_active(text, text) owner to svc_access_reader;
alter function tenancy.breakglass_touch(text, text) owner to svc_access_reader;
alter function tenancy.breakglass_scope(text, text) owner to svc_access_reader;
alter function tenancy.breakglass_tenant_pending() owner to svc_access_reader;
alter function tenancy.breakglass_tenant_decided() owner to svc_access_reader;
alter function tenancy.breakglass_tenant_log() owner to svc_access_reader;
alter function tenancy.elevation_scope(text) owner to svc_access_reader;
alter function tenancy.entitlement_lapses_due() owner to svc_access_reader;
