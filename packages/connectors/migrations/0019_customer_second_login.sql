-- @infrabyx/connectors 0019: a second login on one customer account (EquatorCl PR-EQ-013,
-- R1-D-557). Expand-only: one new table under forced RLS by tenant. A row says that a login, kept
-- as a hash, leads to an account that already has a first login at the identity service. One row
-- per login and one per account, so an account has at most two logins.
-- Rows are written by the customer store only, each in a kernel transaction that ledgers it without
-- the login. A row is removed when its login is removed, replaced or retired, or when the account
-- closes: the trigger refuses any other delete.
-- A new row is pending (`confirmed_at` null) while the identity service is asked whether the login
-- has an account of its own. It is then confirmed, or removed; a pending row left by a stopped
-- process leads nowhere and is removed by the next link. The only update is that confirmation.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.customer_second_login (
  tenant_id   text        not null,
  login_hash  text        not null check (login_hash ~ '^[0-9a-f]{64}$'),
  user_id     text        not null check (length(user_id) between 1 and 200),
  channel     text        not null check (channel in ('sms', 'whatsapp', 'email')),
  hint        text        not null check (length(hint) between 1 and 80),
  linked_at   timestamptz not null,
  confirmed_at timestamptz,
  primary key (tenant_id, login_hash),
  unique (tenant_id, user_id)
);
comment on column connectors.customer_second_login.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.customer_second_login.login_hash is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_second_login.user_id is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_second_login.channel is 'dataclass:INTERNAL';
comment on column connectors.customer_second_login.hint is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_second_login.linked_at is 'dataclass:INTERNAL';
comment on column connectors.customer_second_login.confirmed_at is 'dataclass:INTERNAL';

create function connectors.customer_second_login_delete_guard() returns trigger
  language plpgsql set search_path = pg_catalog as $$
begin
  if current_setting('app.action', true) in
     ('identity.customer.login.unlink', 'identity.customer.login.replace') then
    return old;
  end if;
  if old.confirmed_at is null
     and current_setting('app.action', true) = 'identity.customer.login.link' then
    return old;
  end if;
  raise exception 'connectors.customer_second_login is deleted only when a login is removed'
    using errcode = '42501';
end $$;
create trigger customer_second_login_delete_guard
  before delete on connectors.customer_second_login
  for each row execute function connectors.customer_second_login_delete_guard();

create function connectors.customer_second_login_update_guard() returns trigger
  language plpgsql set search_path = pg_catalog as $$
begin
  if old.confirmed_at is null and new.confirmed_at is not null
     and current_setting('app.action', true) = 'identity.customer.login.confirm' then
    return new;
  end if;
  raise exception 'connectors.customer_second_login changes only once, when it is confirmed'
    using errcode = '42501';
end $$;
create trigger customer_second_login_update_guard
  before update on connectors.customer_second_login
  for each row execute function connectors.customer_second_login_update_guard();

alter table connectors.customer_second_login enable row level security;
alter table connectors.customer_second_login force row level security;
create policy customer_second_login_tenant on connectors.customer_second_login for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));

grant select, insert, delete on connectors.customer_second_login to app_rw;
grant update (confirmed_at) on connectors.customer_second_login to app_rw;
grant select on connectors.customer_second_login to app_ro;
