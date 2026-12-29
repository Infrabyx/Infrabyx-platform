-- A product's own roles for the erasure of one account (PR-UDF-170; R1-D-711). A product names them in
-- a migration of its own; the app can only read them. Everybody else's rules stay: the owner, the
-- administrator and the checker of the workspace, two people, a role held before the request, a fresh
-- proof, the waits and the switches. It turns no erasure on. Lists of accounts, files and workspaces
-- know no such role.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table tenancy.erasure_role (
  role     text primary key check (role ~ '^[A-Z]{2,4}_[A-Z][A-Z0-9_]*$' and length(role) <= 64
                                   and role !~ '^(ORG|PLT|OPS|SVC|AGT)_'),
  asks     boolean not null,
  approves boolean not null,
  why      text not null check (length(why) between 10 and 300),
  check (asks or approves)
);
comment on table tenancy.erasure_role is 'No personal data: names of roles, and reasons.';
comment on column tenancy.erasure_role.role is 'dataclass:INTERNAL';
comment on column tenancy.erasure_role.asks is 'dataclass:INTERNAL';
comment on column tenancy.erasure_role.approves is 'dataclass:INTERNAL';
comment on column tenancy.erasure_role.why is 'dataclass:INTERNAL';
revoke all on tenancy.erasure_role from public;
grant select on tenancy.erasure_role to app_rw, app_ro;
select tenancy.erasure_covers('shared', array['tenancy.erasure_role'], 'the roles that a product named, for all workspaces');

-- For a product's migration. With neither right the name goes, and open requests need other people.
create function tenancy.erasure_names_role(p_role text, p_asks boolean, p_approves boolean, p_why text) returns void
  language plpgsql volatile security invoker set search_path = pg_catalog
  as $$
  begin
    if not coalesce(p_asks, false) and not coalesce(p_approves, false) then
      delete from tenancy.erasure_role where role = p_role;
      if not found then
        raise exception 'no role % is named', p_role using errcode = 'P0002';
      end if;
      return;
    end if;
    insert into tenancy.erasure_role as r (role, asks, approves, why)
      values (p_role, coalesce(p_asks, false), coalesce(p_approves, false), p_why)
      on conflict (role) do update set asks = excluded.asks, approves = excluded.approves, why = excluded.why;
  end
  $$;
revoke all on function tenancy.erasure_names_role(text, boolean, boolean, text) from public;

create function tenancy.erasure_askers(p_kind text, p_via text) returns text[]
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select case
      when p_via = 'platform' then case p_kind when 'workspace' then '{}'::text[] else array['PLT_SUPER_ADMIN', 'PLT_DPO'] end
      when p_kind = 'workspace' then array['ORG_OWNER']
      else array['ORG_OWNER', 'ORG_ADMIN']
           || case p_kind when 'account' then array(select r.role from tenancy.erasure_role r where r.asks order by 1)
                          else '{}'::text[] end end
  $$;
create function tenancy.erasure_approvers(p_kind text, p_via text) returns text[]
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select case p_via
      when 'platform' then array['PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER']
      else array['ORG_OWNER', 'ORG_ADMIN', 'ORG_CHECKER']
           || case p_kind when 'account' then array(select r.role from tenancy.erasure_role r where r.approves order by 1)
                          else '{}'::text[] end end
  $$;
revoke all on function tenancy.erasure_askers(text, text), tenancy.erasure_approvers(text, text) from public;
grant execute on function tenancy.erasure_askers(text, text), tenancy.erasure_approvers(text, text) to app_rw, app_ro;

-- The two triggers of tenancy/0052 with these lists in place of their own; nothing else is changed. An
-- approval also names a role that may approve.
create or replace function tenancy.erasure_approval_rules() returns trigger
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
       or not tenancy.erasure_acts_as(new.via, tenancy.erasure_approvers(e.kind, new.via))
       or not new.role = any (tenancy.erasure_approvers(e.kind, new.via)) then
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

create or replace function tenancy.erasure_rules() returns trigger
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
         or not tenancy.erasure_acts_as(new.requested_via, tenancy.erasure_askers(new.kind, new.requested_via)) then
        raise exception 'an erasure is asked for in person, by somebody who may' using errcode = '42501';
      end if;
      new.requested_at := now_;
      return new;
    end if;

    -- The register knows better than a restored database: what was purged was not cancelled.
    if old.ended_at is not null and not (act = 'tenancy.erasure.repeat' and old.started_at is null) then
      raise exception 'an erasure that has ended never changes' using errcode = '42501';
    end if;
    select count(*), max(a.approved_at), bool_or(a.person_id = actor and tenancy.erasure_acts_as(a.via, tenancy.erasure_approvers(old.kind, a.via)))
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
