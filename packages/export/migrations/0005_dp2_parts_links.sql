-- @infrabyx/export 0005: DP2 export jobs, second half (Finbyx PR-FBX-913; R1-D-435). Expand-only.
-- (1) A job asks for an as-of instant (`as_of`, null: the snapshot time) and a kind (FULL,
--     DAILY or WEEKLY); `start_by` is when an approved job not yet started expires; `lease_until`
--     and `lease_token` keep two workers off one job (every write of a running job names its token,
--     renewed with each part); `failed_dataset` and `failed_step` name a part that failed three
--     times; `confirmed_at` is the requester's first download.
-- (2) `export.job_part`: one row per job, dataset (or `*` for a whole-archive step) and step, with
--     its attempts and the STORAGE key of its staged output (CONFIDENTIAL bucket, deleted when the
--     job ends), so a re-run skips a finished part. Forced RLS by tenant.
-- (3) The archive records its standard (1.0 or 1.1), kind, scope ref, `since`, `snapshot_at`,
--     `chain_seq`, window overlap and per-lane audit heads, so the next incremental finds its window.
-- (4) `export.download_link`: single-use links, the SHA-256 of a 256-bit token only, never the token.
-- (5) `export.approval_step_up`: a checker's MFA step-up for a full-tenant export approval, which the
--     approval's executor requires within 300 seconds.
-- SVC_EXPORT_SWEEP may also read the new time columns (`start_by`, `lease_until`), never a token
-- hash, storage key or signature.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table export.export_job
  add column kind text not null default 'FULL' check (kind in ('FULL', 'DAILY', 'WEEKLY')),
  add column as_of timestamptz,
  add column start_by timestamptz,
  add column lease_until timestamptz,
  add column lease_token text,
  add column failed_dataset text,
  add column failed_step text,
  add column confirmed_at timestamptz;
comment on column export.export_job.kind is 'dataclass:INTERNAL';
comment on column export.export_job.as_of is 'dataclass:INTERNAL';
comment on column export.export_job.start_by is 'dataclass:INTERNAL';
comment on column export.export_job.lease_until is 'dataclass:INTERNAL';
comment on column export.export_job.lease_token is 'dataclass:INTERNAL';
comment on column export.export_job.failed_dataset is 'dataclass:INTERNAL';
comment on column export.export_job.failed_step is 'dataclass:INTERNAL';
comment on column export.export_job.confirmed_at is 'dataclass:INTERNAL';

create table export.job_part (
  job_id      text        not null references export.export_job (id),
  tenant_id   text        not null,
  dataset     text        not null check (dataset = '*' or dataset ~ '^[a-z][a-z0-9_]*$'),
  step        text        not null check (step in ('snapshot', 'render', 'package', 'sign', 'deliver')),
  state       text        not null default 'pending' check (state in ('pending', 'done', 'failed')),
  attempts    integer     not null default 0 check (attempts >= 0),
  last_error  text,
  stage_key   text,
  updated_at  timestamptz not null default now(),
  primary key (job_id, dataset, step)
);
comment on column export.job_part.job_id is 'dataclass:INTERNAL';
comment on column export.job_part.tenant_id is 'dataclass:INTERNAL';
comment on column export.job_part.dataset is 'dataclass:INTERNAL';
comment on column export.job_part.step is 'dataclass:INTERNAL';
comment on column export.job_part.state is 'dataclass:INTERNAL';
comment on column export.job_part.attempts is 'dataclass:INTERNAL';
comment on column export.job_part.last_error is 'dataclass:INTERNAL';
comment on column export.job_part.stage_key is 'dataclass:INTERNAL';
comment on column export.job_part.updated_at is 'dataclass:INTERNAL';
alter table export.job_part enable row level security;
alter table export.job_part force row level security;
create policy job_part_tenant on export.job_part for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on export.job_part to app_rw;
grant select on export.job_part to app_ro;

alter table export.archive
  add column kind text not null default 'FULL' check (kind in ('FULL', 'DAILY', 'WEEKLY')),
  add column scope_ref text,
  add column since timestamptz,
  add column snapshot_at timestamptz,
  add column chain_seq integer not null default 0 check (chain_seq >= 0),
  add column window_overlap_seconds integer not null default 0 check (window_overlap_seconds >= 0),
  add column audit_heads jsonb;
comment on column export.archive.kind is 'dataclass:INTERNAL';
comment on column export.archive.scope_ref is 'dataclass:INTERNAL';
comment on column export.archive.since is 'dataclass:INTERNAL';
comment on column export.archive.snapshot_at is 'dataclass:INTERNAL';
comment on column export.archive.chain_seq is 'dataclass:INTERNAL';
comment on column export.archive.window_overlap_seconds is 'dataclass:INTERNAL';
comment on column export.archive.audit_heads is 'dataclass:INTERNAL';

create table export.download_link (
  id            text        primary key check (id ~ '^dll_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id     text        not null,
  archive_id    text        not null references export.archive (id),
  token_sha256  text        not null unique check (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_by    text        not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  used_at       timestamptz,
  used_by       text
);
comment on column export.download_link.id is 'dataclass:INTERNAL';
comment on column export.download_link.tenant_id is 'dataclass:INTERNAL';
comment on column export.download_link.archive_id is 'dataclass:INTERNAL';
comment on column export.download_link.token_sha256 is 'dataclass:CONFIDENTIAL';
comment on column export.download_link.created_by is 'dataclass:INTERNAL';
comment on column export.download_link.created_at is 'dataclass:INTERNAL';
comment on column export.download_link.expires_at is 'dataclass:INTERNAL';
comment on column export.download_link.used_at is 'dataclass:INTERNAL';
comment on column export.download_link.used_by is 'dataclass:INTERNAL';
create index download_link_archive_idx on export.download_link (archive_id);
alter table export.download_link enable row level security;
alter table export.download_link force row level security;
create policy download_link_tenant on export.download_link for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on export.download_link to app_rw;
grant update (used_at, used_by) on export.download_link to app_rw;
grant select on export.download_link to app_ro;

create table export.approval_step_up (
  approval_id  text        not null,
  tenant_id    text        not null,
  checker_id   text        not null,
  mfa_at       timestamptz not null,
  recorded_at  timestamptz not null default now(),
  primary key (approval_id, checker_id)
);
comment on column export.approval_step_up.approval_id is 'dataclass:INTERNAL';
comment on column export.approval_step_up.tenant_id is 'dataclass:INTERNAL';
comment on column export.approval_step_up.checker_id is 'dataclass:INTERNAL';
comment on column export.approval_step_up.mfa_at is 'dataclass:INTERNAL';
comment on column export.approval_step_up.recorded_at is 'dataclass:INTERNAL';
alter table export.approval_step_up enable row level security;
alter table export.approval_step_up force row level security;
create policy approval_step_up_tenant on export.approval_step_up for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on export.approval_step_up to app_rw;
grant select on export.approval_step_up to app_ro;

grant select (start_by, lease_until) on export.export_job to svc_export_sweep;
