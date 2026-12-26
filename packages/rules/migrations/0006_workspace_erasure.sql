-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'rules.inbox', 'rules.outbox', 'rules.decision_log', 'rules.parameter_schedule_version',
  'rules.parameter_schedule', 'rules.simulation_run', 'rules.rule_set_version', 'rules.rule_set'
]);
