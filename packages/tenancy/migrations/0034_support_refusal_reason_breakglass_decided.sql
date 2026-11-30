-- @infrabyx/tenancy 0034: a reason on a refused support request, and the tenant's decided
-- break-glass grants (Finbyx PR-FBX-73; owner, 30 Nov 2026; R1-D-355). Expand-only.
--   * `tenancy.support_grant.refusal_reason`: the tenant's reason for refusing a support request,
--     1 to 500 characters on one line, as `breakglass_tenant_approval.reason` (0031). Set only on a
--     refused request; null on every row before this migration and on every other state;
--   * `tenancy.breakglass_tenant_decided()`: SECURITY DEFINER, as `breakglass_tenant_pending()`; the
--     scoped grants of the transaction's own tenant that it has decided on (approved, refused or
--     revoked; `expired` is read from `approved`), whatever their platform state, newest decision
--     first. The tenant's decision rows themselves are read under RLS as before.
-- 0017 and 0031 have shipped and are not edited.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.support_grant
  add column refusal_reason text
    check (refusal_reason is null
           or (length(refusal_reason) between 1 and 500 and refusal_reason !~ '[[:cntrl:]]'));
comment on column tenancy.support_grant.refusal_reason is 'dataclass:CONFIDENTIAL';
alter table tenancy.support_grant
  add constraint support_grant_refusal_reason_refused
    check (refusal_reason is null or state = 'refused') not valid;
alter table tenancy.support_grant validate constraint support_grant_refusal_reason_refused;

-- The scoped grants the transaction's own tenant has decided on, with the time of its last step,
-- newest first. Nothing outside a tenant context, and nothing for the platform side.
create function tenancy.breakglass_tenant_decided()
  returns table (id text, requester_id text, approver_id text, reason text, duration_minutes integer,
                 scope_modules text[], scope_access text, state text, requested_at timestamptz,
                 expires_at timestamptz, decided_at timestamptz)
  language sql stable security definer set search_path = pg_catalog
  as $$
    select g.id, g.requester_id, g.approver_id, g.reason, g.duration_minutes, g.scope_modules,
           g.scope_access, g.state, g.requested_at, g.expires_at,
           coalesce(a.ended_at, a.second_approved_at, a.first_approved_at, a.created_at) as decided_at
      from tenancy.breakglass_grant g
      join tenancy.breakglass_tenant_approval a
        on a.grant_id = g.id and a.tenant_id = g.scope_tenant_id
     where g.scope_tenant_id = nullif(current_setting('app.tenant_id', true), '')
       and coalesce(current_setting('app.scope', true), '') <> 'platform'
       and a.state in ('approved', 'refused', 'revoked')
     order by decided_at desc, g.id desc
  $$;
revoke all on function tenancy.breakglass_tenant_decided() from public;
grant execute on function tenancy.breakglass_tenant_decided() to app_rw, app_ro;
