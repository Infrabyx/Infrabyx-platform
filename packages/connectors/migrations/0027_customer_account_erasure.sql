-- Erasing a customer's account (PR-LD-17; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026;
-- R1-D-672). Off: a row is written only by an erasure, and an erasure needs the owner's yes.
-- One row for each erasure and account. While it is there nobody signs in to the account; when the
-- account is gone it stays, so that its id is never given to anybody else.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.customer_account_erasure (
  tenant_id    text        not null,
  -- The same hash of the user id as in the ledger; the id itself is not kept.
  account_hash text        not null check (account_hash ~ '^[0-9a-f]{64}$'),
  erasure_id   text        not null check (erasure_id ~ '^ers_[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at   timestamptz not null default clock_timestamp(),
  -- The account no longer exists at the identity provider.
  erased_at    timestamptz,
  -- An account of a list that was used since the request: left as it was.
  kept_at      timestamptz,
  primary key (tenant_id, account_hash, erasure_id),
  check (erased_at is null or kept_at is null)
);
comment on column connectors.customer_account_erasure.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.customer_account_erasure.account_hash is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_account_erasure.erasure_id is 'dataclass:INTERNAL';
comment on column connectors.customer_account_erasure.created_at is 'dataclass:INTERNAL';
comment on column connectors.customer_account_erasure.erased_at is 'dataclass:INTERNAL';
comment on column connectors.customer_account_erasure.kept_at is 'dataclass:INTERNAL';
create index customer_account_erasure_run_idx on connectors.customer_account_erasure (tenant_id, erasure_id);

alter table connectors.customer_account_erasure enable row level security;
alter table connectors.customer_account_erasure force row level security;
create policy customer_account_erasure_tenant on connectors.customer_account_erasure for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.customer_account_erasure from public;
grant select, insert, update (erased_at, kept_at), delete on connectors.customer_account_erasure to app_rw;
grant select on connectors.customer_account_erasure to app_ro;

create function connectors.customer_account_erasure_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
declare
  act text := coalesce(current_setting('app.action', true), '');
begin
  if tg_op = 'DELETE' then
    if act in ('tenancy.erasure.cancel', 'tenancy.erasure.lapse')
       and old.erased_at is null and not tenancy.erasure_started(old.erasure_id) then
      return old;
    end if;
  elsif tg_op = 'INSERT' then
    -- Only an account that this erasure names.
    if not exists (select 1 from unnest(tenancy.erasure_targets(new.erasure_id)) t
                    where connectors.customer_account_hash(t) = new.account_hash) then
      null;
    elsif (act in ('tenancy.erasure.close', 'tenancy.erasure.repeat') and num_nulls(new.erased_at, new.kept_at) = 2)
       or tenancy.erasure_in_batch(new.erasure_id) then
      return new;
    end if;
  elsif tenancy.erasure_in_batch(old.erasure_id) and num_nulls(old.erased_at, old.kept_at) = 2 then
    return new;
  end if;
  raise exception 'connectors.customer_account_erasure is written by an erasure only' using errcode = '42501';
end $$;
revoke all on function connectors.customer_account_erasure_rules() from public;
create trigger customer_account_erasure_rules
  before insert or update or delete on connectors.customer_account_erasure
  for each row execute function connectors.customer_account_erasure_rules();

create function connectors.customer_account_hash(p_user text) returns text
  language sql immutable security invoker set search_path = pg_catalog
  as $$ select encode(sha256(convert_to('customer:' || p_user, 'UTF8')), 'hex') $$;
revoke all on function connectors.customer_account_hash(text) from public;
grant execute on function connectors.customer_account_hash(text) to app_rw;

-- Whoever writes for an account takes this lock shared; the closing and the removal take it alone.
-- So a sign-in that runs at this moment is either seen by them or refused.
create function connectors.customer_account_lock(p_hash text, p_alone boolean) returns void
  language plpgsql volatile security invoker set search_path = pg_catalog as $$
declare
  k bigint := hashtextextended('customer_account:' || coalesce(current_setting('app.tenant_id', true), '') || ':' || p_hash, 0);
begin
  if p_alone then
    perform pg_advisory_xact_lock(k);
  else
    perform pg_advisory_xact_lock_shared(k);
  end if;
end $$;
revoke all on function connectors.customer_account_lock(text, boolean) from public;
grant execute on function connectors.customer_account_lock(text, boolean) to app_rw;

create function connectors.customer_account_open() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
declare
  h text := connectors.customer_account_hash(
    case when tg_table_name = 'customer_otp_challenge' then regexp_replace(new.user_id, '^factor(-hold)?:', '')
         else new.user_id end);
begin
  perform connectors.customer_account_lock(h, false);
  -- A code may still be asked for while the account is only closed: the answer to who may not come
  -- in is given to the person who has proved the login, and to nobody else.
  if exists (select 1 from connectors.customer_account_erasure e
              where e.tenant_id = new.tenant_id and e.account_hash = h and e.kept_at is null
                and (tg_table_name <> 'customer_otp_challenge' or e.erased_at is not null
                     or tenancy.erasure_started(e.erasure_id))) then
    raise exception 'connectors.%: the account is closed', tg_table_name
      using errcode = '55006', detail = 'account_erasure';
  end if;
  return new;
end $$;
revoke all on function connectors.customer_account_open() from public;
-- Named so that it runs before customer_device_first_use, which removes the mark of an unused account.
create trigger customer_account_open before insert on connectors.customer_device
  for each row execute function connectors.customer_account_open();
create trigger customer_account_open before insert on connectors.customer_second_login
  for each row execute function connectors.customer_account_open();
create trigger customer_account_open before insert or update on connectors.customer_verified_email
  for each row execute function connectors.customer_account_open();
create trigger customer_account_open before insert on connectors.customer_factor_reset
  for each row execute function connectors.customer_account_open();
create trigger customer_account_open before insert on connectors.customer_otp_challenge
  for each row execute function connectors.customer_account_open();
create trigger customer_account_open before insert on connectors.customer_unused_account
  for each row execute function connectors.customer_account_open();

-- Is this transaction a batch that erases this account?
create function connectors.customer_account_in_batch(p_tenant text, p_user text) returns boolean
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select coalesce(current_setting('app.action', true) = 'tenancy.erasure.batch', false)
       and exists (select 1 from connectors.customer_account_erasure e
                    where e.tenant_id = p_tenant and e.account_hash = connectors.customer_account_hash(p_user)
                      and e.erased_at is not null and tenancy.erasure_in_batch(e.erasure_id))
  $$;
revoke all on function connectors.customer_account_in_batch(text, text) from public;
grant execute on function connectors.customer_account_in_batch(text, text) to app_rw;

-- The guards that were there before let such a batch pass; everything else stays as it was.
create or replace function connectors.customer_verified_email_delete_guard() returns trigger
  language plpgsql as $$
begin
  if current_setting('app.action', true) = 'identity.customer.verified_email.delete'
     or connectors.customer_account_in_batch(old.tenant_id, old.user_id) then
    return old;
  end if;
  raise exception 'connectors.customer_verified_email is deleted only at account closure or on erasure'
    using errcode = '42501';
end
$$;
create or replace function connectors.customer_second_login_delete_guard() returns trigger
  language plpgsql set search_path = pg_catalog as $$
begin
  if current_setting('app.action', true) in
     ('identity.customer.login.unlink', 'identity.customer.login.replace')
     or connectors.customer_account_in_batch(old.tenant_id, old.user_id) then
    return old;
  end if;
  if old.confirmed_at is null
     and current_setting('app.action', true) = 'identity.customer.login.link' then
    return old;
  end if;
  raise exception 'connectors.customer_second_login is deleted only when a login is removed'
    using errcode = '42501';
end $$;
alter policy customer_factor_reset_delete_retention on connectors.customer_factor_reset
  using (
    coalesce(ended_at, expires_at) < now() - interval '90 days'
    or current_setting('app.action', true) = 'identity.customer.factor.reset.forget'
    or connectors.customer_account_in_batch(tenant_id, user_id)
  );
alter policy customer_otp_challenge_delete_retention on connectors.customer_otp_challenge
  using (
    expires_at < now() - interval '1 hour'
    or connectors.customer_account_in_batch(tenant_id, regexp_replace(user_id, '^factor(-hold)?:', ''))
  );
