-- @infrabyx/connectors 0026: two people of the platform confirm a reset of the second factors for
-- somebody who is alone in an organisation (owner answer #362, 26 Dec 2026; R1-D-661; threat model
-- §3.364). Expand-only: six nullable columns on `connectors.customer_factor_reset`.
--   checked_by, checked_at   the first person, who checked who is asking;
--   check_method, check_ref  how, and where that is filed: never what was seen;
--   confirmed_via            `platform` when the second person confirmed; null for a colleague;
--   noticed_at               when the person had been told of that at every address.
-- PostgreSQL holds that the two are different, that each has their role on the platform, and that
-- the wait is 72 hours at least, whatever the caller says.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table connectors.customer_factor_reset
  add column checked_by    text check (length(checked_by) between 1 and 200),
  add column checked_at    timestamptz,
  add column check_method  text check (check_method in ('in_person', 'video_call', 'registered_address')),
  add column check_ref     text check (length(check_ref) between 3 and 200),
  add column confirmed_via text check (confirmed_via = 'platform'),
  add column noticed_at    timestamptz check (noticed_at is null or confirmed_via is not null);
comment on column connectors.customer_factor_reset.checked_by is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.checked_at is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.check_method is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.check_ref is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.confirmed_via is 'dataclass:INTERNAL';
comment on column connectors.customer_factor_reset.noticed_at is 'dataclass:INTERNAL';

alter table connectors.customer_factor_reset add constraint customer_factor_reset_identity_check
  check (num_nulls(checked_by, checked_at, check_method, check_ref) in (0, 4)) not valid;
alter table connectors.customer_factor_reset add constraint customer_factor_reset_by_platform
  check (confirmed_via is null or (
    checked_by is not null and confirmed_by is not null and confirmed_by <> checked_by
    and confirmed_at >= checked_at and opens_at >= confirmed_at + interval '72 hours')) not valid;
alter table connectors.customer_factor_reset validate constraint customer_factor_reset_identity_check;
alter table connectors.customer_factor_reset validate constraint customer_factor_reset_by_platform;

create or replace function connectors.customer_factor_reset_guard() returns trigger
  language plpgsql set search_path = pg_catalog as $$
declare
  act text := current_setting('app.action', true);
  -- One of the platform's people, whose roles the kernel took from the sign-in.
  platform_roles text[] := case when current_setting('app.scope', true) = 'platform'
    then string_to_array(nullif(current_setting('app.roles', true), ''), ',') else '{}' end;
  same_check boolean;
begin
  if tg_op = 'INSERT' then
    if act = 'identity.customer.factor.reset.request'
       and new.confirmed_by is null and new.ended_at is null and new.checked_by is null
       and new.noticed_at is null then
      return new;
    end if;
  elsif old.ended_at is null then
    same_check := new.checked_by is not distinct from old.checked_by
      and new.checked_at is not distinct from old.checked_at
      and new.check_method is not distinct from old.check_method
      and new.check_ref is not distinct from old.check_ref;
    if act = 'identity.customer.factor.reset.check'
       and 'PLT_SUPER_ADMIN' = any (platform_roles)
       and new.checked_by = current_setting('app.actor_id', true)
       and old.checked_by is null and new.checked_by is not null
       and old.confirmed_by is null and new.confirmed_by is null and new.opens_at is null
       and new.confirmed_via is null and new.ended_at is null and new.expires_at = old.expires_at
       and new.noticed_at is null
       and new.checked_at between clock_timestamp() - interval '5 minutes'
                              and clock_timestamp() + interval '5 minutes' then
      return new;
    end if;
    if act = 'identity.customer.factor.reset.confirm' and same_check
       and old.confirmed_by is null and new.confirmed_by is not null and new.ended_at is null
       and new.noticed_at is null
       and (new.confirmed_via is null
            or ('PLT_SECURITY_OFFICER' = any (platform_roles)
                and new.confirmed_by = current_setting('app.actor_id', true)))
       -- Now: a time in the past would make the wait shorter than it says.
       and new.confirmed_at between clock_timestamp() - interval '5 minutes'
                                and clock_timestamp() + interval '5 minutes' then
      return new;
    end if;
    -- The person was told: once, by the platform, and nothing else changes.
    if act = 'identity.customer.factor.reset.notice' and same_check
       and platform_roles && array['PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER']
       and old.confirmed_via = 'platform' and new.noticed_at is not null
       and (old.noticed_at is null or new.noticed_at = old.noticed_at)
       and new.ended_at is null
       and (new.confirmed_by, new.confirmed_at, new.confirmed_via, new.opens_at, new.expires_at)
         = (old.confirmed_by, old.confirmed_at, old.confirmed_via, old.opens_at, old.expires_at) then
      return new;
    end if;
    -- Ending changes nothing else. A factor that is shown and a new request end one too.
    if act in ('identity.customer.factor.reset.end', 'identity.customer.factor.reset.request',
               'identity.customer.device.factor')
       and same_check
       and new.ended_at is not null
       and new.noticed_at is not distinct from old.noticed_at
       and new.confirmed_by is not distinct from old.confirmed_by
       and new.confirmed_at is not distinct from old.confirmed_at
       and new.confirmed_via is not distinct from old.confirmed_via
       and new.opens_at is not distinct from old.opens_at
       and new.expires_at = old.expires_at then
      return new;
    end if;
  end if;
  raise exception 'connectors.customer_factor_reset is requested, confirmed once and ended once'
    using errcode = '42501';
end $$;

grant update (checked_by, checked_at, check_method, check_ref, confirmed_via, noticed_at)
  on connectors.customer_factor_reset to app_rw;
