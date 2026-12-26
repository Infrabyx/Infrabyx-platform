-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'export.inbox', 'export.outbox', 'export.key_release', 'export.restricted_folder', 'export.download_link',
  'export.archive_deletion', 'export.delivery', 'export.archive', 'export.job_part', 'export.export_job',
  'export.storage_target', 'export.approval_step_up'
]);
