-- @infrabyx/connectors 0022: the second factor of a customer (LawDocs PR-LD-12 and PR-LD-28, R1-D-636;
-- threat model §3.344). Expand-only: three nullable columns on `connectors.customer_device` and one
-- new table under forced RLS by tenant. The factors themselves are kept by the identity service.
--   signed_in_with  `passkey` when the session began with one; null, as before, for a code;
--   factor_at       when a passkey or an app code was last shown on the session;
--   factor_acr      which: `passkey` or `app`. Both are null again when a factor was removed.
-- `customer_factor_reset`: a person who lost every factor asks, a colleague confirms, and after a
-- wait the person finishes. One open request per account. A row is made open, is confirmed once,
-- and ends once: the triggers refuse everything else, and no role may delete one. It holds ids,
-- times and the thumbprint of a device key only.
-- The rows `factor-hold:<account>` in `customer_otp_challenge` keep an account for one device while
-- it has no factor: they get an index, and go with the challenges (0005).
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table connectors.customer_device add column signed_in_with text check (signed_in_with = 'passkey');
alter table connectors.customer_device add column factor_at timestamptz;
alter table connectors.customer_device add column factor_acr text
  check (factor_acr in ('app', 'passkey'));
alter table connectors.customer_device add constraint customer_device_factor
  check ((factor_at is null) = (factor_acr is null)) not valid;
alter table connectors.customer_device validate constraint customer_device_factor;
comment on column connectors.customer_device.signed_in_with is 'dataclass:INTERNAL';
comment on column connectors.customer_device.factor_at is 'dataclass:INTERNAL';
comment on column connectors.customer_device.factor_acr is 'dataclass:INTERNAL';

create table connectors.customer_factor_reset (
  id            text        primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  tenant_id     text        not null,
  user_id       text        not null check (length(user_id) between 1 and 200),
  -- The key of the device that asked, which alone may finish. No role may update it.
  jkt           text        not null check (jkt ~ '^[A-Za-z0-9_-]{43}$'),
  requested_at  timestamptz not null,
  confirmed_by  text        check (length(confirmed_by) between 1 and 200),
  confirmed_at  timestamptz,
  opens_at      timestamptz,
  expires_at    timestamptz not null,
  ended_at      timestamptz,
  end_reason    text        check (end_reason in ('done', 'cancelled', 'factor_shown', 'expired')),
  check ((confirmed_by is null) = (confirmed_at is null)
     and (confirmed_by is null) = (opens_at is null)),
  check (confirmed_by <> user_id),
  -- The wait is at least a day, whatever the setting or a caller says.
  check (opens_at >= confirmed_at + interval '24 hours'),
  check (expires_at > requested_at and (opens_at is null or expires_at > opens_at)),
  check ((ended_at is null) = (end_reason is null))
);
comment on column connectors.customer_factor_reset.id is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.user_id is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_factor_reset.jkt is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.requested_at is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.confirmed_by is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_factor_reset.confirmed_at is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.opens_at is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.expires_at is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.ended_at is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.end_reason is 'dataclass:INTERNAL';
create unique index customer_factor_reset_open_idx
  on connectors.customer_factor_reset (tenant_id, user_id) where ended_at is null;

create function connectors.customer_factor_reset_guard() returns trigger
  language plpgsql set search_path = pg_catalog as $$
declare
  act text := current_setting('app.action', true);
begin
  if tg_op = 'INSERT' then
    if act = 'identity.customer.factor.reset.request'
       and new.confirmed_by is null and new.ended_at is null then
      return new;
    end if;
  elsif old.ended_at is null then
    if act = 'identity.customer.factor.reset.confirm'
       and old.confirmed_by is null and new.confirmed_by is not null and new.ended_at is null
       -- Now: a time in the past would make the wait shorter than it says.
       and new.confirmed_at between clock_timestamp() - interval '5 minutes'
                                and clock_timestamp() + interval '5 minutes' then
      return new;
    end if;
    -- Ending changes nothing else. A factor that is shown and a new request end one too.
    if act in ('identity.customer.factor.reset.end', 'identity.customer.factor.reset.request',
               'identity.customer.device.factor')
       and new.ended_at is not null
       and new.confirmed_by is not distinct from old.confirmed_by
       and new.confirmed_at is not distinct from old.confirmed_at
       and new.opens_at is not distinct from old.opens_at
       and new.expires_at = old.expires_at then
      return new;
    end if;
  end if;
  raise exception 'connectors.customer_factor_reset is requested, confirmed once and ended once'
    using errcode = '42501';
end $$;
create trigger customer_factor_reset_guard
  before insert or update on connectors.customer_factor_reset
  for each row execute function connectors.customer_factor_reset_guard();

create index customer_otp_challenge_hold_idx on connectors.customer_otp_challenge (tenant_id, user_id)
  where user_id like 'factor-hold:%';

alter table connectors.customer_factor_reset enable row level security;
alter table connectors.customer_factor_reset force row level security;
create policy customer_factor_reset_tenant on connectors.customer_factor_reset for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));

grant select, insert on connectors.customer_factor_reset to app_rw;
grant update (confirmed_by, confirmed_at, opens_at, expires_at, ended_at, end_reason)
  on connectors.customer_factor_reset to app_rw;
grant select on connectors.customer_factor_reset to app_ro;
