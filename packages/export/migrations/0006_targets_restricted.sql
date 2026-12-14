-- @infrabyx/export 0006: storage targets, deliveries, restricted folders and their key releases
-- (Finbyx PR-FBX-903; owner answer #269, R1-D-441; R1-D-443). Expand-only.
-- (1) `export.storage_target`: a tenant's own storage an archive is delivered to (the STORAGE_TARGET
--     port, ADR-0020). It holds the adapter, its non-secret settings, a SECRETS reference for the
--     credential (never the credential), its purpose and the data classes it may receive, and the
--     residency and canary results that made it ACTIVE. Its purpose is fixed at registration: a
--     trigger refuses any change of it (decision 5).
-- (2) `export.export_job` names the target a job delivers to and the restricted classes it asked for.
-- (3) `export.archive` records the highest data class it holds.
-- (4) `export.restricted_folder`: one row per restricted folder of an archive: the KMS-wrapped data
--     key (purpose `export`), the key id that wraps it, and the key's and inner archive's SHA-256.
--     The plaintext key is never stored.
-- (5) `export.key_release`: a requester's request to receive a restricted folder's key, the approval
--     another person decides, and the one release (its time, recipient and key fingerprint).
-- (6) `export.delivery`: each delivery of an archive to a target, its approval when the target is a
--     regulatory submission, and the target's own record of the object (path, size, SHA-256).
-- All tenant-scoped with forced RLS. SVC_EXPORT_SWEEP reads none of them.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table export.storage_target (
  id                   text        primary key check (id ~ '^stt_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id            text        not null,
  name                 text        not null check (char_length(name) between 1 and 80),
  adapter              text        not null check (adapter ~ '^[a-z][a-z0-9-]{1,31}$'),
  purpose              text        not null check (purpose in ('TENANT_ARCHIVE', 'REGULATORY_SUBMISSION')),
  data_classes         text[]      not null
    check (cardinality(data_classes) between 1 and 4
           and data_classes <@ array['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'REGULATED']::text[]),
  settings             jsonb       not null default '{}'::jsonb,
  secret_ref           text        check (secret_ref is null or char_length(secret_ref) between 1 and 256),
  state                text        not null default 'PENDING'
    check (state in ('PENDING', 'ACTIVE', 'REJECTED', 'DISABLED')),
  approval_id          text        not null,
  version              integer     not null default 1 check (version >= 1),
  provider             text,
  region               text,
  residency_basis      text        check (residency_basis is null or residency_basis in ('provider', 'declared')),
  residency_checked_at timestamptz,
  write_once           text        check (write_once is null or write_once in ('LOCK', 'EXCLUSIVE_CREATE', 'NONE')),
  canary_sha256        text        check (canary_sha256 is null or canary_sha256 ~ '^[0-9a-f]{64}$'),
  created_by           text        not null,
  created_at           timestamptz not null default now(),
  activated_at         timestamptz,
  unique (tenant_id, name)
);
comment on column export.storage_target.id is 'dataclass:INTERNAL';
comment on column export.storage_target.tenant_id is 'dataclass:INTERNAL';
comment on column export.storage_target.name is 'dataclass:INTERNAL';
comment on column export.storage_target.adapter is 'dataclass:INTERNAL';
comment on column export.storage_target.purpose is 'dataclass:INTERNAL';
comment on column export.storage_target.data_classes is 'dataclass:INTERNAL';
comment on column export.storage_target.settings is 'dataclass:CONFIDENTIAL';
comment on column export.storage_target.secret_ref is 'dataclass:CONFIDENTIAL';
comment on column export.storage_target.state is 'dataclass:INTERNAL';
comment on column export.storage_target.approval_id is 'dataclass:INTERNAL';
comment on column export.storage_target.version is 'dataclass:INTERNAL';
comment on column export.storage_target.provider is 'dataclass:INTERNAL';
comment on column export.storage_target.region is 'dataclass:INTERNAL';
comment on column export.storage_target.residency_basis is 'dataclass:INTERNAL';
comment on column export.storage_target.residency_checked_at is 'dataclass:INTERNAL';
comment on column export.storage_target.write_once is 'dataclass:INTERNAL';
comment on column export.storage_target.canary_sha256 is 'dataclass:INTERNAL';
comment on column export.storage_target.created_by is 'dataclass:INTERNAL';
comment on column export.storage_target.created_at is 'dataclass:INTERNAL';
comment on column export.storage_target.activated_at is 'dataclass:INTERNAL';
alter table export.storage_target enable row level security;
alter table export.storage_target force row level security;
create policy storage_target_tenant on export.storage_target for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on export.storage_target to app_rw;
grant select on export.storage_target to app_ro;

-- A target's purpose, adapter and tenant are fixed at registration (decision 5).
create function export.storage_target_fixed() returns trigger
language plpgsql as $$
begin
  if new.purpose <> old.purpose or new.adapter <> old.adapter or new.tenant_id <> old.tenant_id then
    raise exception 'a storage target''s purpose and adapter are fixed at registration'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger storage_target_fixed before update on export.storage_target
  for each row execute function export.storage_target_fixed();

alter table export.export_job
  add column target_id text references export.storage_target (id),
  add column restricted_classes text[] not null default '{}'
    check (restricted_classes <@ array['hr', 'legal', 'collections']::text[]);
comment on column export.export_job.target_id is 'dataclass:INTERNAL';
comment on column export.export_job.restricted_classes is 'dataclass:INTERNAL';

alter table export.archive
  add column data_class text
    check (data_class is null or data_class in ('PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'REGULATED'));
comment on column export.archive.data_class is 'dataclass:INTERNAL';

create table export.restricted_folder (
  archive_id            text        not null references export.archive (id),
  tenant_id             text        not null,
  class                 text        not null check (class in ('hr', 'legal', 'collections')),
  folder                text        not null check (char_length(folder) between 1 and 80),
  key_id                text        not null,
  wrapped_key           bytea       not null,
  key_sha256            text        not null check (key_sha256 ~ '^[0-9a-f]{64}$'),
  plaintext_sha256      text        not null check (plaintext_sha256 ~ '^[0-9a-f]{64}$'),
  inner_manifest_sha256 text        not null check (inner_manifest_sha256 ~ '^[0-9a-f]{64}$'),
  created_at            timestamptz not null default now(),
  primary key (archive_id, class)
);
comment on column export.restricted_folder.archive_id is 'dataclass:INTERNAL';
comment on column export.restricted_folder.tenant_id is 'dataclass:INTERNAL';
comment on column export.restricted_folder.class is 'dataclass:INTERNAL';
comment on column export.restricted_folder.folder is 'dataclass:INTERNAL';
comment on column export.restricted_folder.key_id is 'dataclass:INTERNAL';
comment on column export.restricted_folder.wrapped_key is 'dataclass:CONFIDENTIAL';
comment on column export.restricted_folder.key_sha256 is 'dataclass:INTERNAL';
comment on column export.restricted_folder.plaintext_sha256 is 'dataclass:INTERNAL';
comment on column export.restricted_folder.inner_manifest_sha256 is 'dataclass:INTERNAL';
comment on column export.restricted_folder.created_at is 'dataclass:INTERNAL';
alter table export.restricted_folder enable row level security;
alter table export.restricted_folder force row level security;
create policy restricted_folder_tenant on export.restricted_folder for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on export.restricted_folder to app_rw;
grant select on export.restricted_folder to app_ro;

create table export.key_release (
  id           text        primary key check (id ~ '^ekr_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id    text        not null,
  archive_id   text        not null,
  class        text        not null,
  approval_id  text        not null unique,
  requester_id text        not null,
  state        text        not null default 'requested'
    check (state in ('requested', 'released', 'rejected', 'cancelled')),
  key_sha256   text        check (key_sha256 is null or key_sha256 ~ '^[0-9a-f]{64}$'),
  released_at  timestamptz,
  created_at   timestamptz not null default now(),
  foreign key (archive_id, class) references export.restricted_folder (archive_id, class),
  check ((state = 'released') = (released_at is not null))
);
comment on column export.key_release.id is 'dataclass:INTERNAL';
comment on column export.key_release.tenant_id is 'dataclass:INTERNAL';
comment on column export.key_release.archive_id is 'dataclass:INTERNAL';
comment on column export.key_release.class is 'dataclass:INTERNAL';
comment on column export.key_release.approval_id is 'dataclass:INTERNAL';
comment on column export.key_release.requester_id is 'dataclass:INTERNAL';
comment on column export.key_release.state is 'dataclass:INTERNAL';
comment on column export.key_release.key_sha256 is 'dataclass:INTERNAL';
comment on column export.key_release.released_at is 'dataclass:INTERNAL';
comment on column export.key_release.created_at is 'dataclass:INTERNAL';
alter table export.key_release enable row level security;
alter table export.key_release force row level security;
create policy key_release_tenant on export.key_release for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on export.key_release to app_rw;
grant select on export.key_release to app_ro;

create table export.delivery (
  id            text        primary key check (id ~ '^edl_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id     text        not null,
  archive_id    text        not null references export.archive (id),
  target_id     text        not null references export.storage_target (id),
  purpose       text        not null check (purpose in ('TENANT_ARCHIVE', 'REGULATORY_SUBMISSION')),
  state         text        not null
    check (state in ('requested', 'delivering', 'delivered', 'failed', 'rejected', 'cancelled')),
  approval_id   text        unique,
  requested_by  text        not null,
  path          text,
  sha256        text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  remote_size   bigint,
  remote_sha256 text        check (remote_sha256 is null or remote_sha256 ~ '^[0-9a-f]{64}$'),
  error_code    text,
  created_at    timestamptz not null default now(),
  delivered_at  timestamptz,
  check (purpose <> 'REGULATORY_SUBMISSION' or approval_id is not null)
);
create unique index delivery_once on export.delivery (archive_id, target_id) where state = 'delivered';
comment on column export.delivery.id is 'dataclass:INTERNAL';
comment on column export.delivery.tenant_id is 'dataclass:INTERNAL';
comment on column export.delivery.archive_id is 'dataclass:INTERNAL';
comment on column export.delivery.target_id is 'dataclass:INTERNAL';
comment on column export.delivery.purpose is 'dataclass:INTERNAL';
comment on column export.delivery.state is 'dataclass:INTERNAL';
comment on column export.delivery.approval_id is 'dataclass:INTERNAL';
comment on column export.delivery.requested_by is 'dataclass:INTERNAL';
comment on column export.delivery.path is 'dataclass:INTERNAL';
comment on column export.delivery.sha256 is 'dataclass:INTERNAL';
comment on column export.delivery.remote_size is 'dataclass:INTERNAL';
comment on column export.delivery.remote_sha256 is 'dataclass:INTERNAL';
comment on column export.delivery.error_code is 'dataclass:INTERNAL';
comment on column export.delivery.created_at is 'dataclass:INTERNAL';
comment on column export.delivery.delivered_at is 'dataclass:INTERNAL';
alter table export.delivery enable row level security;
alter table export.delivery force row level security;
create policy delivery_tenant on export.delivery for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on export.delivery to app_rw;
grant select on export.delivery to app_ro;
