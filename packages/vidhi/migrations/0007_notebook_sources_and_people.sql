-- @infrabyx/vidhi 0007: a source that is put aside or taken out, and who may add to a notebook
-- (Operations Hub PR-OH-51; R1-D-793). Expand-only: every source stays in and nobody new may add,
-- until somebody says so. Nothing is deleted: a source that is out keeps its sealed text until the
-- workspace is erased.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table vidhi.notebook
  add column writers jsonb not null default '{"users": [], "roles": []}';
comment on column vidhi.notebook.writers is 'dataclass:INTERNAL';
grant update (writers) on vidhi.notebook to app_rw;

alter table vidhi.notebook_source
  add column state text not null default 'in' check (state in ('in', 'aside', 'out')),
  add column state_by text,
  add column state_at timestamptz;
comment on column vidhi.notebook_source.state is 'dataclass:INTERNAL';
comment on column vidhi.notebook_source.state_by is 'dataclass:INTERNAL';
comment on column vidhi.notebook_source.state_at is 'dataclass:INTERNAL';
grant update (state, state_by, state_at) on vidhi.notebook_source to app_rw;

-- Set while a source that the output used is not in; an organisation with an approved share sees it too.
alter table vidhi.notebook_output add column old_since timestamptz;
comment on column vidhi.notebook_output.old_since is 'dataclass:INTERNAL';
grant update (old_since) on vidhi.notebook_output to app_rw;
