-- infrabyx:no-transaction
-- @infrabyx/notify 0018: the indexes of the clean-up of old messages (Udofin PR-UDF-179; R1-D-806). For each
-- message that goes, PostgreSQL looks for what still points to it; without these it reads the whole table each
-- time. The last one finds the oldest messages. Built concurrently, so nothing waits. A run that stopped part-way may leave an invalid one, which
-- `if not exists` would keep, so each is dropped first. Run the migrator again after a failure. Expand-only.
set lock_timeout = '5s';
set statement_timeout = '600s';

drop index concurrently if exists notify.inapp_message_notification_idx;
create index concurrently if not exists inapp_message_notification_idx on notify.inapp_message (notification_id);
drop index concurrently if exists notify.reply_token_delivery_idx;
create index concurrently if not exists reply_token_delivery_idx on notify.reply_token (delivery_id);
drop index concurrently if exists notify.reply_hash_idx;
create index concurrently if not exists reply_hash_idx on notify.reply (token_hash);
drop index concurrently if exists notify.notification_age_idx;
create index concurrently if not exists notification_age_idx on notify.notification (tenant_id, created_at);
