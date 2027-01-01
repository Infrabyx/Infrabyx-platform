-- @infrabyx/audit 0017: an outside reader and the audit ledger (Finbyx PR-FBX-2004; IPB-02-12, -50;
-- R1-D-823). Needs tenancy/0070. Nobody reads more than today until a grant says `audit_trail`.
-- `app_external` gets SELECT on the lines without any hash: a short content, an address or a browser can
-- be guessed from one. And a restrictive policy: the grant's period (days in India), its branches, or
-- all of the workspace when it covers every legal entity. It never writes; the edit log
-- (`audit.capture`) stays closed.
set lock_timeout = '5s';
set statement_timeout = '60s';

grant usage on schema audit to app_external;
grant select (id, tenant_id, seq, lane, lane_seq, actor_id, actor_type, action, resource_type, resource_id,
              branch_id, business_ids, corrects_id, trace_id, occurred_at)
  on audit.ledger to app_external;
create policy ledger_external on audit.ledger as restrictive for select to app_external
  using ((select tenancy.external_grant_active())
     and tenancy.external_reads_ledger(branch_id, (occurred_at at time zone 'Asia/Kolkata')::date));
