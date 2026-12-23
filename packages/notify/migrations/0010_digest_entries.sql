-- infrabyx:no-transaction
-- @infrabyx/notify 0010: which digest an entry went out in (Finbyx PR-FBX-1005 (b)).
-- `delivery.digest_notification_id` names the digest that carried the entry, so the person can open
-- an in-app digest and see each entry's title and link. Null for a delivery sent on its own and for
-- every entry sent before this migration: an older digest shows no entries. Expand-only.
-- Every statement is idempotent; the index is built concurrently (PR-UDF-031), and an invalid one
-- left by a run that stopped part-way is dropped first. Run the migrator again after a failure.
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table notify.delivery add column if not exists digest_notification_id text;
do $$ begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'notify.delivery'::regclass
                    and conname = 'delivery_digest_notification_id_check') then
    alter table notify.delivery add constraint delivery_digest_notification_id_check
      check (digest_notification_id is null or digest_notification_id ~ '^ntf_[0-9A-HJKMNP-TV-Z]{26}$') not valid;
  end if;
end $$;
alter table notify.delivery validate constraint delivery_digest_notification_id_check;
comment on column notify.delivery.digest_notification_id is 'dataclass:INTERNAL';

drop index concurrently if exists notify.delivery_digest_idx;
create index concurrently if not exists delivery_digest_idx
  on notify.delivery (tenant_id, digest_notification_id) where digest_notification_id is not null;
