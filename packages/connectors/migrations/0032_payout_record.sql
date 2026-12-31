-- @infrabyx/connectors 0032: what two people approved for each payout (owner's yes to steps 1 to 4 of
-- docs/connections/bank-payouts-plan.md, #402; R1-D-782). Expand-only: one table under forced RLS by
-- tenant. Off: nothing writes it while `int.payouts.cashfree.enabled` is false.
-- A row is written before anything leaves. It ties the vendor's transfer to the approval, so one approval
-- pays once, also after a restart. No account number and no name is in it.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.payout_record (
  tenant_id      text        not null,
  -- Our number of the transfer, made from the idempotency key.
  payout_id      text        not null check (length(payout_id) between 1 and 100),
  adapter        text        not null check (adapter ~ '^[a-z][a-z0-9-]{0,63}$'),
  -- The account that pays, by the vendor's name for it.
  account_ref    text        not null check (length(account_ref) between 1 and 200),
  approval_ref   text        not null check (length(approval_ref) between 1 and 200),
  beneficiary_id text        not null check (length(beneficiary_id) between 1 and 200),
  amount_minor   bigint      not null check (amount_minor > 0),
  mode           text        not null check (mode in ('IMPS', 'NEFT', 'RTGS', 'UPI')),
  purpose_ref    text        not null check (length(purpose_ref) between 1 and 500),
  created_at     timestamptz not null default now(),
  -- When it was last sent to the vendor; written before the request leaves.
  sent_at        timestamptz,
  -- When the vendor first showed that it knows the number. From then on it is never sent again.
  known_at       timestamptz,
  primary key (tenant_id, payout_id),
  constraint payout_record_one_per_approval unique (tenant_id, approval_ref)
);

-- What an account sent on one day (the limits of step 2).
create index payout_record_sent on connectors.payout_record (tenant_id, adapter, account_ref, sent_at)
  where sent_at is not null;

comment on column connectors.payout_record.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.payout_record.payout_id is 'dataclass:INTERNAL';
comment on column connectors.payout_record.adapter is 'dataclass:INTERNAL';
comment on column connectors.payout_record.account_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_record.approval_ref is 'dataclass:INTERNAL';
comment on column connectors.payout_record.beneficiary_id is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_record.amount_minor is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_record.mode is 'dataclass:INTERNAL';
comment on column connectors.payout_record.purpose_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_record.created_at is 'dataclass:INTERNAL';
comment on column connectors.payout_record.sent_at is 'dataclass:INTERNAL';
comment on column connectors.payout_record.known_at is 'dataclass:INTERNAL';

alter table connectors.payout_record enable row level security;
alter table connectors.payout_record force row level security;
create policy payout_record_tenant on connectors.payout_record for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.payout_record from public;
-- What was approved never changes, and no row is deleted: only the two times are written.
grant select, insert, update (sent_at, known_at) on connectors.payout_record to app_rw;
grant select on connectors.payout_record to app_ro;

create function connectors.payout_record_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.sent_at, new.known_at) > 0 then
      raise exception 'a payout is noted before it is sent' using errcode = '42501';
    end if;
    new.created_at := clock_timestamp();
    return new;
  end if;
  if (to_jsonb(new) - '{sent_at,known_at}'::text[]) is distinct from (to_jsonb(old) - '{sent_at,known_at}'::text[]) then
    raise exception 'what was approved for a payout stays' using errcode = '42501';
  end if;
  if old.known_at is not null then
    raise exception 'the vendor knows this payout: it is not sent again' using errcode = '42501';
  end if;
  if new.sent_at is distinct from old.sent_at and (new.sent_at is null or new.sent_at <= old.sent_at) then
    raise exception 'a payout is sent later than before' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function connectors.payout_record_rules() from public;
create trigger payout_record_rules before insert or update on connectors.payout_record
  for each row execute function connectors.payout_record_rules();

-- Deleting nothing is the cautious answer until the owner names a period (question #411).
select tenancy.erasure_covers('stay', array['connectors.payout_record'],
  'the record of money that was paid, and of who approved it: ids and an amount, no name and no account number');
