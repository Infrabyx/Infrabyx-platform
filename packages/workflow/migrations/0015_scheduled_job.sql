-- @infrabyx/workflow 0015: the record of a scheduled job (Finbyx PR-FBX-932; R1-D-749). Expand-only: one
-- new table. A row is one attempt of one job on one day, for a workspace or for one of its legal
-- entities. The unique key makes sure that two workers never start the same attempt.
-- No delete grant: the rows are records.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table workflow.scheduled_run (
  id               text        primary key check (id ~ '^srn_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id        text        not null,
  legal_entity_id  text        check (legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  job              text        not null check (job ~ '^[a-z]{2,4}\.[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31}$'),
  -- The local day the run is for, and which attempt of that day it is.
  for_day          date        not null,
  attempt          int         not null check (attempt between 1 and 10),
  state            text        not null check (state in ('running', 'done', 'failed', 'lost')),
  started_at       timestamptz not null default clock_timestamp(),
  -- A run that has not ended by then is taken for lost: its worker stopped.
  lease_until      timestamptz not null,
  ended_at         timestamptz,
  -- What the job counted: numbers only, never data of a person.
  counts           jsonb       not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object' and length(counts::text) <= 2000),
  -- The code of an error, never its message.
  error            text        check (error ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  constraint scheduled_run_ended check ((state = 'running') = (ended_at is null)),
  constraint scheduled_run_error check ((state = 'failed') = (error is not null))
);
create unique index scheduled_run_once on workflow.scheduled_run
  (tenant_id, job, coalesce(legal_entity_id, ''), for_day, attempt);
create index scheduled_run_newest on workflow.scheduled_run (tenant_id, started_at desc);

comment on table workflow.scheduled_run is 'One attempt of a scheduled job on one day (PR-FBX-932)';
comment on column workflow.scheduled_run.id is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.tenant_id is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.legal_entity_id is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.job is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.for_day is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.attempt is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.state is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.started_at is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.lease_until is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.ended_at is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.counts is 'dataclass:INTERNAL';
comment on column workflow.scheduled_run.error is 'dataclass:INTERNAL';

alter table workflow.scheduled_run enable row level security;
alter table workflow.scheduled_run force row level security;
create policy scheduled_run_tenant on workflow.scheduled_run for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy scheduled_run_entity on workflow.scheduled_run as restrictive for all
  using (tenancy.entity_allowed(legal_entity_id)) with check (tenancy.entity_allowed(legal_entity_id));
grant select, insert on workflow.scheduled_run to app_rw;
grant update (state, ended_at, counts, error) on workflow.scheduled_run to app_rw;
grant select on workflow.scheduled_run to app_ro;

create function workflow.scheduled_run_guard() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    if old.state <> 'running' then
      raise exception 'a run that has ended is not changed' using errcode = '42501';
    end if;
    return new;
  end
  $$;
create trigger scheduled_run_guard before update on workflow.scheduled_run
  for each row execute function workflow.scheduled_run_guard();

-- An erased workspace leaves none of them (0013).
select tenancy.erasure_covers('erase', array['workflow.scheduled_run']);
