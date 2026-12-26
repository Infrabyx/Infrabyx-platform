-- @infrabyx/tenancy 0052: what every erasure needs (docs/phases/R1-deletion-plan.md, approved
-- 24 Dec 2026; R1-D-667; IPB-02-24, -80, -81). Expand-only, and off: nothing is erased until the
-- platform setting `trust.erasure.decisions` and the product's own option both say so.
--   * `tenancy.membership.roles_since`: since when a person holds each role, kept by a trigger. A role
--     that is absent there was held before this migration.
--   * `tenancy.erasure`, `erasure_approval`, `erasure_step`: one request, who approved it, and how far
--     its run came. Ids and counts only. The triggers hold the rules for SQL that goes round the
--     service: other people than the one who asked, two of them for a workspace; 72 hours, seven days
--     for a workspace; 30 days closed; a start by one of the checkers; a cancellation until then; no
--     batch before the entry in the register was written; and nothing is ever deleted here.
--   * `tenancy.erasure_register`: the platform's copy of the register whose files are in STORAGE.
--   * `tenancy.erasure_restore`: the mark that the database was restored.
--   * `tenancy.erasure_lock()`: the lock that placing a hold and deleting a batch share.
-- What PostgreSQL cannot check: the signature of a file of the register. After a restore the service
-- compares every entry with its file. Whoever can write SQL as the app role in the name of a security
-- officer could mark a restore and write a false entry; both are in the audit ledger.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.membership add column roles_since jsonb not null default '{}'::jsonb;
comment on column tenancy.membership.roles_since is 'dataclass:INTERNAL';

