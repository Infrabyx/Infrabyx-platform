-- infrabyx:no-transaction
-- @infrabyx/notify 0009: one worker per delivery (Operations Hub PR-OH-22 (4); R1-D-543).
-- `delivery.claimed_until` is set, in a transaction of its own, by the worker that takes a queued
-- delivery; no other worker takes it before that time, so two dispatchers never send one message
-- twice. `inapp_message.delivery_id` names the delivery a message came from and is unique, so a
-- message is in a person's list once even if its delivery is tried again. Expand-only: existing
-- rows keep null in both, and nothing already in a list is removed.
-- Every statement is idempotent; the index is built concurrently (PR-UDF-031). If a run fails
-- part-way, drop an invalid index with DROP INDEX CONCURRENTLY IF EXISTS before re-running.
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table notify.delivery add column if not exists claimed_until timestamptz;
comment on column notify.delivery.claimed_until is 'dataclass:INTERNAL';

alter table notify.inapp_message add column if not exists delivery_id text
  check (delivery_id is null or delivery_id ~ '^dlv_[0-9A-HJKMNP-TV-Z]{26}$');
comment on column notify.inapp_message.delivery_id is 'dataclass:INTERNAL';

create unique index concurrently if not exists inapp_message_delivery_unique_idx
  on notify.inapp_message (delivery_id) where delivery_id is not null;
