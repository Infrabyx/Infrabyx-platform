-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'trust.inbox', 'trust.outbox', 'trust.mirror_sync', 'trust.request', 'trust.subscription'
]);

select tenancy.erasure_covers('stay', array[
  'trust.acknowledgement', 'trust.nda_acceptance', 'trust.mirror_document'
],
  'the proof of what was read and accepted, and the document it points to');

select tenancy.erasure_covers('stay', array[
  'trust.provider_incident', 'trust.provider_incident_draft', 'trust.provider_incident_notice',
  'trust.provider_incident_tenant', 'trust.provider_incident_withdrawal'
],
  'the evidence of a provider''s incident, and of who was told');
