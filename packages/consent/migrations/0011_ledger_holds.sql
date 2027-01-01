-- @infrabyx/consent 0011: the end of the audit ledger's oldest part asks for the legal holds of this package
-- too (Udofin PR-UDF-178; audit/0018; R1-D-826). Expand-only.
--   * `consent.ledger_held()`: whether this package holds anything in the context's workspace. `audit` calls it
--     and never reads a table of this package (IPB-01-09).
--   * the right to read two columns, for the role that deletes those lines and that nobody signs in with. The
--     role is made here as well, because either package can be installed first.
set lock_timeout = '5s';
set statement_timeout = '60s';

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'svc_ledger_cutter') then
    create role svc_ledger_cutter nologin nosuperuser nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end
$$;
create function consent.ledger_held() returns boolean
  language sql volatile security invoker set search_path = pg_catalog
  as $$
    select exists (select 1 from consent.subject_status t
                    where t.tenant_id = current_setting('app.tenant_id', true) and t.legal_hold)
  $$;
revoke all on function consent.ledger_held() from public;
grant execute on function consent.ledger_held() to app_rw, svc_ledger_cutter;
grant usage on schema consent to svc_ledger_cutter;
grant select (tenant_id, legal_hold) on consent.subject_status to svc_ledger_cutter;
