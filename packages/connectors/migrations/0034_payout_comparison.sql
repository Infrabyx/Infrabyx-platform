-- @infrabyx/connectors 0034: the daily comparison of payouts with the account's statement, and each
-- difference until a person closes it (step 3 of docs/connections/bank-payouts-plan.md; R1-D-784).
-- Expand-only: four tables under forced RLS by tenant. No text of the statement is kept.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.payout_comparison (
  tenant_id    text        not null,
  id           text        not null check (length(id) between 1 and 100),
  adapter      text        not null check (adapter ~ '^[a-z][a-z0-9-]{0,63}$'),
  account_ref  text        not null check (length(account_ref) between 1 and 200),
  from_day     date        not null,
  to_day       date        not null check (to_day >= from_day),
  lines        integer     not null check (lines >= 0),
  payouts      integer     not null check (payouts >= 0),
  -- Payouts about which the vendor said nothing in this run; its last answer counts.
  unanswered   integer     not null check (unanswered >= 0),
  -- Debits that wait for the reference of a payout, for five days at most.
  held         integer     not null check (held >= 0),
  differences  integer     not null check (differences >= 0),
  ran_at       timestamptz not null default now(),
  primary key (tenant_id, id)
);
create index payout_comparison_day on connectors.payout_comparison
  (tenant_id, adapter, account_ref, to_day);

-- What the vendor said last about a payout, and since when.
create table connectors.payout_standing (
  tenant_id  text not null,
  payout_id  text not null,
  state      text not null check (state in ('accepted', 'processing', 'settled', 'failed', 'reversed',
    'mismatch', 'seen_before', 'unshown')),
  since      date not null,
  utr        text check (length(utr) between 1 and 100),
  primary key (tenant_id, payout_id),
  foreign key (tenant_id, payout_id) references connectors.payout_record (tenant_id, payout_id)
);
create index payout_standing_utr on connectors.payout_standing (tenant_id, utr) where utr is not null;

-- The lines of the statements that belong to a payout, so that a second debit is seen months later.
create table connectors.payout_line (
  tenant_id     text   not null,
  adapter       text   not null check (adapter ~ '^[a-z][a-z0-9-]{0,63}$'),
  account_ref   text   not null check (length(account_ref) between 1 and 200),
  -- The bank's number of the line; some banks begin again each month.
  line_ref      text   not null check (length(line_ref) between 1 and 200),
  booked_on     date   not null,
  payout_id     text   not null,
  direction     text   not null check (direction in ('debit', 'credit')),
  amount_minor  bigint not null check (amount_minor > 0),
  primary key (tenant_id, adapter, account_ref, booked_on, line_ref),
  foreign key (tenant_id, payout_id) references connectors.payout_record (tenant_id, payout_id)
);
create index payout_line_payout on connectors.payout_line (tenant_id, payout_id);

create table connectors.payout_difference (
  tenant_id       text        not null,
  id              text        not null check (length(id) between 1 and 100),
  run_id          text        not null,
  adapter         text        not null check (adapter ~ '^[a-z][a-z0-9-]{0,63}$'),
  account_ref     text        not null check (length(account_ref) between 1 and 200),
  kind            text        not null check (kind in ('unknown_debit', 'paid_twice', 'late_debit', 'amount_differs',
    'failed_but_paid', 'paid_but_missing', 'return_missing', 'returned_unnoticed', 'open_too_long',
    'never_left', 'no_answer', 'vendor_mismatch', 'seen_before')),
  payout_id       text        check (length(payout_id) between 1 and 100),
  -- The bank's number of the line, and its day.
  line_ref        text        check (length(line_ref) between 1 and 200),
  booked_on       date,
  expected_minor  bigint      check (expected_minor > 0),
  found_minor     bigint      check (found_minor > 0),
  found_at        timestamptz not null default now(),
  -- When a person was told of it.
  told_at         timestamptz,
  closed_at       timestamptz,
  closed_by       text        check (length(closed_by) between 1 and 200),
  closed_as       text        check (closed_as in ('explained', 'corrected', 'returned', 'bank_error')),
  primary key (tenant_id, id),
  foreign key (tenant_id, run_id) references connectors.payout_comparison (tenant_id, id),
  constraint payout_difference_line check ((line_ref is null) = (booked_on is null)),
  constraint payout_difference_about check (num_nonnulls(payout_id, line_ref) > 0),
  constraint payout_difference_closed check (num_nonnulls(closed_at, closed_by, closed_as) in (0, 3))
);
-- The same difference is found once, also after a person closed it.
create unique index payout_difference_once on connectors.payout_difference
  (tenant_id, adapter, account_ref, kind, coalesce(payout_id, ''), coalesce(line_ref, ''),
   coalesce(booked_on, '-infinity'::date));
