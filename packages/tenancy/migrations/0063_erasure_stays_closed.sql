-- @infrabyx/tenancy 0063: an account that stays closed for a long time (PR-UDF-172; R1-D-774). Off until a
-- product gives `Erasures` the option `staysClosed`; every erasure asked for without it goes on as before,
-- and no erasure is turned on by this. Expand-only.
--   * The first day of the purge is the product's, 30 days to eight years after the closing. It moves to
--     a later day only, never to an earlier one.
--   * Nothing but a cancellation by two people opens such an account again: it never lapses once closed.
--   * An approval still lasts as long as before. When it has grown old a new round begins: one person more
--     than before approves, each with a fresh proof and a role held before the round, and then the wait.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.erasure
  add column stays_closed   boolean not null default false,
  add column round          integer not null default 1 check (round >= 1),
  add column round_at       timestamptz,
  add column renewed_at     timestamptz,
  add column cancel_at      timestamptz,
  add column cancel_by      text check (length(cancel_by) between 1 and 255),
  add column cancel_subject text check (length(cancel_subject) between 1 and 255),
  add constraint erasure_stays_closed check (not stays_closed or kind = 'account'),
  add constraint erasure_round check ((round = 1) = (round_at is null) and (round = 1 or stays_closed)
                                      and (renewed_at is null or round_at is not null)),
  add constraint erasure_cancel check ((cancel_at is null) = (cancel_by is null)
                                       and (cancel_subject is null or cancel_at is not null)
                                       and (cancel_at is null or stays_closed));
comment on column tenancy.erasure.stays_closed is 'dataclass:INTERNAL';
comment on column tenancy.erasure.round is 'dataclass:INTERNAL';
comment on column tenancy.erasure.round_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.renewed_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.cancel_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure.cancel_by is 'dataclass:INTERNAL';
comment on column tenancy.erasure.cancel_subject is 'dataclass:INTERNAL';

-- The approvals of the later rounds; those of the first stay in `tenancy.erasure_approval`.
create table tenancy.erasure_round_approval (
  erasure_id  text        not null references tenancy.erasure (id),
  round       integer     not null check (round >= 2),
  tenant_id   text        not null references tenancy.tenant (id),
  person_id   text        not null check (length(person_id) between 1 and 255),
  subject     text        check (length(subject) between 1 and 255),
  via         text        not null check (via in ('tenant', 'platform')),
  role        text        not null check (length(role) between 1 and 64),
  role_since  timestamptz,
  proof_at    timestamptz not null,
  approved_at timestamptz not null default clock_timestamp(),
  primary key (erasure_id, round, person_id)
);
comment on column tenancy.erasure_round_approval.erasure_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.round is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.person_id is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.subject is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.via is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.role is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.role_since is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.proof_at is 'dataclass:INTERNAL';
comment on column tenancy.erasure_round_approval.approved_at is 'dataclass:INTERNAL';
create unique index erasure_round_approval_subject on tenancy.erasure_round_approval (erasure_id, round, subject)
  where subject is not null;
create index erasure_round_approval_tenant_idx on tenancy.erasure_round_approval (tenant_id, erasure_id);
alter table tenancy.erasure_round_approval enable row level security;
alter table tenancy.erasure_round_approval force row level security;
create policy erasure_round_approval_tenant on tenancy.erasure_round_approval for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.erasure_round_approval from public;
grant select, insert on tenancy.erasure_round_approval to app_rw;
grant select on tenancy.erasure_round_approval to app_ro;
select tenancy.erasure_covers('stay', array['tenancy.erasure_round_approval'],
  'the evidence of the erasure itself: ids, times and counts');

