-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'vidhi.inbox', 'vidhi.outbox', 'vidhi.autonomy_event', 'vidhi.autonomy_grant', 'vidhi.digest',
  'vidhi.feedback', 'vidhi.notebook_output', 'vidhi.notebook_share', 'vidhi.notebook_source',
  'vidhi.notebook', 'vidhi.qa_sample', 'vidhi.schedule_run', 'vidhi.schedule', 'vidhi.skill_state',
  'vidhi.task_step', 'vidhi.task', 'vidhi.mission'
]);