create index payout_difference_open on connectors.payout_difference
  (tenant_id, adapter, account_ref, found_at) where closed_at is null;

comment on column connectors.payout_comparison.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.id is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.adapter is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.account_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_comparison.from_day is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.to_day is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.lines is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.payouts is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.unanswered is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.held is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.differences is 'dataclass:INTERNAL';
comment on column connectors.payout_comparison.ran_at is 'dataclass:INTERNAL';
comment on column connectors.payout_standing.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.payout_standing.payout_id is 'dataclass:INTERNAL';
comment on column connectors.payout_standing.state is 'dataclass:INTERNAL';
comment on column connectors.payout_standing.since is 'dataclass:INTERNAL';
comment on column connectors.payout_standing.utr is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_line.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.payout_line.adapter is 'dataclass:INTERNAL';
comment on column connectors.payout_line.account_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_line.line_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_line.booked_on is 'dataclass:INTERNAL';
comment on column connectors.payout_line.payout_id is 'dataclass:INTERNAL';
comment on column connectors.payout_line.direction is 'dataclass:INTERNAL';
comment on column connectors.payout_line.amount_minor is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_difference.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.id is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.run_id is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.adapter is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.account_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_difference.kind is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.payout_id is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.line_ref is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_difference.booked_on is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.expected_minor is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_difference.found_minor is 'dataclass:CONFIDENTIAL';
comment on column connectors.payout_difference.found_at is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.told_at is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.closed_at is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.closed_by is 'dataclass:INTERNAL';
comment on column connectors.payout_difference.closed_as is 'dataclass:INTERNAL';

alter table connectors.payout_comparison enable row level security;
alter table connectors.payout_comparison force row level security;
create policy payout_comparison_tenant on connectors.payout_comparison for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
alter table connectors.payout_standing enable row level security;
alter table connectors.payout_standing force row level security;
create policy payout_standing_tenant on connectors.payout_standing for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
alter table connectors.payout_line enable row level security;
alter table connectors.payout_line force row level security;
create policy payout_line_tenant on connectors.payout_line for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
alter table connectors.payout_difference enable row level security;
alter table connectors.payout_difference force row level security;
create policy payout_difference_tenant on connectors.payout_difference for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.payout_comparison, connectors.payout_standing, connectors.payout_line,
  connectors.payout_difference from public;
grant select, insert on connectors.payout_comparison, connectors.payout_line to app_rw;
grant select, insert, update (state, since, utr) on connectors.payout_standing to app_rw;
grant select, insert, update (told_at, closed_at, closed_by, closed_as) on connectors.payout_difference to app_rw;
grant select on connectors.payout_comparison, connectors.payout_standing, connectors.payout_line,
  connectors.payout_difference to app_ro;

create function connectors.payout_comparison_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.to_day >= (clock_timestamp() at time zone 'Asia/Kolkata')::date then
    raise exception 'a day is compared when it is over' using errcode = '42501';
  end if;
  new.ran_at := clock_timestamp();
  return new;
end $$;
revoke all on function connectors.payout_comparison_rules() from public;
create trigger payout_comparison_rules before insert on connectors.payout_comparison
  for each row execute function connectors.payout_comparison_rules();

create function connectors.payout_difference_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.told_at, new.closed_at) > 0 then
      raise exception 'a difference is told and closed later' using errcode = '42501';
    end if;
    new.found_at := clock_timestamp();
    return new;
  end if;
  -- Told once; the time of it changes nothing else.
  if old.told_at is null and new.told_at is not null
     and to_jsonb(new) - 'told_at' = to_jsonb(old) - 'told_at' then
    return new;
  end if;
  if (to_jsonb(new) - '{closed_at,closed_by,closed_as}'::text[])
       is distinct from (to_jsonb(old) - '{closed_at,closed_by,closed_as}'::text[])
     or old.closed_at is not null or new.closed_at is null then
    raise exception 'a difference is closed once and stays as it was' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function connectors.payout_difference_rules() from public;
create trigger payout_difference_rules before insert or update on connectors.payout_difference
  for each row execute function connectors.payout_difference_rules();

-- Deleting nothing is the cautious answer until the owner names a period (question #411).
select tenancy.erasure_covers('stay', array['connectors.payout_comparison', 'connectors.payout_standing',
  'connectors.payout_line', 'connectors.payout_difference'],
  'what was compared and found about money that was paid: numbers and amounts, no name and no text of the statement');
