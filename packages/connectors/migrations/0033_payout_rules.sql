-- @infrabyx/connectors 0033: who may be paid from an account, and the stop of its payouts (step 2 of
-- docs/connections/bank-payouts-plan.md; R1-D-783). Expand-only: two tables under forced RLS by tenant.
-- Off: nothing writes them while `int.payouts.cashfree.enabled` is false.
-- No name and no account number is in them: a receiver is a hash of the product's own reference and the
-- vendor's number for the account.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.payout_receiver (
  tenant_id       text        not null,
  id              text        not null check (length(id) between 1 and 100),
  adapter         text        not null check (adapter ~ '^[a-z][a-z0-9-]{0,63}$'),
  account_ref     text        not null check (length(account_ref) between 1 and 200),
  -- SHA-256 of the product's reference for the person or the supplier.
  receiver_hash   text        not null check (receiver_hash ~ '^[0-9a-f]{64}$'),
  beneficiary_id  text        not null check (length(beneficiary_id) between 1 and 200),
  -- The vendor's reference of the check of the account and its name.
  check_ref       text        not null check (length(check_ref) between 1 and 200),
  added_at        timestamptz not null default now(),
  payable_from    timestamptz not null,
  ended_at        timestamptz,
  primary key (tenant_id, id)
);
-- One at a time for each receiver and account that pays.
create unique index payout_receiver_active on connectors.payout_receiver
  (tenant_id, adapter, account_ref, receiver_hash) where ended_at is null;
create index payout_receiver_beneficiary on connectors.payout_receiver
  (tenant_id, adapter, beneficiary_id);
create index payout_receiver_person on connectors.payout_receiver (tenant_id, receiver_hash);

create table connectors.payout_stop (
  tenant_id     text        not null,
  id            text        not null check (length(id) between 1 and 100),
  adapter       text        not null check (adapter ~ '^[a-z][a-z0-9-]{0,63}$'),
  account_ref   text        not null check (length(account_ref) between 1 and 200),
  stopped_by    text        not null check (length(stopped_by) between 1 and 200),
  stopped_at    timestamptz not null default now(),
  released_by   text        check (length(released_by) between 1 and 200),
  -- The request that two people approved.
  release_ref   text        check (length(release_ref) between 1 and 200),
  released_at   timestamptz,
  primary key (tenant_id, id),
  constraint payout_stop_released check (num_nonnulls(released_by, release_ref, released_at) in (0, 3))
);
create unique index payout_stop_open on connectors.payout_stop (tenant_id, adapter, account_ref)
  where released_at is null;

comment on column connectors.payout_receiver.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.payout_receiver.id is 'dataclass:INTERNAL';
comment on column connectors.payout_receiver.adapter is 'dataclass:INTERNAL';
comment on column connectors.payout_receiver.account_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_receiver.receiver_hash is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_receiver.beneficiary_id is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_receiver.check_ref is 'dataclass:INTERNAL';
comment on column connectors.payout_receiver.added_at is 'dataclass:INTERNAL';
comment on column connectors.payout_receiver.payable_from is 'dataclass:INTERNAL';
comment on column connectors.payout_receiver.ended_at is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.id is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.adapter is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.account_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_stop.stopped_by is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.stopped_at is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.released_by is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.release_ref is 'dataclass:INTERNAL';
comment on column connectors.payout_stop.released_at is 'dataclass:INTERNAL';

alter table connectors.payout_receiver enable row level security;
alter table connectors.payout_receiver force row level security;
create policy payout_receiver_tenant on connectors.payout_receiver for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
alter table connectors.payout_stop enable row level security;
alter table connectors.payout_stop force row level security;
create policy payout_stop_tenant on connectors.payout_stop for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.payout_receiver, connectors.payout_stop from public;
grant select, insert, update (ended_at) on connectors.payout_receiver to app_rw;
grant select, insert, update (released_by, release_ref, released_at) on connectors.payout_stop to app_rw;
grant select on connectors.payout_receiver, connectors.payout_stop to app_ro;

-- A receiver's changed account waits a day at least, whatever the software asks for and whichever
-- account pays. The same one for another account that pays waits as long as it does already.
create function connectors.payout_receiver_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if new.ended_at is not null then
      raise exception 'a receiver starts active' using errcode = '42501';
    end if;
    new.added_at := clock_timestamp();
    if new.payable_from < new.added_at + interval '24 hours' and exists (
      select 1 from connectors.payout_receiver r
       where r.tenant_id = new.tenant_id and r.receiver_hash = new.receiver_hash)
       and not exists (
      select 1 from connectors.payout_receiver r
       where r.tenant_id = new.tenant_id and r.receiver_hash = new.receiver_hash
         and r.adapter = new.adapter and r.beneficiary_id = new.beneficiary_id
         and r.ended_at is null and r.payable_from <= new.payable_from) then
      raise exception 'a changed account waits 24 hours' using errcode = '42501';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - 'ended_at') is distinct from (to_jsonb(old) - 'ended_at')
     or old.ended_at is not null or new.ended_at is null then
    raise exception 'a receiver is ended once and stays as it was' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function connectors.payout_receiver_rules() from public;
create trigger payout_receiver_rules before insert or update on connectors.payout_receiver
  for each row execute function connectors.payout_receiver_rules();

create function connectors.payout_stop_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if new.released_at is not null then
      raise exception 'a stop is released later' using errcode = '42501';
    end if;
    new.stopped_at := clock_timestamp();
    return new;
  end if;
  if (to_jsonb(new) - '{released_by,release_ref,released_at}'::text[])
       is distinct from (to_jsonb(old) - '{released_by,release_ref,released_at}'::text[])
     or old.released_at is not null or new.released_at is null then
    raise exception 'a stop is released once and stays as it was' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function connectors.payout_stop_rules() from public;
create trigger payout_stop_rules before insert or update on connectors.payout_stop
  for each row execute function connectors.payout_stop_rules();

-- Deleting nothing is the cautious answer until the owner names a period (question #411).
select tenancy.erasure_covers('stay', array['connectors.payout_receiver'],
  'which account could be paid from when: a hash and the vendor''s numbers, no name and no account number');
select tenancy.erasure_covers('stay', array['connectors.payout_stop'],
  'who stopped payouts and who released them: ids of staff');
