-- @infrabyx/tenancy 0068: a workspace that has left is erased by the product's own staff (PR-UDF-180;
-- R1-D-822). Off until a product gives `Erasures` the option `leftWorkspace`, the platform setting names
-- the decision for it, and a migration of the product names the roles. Expand-only.
--   * One person of the staff asks and two others approve, each with the hardware passkey.
--   * Only with the client's written yes: the key, the hash and the day of the stored file.
--   * The seven days, the messages, the 30 days, what stops an erasure and who may cancel it are those of
--     tenancy/0052 to 0065: nothing there is made smaller.
--   * No step while a legal hold of the workspace is open in tenancy.legal_hold, and a yes that somebody
--     else ended by a cancellation does not work again.
--   * The platform's staff can place a hold in a workspace, because its own people may be gone.
-- What PostgreSQL cannot check: what the file says, that the exit is complete, and an open request of a
-- person (another module keeps those). The product answers that at every step.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.erasure_left_role (
  role     text primary key check (role ~ '^[A-Z]{2,4}_[A-Z][A-Z0-9_]*$' and length(role) <= 64
                                   and role !~ '^(ORG|PLT|OPS|SVC|AGT)_'),
  asks     boolean not null,
  approves boolean not null,
  why      text not null check (length(why) between 10 and 300),
  check (asks or approves)
);
comment on table tenancy.erasure_left_role is 'No personal data: names of roles, and reasons.';
comment on column tenancy.erasure_left_role.role is 'dataclass:INTERNAL';
comment on column tenancy.erasure_left_role.asks is 'dataclass:INTERNAL';
comment on column tenancy.erasure_left_role.approves is 'dataclass:INTERNAL';
comment on column tenancy.erasure_left_role.why is 'dataclass:INTERNAL';
revoke all on tenancy.erasure_left_role from public;
grant select on tenancy.erasure_left_role to app_rw, app_ro;
select tenancy.erasure_covers('shared', array['tenancy.erasure_left_role'], 'the roles that a product named, for all workspaces');

-- For a product's migration: a role of its staff, held in the platform's own workspace. With neither
-- right the name goes, and open requests need other people.
create function tenancy.erasure_names_left_role(p_role text, p_asks boolean, p_approves boolean, p_why text) returns void
  language plpgsql volatile security invoker set search_path = pg_catalog
  as $$
  begin
    if not coalesce(p_asks, false) and not coalesce(p_approves, false) then
      delete from tenancy.erasure_left_role where role = p_role;
      if not found then
        raise exception 'no role % is named', p_role using errcode = 'P0002';
      end if;
      return;
    end if;
    insert into tenancy.erasure_left_role as r (role, asks, approves, why)
      values (p_role, coalesce(p_asks, false), coalesce(p_approves, false), p_why)
      on conflict (role) do update set asks = excluded.asks, approves = excluded.approves, why = excluded.why;
  end
  $$;
revoke all on function tenancy.erasure_names_left_role(text, boolean, boolean, text) from public;

alter table tenancy.erasure
  add column left_key    text check (length(left_key) <= 1024 and left_key ~ '^[^[:space:]@[:cntrl:]]+$'),
  add column left_sha256 text check (left_sha256 ~ '^[0-9a-f]{64}$'),
  add column left_on     date,
  -- The staff could never ask for a workspace before, so no row of today is one.
  add constraint erasure_left check (num_nulls(left_key, left_sha256, left_on)
    = case when kind = 'workspace' and requested_via = 'platform' then 0 else 3 end),
  drop constraint erasure_held_why_check,
  add constraint erasure_held_why_check
    check (held_why is null or held_why in ('hold', 'open_request', 'retention', 'exit', 'switched_off', 'unknown'));
comment on column tenancy.erasure.left_key is 'dataclass:CONFIDENTIAL';
comment on column tenancy.erasure.left_sha256 is 'dataclass:INTERNAL';
comment on column tenancy.erasure.left_on is 'dataclass:INTERNAL';

