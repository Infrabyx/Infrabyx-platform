-- @infrabyx/export 0011: an archive of any size, in numbered parts (LawDocs PR-LD-70; R1-D-773).
-- Expand-only; it changes nothing for a product that does not switch parts on.
-- (1) `export.archive_part`: one further ZIP file of a job's archive. The row is written before the
--     file, so that no file is ever stored that nobody knows of. `stored_at` says that it is complete;
--     `stage_key` is where the list to go on from is kept while the job runs; `dropped_at` says that
--     the file was deleted, with its archive or after the job failed.
-- (2) `export.export_job.parts`: how many further ZIP files the finished archive has.
-- (3) `export.download_link.part`: the part a single-use link is for; null for the archive itself.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table export.archive_part (
  job_id      text        not null references export.export_job (id),
  tenant_id   text        not null,
  number      integer     not null check (number between 1 and 100000),
  storage_key text        not null,
  sha256      text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes       bigint      not null check (bytes > 0),
  files       integer     not null check (files > 0),
  stage_key   text,
  stored_at   timestamptz,
  dropped_at  timestamptz,
  created_at  timestamptz not null default now(),
  primary key (job_id, number)
);
comment on table export.archive_part is 'One further ZIP file of an archive, with files only (PR-LD-70)';
comment on column export.archive_part.job_id is 'dataclass:INTERNAL';
comment on column export.archive_part.tenant_id is 'dataclass:INTERNAL';
comment on column export.archive_part.number is 'dataclass:INTERNAL';
comment on column export.archive_part.storage_key is 'dataclass:INTERNAL';
comment on column export.archive_part.sha256 is 'dataclass:INTERNAL';
comment on column export.archive_part.bytes is 'dataclass:INTERNAL';
comment on column export.archive_part.files is 'dataclass:INTERNAL';
comment on column export.archive_part.stage_key is 'dataclass:INTERNAL';
comment on column export.archive_part.stored_at is 'dataclass:INTERNAL';
comment on column export.archive_part.dropped_at is 'dataclass:INTERNAL';
comment on column export.archive_part.created_at is 'dataclass:INTERNAL';
alter table export.archive_part enable row level security;
alter table export.archive_part force row level security;
create policy archive_part_tenant on export.archive_part for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on export.archive_part to app_rw;
grant select on export.archive_part to app_ro;
-- The sweep finds the parts of a job that made no archive and could not delete them then.
grant select (job_id, tenant_id, stage_key, dropped_at, created_at) on export.archive_part to svc_export_sweep;
create policy archive_part_sweep on export.archive_part for select to svc_export_sweep
  using (current_setting('app.scope', true) = 'platform');

alter table export.export_job add column parts integer check (parts is null or parts > 0);
comment on column export.export_job.parts is 'dataclass:INTERNAL';
alter table export.download_link add column part integer check (part is null or part > 0);
comment on column export.download_link.part is 'dataclass:INTERNAL';

-- An erased workspace leaves none of them (0008).
select tenancy.erasure_covers('erase', array['export.archive_part']);
