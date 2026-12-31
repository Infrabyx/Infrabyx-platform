-- @infrabyx/notify 0017: the clean-up of old messages (Udofin PR-UDF-179; R1-D-806). Off: see
-- tenancy/0066, whose rule it uses. Needs tenancy/0066. Expand-only.
-- The app gets the right to delete, and each table a rule that only lets go what is older than the
-- product's days and 30 more, once the tenant's report is 72 hours old. A message that waits to be sent, or for a
-- person, stays; so does one that can still be answered.
-- `notify.unsubscribe_token`, `notify.suppression` and `notify.marketing_consent` are not touched: a
-- person's no has to last.
set lock_timeout = '5s';
set statement_timeout = '60s';

create policy notification_cleanup on notify.notification as restrictive for delete to app_rw
  using (created_at < (select tenancy.cleanup_before('messages')));
create policy inapp_message_cleanup on notify.inapp_message as restrictive for delete to app_rw
  using (created_at < (select tenancy.cleanup_before('messages')));
create policy reply_cleanup on notify.reply as restrictive for delete to app_rw
  using (received_at < (select tenancy.cleanup_before('messages')));
-- These two have a rule for each verb, and none for deleting.
create policy delivery_cleanup on notify.delivery for delete to app_rw
  using (tenant_id = current_setting('app.tenant_id', true)
         and state not in ('queued', 'digested', 'held')
         and updated_at < (select tenancy.cleanup_before('messages')));
create policy reply_token_cleanup on notify.reply_token for delete to app_rw
  using (tenant_id = current_setting('app.tenant_id', true)
         and expires_at < now()
         and created_at < (select tenancy.cleanup_before('messages')));
grant delete on notify.notification, notify.inapp_message, notify.reply, notify.delivery, notify.reply_token to app_rw;

-- The job finds the tenants with old deliveries; it sees no more of them than before.
grant select (created_at) on notify.delivery to svc_notify_dispatch;