-- The two lists of tenancy/0056. For a workspace, the staff's list has the named roles too; the rule
-- below keeps them out of every erasure that the workspace itself asked for.
create or replace function tenancy.erasure_askers(p_kind text, p_via text) returns text[]
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select case
      when p_via = 'platform' then case p_kind
        when 'workspace' then array(select r.role from tenancy.erasure_left_role r where r.asks order by 1)
        else array['PLT_SUPER_ADMIN', 'PLT_DPO'] end
      when p_kind = 'workspace' then array['ORG_OWNER']
      else array['ORG_OWNER', 'ORG_ADMIN']
           || case p_kind when 'account' then array(select r.role from tenancy.erasure_role r where r.asks order by 1)
                          else '{}'::text[] end end
  $$;
create or replace function tenancy.erasure_approvers(p_kind text, p_via text) returns text[]
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select case p_via
      when 'platform' then array['PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER']
           || case p_kind when 'workspace' then array(select r.role from tenancy.erasure_left_role r where r.approves order by 1)
                          else '{}'::text[] end
      else array['ORG_OWNER', 'ORG_ADMIN', 'ORG_CHECKER']
           || case p_kind when 'account' then array(select r.role from tenancy.erasure_role r where r.approves order by 1)
                          else '{}'::text[] end end
  $$;

-- Any open hold counts, whatever it is about: nothing of the workspace would be left.
create function tenancy.erasure_left_unheld(p_tenant text) returns void
  language plpgsql stable security invoker set search_path = pg_catalog
  as $$
  begin
    if exists (select 1 from tenancy.legal_hold h where h.tenant_id = p_tenant and h.lifted_at is null) then
      raise exception 'a legal hold of this workspace is open' using errcode = '42501', detail = 'hold';
    end if;
  end
  $$;
revoke all on function tenancy.erasure_left_unheld(text) from public;
grant execute on function tenancy.erasure_left_unheld(text) to app_rw;

create function tenancy.erasure_left_request() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    -- A repetition after a restore is what the register holds.
    if new.left_key is null or current_setting('app.action', true) = 'tenancy.erasure.repeat' then
      return new;
    end if;
    if new.left_on > (clock_timestamp() at time zone 'Asia/Kolkata')::date then
      raise exception 'the client''s written yes is of a day that has come' using errcode = '42501';
    end if;
    if new.left_on < (select (t.created_at at time zone 'Asia/Kolkata')::date from tenancy.tenant t where t.id = new.tenant_id) then
      raise exception 'the client''s written yes is older than the workspace' using errcode = '42501';
    end if;
    if exists (select 1 from tenancy.erasure e
                where e.tenant_id = new.tenant_id and e.left_sha256 = new.left_sha256 and e.end_state = 'cancelled'
                  and e.ended_by not in (e.requested_by, coalesce(e.requested_subject, e.requested_by))) then
      raise exception 'an erasure with this written yes was cancelled; a new yes is needed' using errcode = '42501', detail = 'yes_used';
    end if;
    perform tenancy.erasure_left_unheld(new.tenant_id);
    return new;
  end
  $$;
revoke all on function tenancy.erasure_left_request() from public;
create trigger erasure_left_request before insert on tenancy.erasure
  for each row execute function tenancy.erasure_left_request();

create function tenancy.erasure_left_approval() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    v_left boolean;
  begin
    select e.left_key is not null into v_left from tenancy.erasure e
      where e.id = new.erasure_id and e.tenant_id = new.tenant_id;
    if v_left and new.via <> 'platform' then
      raise exception 'people of the product''s staff ask and approve because the workspace has left'
        using errcode = '42501', detail = 'staff_only';
    end if;
    if v_left is not true and new.via = 'platform' and new.role not in ('PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER') then
      raise exception 'this role approves only for a workspace that has left' using errcode = '42501', detail = 'role';
    end if;
    if v_left and current_setting('app.action', true) is distinct from 'tenancy.erasure.repeat' then
      perform tenancy.erasure_left_unheld(new.tenant_id);
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.erasure_left_approval() from public;
create trigger erasure_left_approval before insert on tenancy.erasure_approval
  for each row execute function tenancy.erasure_left_approval();

