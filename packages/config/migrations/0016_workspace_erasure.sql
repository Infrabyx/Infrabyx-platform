-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'config.inbox', 'config.outbox', 'config.saved_view', 'config.table_layout', 'config.ui_preference',
  'config.setting_change', 'config.setting_version', 'config.setting_value'
]);

select tenancy.erasure_covers('stay', array[
  'config.setting_erasure'
],
  'the evidence that a person''s own settings were erased: ids and counts');

select tenancy.erasure_covers('shared', array[
  'config.flag_snapshot', 'config.flag_value', 'config.setting_rule'
],
  'settings of the installation: no row belongs to a workspace');
