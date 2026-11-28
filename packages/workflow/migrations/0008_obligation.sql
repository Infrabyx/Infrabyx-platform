-- @infrabyx/workflow 0008: obligation tasks (regulatory templates item (e); plan §6d; owner answers
-- 3 and 4, R1-D-301; LDC-71; R1-D-333). Expand-only: two new tables.
-- An obligation is one row of a filed obligation list (by list code and `Sr.`), its filed text,
-- the reviewed recurrence its `Frequency / timeline` maps to, and the role its `Responsible` maps
-- to. Each occurrence is a task with a due instant, a Work Inbox item, and evidence by reference
-- (STORAGE key and SHA-256). No delete grant: obligations and tasks are records.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table workflow.obligation (
  id                 text        primary key check (id ~ '^obl_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id          text        not null,
  list_code          text        not null check (list_code ~ '^[A-Z][A-Z0-9]{0,9}(-[A-Z0-9]{1,10}){0,4}$'),
  sr                 text        not null check (length(sr) between 1 and 20),
  layout             text        not null check (layout in ('standard', 'advisory')),
  -- The filed row, keyed by its labels (at most 16 KiB).
  row_data           jsonb       not null check (jsonb_typeof(row_data) = 'object' and pg_column_size(row_data) <= 16384),
  frequency_text     text        not null check (length(frequency_text) between 1 and 500),
  recurrence         jsonb       not null check (jsonb_typeof(recurrence) = 'object' and recurrence ? 'kind'),
  event_key          text        check (event_key ~ '^[A-Za-z][A-Za-z0-9_.-]{1,63}$'),
  assignee_role      text        not null check (assignee_role ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  status             text        not null check (length(status) between 1 and 200),
  evidence_location  text        check (length(evidence_location) between 1 and 2000),
  created_by         text        not null check (length(created_by) between 1 and 200),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, list_code, sr),
  constraint obligation_event check ((recurrence ->> 'kind' = 'event') = (event_key is not null))
);
create index obligation_event on workflow.obligation (tenant_id, event_key) where event_key is not null;

create table workflow.obligation_task (
  id              text        primary key check (id ~ '^obt_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id       text        not null,
  obligation_id   text        not null references workflow.obligation (id),
  -- The local due date of a scheduled occurrence, or `event:<ref>` for an event's.
  occurrence_key  text        not null check (occurrence_key ~ '^(\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}Z)?|event:[A-Za-z0-9_.:@/+=-]{1,128})$'),
  due_at          timestamptz not null,
  inbox_ref       text        check (length(inbox_ref) between 1 and 200),
  state           text        not null check (state in ('open', 'done')),
  -- [{ "storageKey": ..., "sha256": ... }], 1 to 20 once done.
  evidence        jsonb       not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 20),
  note            text        check (length(note) between 1 and 2000),
  completed_by    text        check (length(completed_by) between 1 and 200),
  completed_at    timestamptz,
  created_at      timestamptz not null default now(),
  unique (tenant_id, obligation_id, occurrence_key),
  constraint obligation_task_done check (
    (state = 'open' and completed_by is null and completed_at is null)
    or (state = 'done' and completed_by is not null and completed_at is not null and jsonb_array_length(evidence) >= 1)
  )
);
-- At most one open task per obligation at a time.
create unique index obligation_task_one_open on workflow.obligation_task (tenant_id, obligation_id)
  where state = 'open';
create index obligation_task_due on workflow.obligation_task (tenant_id, state, due_at);

comment on table workflow.obligation is 'One row of a filed obligation list with its reviewed recurrence and role (R1-D-333)';
comment on table workflow.obligation_task is 'One occurrence of an obligation: due instant, inbox item, evidence by reference (R1-D-333)';
comment on column workflow.obligation.id is 'dataclass:INTERNAL';
comment on column workflow.obligation.tenant_id is 'dataclass:INTERNAL';
comment on column workflow.obligation.list_code is 'dataclass:INTERNAL';
comment on column workflow.obligation.sr is 'dataclass:INTERNAL';
comment on column workflow.obligation.layout is 'dataclass:INTERNAL';
comment on column workflow.obligation.row_data is 'dataclass:CONFIDENTIAL';
comment on column workflow.obligation.frequency_text is 'dataclass:INTERNAL';
comment on column workflow.obligation.recurrence is 'dataclass:INTERNAL';
comment on column workflow.obligation.event_key is 'dataclass:INTERNAL';
comment on column workflow.obligation.assignee_role is 'dataclass:INTERNAL';
comment on column workflow.obligation.status is 'dataclass:INTERNAL';
comment on column workflow.obligation.evidence_location is 'dataclass:CONFIDENTIAL';
comment on column workflow.obligation.created_by is 'dataclass:INTERNAL';
comment on column workflow.obligation.created_at is 'dataclass:INTERNAL';
comment on column workflow.obligation.updated_at is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.id is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.tenant_id is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.obligation_id is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.occurrence_key is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.due_at is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.inbox_ref is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.state is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.evidence is 'dataclass:CONFIDENTIAL';
comment on column workflow.obligation_task.note is 'dataclass:CONFIDENTIAL';
comment on column workflow.obligation_task.completed_by is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.completed_at is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.created_at is 'dataclass:INTERNAL';
alter table workflow.obligation enable row level security;
alter table workflow.obligation force row level security;
create policy obligation_tenant on workflow.obligation for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
alter table workflow.obligation_task enable row level security;
alter table workflow.obligation_task force row level security;
create policy obligation_task_tenant on workflow.obligation_task for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on workflow.obligation, workflow.obligation_task to app_rw;
grant select on workflow.obligation, workflow.obligation_task to app_ro;
