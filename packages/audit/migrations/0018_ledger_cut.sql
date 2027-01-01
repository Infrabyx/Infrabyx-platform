-- @infrabyx/audit 0018: the end of the ledger's oldest part (Udofin PR-UDF-178; IPB-02-51, IPB-02-52 in
-- the words of Standard 1.3; R1-D-812, R1-D-826). Off: nothing goes until the platform setting
-- `trust.cleanup.decisions` and the product's code name one decision, and two people decided each cut.
-- Expand-only.
--   ledger_cut            one row for each cut, for good: up to which signed anchor, where every lane begins
--                         afterwards, how many lines, who asked and who approved. Signed when it begins.
--   svc_ledger_cutter     the only role that deletes lines. It cannot sign in, and no other role holds it.
--   ledger_cut_rows       its only way to delete: lines at or before that anchor, in a cut that has begun,
--                         while no legal hold is open (`ledger_held`). It counts what went.
--   ledger_held           whether a legal hold is open in the workspace: `tenancy.legal_hold`, and those that
--                         the packages consent and trust keep, where they are installed. Each of them answers
--                         with its own `ledger_held` (consent/0011, trust/0006); without it nothing goes.
-- PostgreSQL holds these whatever the code does: no line that is younger than eight years, the platform's
-- own legal holds, two people who each left a line in the ledger, the 72 hours, and that the anchor's heads
-- are the last lines there are. The lines and the row about the cut are compared by `AuditService.verify`.
-- Not part of it: the edit log that the law asks for (audit.capture) and audit.security_event.
set lock_timeout = '5s';
set statement_timeout = '60s';

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'svc_ledger_cutter') then
    create role svc_ledger_cutter nologin nosuperuser nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end
$$;
grant usage on schema audit, tenancy to svc_ledger_cutter;
grant execute on function tenancy.erasure_lock() to svc_ledger_cutter;
grant select (tenant_id, lifted_at) on tenancy.legal_hold to svc_ledger_cutter;

