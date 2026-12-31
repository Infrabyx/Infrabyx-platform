-- @infrabyx/tenancy 0069: what an outside reader may see, second part (Finbyx PR-FBX-2004; IPB-02-12;
-- R1-D-823). Expand-only; the previous version of the app runs on it unchanged.
--   * two more kinds of grantee: the auditor of a co-lender or an investor, and an auditor of the
--     provider; the same ceiling, approval and read-only rules;
--   * `app_external` may run `tenancy.branch_allowed`, which a product's row policies call. The kernel
--     takes the branches from the grant, so it answers for those alone;
--   * `external_grant.audit_trail`: the grantee may read the audit ledger of the workspace. False for
--     every grant of today and wherever nobody asks for it. The policy is in audit/0017.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.external_grant drop constraint external_grant_kind_check;
alter table tenancy.external_grant add constraint external_grant_kind_check
  check (kind in ('statutory_auditor', 'internal_auditor', 'is_auditor', 'rbi_inspector', 'sebi', 'irdai',
                  'nhb', 'nabard', 'ifsca', 'roc_inspector', 'rcs_inspector', 'crcs_inspector',
                  'secretarial_auditor', 'tax_auditor', 'concurrent_auditor', 'cooperative_auditor',
                  'co_lender_or_investor_auditor', 'provider_assurance')) not valid;
alter table tenancy.external_grant validate constraint external_grant_kind_check;

alter table tenancy.external_grant add column audit_trail boolean not null default false;
comment on column tenancy.external_grant.audit_trail is 'dataclass:INTERNAL';
grant select (audit_trail) on tenancy.external_grant to app_external;

grant execute on function tenancy.branch_allowed(text) to app_external;

-- Does the transaction's grant list every legal entity of its workspace, also one that was removed?
-- SECURITY DEFINER: `app_external` does not read the list itself.
create function tenancy.external_covers_every_entity() returns boolean
  language sql stable security definer set search_path = pg_catalog, tenancy
  as $$
    select coalesce((
      select not exists (select 1 from tenancy.legal_entity e
                          where e.tenant_id = g.tenant_id and e.id <> all (g.entity_ids))
        from tenancy.external_grant g
       where g.id = pg_catalog.current_setting('app.external_grant', true)
         and g.tenant_id = pg_catalog.current_setting('app.tenant_id', true)
         and g.grantee_id = pg_catalog.current_setting('app.actor_id', true)
         and g.state = 'active' and g.expires_at > pg_catalog.now()), false)
  $$;
revoke all on function tenancy.external_covers_every_entity() from public;
grant execute on function tenancy.external_covers_every_entity() to app_rw, app_ro, app_external;

-- May the grantee read a ledger line of this branch and day? A line names a branch at most and never a
-- legal entity. So a grant without branches reads the ledger only when it covers every entity; a grant
-- with branches reads the lines of those, and none that names no branch.
create function tenancy.external_reads_ledger(p_branch_id text, p_on date) returns boolean
  language sql stable
  as $$
    select coalesce((
      select g.audit_trail and p_on between g.period_from and g.period_to
         and case when g.branch_ids is null then (select tenancy.external_covers_every_entity())
                  else p_branch_id = any (g.branch_ids) end
        from tenancy.external_grant g
       where g.id = pg_catalog.current_setting('app.external_grant', true)
         and g.tenant_id = pg_catalog.current_setting('app.tenant_id', true)
         and g.grantee_id = pg_catalog.current_setting('app.actor_id', true)
         and g.state = 'active' and g.expires_at > pg_catalog.now()), false)
  $$;
revoke all on function tenancy.external_reads_ledger(text, date) from public;
grant execute on function tenancy.external_reads_ledger(text, date) to app_rw, app_ro, app_external;