-- The functions of tenancy/0052 and 0056 with the rounds, the later day and the two people; for an
-- erasure without `stays_closed` nothing is changed. The second one is that of the later rounds.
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
      and n.round = coalesce((v ->> 'round')::integer, 1)
      and n.round_at is not distinct from (v ->> 'round_at')::timestamptz
      and n.renewed_at is not distinct from (v ->> 'renewed_at')::timestamptz
      and (n.round = 1 or n.renewed_at is not null)
      and n.checkers + (n.round > 1)::integer <= (select count(distinct a ->> 'by') from jsonb_array_elements(v -> 'approved') a
                          where n.round > 1 or (a ->> 'by' <> n.requested_by
                            and a ->> 'by' is distinct from v #>> '{asked,subject}')), false);
  end
  $$;

create function tenancy.erasure_round_approval_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    e tenancy.erasure%rowtype;
  begin
    select * into e from tenancy.erasure x where x.id = new.erasure_id and x.tenant_id = new.tenant_id for update;
    if not found then
      raise exception 'no such erasure' using errcode = '42501';
    end if;
    if new.round is distinct from e.round then
      raise exception 'an approval belongs to the round that is open' using errcode = '42501';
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
    -- One more person approves than in the first round, and who asked may be one of them.
    if exists (select 1 from tenancy.erasure_round_approval a where a.erasure_id = new.erasure_id and a.round = e.round
                   and (a.person_id in (new.person_id, new.subject) or a.subject in (new.person_id, new.subject))) then
      raise exception 'each person of an erasure is another one' using errcode = '42501', detail = 'same_person';
    end if;
    if e.ended_at is not null or e.started_at is not null
       or e.renewed_at is not null or e.round_at <= clock_timestamp() - interval '14 days' then
      raise exception 'the request no longer waits for an approval' using errcode = '42501';
    end if;
    if new.role_since > e.round_at
       or not tenancy.erasure_role_held(new.via, new.role, e.round_at) then
      raise exception 'a checker held the role before the request' using errcode = '42501', detail = 'role_since';
    end if;
    if new.proof_at not between clock_timestamp() - interval '6 minutes' and clock_timestamp() + interval '1 minute' then
      raise exception 'the proof is too old' using errcode = '42501', detail = 'proof';
    end if;
    new.approved_at := clock_timestamp();
    return new;
  end
  $$;
revoke all on function tenancy.erasure_round_approval_rules() from public;
create trigger erasure_round_approval_rules before insert on tenancy.erasure_round_approval
  for each row execute function tenancy.erasure_round_approval_rules();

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
    v_until  timestamptz;
    v_helps  boolean;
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
         or new.round <> 1 or num_nulls(new.round_at, new.renewed_at, new.cancel_at) <> 3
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
      from (select f.person_id, f.via, f.approved_at from tenancy.erasure_approval f
             where f.erasure_id = old.id and old.round = 1
            union all
            select l.person_id, l.via, l.approved_at from tenancy.erasure_round_approval l
             where l.erasure_id = old.id and l.round = old.round) a;
    v_mine := coalesce(v_mine, false);
    v_helps := tenancy.erasure_acts_as('tenant', tenancy.erasure_approvers(old.kind, 'tenant'))
               or tenancy.erasure_acts_as('platform', tenancy.erasure_approvers(old.kind, 'platform'));
    -- Until when what was approved may start the purge.
    v_until := case when not old.stays_closed then old.purge_at + interval '14 days'
                    when old.round = 1 then old.closed_at + interval '44 days'
                    else coalesce(old.renewed_at, old.round_at) + interval '14 days' end;

    case act
    when 'tenancy.erasure.approve' then
      v_free := case old.round when 1 then array['opens_at'] else array['renewed_at'] end;
      if old.round > 1 then
        if old.renewed_at is not null or v_count < old.checkers + 1 or new.renewed_at is null
           or new.renewed_at < v_last + make_interval(hours => old.wait_hours) then
          raise exception 'the wait begins when every checker has approved' using errcode = '42501';
        end if;
      elsif old.opens_at is not null or v_count < old.checkers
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
      if new.purge_at > now_ + interval '2923 days' then
        raise exception 'the first day of a purge is at most eight years away' using errcode = '42501';
      end if;
    when 'tenancy.erasure.start' then
      v_free := array['started_at', 'started_by', 'cutoff'];
      if old.started_at is not null or not v_mine or new.started_by is distinct from actor
         or v_count < old.checkers + (old.round > 1)::integer or old.closed_at is null
         or now_ < old.purge_at or now_ >= v_until
         or (old.round > 1 and (old.renewed_at is null or now_ < old.renewed_at))
         or old.cancel_at > now_ - interval '14 days'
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
                      'ended_at', 'ended_by', 'end_state', 'stays_closed', 'round', 'round_at', 'renewed_at',
                      'backup_days', 'decision', 'plan'];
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
         or not (actor in (old.requested_by, coalesce(old.requested_subject, old.requested_by))
                 or tenancy.erasure_acts_as('tenant', array['ORG_OWNER'])
                 or tenancy.erasure_acts_as('platform', array['PLT_SECURITY_OFFICER'])
                 or (old.stays_closed and old.closed_at is not null and v_helps)) then
        raise exception 'who asked, an owner or a security officer cancels before the purge' using errcode = '42501';
      end if;
      if old.stays_closed and old.closed_at is not null
         and not coalesce(old.cancel_at > now_ - interval '14 days' and actor not in (old.cancel_by, coalesce(old.cancel_subject, old.cancel_by)), false) then
        raise exception 'two people open an account again that stays closed' using errcode = '42501', detail = 'same_person';
      end if;
      new.ended_at := now_;
    when 'tenancy.erasure.cancel.ask' then
      v_free := array['cancel_at', 'cancel_by', 'cancel_subject'];
      if not old.stays_closed or old.closed_at is null or old.started_at is not null
         or new.cancel_by is distinct from actor or old.cancel_at > now_ - interval '14 days'
         or not (actor in (old.requested_by, coalesce(old.requested_subject, old.requested_by))
                 or tenancy.erasure_acts_as('tenant', array['ORG_OWNER'])
                 or tenancy.erasure_acts_as('platform', array['PLT_SECURITY_OFFICER'])) then
        raise exception 'who asked, an owner or a security officer asks for the account to be opened again' using errcode = '42501';
      end if;
      new.cancel_at := now_;
    when 'tenancy.erasure.move' then
      -- Later, never earlier; and the people concerned are told again.
      v_free := array['purge_at', 'told_purge_at'];
      if not old.stays_closed or old.closed_at is null or old.started_at is not null
         or not coalesce(new.purge_at > old.purge_at, false) or new.told_purge_at is not null
         or new.purge_at > greatest(old.closed_at + interval '2923 days', old.purge_at + interval '8 days', now_ + interval '8 days') then
        raise exception 'the first day of a purge moves to a later one' using errcode = '42501';
      end if;
    when 'tenancy.erasure.again' then
      -- The approval has grown old: others approve anew, and the account stays closed.
      v_free := array['round', 'round_at', 'renewed_at', 'told_purge_at', 'decision', 'backup_days', 'plan'];
      if not old.stays_closed or old.closed_at is null or old.started_at is not null
         or new.round <> old.round + 1 or new.renewed_at is not null or new.told_purge_at is not null
         or now_ < v_until or now_ < old.purge_at - interval '7 days' then
        raise exception 'only an approval that has grown old is asked for again' using errcode = '42501';
      end if;
      new.round_at := now_;
    when 'tenancy.erasure.lapse' then
      v_free := array['ended_at', 'ended_by', 'end_state'];
      if old.started_at is not null or new.end_state is distinct from 'lapsed'
         or (old.stays_closed and old.closed_at is not null)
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