create table audit.ledger_cut (
  id                 text        primary key check (id ~ '^lct_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text        not null check (tenant_id ~ '^[A-Za-z0-9_]{1,64}$'),
  decision           text        not null check (length(decision) between 1 and 80),
  -- Eight years are the least. A product whose law asks for longer sets the longer time.
  keep_years         integer     not null check (keep_years between 8 and 100),
  through_day        date        not null,
  anchor_id          text        not null references audit.anchor (id),
  anchor_seq         bigint      not null check (anchor_seq > 0),
  anchor_hash        text        not null check (anchor_hash ~ '^[0-9a-f]{64}$'),
  -- The signed file of the anchor, so that the check does not depend on the bucket.
  anchor_file        jsonb       not null,
  -- The last line that goes, for every lane: number and hash. The chain begins there afterwards.
  lanes              jsonb       not null check (jsonb_typeof(lanes) = 'array' and jsonb_array_length(lanes) > 0),
  entries            bigint      not null check (entries > 0),
  -- How many of them are gone. Only the function that deletes counts.
  gone               bigint      not null default 0,
  last_at            timestamptz not null,
  requested_by       text        not null,
  requested_subject  text,
  requested_at       timestamptz not null default now(),
  approved_by        text,
  approved_subject   text,
  approved_at        timestamptz,
  cancelled_by       text,
  cancelled_at       timestamptz,
  begun_at           timestamptz,
  signature          jsonb,
  done_at            timestamptz,
  -- Who stopped a cut that had begun: the lines that are left stay.
  stopped_by         text,
  check ((approved_by is null) = (approved_at is null)),
  check (approved_by is null or (approved_by <> requested_by
         and approved_subject is distinct from coalesce(requested_subject, '')
         and approved_by is distinct from requested_subject and requested_by is distinct from approved_subject)),
  check ((cancelled_by is null) = (cancelled_at is null)),
  check (cancelled_at is null or begun_at is null),
  check (begun_at is null or approved_at is not null),
  check ((signature is null) = (begun_at is null)),
  check (done_at is null or begun_at is not null),
  check (stopped_by is null or done_at is not null),
  check (gone between 0 and entries and (gone = 0 or begun_at is not null))
);
comment on table audit.ledger_cut is 'The cuts of the ledger''s oldest part (PR-UDF-178, R1-D-826): ids, numbers, hashes and times.';
comment on column audit.ledger_cut.id is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.tenant_id is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.decision is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.keep_years is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.through_day is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.anchor_id is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.anchor_seq is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.anchor_hash is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.anchor_file is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.lanes is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.entries is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.gone is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.last_at is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.requested_by is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.requested_subject is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.requested_at is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.approved_by is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.approved_subject is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.approved_at is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.cancelled_by is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.cancelled_at is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.begun_at is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.signature is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.done_at is 'dataclass:INTERNAL';
comment on column audit.ledger_cut.stopped_by is 'dataclass:INTERNAL';
-- One at a time in a workspace. It also serves the look for the last one.
create unique index ledger_cut_open_idx on audit.ledger_cut (tenant_id)
  where done_at is null and cancelled_at is null;
create index ledger_cut_tenant_idx on audit.ledger_cut (tenant_id, anchor_seq);
create index ledger_cut_anchor_idx on audit.ledger_cut (anchor_id);

alter table audit.ledger_cut enable row level security;
alter table audit.ledger_cut force row level security;
create policy ledger_cut_tenant on audit.ledger_cut for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on audit.ledger_cut from public;
grant select, insert,
  update (approved_by, approved_subject, approved_at, cancelled_by, cancelled_at, begun_at, signature, done_at, stopped_by)
  on audit.ledger_cut to app_rw;
grant select on audit.ledger_cut to app_ro, svc_ledger_cutter;
grant update (gone) on audit.ledger_cut to svc_ledger_cutter;
select tenancy.erasure_covers('stay', array['audit.ledger_cut'],
  'where the audit ledger begins and who decided it: ids, numbers, hashes and times');

-- Each step once, in order, with the database's own time and person.
create function audit.ledger_cut_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    going  record;
    act    text := coalesce(current_setting('app.action', true), '');
    staff  boolean := coalesce(current_setting('app.scope', true), '') = 'platform';
    person text := current_setting('app.actor_id', true);
    step   text;
  begin
    -- The count of what went: by the function that deletes, and nothing with it.
    if tg_op = 'UPDATE' and current_user = 'svc_ledger_cutter' then
      if old.begun_at is not null and old.done_at is null and new.gone > old.gone
         and (to_jsonb(new) - 'gone') = (to_jsonb(old) - 'gone') then
        return new;
      end if;
      raise exception 'the count of a cut only grows' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      if act <> 'audit.ledger_cut.request' or not staff or new.gone <> 0
         or num_nonnulls(new.approved_at, new.cancelled_at, new.begun_at, new.done_at, new.stopped_by) > 0 then
        raise exception 'a cut of the ledger begins with a request of the platform''s staff' using errcode = '42501';
      end if;
      if not exists (select 1 from audit.anchor a where a.id = new.anchor_id and a.tenant_id = new.tenant_id
                        and a.anchor_date = new.through_day and a.seq = new.anchor_seq and a.head_hash = new.anchor_hash) then
        raise exception 'a cut of the ledger ends at a signed anchor of its own day' using errcode = '42501';
      end if;
      if exists (select 1 from audit.ledger_cut c where c.tenant_id = new.tenant_id and c.begun_at is not null
                    and c.anchor_seq >= new.anchor_seq) then
        raise exception 'the ledger begins after that day already' using errcode = '42501';
      end if;
      if new.last_at >= now() - make_interval(years => new.keep_years)
         or new.through_day >= ((now() at time zone 'UTC') - make_interval(years => new.keep_years))::date then
        raise exception 'a line of the ledger is kept for % years', new.keep_years using errcode = '42501';
      end if;
      -- The lanes are the ones that the anchor names, and each ends at a line that is here, or at the
      -- last line of a cut before. Then what would go is counted, not believed.
      select count(*) as n, count(distinct h.lane) as lanes,
             bool_and(h.lane = 0 and h.seq = new.anchor_seq and h.hash = new.anchor_hash) as one,
             encode(sha256(convert_to('[' || string_agg(format('{"hash":"%s","lane":%s,"seq":%s}', h.hash, h.lane, h.seq),
                                                       ',' order by h.lane) || ']', 'UTF8')), 'hex') as root,
             bool_and(exists (select 1 from audit.ledger l where l.tenant_id = new.tenant_id and l.entry_hash = h.hash
                                 and l.lane = h.lane and l.lane_seq = h.seq)
                   or (h.lane = 0 and exists (select 1 from audit.ledger l where l.tenant_id = new.tenant_id
                                                 and l.entry_hash = h.hash and l.lane is null and l.seq = h.seq))
                   or exists (select 1 from audit.ledger_cut c where c.tenant_id = new.tenant_id and c.begun_at is not null
                                 and c.lanes @> jsonb_build_array(jsonb_build_object('lane', h.lane, 'seq', h.seq, 'hash', h.hash)))
             ) as here
        into going from jsonb_to_recordset(new.lanes) as h (lane integer, seq bigint, hash text);
      if going.here is distinct from true or going.n <> going.lanes
         or not (going.root = new.anchor_hash or (going.n = 1 and going.one))
         or new.anchor_file ->> 'head_hash' is distinct from new.anchor_hash then
        raise exception 'the lanes of a cut are those of its anchor' using errcode = '42501';
      end if;
      select count(*) as n, max(l.occurred_at) as last into going
        from audit.ledger l
        join jsonb_to_recordset(new.lanes) as h (lane integer, seq bigint) on h.lane = coalesce(l.lane, 0)
       where l.tenant_id = new.tenant_id and l.seq <= new.anchor_seq and coalesce(l.lane_seq, l.seq) <= h.seq;
      if going.n <> new.entries or going.last is distinct from new.last_at then
        raise exception 'the lines of a cut are counted' using errcode = '42501';
      end if;
      new.requested_by := person;
      new.requested_at := now();
      return new;
    end if;

    if num_nonnulls(old.cancelled_at, old.done_at) > 0 then
      raise exception 'this cut of the ledger has ended' using errcode = '42501';
    end if;
    step := case when new.approved_at is distinct from old.approved_at then 'approve'
                 when new.cancelled_at is distinct from old.cancelled_at then 'cancel'
                 when new.begun_at is distinct from old.begun_at then 'begin'
                 when new.stopped_by is distinct from old.stopped_by then 'stop'
                 when new.done_at is distinct from old.done_at then 'end' end;
    if step is null or act <> 'audit.ledger_cut.' || step
       or (step in ('approve', 'cancel', 'stop') and not staff)
       or (step <> 'approve' and (new.approved_at, new.approved_by, new.approved_subject)
             is distinct from (old.approved_at, old.approved_by, old.approved_subject))
       or (step <> 'cancel' and (new.cancelled_at, new.cancelled_by) is distinct from (old.cancelled_at, old.cancelled_by))
       or (step <> 'begin' and (new.begun_at, new.signature) is distinct from (old.begun_at, old.signature))
       or (step not in ('end', 'stop') and new.done_at is distinct from old.done_at)
       or (step <> 'stop' and new.stopped_by is distinct from old.stopped_by) or new.gone <> old.gone then
      raise exception 'a cut of the ledger takes one step at a time' using errcode = '42501';
    end if;
    case step
      when 'approve' then
        if old.approved_at is not null then
          raise exception 'this cut of the ledger is approved' using errcode = '42501';
        end if;
        new.approved_by := person;
        new.approved_at := now();
      when 'cancel' then
        if old.begun_at is not null then
          raise exception 'this cut of the ledger has begun' using errcode = '42501';
        end if;
        new.cancelled_by := person;
        new.cancelled_at := now();
      when 'begin' then
        if old.begun_at is not null or old.approved_at is null
           or now() < old.approved_at + interval '72 hours' or now() > old.approved_at + interval '30 days' then
          raise exception 'a cut of the ledger begins between 72 hours and 30 days after its approval'
            using errcode = '42501';
        end if;
        -- Both people left a line in the ledger, which nobody can change.
        if not exists (select 1 from audit.ledger l where l.tenant_id = old.tenant_id and l.resource_type = 'ledger_cut'
                          and l.resource_id = old.id and l.action = 'audit.ledger_cut.request' and l.actor_id = old.requested_by)
           or not exists (select 1 from audit.ledger l where l.tenant_id = old.tenant_id and l.resource_type = 'ledger_cut'
                             and l.resource_id = old.id and l.action = 'audit.ledger_cut.approve' and l.actor_id = old.approved_by) then
          raise exception 'the ledger names who asked for a cut and who approved it' using errcode = '42501';
        end if;
        new.begun_at := now();
      else
        -- The end, or a person of the staff who stops it.
        if old.begun_at is null then
          raise exception 'this cut of the ledger has not begun' using errcode = '42501';
        end if;
        if step = 'end' and old.gone <> old.entries then
          raise exception 'lines of this cut are left' using errcode = '42501';
        end if;
        new.done_at := now();
        new.stopped_by := case step when 'stop' then person end;
    end case;
    return new;
  end
  $$;
revoke all on function audit.ledger_cut_rules() from public;
create trigger ledger_cut_rules before insert or update on audit.ledger_cut
  for each row execute function audit.ledger_cut_rules();
create trigger ledger_cut_no_delete before delete on audit.ledger_cut
  for each row execute function audit.refuse_change();
create trigger ledger_cut_no_truncate before truncate on audit.ledger_cut
  for each statement execute function audit.refuse_change();

-- ---- the lines

-- Append-only as before for everybody. The cutter alone deletes, and never what is younger than eight
-- years: the floor stands here a second time, apart from the cut and its function.
create function audit.refuse_ledger_change() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    if tg_op = 'DELETE' and current_user = 'svc_ledger_cutter' then
      if tg_table_name = 'batch_member' then
        -- The resources of a line go with it: before it, in the same statement of the cutter.
        if exists (select 1 from audit.ledger l where l.id = old.ledger_id
                      and l.occurred_at < now() - interval '8 years') then
          return old;
        end if;
      elsif old.occurred_at < now() - interval '8 years' then
        return old;
      end if;
    end if;
    raise exception 'audit.% is append-only; write a correction entry instead', tg_table_name
      using errcode = 'insufficient_privilege';
  end
  $$;
revoke all on function audit.refuse_ledger_change() from public;
create or replace trigger ledger_no_update before update or delete on audit.ledger
  for each row execute function audit.refuse_ledger_change();
create or replace trigger batch_member_no_update before update or delete on audit.batch_member
  for each row execute function audit.refuse_ledger_change();

grant select, delete on audit.ledger, audit.batch_member to svc_ledger_cutter;
create policy ledger_cutter on audit.ledger for delete to svc_ledger_cutter
  using (tenant_id = current_setting('app.tenant_id', true));
create policy batch_member_cutter on audit.batch_member for delete to svc_ledger_cutter
  using (tenant_id = current_setting('app.tenant_id', true));

-- The one place that knows every legal hold that the platform's packages keep. The code asks it as well.
create function audit.ledger_held() returns boolean
  language plpgsql volatile security invoker set search_path = pg_catalog
  as $$
  declare
    w text := current_setting('app.tenant_id', true);
  begin
    if exists (select 1 from tenancy.legal_hold h where h.tenant_id = w and h.lifted_at is null) then
      return true;
    end if;
    -- Installed, and its function is not there: this fails, and nothing goes.
    if exists (select 1 from pg_namespace n where n.nspname = 'consent') then
      if consent.ledger_held() is distinct from false then
        return true;
      end if;
    end if;
    if exists (select 1 from pg_namespace n where n.nspname = 'trust') then
      if trust.ledger_held() is distinct from false then
        return true;
      end if;
    end if;
    return false;
  end
  $$;
revoke all on function audit.ledger_held() from public;
grant execute on function audit.ledger_held() to app_rw, svc_ledger_cutter;

-- The next lines of a cut that has begun, oldest first. It answers how many went.
create function audit.ledger_cut_rows(p_cut text, p_size integer) returns bigint
  language plpgsql volatile security definer set search_path = pg_catalog
  as $$
  declare
    c   audit.ledger_cut;
    ids text[];
    n   bigint;
  begin
    -- Only then does each statement see what was committed before it, a new hold among it.
    if current_setting('transaction_isolation') <> 'read committed' then
      raise exception 'lines of the ledger go in a transaction that is read committed' using errcode = '42501';
    end if;
    -- A hold that is being placed waits for this, or this waits for it. Then the holds are read anew.
    perform tenancy.erasure_lock();
    select * into c from audit.ledger_cut x
     where x.id = p_cut and x.tenant_id = current_setting('app.tenant_id', true)
       and x.begun_at is not null and x.done_at is null;
    if not found or p_size is null or p_size not between 1 and 10000
       or coalesce(current_setting('app.action', true), '') <> 'audit.ledger_cut.batch' then
      raise exception 'lines of the ledger go in a batch of a cut that has begun' using errcode = '42501';
    end if;
    if audit.ledger_held() then
      raise exception 'a legal hold in the workspace keeps the whole ledger' using errcode = '42501', detail = 'legal_hold';
    end if;
    select array_agg(g.id) into ids from (
      select l.id
        from audit.ledger l
        join jsonb_to_recordset(c.lanes) as h (lane integer, seq bigint) on h.lane = coalesce(l.lane, 0)
       where l.tenant_id = c.tenant_id and l.seq <= c.anchor_seq and coalesce(l.lane_seq, l.seq) <= h.seq
         and l.occurred_at < now() - make_interval(years => c.keep_years)
       order by l.seq limit p_size) g;
    if ids is null then
      return 0;
    end if;
    delete from audit.batch_member m where m.tenant_id = c.tenant_id and m.ledger_id = any (ids);
    delete from audit.ledger l where l.tenant_id = c.tenant_id and l.id = any (ids);
    get diagnostics n = row_count;
    update audit.ledger_cut x set gone = x.gone + n where x.id = c.id and x.tenant_id = c.tenant_id;
    return n;
  end
  $$;
revoke all on function audit.ledger_cut_rows(text, integer) from public;
grant execute on function audit.ledger_cut_rows(text, integer) to app_rw;
grant create on schema audit to svc_ledger_cutter;
alter function audit.ledger_cut_rows(text, integer) owner to svc_ledger_cutter;
revoke create on schema audit from svc_ledger_cutter;
