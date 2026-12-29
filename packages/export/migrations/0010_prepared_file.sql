-- @infrabyx/export 0010: files that a person uploads to somebody else's portal (Finbyx PR-FBX-929;
-- R1-D-750). Expand-only: two new tables. The bytes are not kept, only their SHA-256: the product builds
-- the file again from its own records, and a different result shows that those have changed.
-- No update and no delete grant: a version and a filing are records.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table export.prepared_file (
  id               text        primary key check (id ~ '^prf_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id        text        not null,
  legal_entity_id  text        check (legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  -- What it is, `las.annex3`, and what it is for, `2027-Q1`.
  series           text        not null check (series ~ '^[a-z][a-z0-9_]{0,31}(\.[a-z][a-z0-9_]{0,31}){1,2}$'),
  ref              text        not null check (ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  version          int         not null check (version >= 1),
  file_name        text        not null check (length(file_name) between 1 and 200 and file_name !~ '[/\\[:cntrl:]]'),
  sha256           text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes            bigint      not null check (bytes > 0),
  built_by         text        not null check (length(built_by) between 1 and 200),
  built_at         timestamptz not null default clock_timestamp(),
  constraint prepared_file_in_tenant unique (tenant_id, id)
);
create unique index prepared_file_version on export.prepared_file
  (tenant_id, coalesce(legal_entity_id, ''), series, ref, version);

create table export.prepared_file_filing (
  id               text        primary key check (id ~ '^prg_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id        text        not null,
  legal_entity_id  text        check (legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  file_id          text        not null,
  portal           text        not null check (length(portal) between 2 and 100),
  -- The number that the portal gave.
  reference        text        not null check (length(reference) between 1 and 200),
  filed_on         date        not null,
  recorded_by      text        not null check (length(recorded_by) between 1 and 200),
  recorded_at      timestamptz not null default clock_timestamp(),
  constraint prepared_file_filing_of foreign key (tenant_id, file_id) references export.prepared_file (tenant_id, id),
  constraint prepared_file_filing_once unique (tenant_id, file_id, portal, reference)
);

comment on table export.prepared_file is 'One version of a file that a person uploads to a portal, by its SHA-256 (PR-FBX-929)';
comment on table export.prepared_file_filing is 'One upload of such a version, as the person recorded it (PR-FBX-929)';
comment on column export.prepared_file.id is 'dataclass:INTERNAL';
comment on column export.prepared_file.tenant_id is 'dataclass:INTERNAL';
comment on column export.prepared_file.legal_entity_id is 'dataclass:INTERNAL';
comment on column export.prepared_file.series is 'dataclass:INTERNAL';
comment on column export.prepared_file.ref is 'dataclass:INTERNAL';
comment on column export.prepared_file.version is 'dataclass:INTERNAL';
comment on column export.prepared_file.file_name is 'dataclass:INTERNAL';
comment on column export.prepared_file.sha256 is 'dataclass:INTERNAL';
comment on column export.prepared_file.bytes is 'dataclass:INTERNAL';
comment on column export.prepared_file.built_by is 'dataclass:INTERNAL';
comment on column export.prepared_file.built_at is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.id is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.tenant_id is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.legal_entity_id is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.file_id is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.portal is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.reference is 'dataclass:CONFIDENTIAL';
comment on column export.prepared_file_filing.filed_on is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.recorded_by is 'dataclass:INTERNAL';
comment on column export.prepared_file_filing.recorded_at is 'dataclass:INTERNAL';

alter table export.prepared_file enable row level security;
alter table export.prepared_file force row level security;
create policy prepared_file_tenant on export.prepared_file for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy prepared_file_entity on export.prepared_file as restrictive for all
  using (tenancy.entity_allowed(legal_entity_id)) with check (tenancy.entity_allowed(legal_entity_id));
alter table export.prepared_file_filing enable row level security;
alter table export.prepared_file_filing force row level security;
create policy prepared_file_filing_tenant on export.prepared_file_filing for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy prepared_file_filing_entity on export.prepared_file_filing as restrictive for all
  using (tenancy.entity_allowed(legal_entity_id)) with check (tenancy.entity_allowed(legal_entity_id));
grant select, insert on export.prepared_file, export.prepared_file_filing to app_rw;
grant select on export.prepared_file, export.prepared_file_filing to app_ro;

-- An erased workspace leaves none of them (0008).
select tenancy.erasure_covers('erase', array['export.prepared_file_filing', 'export.prepared_file']);
