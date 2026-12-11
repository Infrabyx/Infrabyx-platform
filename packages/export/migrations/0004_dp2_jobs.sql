-- @infrabyx/export 0004: DP2 export jobs, first half (Finbyx PR-FBX-913; R1-fbx-913-plan; R1-D-435).
-- Expand-only: two checks widened in place, nothing else. The job state check admits `approved`,
-- `snapshot`, `render`, `package`, `sign`, `deliver`, `confirmed`, `rejected`, `cancelled` and
-- `expired` beside the four of 0001, which stay valid for existing rows; the archive standard check
-- admits 1.1 beside 1.0. The new columns and tables are in 0005.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table export.export_job drop constraint export_job_state_check;
alter table export.export_job add constraint export_job_state_check check (state in (
  'requested', 'running', 'completed', 'failed',
  'approved', 'snapshot', 'render', 'package', 'sign', 'deliver', 'confirmed',
  'rejected', 'cancelled', 'expired'
));
alter table export.archive drop constraint archive_archive_standard_version_check;
alter table export.archive add constraint archive_archive_standard_version_check
  check (archive_standard_version in ('1.0', '1.1'));