create function tenancy.erasure_left_step() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    if old.kind <> 'workspace' or current_setting('app.action', true) = 'tenancy.erasure.repeat'
       or (new.opens_at, new.closed_at, new.started_at) is not distinct from (old.opens_at, old.closed_at, old.started_at) then
      return new;
    end if;
    if old.left_key is not null then
      perform tenancy.erasure_left_unheld(old.tenant_id);
    elsif (new.closed_at, new.started_at) is distinct from (old.closed_at, old.started_at)
          and current_setting('app.scope', true) = 'platform'
          and not tenancy.erasure_acts_as('platform', array['PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER']) then
      raise exception 'this role acts only for a workspace that has left' using errcode = '42501', detail = 'role';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.erasure_left_step() from public;
create trigger erasure_left_step before update on tenancy.erasure
  for each row execute function tenancy.erasure_left_step();

create function tenancy.erasure_left_batch() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    if exists (select 1 from tenancy.erasure e where e.id = new.erasure_id and e.tenant_id = new.tenant_id and e.left_key is not null) then
      perform tenancy.erasure_left_unheld(new.tenant_id);
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.erasure_left_batch() from public;
create trigger erasure_left_batch before insert or update on tenancy.erasure_step
  for each row execute function tenancy.erasure_left_batch();

-- The lock of a workspace's erasures, for the platform's staff: what reopens an exit, or takes a yes
-- back, is kept in the platform's own workspace and waits for a batch of the client's.
create function tenancy.erasure_lock_of(p_tenant text) returns void
  language plpgsql volatile security invoker set search_path = pg_catalog
  as $$
  begin
    if p_tenant is null or (p_tenant is distinct from current_setting('app.tenant_id', true)
                            and current_setting('app.scope', true) is distinct from 'platform') then
      raise exception 'only the platform takes the lock of another workspace' using errcode = '42501';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('tenancy.erasure:' || p_tenant, 0));
  end
  $$;
revoke all on function tenancy.erasure_lock_of(text) from public;
grant execute on function tenancy.erasure_lock_of(text) to app_rw;

-- A hold that the platform's staff placed. Nobody lifts it yet: who may is a decision of its own (#429).
alter table tenancy.legal_hold
  add column placed_via text not null default 'tenant' check (placed_via in ('tenant', 'platform'));
comment on column tenancy.legal_hold.placed_via is 'dataclass:INTERNAL';
create function tenancy.legal_hold_staff() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    if tg_op = 'INSERT' then
      if (new.placed_via = 'platform') is distinct from (coalesce(current_setting('app.scope', true), '') = 'platform')
         or (new.placed_via = 'platform' and not tenancy.erasure_acts_as('platform', array['PLT_SECURITY_OFFICER', 'PLT_DPO'])) then
        raise exception 'a hold from outside the workspace is placed by a security officer or the data protection officer'
          using errcode = '42501', detail = 'role';
      end if;
    elsif old.placed_via = 'platform' and (new.lift_asked_at, new.lifted_at) is distinct from (old.lift_asked_at, old.lifted_at) then
      raise exception 'nobody lifts a hold that the platform''s staff placed' using errcode = '42501', detail = 'placed_by_staff';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.legal_hold_staff() from public;
create trigger legal_hold_staff before insert or update on tenancy.legal_hold
  for each row execute function tenancy.legal_hold_staff();

-- The function of tenancy/0065 with one line more: a repetition has the written yes that the register holds.
create or replace function tenancy.erasure_repeats(n tenancy.erasure) returns boolean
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
      and (v #>> '{started,at}')::timestamptz >= greatest(n.purge_at, n.renewed_at)
      and n.stays_closed = coalesce((v ->> 'stays_closed')::boolean, false)
      and n.period_over = coalesce((v ->> 'period_over')::boolean, false)
      and (n.left_key, n.left_sha256, n.left_on) is not distinct from
          (v #>> '{left,key}', v #>> '{left,sha256}', (v #>> '{left,on}')::date)
      and n.round = coalesce((v ->> 'round')::integer, 1)
      and n.round_at is not distinct from (v ->> 'round_at')::timestamptz
      and n.renewed_at is not distinct from (v ->> 'renewed_at')::timestamptz
      and (n.round = 1 or n.renewed_at is not null)
      and n.checkers + (n.round > 1)::integer <= (select count(distinct a ->> 'by') from jsonb_array_elements(v -> 'approved') a
                          where n.round > 1 or (a ->> 'by' <> n.requested_by
                            and a ->> 'by' is distinct from v #>> '{asked,subject}')), false);
  end
  $$;
