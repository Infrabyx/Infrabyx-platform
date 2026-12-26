-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'notify.inbox', 'notify.outbox', 'notify.reply', 'notify.reply_token', 'notify.inapp_message',
  'notify.delivery', 'notify.notification', 'notify.device_token', 'notify.mailbox_message',
  'notify.mailbox_state', 'notify.reply_drop_daily', 'notify.suppression', 'notify.template_draft',
  'notify.template_notice', 'notify.tenant_template', 'notify.unsubscribe_token'
]);

select tenancy.erasure_covers('stay', array[
  'notify.marketing_consent'
],
  'the proof of consent and of its withdrawal, under a hash of the person');
