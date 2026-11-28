-- @infrabyx/cms 0006: the template library (regulatory templates item (f); plan §6e; R1-D-334).
-- Expand-only: two new tables.
-- (1) A template version is one file of the owner's library (code, version, STORAGE key and
--     SHA-256), published in the platform context and readable by every tenant; a version never
--     changes, and a newer one becomes current.
-- (2) A submission is a tenant's filled copy, released by the upload pipeline, stored under the
--     tenant's prefix and linked to the version it was filled from (flagged when that version is no
--     longer current), accepted at once or, where the template needs it, after a checker approves.
-- No delete grant: both are records.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table cms.library_template_version (
  id                 text        primary key check (id ~ '^ltv_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id          text        not null default 'tnt_platform' check (tenant_id = 'tnt_platform'),
  code               text        not null check (code ~ '^[A-Z][A-Z0-9]{0,9}(-[A-Z0-9]{1,10}){0,4}$'),
  version            text        not null check (version ~ '^\d+\.\d+\.\d+$'),
  title              text        not null check (length(title) between 1 and 200),
  storage_key        text        not null check (length(storage_key) between 1 and 512),
  sha256             text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  content_type       text        not null check (length(content_type) between 3 and 200),
  approval_required  boolean     not null,
  is_current         boolean     not null,
  published_by       text        not null check (length(published_by) between 1 and 200),
  published_at       timestamptz not null default now(),
  unique (tenant_id, code, version)
);
create unique index library_template_one_current on cms.library_template_version (tenant_id, code)
  where is_current;
comment on table cms.library_template_version is 'One version of a library template (R1-D-334); never changed';
comment on column cms.library_template_version.id is 'dataclass:INTERNAL';
comment on column cms.library_template_version.tenant_id is 'dataclass:INTERNAL';
comment on column cms.library_template_version.code is 'dataclass:INTERNAL';
comment on column cms.library_template_version.version is 'dataclass:INTERNAL';
comment on column cms.library_template_version.title is 'dataclass:INTERNAL';
comment on column cms.library_template_version.storage_key is 'dataclass:INTERNAL';
comment on column cms.library_template_version.sha256 is 'dataclass:INTERNAL';
comment on column cms.library_template_version.content_type is 'dataclass:INTERNAL';
comment on column cms.library_template_version.approval_required is 'dataclass:INTERNAL';
comment on column cms.library_template_version.is_current is 'dataclass:INTERNAL';
comment on column cms.library_template_version.published_by is 'dataclass:INTERNAL';
comment on column cms.library_template_version.published_at is 'dataclass:INTERNAL';
-- Only whether it is current moves (to false, when a newer version is published).
create function cms.library_template_version_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if new.id <> old.id or new.tenant_id <> old.tenant_id or new.code <> old.code
     or new.version <> old.version or new.title <> old.title or new.storage_key <> old.storage_key
     or new.sha256 <> old.sha256 or new.content_type <> old.content_type
     or new.approval_required <> old.approval_required or new.published_by <> old.published_by
     or new.published_at <> old.published_at or (new.is_current and not old.is_current) then
    raise exception 'a library template version is immutable: publish a new version'
      using errcode = 'P0001', hint = 'library_template_immutable';
  end if;
  return new;
end;
$$;
create trigger library_template_version_guard before update on cms.library_template_version
  for each row execute function cms.library_template_version_guard();
alter table cms.library_template_version enable row level security;
alter table cms.library_template_version force row level security;
create policy library_template_version_read on cms.library_template_version for select
  using (tenant_id = current_setting('app.tenant_id', true) or tenant_id = 'tnt_platform');
create policy library_template_version_write on cms.library_template_version for all
  using (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform')
  with check (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform');
grant select, insert, update on cms.library_template_version to app_rw;
grant select on cms.library_template_version to app_ro;

create table cms.library_submission (
  id               text        primary key check (id ~ '^lsb_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id        text        not null,
  code             text        not null check (code ~ '^[A-Z][A-Z0-9]{0,9}(-[A-Z0-9]{1,10}){0,4}$'),
  version          text        not null check (version ~ '^\d+\.\d+\.\d+$'),
  template_id      text        not null references cms.library_template_version (id),
  stale            boolean     not null,
  storage_key      text        not null check (length(storage_key) between 1 and 512),
  sha256           text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  content_type     text        not null check (length(content_type) between 3 and 200),
  -- What the upload pipeline did (labels only, never content).
  upload_steps     jsonb       not null check (jsonb_typeof(upload_steps) = 'array' and jsonb_array_length(upload_steps) <= 20),
  subject_ref      text        check (subject_ref ~ '^[A-Za-z0-9_.:@/+=-]{1,128}$'),
  state            text        not null check (state in ('accepted', 'pending', 'approved', 'rejected')),
  approval_id      text        check (length(approval_id) between 1 and 200),
  submitted_by     text        not null check (length(submitted_by) between 1 and 200),
  submitted_at     timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint library_submission_approval check ((state = 'accepted') = (approval_id is null))
);
create index library_submission_tenant on cms.library_submission (tenant_id, code, submitted_at);
comment on table cms.library_submission is 'A tenant''s filled copy of a library template, released by the upload pipeline (R1-D-334)';
comment on column cms.library_submission.id is 'dataclass:INTERNAL';
comment on column cms.library_submission.tenant_id is 'dataclass:INTERNAL';
comment on column cms.library_submission.code is 'dataclass:INTERNAL';
comment on column cms.library_submission.version is 'dataclass:INTERNAL';
comment on column cms.library_submission.template_id is 'dataclass:INTERNAL';
comment on column cms.library_submission.stale is 'dataclass:INTERNAL';
comment on column cms.library_submission.storage_key is 'dataclass:CONFIDENTIAL';
comment on column cms.library_submission.sha256 is 'dataclass:CONFIDENTIAL';
comment on column cms.library_submission.content_type is 'dataclass:INTERNAL';
comment on column cms.library_submission.upload_steps is 'dataclass:INTERNAL';
comment on column cms.library_submission.subject_ref is 'dataclass:INTERNAL';
comment on column cms.library_submission.state is 'dataclass:INTERNAL';
comment on column cms.library_submission.approval_id is 'dataclass:INTERNAL';
comment on column cms.library_submission.submitted_by is 'dataclass:INTERNAL';
comment on column cms.library_submission.submitted_at is 'dataclass:INTERNAL';
comment on column cms.library_submission.updated_at is 'dataclass:INTERNAL';
alter table cms.library_submission enable row level security;
alter table cms.library_submission force row level security;
create policy library_submission_tenant on cms.library_submission for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on cms.library_submission to app_rw;
grant select on cms.library_submission to app_ro;
