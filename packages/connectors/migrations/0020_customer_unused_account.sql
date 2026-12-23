-- @infrabyx/connectors 0020: accounts that nobody ever signed in to (owner answer #340 (2),
-- R1-D-581). Expand-only: one new table under forced RLS by tenant.
-- A row is positive evidence: this account was opened by a request for a code, and no sign-in has
-- finished since. `customer_device` cannot show it, because a device is deleted at sign-out.
-- The trigger below deletes the row when the account's first device is written, whichever version of
-- the application writes it. An account without a row counts as used.
-- `claimed_at` is set while the account is being closed so that its login can be linked elsewhere:
-- no device can be written for it in those three minutes. An abandoned claim lapses.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.customer_unused_account (
  tenant_id  text        not null,
  user_id    text        not null check (length(user_id) between 1 and 200),
  opened_at  timestamptz not null default now(),
  claimed_at timestamptz,
  primary key (tenant_id, user_id)
);
comment on column connectors.customer_unused_account.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.customer_unused_account.user_id is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_unused_account.opened_at is 'dataclass:INTERNAL';
comment on column connectors.customer_unused_account.claimed_at is 'dataclass:INTERNAL';

alter table connectors.customer_unused_account enable row level security;
alter table connectors.customer_unused_account force row level security;
create policy customer_unused_account_tenant on connectors.customer_unused_account for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));

grant select, insert, delete on connectors.customer_unused_account to app_rw;
grant update (claimed_at) on connectors.customer_unused_account to app_rw;
grant select on connectors.customer_unused_account to app_ro;

-- Runs as the caller, in the tenant of the device. The row lock makes a sign-in and a claim wait for
-- each other, so one of the two always sees what the other did.
create function connectors.customer_device_first_use() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  v_claimed timestamptz;
begin
  select u.claimed_at into v_claimed
    from connectors.customer_unused_account u
   where u.tenant_id = new.tenant_id and u.user_id = new.user_id
   for update;
  if not found then
    return new;
  end if;
  if v_claimed > clock_timestamp() - interval '3 minutes' then
    raise exception 'connectors.customer_device: the account is being closed'
      using errcode = '55006';
  end if;
  delete from connectors.customer_unused_account u
   where u.tenant_id = new.tenant_id and u.user_id = new.user_id;
  return new;
end $$;
create trigger customer_device_first_use
  before insert on connectors.customer_device
  for each row execute function connectors.customer_device_first_use();
