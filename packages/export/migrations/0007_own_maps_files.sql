-- @infrabyx/export 0007: a product's own export maps, and files carried in an archive (Operations Hub
-- PR-OH-35, LawDocs PR-LD-25; R1-D-605). Expand-only: four nullable columns, empty for every job
-- that uses neither.
-- (1) `own_map`: the own map a job runs under, by its name before `-EXPORT-`; null for the main map.
-- (2) `subject_ref`: the id of the one subject it was asked for (an id, never a name).
-- (3) `files_attached`, `files_left_out`: files carried beside the tables, and files listed as left out.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table export.export_job
  add column own_map        text    check (own_map is null or own_map ~ '^[A-Z][A-Z0-9]{1,9}$'),
  add column subject_ref    text    check (subject_ref is null or (own_map is not null and subject_ref ~ '^[A-Za-z0-9_:-]{1,64}$')),
  add column files_attached integer check (files_attached is null or files_attached >= 0),
  add column files_left_out integer check (files_left_out is null or files_left_out >= 0);
comment on column export.export_job.own_map is 'dataclass:INTERNAL';
comment on column export.export_job.subject_ref is 'dataclass:INTERNAL';
comment on column export.export_job.files_attached is 'dataclass:INTERNAL';
comment on column export.export_job.files_left_out is 'dataclass:INTERNAL';
