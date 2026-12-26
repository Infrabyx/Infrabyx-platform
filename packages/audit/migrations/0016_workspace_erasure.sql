-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'audit.outbox'
]);

select tenancy.erasure_covers('stay', array[
  'audit.anchor', 'audit.batch_member', 'audit.capture_head', 'audit.capture_lane',
  'audit.capture_retirement', 'audit.chain_head', 'audit.ledger', 'audit.ledger_lane',
  'audit.security_event'
],
  'the audit ledger and what proves it are never changed: ids, hashes and times');

select tenancy.erasure_covers('stay', array[
  'audit.capture'
],
  'the edit log that the law asks for: it keeps the old values of every table it covers, also of rows that went');

select tenancy.erasure_covers('shared', array[
  'audit.capture_table', 'audit.lane_setting'
],
  'settings of the ledger: no row belongs to a workspace');

-- A break in the ledger of a closed workspace is still told: ids and a reason, about nobody.
drop policy if exists workspace_open_svc_outbox_relay on audit.outbox;
