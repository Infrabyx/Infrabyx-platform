-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'consent.inbox', 'consent.outbox'
]);

select tenancy.erasure_covers('stay', array[
  'consent.record', 'consent.purpose_record', 'consent.purpose_notice', 'consent.notice_set',
  'consent.surface_copy', 'consent.text', 'consent.acceptance', 'consent.subject_status',
  'consent.purge_report', 'consent.purpose_purge_run'
],
  'the consent ledger and the proof of consent: kept under hashes of the persons until their own date');

select tenancy.erasure_covers('stay', array[
  'consent.rights_request', 'consent.rights_entry'
],
  'the evidence of a person''s request and of its answer, sealed, in their own words');
