-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'cms.inbox', 'cms.outbox', 'cms.approval', 'cms.preview_token', 'cms.resource_version',
  'cms.resource_download', 'cms.revision', 'cms.content_item', 'cms.claim', 'cms.form_submission',
  'cms.library_submission', 'cms.library_template_version', 'cms.media', 'cms.policy_notice',
  'cms.policy_instance', 'cms.policy_set', 'cms.redirect', 'cms.tenant_content'
]);