create function tenancy.membership_roles_since() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    v_role text;
    v_out  jsonb := '{}'::jsonb;
  begin
    foreach v_role in array coalesce(new.roles, '{}') loop
      if tg_op = 'UPDATE' and new.user_id = old.user_id and new.tenant_id = old.tenant_id and v_role = any (old.roles) then
        if old.roles_since ? v_role then
          v_out := v_out || jsonb_build_object(v_role, old.roles_since -> v_role);
        end if;
      else
        v_out := v_out || jsonb_build_object(v_role, to_char(clock_timestamp() at time zone 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
      end if;
    end loop;
    new.roles_since := v_out;
    return new;
  end
  $$;
revoke all on function tenancy.membership_roles_since() from public;
create trigger membership_roles_since before insert or update on tenancy.membership
  for each row execute function tenancy.membership_roles_since();

create function tenancy.erasure_lock() returns void
  language sql volatile security invoker set search_path = pg_catalog
  as $$
    select pg_advisory_xact_lock(hashtextextended('tenancy.erasure:' || current_setting('app.tenant_id', true), 0))
  $$;
revoke all on function tenancy.erasure_lock() from public;
grant execute on function tenancy.erasure_lock() to app_rw;

-- ---- the platform's copy of the register

create table tenancy.erasure_register (
  tenant_id    text        not null references tenancy.tenant (id) check (tenant_id = 'tnt_platform'),
  no           bigint      not null check (no >= 0),
  erasure_id   text        check (erasure_id is null or erasure_id ~ '^ers_[0-9A-HJKMNP-TV-Z]{26}$'),
  phase        text        not null check (phase in ('first', 'open', 'close')),
  entry        jsonb       not null,
  digest       text        not null check (digest ~ '^[0-9a-f]{64}$'),
  previous     text        check (previous ~ '^[0-9a-f]{64}$'),
  storage_key  text        not null check (length(storage_key) between 1 and 300),
  retain_until timestamptz not null,
  reserved_at  timestamptz not null default clock_timestamp(),
  written_at   timestamptz,
  primary key (tenant_id, no),
  check ((phase = 'first') = (no = 0) and (no = 0) = (previous is null) and (no = 0) = (erasure_id is null))
);
comment on column tenancy.erasure_register.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.no is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.erasure_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.phase is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.entry is 'dataclass:CONFIDENTIAL';
comment on column tenancy.erasure_register.digest is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.previous is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.storage_key is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.retain_until is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.reserved_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure_register.written_at is 'dataclass:INTERNAL';
create unique index erasure_register_once on tenancy.erasure_register (erasure_id, phase) where erasure_id is not null;
alter table tenancy.erasure_register enable row level security;
alter table tenancy.erasure_register force row level security;
create policy erasure_register_platform on tenancy.erasure_register for all
  using (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform')
  with check (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform');
revoke all on tenancy.erasure_register from public;
grant select, insert, update on tenancy.erasure_register to app_rw;
grant select on tenancy.erasure_register to app_ro;

create function tenancy.erasure_register_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    v_no     bigint;
    v_digest text;
    v_open   boolean;
  begin
    if tg_op = 'INSERT' then
      select r.no, r.digest, r.written_at is null into v_no, v_digest, v_open
        from tenancy.erasure_register r where r.tenant_id = new.tenant_id order by r.no desc limit 1;
      if new.no <> coalesce(v_no + 1, 0) or new.previous is distinct from v_digest or coalesce(v_open, false) then
        raise exception 'the register has one entry after the other, each written before the next' using errcode = '42501';
      end if;
      -- Only what was read from the register itself, after a restore, comes in as written.
      if new.written_at is not null and current_setting('app.action', true) is distinct from 'tenancy.erasure.register.read' then
        raise exception 'an entry is reserved before it is written' using errcode = '42501';
      end if;
      return new;
    end if;
    if old.written_at is null and new.written_at is not null
       and (new.tenant_id, new.no, new.erasure_id, new.phase, new.entry, new.digest, new.previous, new.storage_key, new.retain_until, new.reserved_at)
           is not distinct from
           (old.tenant_id, old.no, old.erasure_id, old.phase, old.entry, old.digest, old.previous, old.storage_key, old.retain_until, old.reserved_at) then
      return new;
    end if;
    -- After a restore the file that exists takes the place of an entry that was never written.
    if old.written_at is null and new.written_at is not null
       and (new.tenant_id, new.no, new.previous, new.storage_key) is not distinct from (old.tenant_id, old.no, old.previous, old.storage_key)
       and current_setting('app.action', true) = 'tenancy.erasure.register.read' then
      return new;
    end if;
    raise exception 'an entry of the register never changes' using errcode = '42501';
  end
  $$;
revoke all on function tenancy.erasure_register_rules() from public;
create trigger erasure_register_rules before insert or update on tenancy.erasure_register
  for each row execute function tenancy.erasure_register_rules();

create table tenancy.erasure_restore (
  id         text        primary key check (id ~ '^rmk_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id  text        not null references tenancy.tenant (id) check (tenant_id = 'tnt_platform'),
  marked_at  timestamptz not null default clock_timestamp(),
  marked_by  text        not null check (length(marked_by) between 1 and 255),
  ended_at   timestamptz,
  ended_by   text        check (ended_by is null or length(ended_by) between 1 and 255),
  check ((ended_at is null) = (ended_by is null))
);
comment on column tenancy.erasure_restore.id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_restore.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_restore.marked_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure_restore.marked_by is 'dataclass:INTERNAL';
comment on column tenancy.erasure_restore.ended_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure_restore.ended_by is 'dataclass:INTERNAL';
create index erasure_restore_open_idx on tenancy.erasure_restore (tenant_id) where ended_at is null;
alter table tenancy.erasure_restore enable row level security;
alter table tenancy.erasure_restore force row level security;
create policy erasure_restore_platform on tenancy.erasure_restore for all
  using (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform')
  with check (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform');
revoke all on tenancy.erasure_restore from public;
grant select, insert, update (ended_at, ended_by) on tenancy.erasure_restore to app_rw;
grant select on tenancy.erasure_restore to app_ro;

-- The three questions below are asked from a tenant's own context and answered from the platform's
-- rows. They set the platform's context for one query, because the owner of a function is under the
-- forced row-level security too, unless it may bypass it.

-- The entry of this erasure in the register, once its file was written.
create function tenancy.erasure_register_entry(p_no bigint, p_erasure text, p_tenant text) returns jsonb
  language plpgsql volatile security definer set search_path = pg_catalog
  as $$
  declare
    v_tenant text := coalesce(current_setting('app.tenant_id', true), '');
    v_scope  text := coalesce(current_setting('app.scope', true), '');
    v_entry  jsonb;
  begin
    if p_tenant is distinct from v_tenant then
      return null;
    end if;
    perform set_config('app.tenant_id', 'tnt_platform', true), set_config('app.scope', 'platform', true);
    select r.entry into v_entry from tenancy.erasure_register r
      where r.no = p_no and r.erasure_id = p_erasure and r.phase = 'open' and r.written_at is not null
        and r.entry ->> 'tenant_id' = p_tenant;
    perform set_config('app.tenant_id', v_tenant, true), set_config('app.scope', v_scope, true);
    return v_entry;
  end
  $$;
revoke all on function tenancy.erasure_register_entry(bigint, text, text) from public;
grant execute on function tenancy.erasure_register_entry(bigint, text, text) to app_rw;

-- Whether a restore is marked and not settled.
create function tenancy.erasure_restoring() returns boolean
  language plpgsql volatile security definer set search_path = pg_catalog
  as $$
  declare
    v_tenant text := coalesce(current_setting('app.tenant_id', true), '');
    v_scope  text := coalesce(current_setting('app.scope', true), '');
    v_yes    boolean;
  begin
    perform set_config('app.tenant_id', 'tnt_platform', true), set_config('app.scope', 'platform', true);
    v_yes := exists (select 1 from tenancy.erasure_restore m where m.ended_at is null);
    perform set_config('app.tenant_id', v_tenant, true), set_config('app.scope', v_scope, true);
    return v_yes;
  end
  $$;
revoke all on function tenancy.erasure_restoring() from public;
grant execute on function tenancy.erasure_restoring() to app_rw;

-- Whether the caller is on the list of people with this role since before p_before. Null for a tenant's
-- person whom `tenancy.membership` does not know: a product may keep its people elsewhere, and then
-- the service alone checks them.
create function tenancy.erasure_role_held(p_via text, p_role text, p_before timestamptz) returns boolean
  language plpgsql volatile security definer set search_path = pg_catalog
  as $$
  declare
    v_tenant text := coalesce(current_setting('app.tenant_id', true), '');
    v_scope  text := coalesce(current_setting('app.scope', true), '');
    v_actor  text := current_setting('app.actor_id', true);
    v_held   boolean;
  begin
    if p_via = 'platform' then
      perform set_config('app.tenant_id', 'tnt_platform', true), set_config('app.scope', 'platform', true);
    end if;
    select u.type = 'user' and u.status = 'active' and p_role = any (m.roles)
           and coalesce((m.roles_since ->> p_role)::timestamptz <= p_before, true)
      into v_held
      from tenancy.membership m join tenancy."user" u on u.id = m.user_id
      where m.tenant_id = case p_via when 'platform' then 'tnt_platform' else v_tenant end
        and (u.id = v_actor or u.idp_subject = v_actor)
      limit 1;
    perform set_config('app.tenant_id', v_tenant, true), set_config('app.scope', v_scope, true);
    return case when v_held is null and p_via = 'platform' then false else v_held end;
  end
  $$;
revoke all on function tenancy.erasure_role_held(text, text, timestamptz) from public;
grant execute on function tenancy.erasure_role_held(text, text, timestamptz) to app_rw;

-- ---- one erasure

create table tenancy.erasure (
  id                text        primary key check (id ~ '^ers_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id         text        not null references tenancy.tenant (id) check (tenant_id <> 'tnt_platform'),
  kind              text        not null check (kind in ('account', 'account_list', 'objects', 'workspace')),
  product           text        not null check (product ~ '^[a-z][a-z0-9_-]{0,62}$'),
  decision          text        not null check (length(decision) between 1 and 200),
  targets           text[]      not null check (cardinality(targets) between 1 and 500),
  requested_by      text        not null check (length(requested_by) between 1 and 255),
  requested_subject text        check (requested_subject is null or length(requested_subject) between 1 and 255),
  requested_via     text        not null check (requested_via in ('tenant', 'platform')),
  requested_at      timestamptz not null default clock_timestamp(),
  checkers          integer     not null check (checkers = case kind when 'workspace' then 2 else 1 end),
  wait_hours        integer     not null check (case kind when 'workspace' then wait_hours = 168
                                                  else wait_hours between 72 and 8760 end),
  backup_days       integer     not null check (backup_days between 0 and 3650),
  plan              jsonb       not null,
  opens_at          timestamptz,
  told_request_at   timestamptz,
  told_close_at     timestamptz,
  told_purge_at     timestamptz,
  closed_at         timestamptz,
  closed_by         text,
  purge_at          timestamptz,
  started_at        timestamptz,
  started_by        text,
  register_no       bigint,
  cutoff            timestamptz,
  held_at           timestamptz,
  held_why          text        check (held_why is null or held_why in ('hold', 'open_request', 'retention', 'switched_off', 'unknown')),
  ended_at          timestamptz,
  ended_by          text,
  end_state         text        check (end_state in ('done', 'incomplete', 'cancelled', 'lapsed')),
  report            jsonb,
  repeated          boolean     not null default false,
  check (num_nulls(closed_at, closed_by, purge_at) in (0, 3)),
  check (num_nulls(started_at, started_by, cutoff) in (0, 3)),
  check (register_no is null or started_at is not null),
  check (num_nulls(ended_at, ended_by, end_state) in (0, 3)),
  check ((held_at is null) = (held_why is null)),
  check (closed_at is null or opens_at is not null),
  check (purge_at is null or purge_at >= closed_at + interval '30 days'),
  check (started_at is null or closed_at is not null),
  check (cutoff is null or cutoff <= started_at),
  check (end_state is null or (end_state in ('done', 'incomplete')) = (started_at is not null)),
  check ((report is not null) = coalesce(end_state in ('done', 'incomplete'), false))
);
comment on column tenancy.erasure.id is 'dataclass:INTERNAL';
comment on column tenancy.erasure.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure.kind is 'dataclass:INTERNAL';
comment on column tenancy.erasure.product is 'dataclass:INTERNAL';
comment on column tenancy.erasure.decision is 'dataclass:INTERNAL';
comment on column tenancy.erasure.targets is 'dataclass:CONFIDENTIAL';
comment on column tenancy.erasure.requested_by is 'dataclass:INTERNAL';
comment on column tenancy.erasure.requested_subject is 'dataclass:INTERNAL';
comment on column tenancy.erasure.requested_via is 'dataclass:INTERNAL';
comment on column tenancy.erasure.requested_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.checkers is 'dataclass:INTERNAL';
comment on column tenancy.erasure.wait_hours is 'dataclass:INTERNAL';
comment on column tenancy.erasure.backup_days is 'dataclass:INTERNAL';
comment on column tenancy.erasure.plan is 'dataclass:INTERNAL';
comment on column tenancy.erasure.opens_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.told_request_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.told_close_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.told_purge_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.closed_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.closed_by is 'dataclass:INTERNAL';
comment on column tenancy.erasure.purge_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.started_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.started_by is 'dataclass:INTERNAL';
comment on column tenancy.erasure.register_no is 'dataclass:INTERNAL';
comment on column tenancy.erasure.cutoff is 'dataclass:INTERNAL';
comment on column tenancy.erasure.held_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.held_why is 'dataclass:INTERNAL';
comment on column tenancy.erasure.ended_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.ended_by is 'dataclass:INTERNAL';
comment on column tenancy.erasure.end_state is 'dataclass:INTERNAL';
comment on column tenancy.erasure.report is 'dataclass:INTERNAL';
comment on column tenancy.erasure.repeated is 'dataclass:INTERNAL';
create index erasure_open_idx on tenancy.erasure (tenant_id, id) where ended_at is null;
create unique index erasure_one_workspace on tenancy.erasure (tenant_id) where kind = 'workspace' and ended_at is null and not repeated;
create index erasure_targets_idx on tenancy.erasure using gin (targets);
alter table tenancy.erasure enable row level security;
alter table tenancy.erasure force row level security;
create policy erasure_tenant on tenancy.erasure for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.erasure from public;
grant select, insert, update on tenancy.erasure to app_rw;
grant select on tenancy.erasure to app_ro;

create table tenancy.erasure_approval (
  erasure_id text        not null references tenancy.erasure (id),
  tenant_id  text        not null references tenancy.tenant (id),
  person_id  text        not null check (length(person_id) between 1 and 255),
  subject    text        check (subject is null or length(subject) between 1 and 255),
  via        text        not null check (via in ('tenant', 'platform')),
  role       text        not null check (length(role) between 1 and 64),
  role_since timestamptz,
  proof_at   timestamptz not null,
  approved_at timestamptz not null default clock_timestamp(),
  primary key (erasure_id, person_id)
);
comment on column tenancy.erasure_approval.erasure_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.person_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.subject is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.via is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.role is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.role_since is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.proof_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure_approval.approved_at is 'dataclass:INTERNAL';
create unique index erasure_approval_subject on tenancy.erasure_approval (erasure_id, subject) where subject is not null;
create index erasure_approval_tenant_idx on tenancy.erasure_approval (tenant_id, erasure_id);
alter table tenancy.erasure_approval enable row level security;
alter table tenancy.erasure_approval force row level security;
create policy erasure_approval_tenant on tenancy.erasure_approval for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.erasure_approval from public;
grant select, insert on tenancy.erasure_approval to app_rw;
grant select on tenancy.erasure_approval to app_ro;

create table tenancy.erasure_step (
  erasure_id text        not null references tenancy.erasure (id),
  tenant_id  text        not null references tenancy.tenant (id),
  place      text        not null check (place ~ '^[a-z][a-z0-9_.:-]{0,127}$'),
  erased     bigint      not null default 0 check (erased >= 0),
  finished   boolean     not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (erasure_id, place)
);
comment on column tenancy.erasure_step.erasure_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_step.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_step.place is 'dataclass:INTERNAL';
comment on column tenancy.erasure_step.erased is 'dataclass:INTERNAL';
comment on column tenancy.erasure_step.finished is 'dataclass:INTERNAL';
comment on column tenancy.erasure_step.updated_at is 'dataclass:INTERNAL';
create index erasure_step_tenant_idx on tenancy.erasure_step (tenant_id, erasure_id);
alter table tenancy.erasure_step enable row level security;
alter table tenancy.erasure_step force row level security;
create policy erasure_step_tenant on tenancy.erasure_step for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.erasure_step from public;
grant select, insert, update on tenancy.erasure_step to app_rw;
grant select on tenancy.erasure_step to app_ro;

-- Which of `p_roles` the caller holds in the scope they act in, as the kernel took them from the
-- sign-in. Never a service or an agent that the user table knows, and never under break-glass.
create function tenancy.erasure_acts_as(p_scope text, p_roles text[]) returns boolean
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select coalesce(current_setting('app.scope', true) = 'platform', false) = (p_scope = 'platform')
       and string_to_array(coalesce(nullif(current_setting('app.roles', true), ''), ''), ',') && p_roles
       and coalesce(current_setting('app.breakglass', true), '') = ''
       and coalesce(current_setting('app.external_grant', true), '') = ''
       and not exists (select 1 from tenancy."user" u
                        where u.id = current_setting('app.actor_id', true) and (u.type <> 'user' or u.status <> 'active'))
  $$;
revoke all on function tenancy.erasure_acts_as(text, text[]) from public;
grant execute on function tenancy.erasure_acts_as(text, text[]) to app_rw;

create function tenancy.erasure_approval_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    e tenancy.erasure%rowtype;
  begin
    select * into e from tenancy.erasure x where x.id = new.erasure_id and x.tenant_id = new.tenant_id for update;
    if not found then
      raise exception 'no such erasure' using errcode = '42501';
    end if;
    if current_setting('app.action', true) = 'tenancy.erasure.repeat' and e.repeated and e.ended_at is null
       and exists (select 1 from jsonb_array_elements(
                     tenancy.erasure_register_entry(e.register_no, e.id, e.tenant_id) #> '{evidence,approved}') a
                    where a ->> 'by' = new.person_id and a ->> 'via' = new.via) then
      return new;
    end if;
    if current_setting('app.action', true) is distinct from 'tenancy.erasure.approve'
       or new.person_id is distinct from current_setting('app.actor_id', true)
       or not tenancy.erasure_acts_as(new.via, case new.via
                when 'platform' then array['PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER']
                else array['ORG_OWNER', 'ORG_ADMIN', 'ORG_CHECKER'] end) then
      raise exception 'an erasure is approved in person, by a checker' using errcode = '42501';
    end if;
    if new.person_id = e.requested_by or new.person_id = e.requested_subject
       or new.subject = e.requested_by or new.subject = e.requested_subject
       or exists (select 1 from tenancy.erasure_approval a where a.erasure_id = new.erasure_id
                   and (a.person_id in (new.person_id, new.subject) or a.subject in (new.person_id, new.subject))) then
      raise exception 'each person of an erasure is another one' using errcode = '42501', detail = 'same_person';
    end if;
    if e.ended_at is not null or e.opens_at is not null
       or e.requested_at <= clock_timestamp() - interval '14 days' then
      raise exception 'the request no longer waits for an approval' using errcode = '42501';
    end if;
    if new.role_since > e.requested_at or not tenancy.erasure_role_held(new.via, new.role, e.requested_at) then
      raise exception 'a checker held the role before the request' using errcode = '42501', detail = 'role_since';
    end if;
    if new.proof_at not between clock_timestamp() - interval '6 minutes' and clock_timestamp() + interval '1 minute' then
      raise exception 'the proof is too old' using errcode = '42501', detail = 'proof';
    end if;
    new.approved_at := clock_timestamp();
    return new;
  end
  $$;
revoke all on function tenancy.erasure_approval_rules() from public;
create trigger erasure_approval_rules before insert on tenancy.erasure_approval
  for each row execute function tenancy.erasure_approval_rules();

create function tenancy.erasure_step_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    if current_setting('app.action', true) is distinct from 'tenancy.erasure.batch'
       or not exists (select 1 from tenancy.erasure e where e.id = new.erasure_id and e.tenant_id = new.tenant_id
                       and e.register_no is not null and e.ended_at is null and e.held_at is null)
       or (tg_op = 'UPDATE' and ((new.erasure_id, new.tenant_id, new.place) is distinct from (old.erasure_id, old.tenant_id, old.place)
                                 or new.erased < old.erased)) then
      raise exception 'progress is written by a run that goes on' using errcode = '42501';
    end if;
    new.updated_at := clock_timestamp();
    return new;
  end
  $$;
revoke all on function tenancy.erasure_step_rules() from public;
create trigger erasure_step_rules before insert or update on tenancy.erasure_step
  for each row execute function tenancy.erasure_step_rules();

-- What is repeated after a restore is what the register holds, to the letter, with the evidence that it
-- was approved by enough others and started after its wait; and only while the restore is marked.
create function tenancy.erasure_repeats(n tenancy.erasure) returns boolean
  language plpgsql volatile security invoker set search_path = pg_catalog
  as $$
  declare
    r jsonb := tenancy.erasure_register_entry(n.register_no, n.id, n.tenant_id);
    v jsonb := r -> 'evidence';
  begin
    return coalesce(r is not null and tenancy.erasure_restoring()
      and tenancy.erasure_acts_as('platform', array['PLT_SECURITY_OFFICER'])
      and n.repeated and n.ended_at is null and n.held_at is null and n.started_at is not null
      and n.kind = r ->> 'kind' and n.product = r ->> 'product' and n.decision = r ->> 'decision'
      and to_jsonb(n.targets) = r -> 'targets' and n.cutoff = (r ->> 'cutoff')::timestamptz
      and n.requested_by = v #>> '{asked,by}' and n.started_by = v #>> '{started,by}'
      and n.opens_at = (v #>> '{closed,opens_at}')::timestamptz
      and n.closed_at = (v #>> '{closed,at}')::timestamptz and n.closed_at >= n.opens_at
      and n.purge_at = (v #>> '{closed,purge_at}')::timestamptz
      and (v #>> '{started,at}')::timestamptz >= n.purge_at
      and n.checkers <= (select count(distinct a ->> 'by') from jsonb_array_elements(v -> 'approved') a
                          where a ->> 'by' <> n.requested_by
                            and a ->> 'by' is distinct from v #>> '{asked,subject}'), false);
  end
  $$;
revoke all on function tenancy.erasure_repeats(tenancy.erasure) from public;
grant execute on function tenancy.erasure_repeats(tenancy.erasure) to app_rw;

create function tenancy.erasure_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    act      text := coalesce(current_setting('app.action', true), '');
    actor    text := nullif(current_setting('app.actor_id', true), '');
    now_     timestamptz := clock_timestamp();
    v_count  integer;
    v_last   timestamptz;
    v_mine   boolean;
    -- What the step may change; everything else stays as it is.
    v_free   text[];
  begin
    if actor is null then
      raise exception 'an erasure is written by somebody' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      if act = 'tenancy.erasure.repeat' and tenancy.erasure_repeats(new) then
        return new;
      end if;
      if act <> 'tenancy.erasure.request' or new.repeated or new.requested_by <> actor
         or num_nulls(new.opens_at, new.told_request_at, new.told_close_at, new.told_purge_at, new.closed_at,
                      new.started_at, new.held_at, new.ended_at, new.report) <> 9
         or not tenancy.erasure_acts_as(new.requested_via, case
                  when new.requested_via = 'tenant' and new.kind = 'workspace' then array['ORG_OWNER']
                  when new.requested_via = 'tenant' then array['ORG_OWNER', 'ORG_ADMIN']
                  when new.kind = 'workspace' then '{}'::text[]
                  else array['PLT_SUPER_ADMIN', 'PLT_DPO'] end) then
        raise exception 'an erasure is asked for in person, by somebody who may' using errcode = '42501';
      end if;
      new.requested_at := now_;
      return new;
    end if;

    -- The register knows better than a restored database: what was purged was not cancelled.
    if old.ended_at is not null and not (act = 'tenancy.erasure.repeat' and old.started_at is null) then
      raise exception 'an erasure that has ended never changes' using errcode = '42501';
    end if;
    select count(*), max(a.approved_at), bool_or(a.person_id = actor and tenancy.erasure_acts_as(a.via,
             case a.via when 'platform' then array['PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER']
                        else array['ORG_OWNER', 'ORG_ADMIN', 'ORG_CHECKER'] end))
      into v_count, v_last, v_mine
      from tenancy.erasure_approval a where a.erasure_id = old.id;
    v_mine := coalesce(v_mine, false);

    case act
    when 'tenancy.erasure.approve' then
      v_free := array['opens_at'];
      if old.opens_at is not null or v_count < old.checkers
         or new.opens_at < v_last + make_interval(hours => old.wait_hours) or new.opens_at is null then
        raise exception 'the wait begins when every checker has approved' using errcode = '42501';
      end if;
    when 'tenancy.erasure.tell' then
      v_free := array['told_request_at', 'told_close_at', 'told_purge_at'];
      if (old.told_request_at is not null and new.told_request_at is distinct from old.told_request_at)
         or (old.told_close_at is not null and new.told_close_at is distinct from old.told_close_at)
         or (old.told_purge_at is not null and new.told_purge_at is distinct from old.told_purge_at)
         or new.told_request_at is null
         or (old.told_close_at is null and new.told_close_at is not null and old.opens_at is null)
         or (old.told_purge_at is null and new.told_purge_at is not null and old.purge_at is null) then
        raise exception 'a message is noted once, when it was sent' using errcode = '42501';
      end if;
      if old.told_request_at is null then new.told_request_at := now_; end if;
      if old.told_close_at is null and new.told_close_at is not null then new.told_close_at := now_; end if;
      if old.told_purge_at is null and new.told_purge_at is not null then new.told_purge_at := now_; end if;
    when 'tenancy.erasure.close' then
      v_free := array['closed_at', 'closed_by', 'purge_at'];
      if old.closed_at is not null or not v_mine or new.closed_by is distinct from actor
         or v_count < old.checkers or old.opens_at is null
         or now_ < old.opens_at or now_ >= old.opens_at + interval '14 days'
         or old.told_request_at is null or old.told_close_at is null or old.told_close_at > now_ - interval '48 hours' then
        raise exception 'a checker closes the data after the wait and its message' using errcode = '42501';
      end if;
      new.closed_at := now_;
      new.purge_at := greatest(new.purge_at, now_ + interval '30 days');
    when 'tenancy.erasure.start' then
      v_free := array['started_at', 'started_by', 'cutoff'];
      if old.started_at is not null or not v_mine or new.started_by is distinct from actor
         or v_count < old.checkers or old.closed_at is null
         or now_ < old.purge_at or now_ >= old.purge_at + interval '14 days'
         or old.told_purge_at is null or old.told_purge_at > now_ - interval '48 hours'
         or tenancy.erasure_restoring() then
        raise exception 'a checker starts the purge after the 30 days and its message' using errcode = '42501';
      end if;
      new.started_at := now_;
      -- In whole milliseconds, as the register holds it.
      new.cutoff := date_trunc('milliseconds', now_);
    when 'tenancy.erasure.register' then
      v_free := array['register_no'];
      if old.started_at is null or old.register_no is not null
         or not coalesce((select r ->> 'kind' = old.kind and r ->> 'product' = old.product
                             and r -> 'targets' = to_jsonb(old.targets) and (r ->> 'cutoff')::timestamptz = old.cutoff
                            from tenancy.erasure_register_entry(new.register_no, old.id, old.tenant_id) r), false) then
        raise exception 'a purge that was started gets the number of its entry in the register' using errcode = '42501';
      end if;
    when 'tenancy.erasure.repeat' then
      -- The database was restored to a day before the purge, which the register holds.
      v_free := array['opens_at', 'told_request_at', 'told_close_at', 'told_purge_at', 'closed_at', 'closed_by',
                      'purge_at', 'started_at', 'started_by', 'register_no', 'cutoff', 'repeated',
                      'ended_at', 'ended_by', 'end_state'];
      if old.started_at is not null or not tenancy.erasure_repeats(new) then
        raise exception 'only what the register holds is repeated' using errcode = '42501';
      end if;
    when 'tenancy.erasure.batch' then
      v_free := array['held_at', 'held_why'];
      if old.started_at is null then
        raise exception 'only a purge that was started goes on' using errcode = '42501';
      end if;
    when 'tenancy.erasure.end' then
      v_free := array['ended_at', 'ended_by', 'end_state', 'report'];
      if old.register_no is null or old.held_at is not null
         or coalesce(new.end_state, '') not in ('done', 'incomplete')
         or new.report #>> '{report,erasure_id}' is distinct from old.id
         or new.report #>> '{report,state}' is distinct from new.end_state
         or exists (select 1 from jsonb_array_elements(old.plan) p
                     where p ->> 'does' = 'erase' and not exists
                           (select 1 from tenancy.erasure_step s
                             where s.erasure_id = old.id and s.place = p ->> 'place' and s.finished))
         or (new.end_state = 'done' and exists
              (select 1 from jsonb_array_elements(new.report #> '{report,places}') p
                where not (p ->> 'does' = 'stay' or (p ->> 'does' = 'erase' and p ->> 'left' is not distinct from '0')))) then
        raise exception 'a purge ends when every place was gone through, as done only when nothing is left'
          using errcode = '42501';
      end if;
      new.ended_at := now_;
    when 'tenancy.erasure.cancel' then
      v_free := array['ended_at', 'ended_by', 'end_state'];
      if old.started_at is not null or new.end_state is distinct from 'cancelled' or new.ended_by is distinct from actor
         or not (actor in (old.requested_by, old.requested_subject)
                 or tenancy.erasure_acts_as('tenant', array['ORG_OWNER'])
                 or tenancy.erasure_acts_as('platform', array['PLT_SECURITY_OFFICER'])) then
        raise exception 'who asked, an owner or a security officer cancels before the purge' using errcode = '42501';
      end if;
      new.ended_at := now_;
    when 'tenancy.erasure.lapse' then
      v_free := array['ended_at', 'ended_by', 'end_state'];
      if old.started_at is not null or new.end_state is distinct from 'lapsed'
         or now_ < interval '14 days' + coalesce(old.purge_at, old.opens_at, old.requested_at) then
        raise exception 'an approval lapses 14 days after it could first be used' using errcode = '42501';
      end if;
      new.ended_at := now_;
    else
      raise exception 'no step of an erasure' using errcode = '42501';
    end case;
    if to_jsonb(new) - v_free is distinct from to_jsonb(old) - v_free then
      raise exception 'a step of an erasure changes nothing else' using errcode = '42501';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.erasure_rules() from public;
create trigger erasure_rules before insert or update on tenancy.erasure
  for each row execute function tenancy.erasure_rules();
