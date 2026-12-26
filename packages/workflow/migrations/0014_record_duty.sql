-- @infrabyx/workflow 0014: the duties of a record (LawDocs PR-LD-54; R1-D-682). Expand-only: two new
-- tables beside `workflow.obligation`, which stays the filed list with a role for each row.
-- A duty belongs to one record of the product (an agreement, a matter), has one person as its owner,
-- and is due once or again and again. Each time is a turn, with a note or files as its proof. Who may
-- see a duty is who may see its record: the product answers that on every read (`RecordDuties`); the
-- rules below keep a duty in its workspace and its legal entity.
-- No delete grant: duties and turns are records.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table workflow.record_duty (
  id               text        primary key check (id ~ '^rdu_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id        text        not null,
  legal_entity_id  text        check (legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  record_type      text        not null check (record_type ~ '^[a-z][a-z0-9_]{0,39}$'),
  record_ref       text        not null check (record_ref ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  title            text        not null check (length(title) between 1 and 200),
  recurrence       jsonb       not null check (jsonb_typeof(recurrence) = 'object' and recurrence ->> 'kind' in ('once', 'period', 'interval')),
  until_day        date,
  -- The State whose holidays count, and where a due day goes that falls on one.
  state            text        check (state ~ '^[A-Z]{2}$'),
  on_holiday       text        check (on_holiday in ('next', 'previous')),
  proof            text        not null check (proof in ('note', 'file')),
  owner_id         text        not null check (length(owner_id) between 1 and 200),
  remind_days      int         not null check (remind_days between 0 and 365),
  created_by       text        not null check (length(created_by) between 1 and 200),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  ended_by         text        check (length(ended_by) between 1 and 200),
  ended_at         timestamptz,
  constraint record_duty_in_tenant unique (tenant_id, id),
  constraint record_duty_holiday check (on_holiday is null or state is not null),
  constraint record_duty_ended check (num_nonnulls(ended_by, ended_at) in (0, 2))
);
create index record_duty_of_record on workflow.record_duty (tenant_id, record_type, record_ref);

create table workflow.record_duty_turn (
  id               text        primary key check (id ~ '^rdt_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id        text        not null,
  legal_entity_id  text        check (legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  duty_id          text        not null,
  -- The day that the rule gives, and the day it is due once a holiday is taken into account.
  falls_on         date        not null,
  due_on           date        not null,
  -- The State's list for that year was not there yet: `due_on` may still move.
  awaits_calendar  boolean     not null default false,
  state            text        not null check (state in ('open', 'done', 'not_needed')),
  note             text        check (length(note) between 1 and 2000),
  -- [{ "storageKey": ..., "sha256": ... }], at most 20.
  evidence         jsonb       not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 20),
  inbox_ref        text        check (length(inbox_ref) between 1 and 200),
  closed_by        text        check (length(closed_by) between 1 and 200),
  closed_at        timestamptz,
  created_at       timestamptz not null default now(),
  constraint record_duty_turn_once unique (tenant_id, duty_id, falls_on),
  constraint record_duty_turn_of foreign key (tenant_id, duty_id) references workflow.record_duty (tenant_id, id),
  constraint record_duty_turn_closed check (
    (state = 'open' and closed_by is null and closed_at is null and note is null and evidence = '[]'::jsonb)
    or (state = 'done' and num_nonnulls(closed_by, closed_at) = 2 and (note is not null or jsonb_array_length(evidence) >= 1))
    or (state = 'not_needed' and num_nonnulls(closed_by, closed_at, note) = 3)
  )
);
-- One open turn for a duty at a time, and the lists by due day.
create unique index record_duty_turn_one_open on workflow.record_duty_turn (tenant_id, duty_id) where state = 'open';
create index record_duty_turn_due on workflow.record_duty_turn (tenant_id, due_on, id) where state = 'open';

comment on table workflow.record_duty is 'Something that has to be done under one record of the product, with a person as its owner (PR-LD-54)';
comment on table workflow.record_duty_turn is 'One time that a duty is due, and how it was closed (PR-LD-54)';
comment on column workflow.record_duty.id is 'dataclass:INTERNAL';
comment on column workflow.record_duty.tenant_id is 'dataclass:INTERNAL';
comment on column workflow.record_duty.legal_entity_id is 'dataclass:INTERNAL';
comment on column workflow.record_duty.record_type is 'dataclass:INTERNAL';
comment on column workflow.record_duty.record_ref is 'dataclass:INTERNAL';
comment on column workflow.record_duty.title is 'dataclass:CONFIDENTIAL';
comment on column workflow.record_duty.recurrence is 'dataclass:INTERNAL';
comment on column workflow.record_duty.until_day is 'dataclass:INTERNAL';
comment on column workflow.record_duty.state is 'dataclass:INTERNAL';
comment on column workflow.record_duty.on_holiday is 'dataclass:INTERNAL';
comment on column workflow.record_duty.proof is 'dataclass:INTERNAL';
comment on column workflow.record_duty.owner_id is 'dataclass:INTERNAL';
comment on column workflow.record_duty.remind_days is 'dataclass:INTERNAL';
comment on column workflow.record_duty.created_by is 'dataclass:INTERNAL';
comment on column workflow.record_duty.created_at is 'dataclass:INTERNAL';
comment on column workflow.record_duty.updated_at is 'dataclass:INTERNAL';
comment on column workflow.record_duty.ended_by is 'dataclass:INTERNAL';
comment on column workflow.record_duty.ended_at is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.id is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.tenant_id is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.legal_entity_id is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.duty_id is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.falls_on is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.due_on is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.awaits_calendar is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.state is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.note is 'dataclass:CONFIDENTIAL';
comment on column workflow.record_duty_turn.evidence is 'dataclass:CONFIDENTIAL';
comment on column workflow.record_duty_turn.inbox_ref is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.closed_by is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.closed_at is 'dataclass:INTERNAL';
comment on column workflow.record_duty_turn.created_at is 'dataclass:INTERNAL';

alter table workflow.record_duty enable row level security;
alter table workflow.record_duty force row level security;
create policy record_duty_tenant on workflow.record_duty for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy record_duty_entity on workflow.record_duty as restrictive for all
  using (tenancy.entity_allowed(legal_entity_id)) with check (tenancy.entity_allowed(legal_entity_id));
alter table workflow.record_duty_turn enable row level security;
alter table workflow.record_duty_turn force row level security;
create policy record_duty_turn_tenant on workflow.record_duty_turn for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy record_duty_turn_entity on workflow.record_duty_turn as restrictive for all
  using (tenancy.entity_allowed(legal_entity_id)) with check (tenancy.entity_allowed(legal_entity_id));
grant select, insert on workflow.record_duty, workflow.record_duty_turn to app_rw;
grant update (owner_id, updated_at, ended_by, ended_at) on workflow.record_duty to app_rw;
grant update (due_on, awaits_calendar, state, note, evidence, inbox_ref, closed_by, closed_at)
  on workflow.record_duty_turn to app_rw;
grant select on workflow.record_duty, workflow.record_duty_turn to app_ro;

-- A closed turn stays as it was closed, and an ended duty as it was when it ended.
create function workflow.record_duty_guard() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    if tg_table_name = 'record_duty_turn' and (to_jsonb(old) ->> 'state') <> 'open' then
      raise exception 'a closed turn of a duty is not changed' using errcode = '42501';
    elsif tg_table_name = 'record_duty' and (to_jsonb(old) ->> 'ended_at') is not null then
      raise exception 'a duty that has ended is not changed' using errcode = '42501';
    end if;
    return new;
  end
  $$;
create trigger record_duty_guard before update on workflow.record_duty
  for each row execute function workflow.record_duty_guard();
create trigger record_duty_turn_guard before update on workflow.record_duty_turn
  for each row execute function workflow.record_duty_guard();

-- An erased workspace leaves none of them (0013).
select tenancy.erasure_covers('erase', array['workflow.record_duty_turn', 'workflow.record_duty']);
