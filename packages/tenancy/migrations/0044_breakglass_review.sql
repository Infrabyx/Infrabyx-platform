-- Emergency access: how it ended and its review (OperationsHub PR-OH-23 of 23 Dec 2026; R1-D-565).
-- A grant records who did its mandatory review and when (IPB-02-06), never its requester and never
-- before it ended. The tenant reads every grant scoped to it or used in it, with those times: its
-- own only, and nothing for the platform side.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.breakglass_grant
  add column reviewed_at timestamptz,
  add column reviewed_by text;
comment on column tenancy.breakglass_grant.reviewed_at is 'dataclass:INTERNAL';
comment on column tenancy.breakglass_grant.reviewed_by is 'dataclass:INTERNAL';
alter table tenancy.breakglass_grant
  add constraint breakglass_grant_review check (
    (reviewed_at is null and reviewed_by is null)
    or (reviewed_at is not null and reviewed_by is not null and reviewed_by <> requester_id
        and approved_at is not null
        and ((state = 'revoked' and reviewed_at >= revoked_at) or reviewed_at >= expires_at))
  ) not valid;
alter table tenancy.breakglass_grant validate constraint breakglass_grant_review;

create function tenancy.breakglass_tenant_log()
  returns table (grant_id text, requester_id text, approver_id text, reason text,
                 duration_minutes integer, scope_modules text[], scope_access text, state text,
                 requested_at timestamptz, expires_at timestamptz, revoked_at timestamptz,
                 review_ticket_ref text, reviewed_at timestamptz, reviewed_by text,
                 first_used_at timestamptz, last_used_at timestamptz, uses integer,
                 notified_at timestamptz)
  language sql stable security definer set search_path = pg_catalog
  as $$
    select g.id, g.requester_id, g.approver_id, g.reason, g.duration_minutes, g.scope_modules,
           g.scope_access, g.state, g.requested_at, g.expires_at, g.revoked_at, g.review_ticket_ref,
           g.reviewed_at, g.reviewed_by, u.first_used_at, u.last_used_at, u.uses, u.notified_at
      from tenancy.breakglass_grant g
      left join tenancy.breakglass_use u
        on u.grant_id = g.id and u.tenant_id = nullif(current_setting('app.tenant_id', true), '')
     where coalesce(current_setting('app.scope', true), '') <> 'platform'
       and (u.grant_id is not null
            or g.scope_tenant_id = nullif(current_setting('app.tenant_id', true), ''))
  $$;
revoke all on function tenancy.breakglass_tenant_log() from public;
grant execute on function tenancy.breakglass_tenant_log() to app_rw, app_ro;
