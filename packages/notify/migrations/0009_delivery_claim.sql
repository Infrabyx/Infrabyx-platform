-- infrabyx:no-transaction
-- @infrabyx/notify 0009: one worker per delivery (Operations Hub PR-OH-22 (4); R1-D-543).
-- `delivery.claimed_until` is set, in a transaction of its own, by the worker that takes a queued
-- delivery; no other worker takes it before that time, so two dispatchers never send one message
-- twice. `inapp_message.delivery_id` names the delivery a message came from and is unique, so a
-- message is in a person's list once even if its delivery is tried again. Expand-only: existing
-- rows keep null in both, and nothing already in a list is removed.
-- Every statement is idempotent and the check is validated without blocking writes. The index is
-- built concurrently (PR-UDF-031); a run that stopped part-way may leave an invalid one, which
-- `if not exists` would keep, so it is dropped first. Run the migrator again after a failure.
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table notify.delivery add column if not exists claimed_until timestamptz;
comment on column notify.delivery.claimed_until is 'dataclass:INTERNAL';

alter table notify.inapp_message add column if not exists delivery_id text;
do $$ begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'notify.inapp_message'::regclass
                    and conname = 'inapp_message_delivery_id_check') then
    alter table notify.inapp_message add constraint inapp_message_delivery_id_check
      check (delivery_id is null or delivery_id ~ '^dlv_[0-9A-HJKMNP-TV-Z]{26}$') not valid;
  end if;
end $$;
alter table notify.inapp_message validate constraint inapp_message_delivery_id_check;
comment on column notify.inapp_message.delivery_id is 'dataclass:INTERNAL';

drop index concurrently if exists notify.inapp_message_delivery_unique_idx;
create unique index concurrently if not exists inapp_message_delivery_unique_idx
  on notify.inapp_message (delivery_id) where delivery_id is not null;
