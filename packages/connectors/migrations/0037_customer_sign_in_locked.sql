-- @infrabyx/connectors 0037: the records of sign-ins that are locked until their days are over (the owner's
-- decision of 31 December 2026 on OWNER-QUESTIONS #423; R1-D-817). Expand-only: one new, empty table. It is
-- written only where a product keeps the record of its sign-ins for longer (PR-UDF-181).
-- "Sign out everywhere", the removal of a device and the erasure of an account take the rows out of the tables
-- of the sign-in, as before. Their record moves here: the account, the browser's key, the times and what a code
-- was for; never a hash of a code or of a login, a session or an address.
-- Nobody sees a row in ordinary work. It is visible in three kinds of transaction: when a person opens the
-- records for a legal hold or an authority's written order, in the daily clean-up, and in an erasure, which
-- counts them. Only the clean-up deletes, and the erasure of a whole workspace.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.customer_sign_in_locked (
  id         uuid        primary key default gen_random_uuid(),
  tenant_id  text        not null,
  user_id    text        not null check (length(user_id) between 1 and 200),
  what       text        not null check (what in ('code', 'browser')),
  jkt        text        not null check (jkt ~ '^[A-Za-z0-9_-]{43}$'),
  -- When the code ended, or the browser signed out: its days count from here.
  ended_at   timestamptz not null,
  locked_at  timestamptz not null default clock_timestamp(),
  -- Of a code only.
  channel    text        check (channel in ('sms', 'whatsapp', 'email')),
  purpose    text,
  kind       text,
  attempts   integer     check (attempts >= 0),
  asked_at   timestamptz,
  used_at    timestamptz,
  check ((what = 'code') = (channel is not null and attempts is not null and asked_at is not null))
);
comment on column connectors.customer_sign_in_locked.id is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.user_id is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_sign_in_locked.what is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.jkt is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.ended_at is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.locked_at is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.channel is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.purpose is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.kind is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.attempts is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.asked_at is 'dataclass:INTERNAL';
comment on column connectors.customer_sign_in_locked.used_at is 'dataclass:INTERNAL';
create index customer_sign_in_locked_age_idx on connectors.customer_sign_in_locked (tenant_id, what, ended_at, id);
create index customer_sign_in_locked_user_idx on connectors.customer_sign_in_locked (tenant_id, user_id);

alter table connectors.customer_sign_in_locked enable row level security;
alter table connectors.customer_sign_in_locked force row level security;
create policy customer_sign_in_locked_add on connectors.customer_sign_in_locked for insert
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy customer_sign_in_locked_see on connectors.customer_sign_in_locked for select
  using (tenant_id = current_setting('app.tenant_id', true)
         and (current_setting('app.action', true) in ('identity.customer.sign_in_record.open', 'identity.customer.purge')
              or starts_with(current_setting('app.action', true), 'tenancy.erasure.')));
create policy customer_sign_in_locked_over on connectors.customer_sign_in_locked for delete
  using (tenant_id = current_setting('app.tenant_id', true)
         and current_setting('app.action', true) = 'identity.customer.purge'
         and ended_at < now() - interval '1 hour');
revoke all on connectors.customer_sign_in_locked from public;
-- No update, and nothing for `app_ro`: a report or an export never reads it.
grant select, insert, delete on connectors.customer_sign_in_locked to app_rw;

-- The erasure of a whole workspace takes these rows with the others, as it does today.
select tenancy.erasure_covers('erase', array['connectors.customer_sign_in_locked']);
