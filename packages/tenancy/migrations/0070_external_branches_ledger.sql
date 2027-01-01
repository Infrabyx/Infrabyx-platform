-- @infrabyx/tenancy 0070: what an outside reader may see, second part (Finbyx PR-FBX-2004; IPB-02-12;
-- R1-D-823). Expand-only; the previous version of the app runs on it unchanged.
--   * `app_external` may run `tenancy.branch_allowed`, which a product's row policies call. The kernel
--     takes the branches from the grant, so it answers for those alone;
--   * `external_grant.audit_trail`: the grantee may read the audit ledger of the workspace. False for
--     every grant of today and wherever nobody asks for it. The policy is in audit/0017;
--   * what a grant covers stays as it was asked for and approved: a change is a new grant.
set lock_timeout = '5s';
set statement_timeout = '60s';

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

-- What was asked for is what is approved and read: nobody who uses the database as the app changes what a
-- grant covers, nor its person or its days afterwards. Approving and revoking stay, and the erasure of a
-- workspace, whose own role (0054) takes the names away and nothing else.
create function tenancy.external_grant_fixed() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  declare
    steps constant text[] := array['state', 'approved_by', 'approved_at', 'expires_at', 'revoked_by', 'revoked_at'];
    ends  constant text[] := array['state', 'revoked_by', 'revoked_at'];
    names constant text[] := array['grantee_name', 'organisation', 'purpose'];
  begin
    if pg_has_role(current_user, (select c.relowner from pg_class c where c.oid = tg_relid), 'member') then
      return new;
    end if;
    if current_user = 'svc_workspace_eraser' and (to_jsonb(new) - names) = (to_jsonb(old) - names) then
      return new;
    end if;
    if (to_jsonb(new) - steps) is distinct from (to_jsonb(old) - steps)
       or (old.state <> 'requested' and ((to_jsonb(new) - ends) is distinct from (to_jsonb(old) - ends)
                                         or new.state <> 'revoked'))
       or (old.state = 'revoked' and new is distinct from old) then
      raise exception 'an external grant stays as it was asked for and approved; open a new one'
        using errcode = '42501';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.external_grant_fixed() from public;
create trigger external_grant_fixed before update on tenancy.external_grant
  for each row execute function tenancy.external_grant_fixed();
