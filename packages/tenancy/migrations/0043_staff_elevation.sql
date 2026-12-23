-- @infrabyx/tenancy 0043: time-limited elevation of platform staff (Equator PR-EQ-028; owner,
-- 23 Dec 2026; R1-D-560; `StaffElevation`). Expand-only and opt-in: nothing asks for a grant until a
-- product opens one or sets `PgKernelOptions.requireStaffElevation`.
--   * `tenancy.elevation_grant`: the platform tenant's own rows (forced RLS, platform scope). The
--     trigger holds every rule, so SQL that goes round the service meets them too: the actor asks
--     for themselves; another person, an active PLT_SUPER_ADMIN by the membership table and not
--     only by a token, approves within 24 hours; two such administrators and a PLT_DPO exist; the
--     database sets every time; what was asked never changes; at most 240 minutes; nothing is deleted;
--   * `tenancy.elevation_scope(grant)`: SECURITY DEFINER, for the kernel: the modules and access of
--     the transaction's own grant, for its own actor and tenant, while it is open; else no row. It
--     reads the wall clock, so a long transaction does not outlive the grant.
-- A read-write grant never covers `tenancy`, `audit`, `config` or `connectors`: what is written there
-- (a membership, a setting, a credential's reference) would outlast the grant.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.elevation_grant (
  id                 text        primary key check (id ~ '^elv_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text        not null references tenancy.tenant (id) check (tenant_id = 'tnt_platform'),
  requester_id       text        not null check (length(requester_id) between 1 and 255),
  requester_user_id  text        not null references tenancy.user (id),
  approver_id        text        check (approver_id is null or length(approver_id) between 1 and 255),
  approver_user_id   text        references tenancy.user (id),
  reason             text        not null check (length(reason) between 10 and 500 and reason !~ '[[:cntrl:]]'),
  minutes            integer     not null check (minutes between 1 and 240),
  scope_tenant_id    text        not null references tenancy.tenant (id) check (scope_tenant_id <> 'tnt_platform'),
  scope_modules      text[]      not null check (cardinality(scope_modules) between 1 and 50
                       and array_to_string(scope_modules, ',') ~ '^[a-z][a-z0-9_]{0,62}(,[a-z][a-z0-9_]{0,62})*$'),
  scope_access       text        not null check (scope_access in ('read', 'read_write')),
  state              text        not null default 'requested'
                       check (state in ('requested', 'active', 'declined', 'ended')),
  requested_at       timestamptz not null default now(),
  approved_at        timestamptz,
  expires_at         timestamptz,
  opened_at          timestamptz,
  ended_at           timestamptz,
  ended_by           text,
  check (scope_access = 'read'
         or not scope_modules && array['tenancy', 'audit', 'config', 'connectors']),
  check (approver_user_id is null or (approver_user_id <> requester_user_id and approver_id <> requester_id)),
  check ((approved_at is null) = (approver_id is null) and (approver_id is null) = (approver_user_id is null)
         and (approved_at is null) = (expires_at is null)),
  check (expires_at is null or expires_at = approved_at + make_interval(mins => minutes)),
  check (state <> 'active' or approved_at is not null),
  check (state not in ('requested', 'declined') or approved_at is null),
  check (opened_at is null or approved_at is not null),
  check ((state in ('declined', 'ended')) = (ended_at is not null and ended_by is not null))
);
comment on column tenancy.elevation_grant.id is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.requester_id is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.requester_user_id is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.approver_id is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.approver_user_id is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.reason is 'dataclass:CONFIDENTIAL';
comment on column tenancy.elevation_grant.minutes is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.scope_tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.scope_modules is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.scope_access is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.state is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.requested_at is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.approved_at is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.expires_at is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.opened_at is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.ended_at is 'dataclass:INTERNAL';
comment on column tenancy.elevation_grant.ended_by is 'dataclass:INTERNAL';
create index elevation_grant_list_idx on tenancy.elevation_grant (tenant_id, id);
alter table tenancy.elevation_grant enable row level security;
alter table tenancy.elevation_grant force row level security;
create policy elevation_grant_platform on tenancy.elevation_grant for all
  using (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform')
  with check (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform');
revoke all on tenancy.elevation_grant from public;
grant select, insert, update on tenancy.elevation_grant to app_rw;
grant select on tenancy.elevation_grant to app_ro;

-- The active staff member behind an actor id (the user id, or the identity provider's subject), and
-- whether they hold one of `p_roles` now. The membership row is locked, so a role taken away at the
-- same moment is seen or waits. SECURITY INVOKER: it reads what the platform context may read.
create function tenancy.elevation_staff(p_actor text, p_roles text[]) returns text
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    v_ids text[];
  begin
    select array_agg(u.id) into v_ids from tenancy.user u
     where (u.id = p_actor or u.idp_subject = p_actor) and u.status = 'active' and u.type = 'user';
    if v_ids is null or cardinality(v_ids) <> 1 then
      return null;
    end if;
    perform 1 from tenancy.membership m
      where m.tenant_id = 'tnt_platform' and m.user_id = v_ids[1] and m.roles && p_roles for share;
    if not found then
      return null;
    end if;
    return v_ids[1];
  end
  $$;
revoke all on function tenancy.elevation_staff(text, text[]) from public;
grant execute on function tenancy.elevation_staff(text, text[]) to app_rw;

create function tenancy.elevation_grant_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    v_actor  text := nullif(current_setting('app.actor_id', true), '');
    v_admins integer;
    v_dpos   integer;
  begin
    if tg_op = 'DELETE' then
      raise exception 'an elevation grant is never deleted' using errcode = '42501';
    end if;
    if v_actor is null or coalesce(current_setting('app.scope', true), '') <> 'platform' then
      raise exception 'an elevation grant is written by named staff in the platform context' using errcode = '42501';
    end if;

    if tg_op = 'INSERT' or (old.state = 'requested' and new.state = 'active') then
      select count(*) filter (where m.roles && array['PLT_SUPER_ADMIN']),
             count(*) filter (where m.roles && array['PLT_DPO'])
        into v_admins, v_dpos
        from tenancy.membership m join tenancy.user u on u.id = m.user_id
       where m.tenant_id = 'tnt_platform' and u.status = 'active' and u.type = 'user';
      if v_admins < 2 then
        raise exception 'nobody can be elevated until there are two platform administrators'
          using errcode = '42501', detail = 'second_administrator';
      end if;
      if v_dpos < 1 then
        raise exception 'nobody can be elevated until there is a data protection officer to tell'
          using errcode = '42501', detail = 'dpo';
      end if;
    end if;

    if tg_op = 'INSERT' then
      new.requester_user_id := tenancy.elevation_staff(new.requester_id, array[
        'PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER', 'PLT_RELEASE_MANAGER', 'PLT_CONTENT_EDITOR',
        'PLT_LEGAL_REVIEWER', 'PLT_DPO', 'PLT_GRIEVANCE_OFFICER', 'PLT_AUDITOR_RO',
        'PLT_ACCESSIBILITY_LEAD', 'PLT_FINANCE']);
      if new.state <> 'requested' or new.requester_id <> v_actor or new.requester_user_id is null then
        raise exception 'staff ask for their own elevation' using errcode = '42501', detail = 'requester';
      end if;
      new.requested_at := now();
      new.approver_id := null; new.approver_user_id := null; new.approved_at := null;
      new.expires_at := null; new.opened_at := null; new.ended_at := null; new.ended_by := null;
      return new;
    end if;

    if (new.id, new.tenant_id, new.requester_id, new.requester_user_id, new.reason, new.minutes, new.scope_tenant_id,
        new.scope_modules, new.scope_access, new.requested_at)
       is distinct from
       (old.id, old.tenant_id, old.requester_id, old.requester_user_id, old.reason, old.minutes, old.scope_tenant_id,
        old.scope_modules, old.scope_access, old.requested_at) then
      raise exception 'what was asked never changes' using errcode = '42501';
    end if;

    if old.state = 'requested' and new.state = 'active' then
      if old.requested_at <= now() - interval '24 hours' then
        raise exception 'the request has lapsed' using errcode = '42501', detail = 'lapsed';
      end if;
      new.approver_id := v_actor;
      new.approver_user_id := tenancy.elevation_staff(v_actor, array['PLT_SUPER_ADMIN']);
      if new.approver_user_id is null or new.approver_user_id = old.requester_user_id then
        raise exception 'another platform administrator approves' using errcode = '42501', detail = 'approver';
      end if;
      new.approved_at := now();
      new.expires_at := now() + make_interval(mins => old.minutes);
      new.opened_at := null; new.ended_at := null; new.ended_by := null;
      return new;
    end if;

    -- From here on, the approval is as it was.
    if (new.approver_id, new.approver_user_id, new.approved_at, new.expires_at)
       is distinct from (old.approver_id, old.approver_user_id, old.approved_at, old.expires_at) then
      raise exception 'an approval never changes' using errcode = '42501';
    end if;

    if old.state = 'active' and new.state = 'active' and old.opened_at is null then
      if v_actor <> old.requester_id or old.expires_at <= clock_timestamp()
         or tenancy.elevation_staff(v_actor, array[
              'PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER', 'PLT_RELEASE_MANAGER', 'PLT_CONTENT_EDITOR',
              'PLT_LEGAL_REVIEWER', 'PLT_DPO', 'PLT_GRIEVANCE_OFFICER', 'PLT_AUDITOR_RO',
              'PLT_ACCESSIBILITY_LEAD', 'PLT_FINANCE']) is null then
        raise exception 'the person elevated opens it, while it lasts' using errcode = '42501', detail = 'open';
      end if;
      new.opened_at := now();
      new.ended_at := null; new.ended_by := null;
      return new;
    end if;

    if (old.state = 'requested' and new.state = 'declined') or (old.state = 'active' and new.state = 'ended') then
      if v_actor <> old.requester_id and tenancy.elevation_staff(v_actor, array['PLT_SUPER_ADMIN']) is null then
        raise exception 'the person who asked or an administrator ends it' using errcode = '42501', detail = 'end';
      end if;
      new.opened_at := old.opened_at;
      new.ended_at := now();
      new.ended_by := v_actor;
      return new;
    end if;
    raise exception 'an elevation grant does not go from % to %', old.state, new.state using errcode = '42501', detail = 'state';
  end
  $$;
revoke all on function tenancy.elevation_grant_rules() from public;
create trigger elevation_grant_rules before insert or update or delete on tenancy.elevation_grant
  for each row execute function tenancy.elevation_grant_rules();

create function tenancy.elevation_scope(p_grant_id text)
  returns table (scope_modules text[], scope_access text)
  language sql volatile security definer set search_path = pg_catalog, tenancy
  as $$
    select g.scope_modules, g.scope_access
      from tenancy.elevation_grant g
      join tenancy.user u on u.id = g.requester_user_id and u.status = 'active'
     where g.id = p_grant_id
       and g.state = 'active' and g.opened_at is not null and g.expires_at > clock_timestamp()
       and g.requester_id = current_setting('app.actor_id', true)
       and g.scope_tenant_id = current_setting('app.tenant_id', true)
       and coalesce(current_setting('app.scope', true), '') <> 'platform'
  $$;
revoke all on function tenancy.elevation_scope(text) from public;
grant execute on function tenancy.elevation_scope(text) to app_rw, app_ro;
