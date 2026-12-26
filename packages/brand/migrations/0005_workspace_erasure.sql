-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'brand.inbox', 'brand.outbox', 'brand.tenant_host', 'brand.tenant_layer_draft',
  'brand.tenant_layer_version', 'brand.host', 'brand.pack_revision', 'brand.pack'
]);
