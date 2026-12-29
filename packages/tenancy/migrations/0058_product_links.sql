-- Expand: the companies that another product may ask about (owner answer #391; R1-D-738).
--   * `tenancy.product_link`: one client of another product, its one right and one company. One person
--     asks and another approves, for at most 90 days; one person ends it. The trigger holds this for
--     SQL that goes round the service.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.product_link (
  id             text        primary key check (id ~ '^plk_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id      text        not null references tenancy.tenant (id),
  client_id      text        not null check (client_id ~ '^[a-z][a-z0-9_-]{2,79}$'),
  product        text        not null check (product ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  machine_right  text        not null check (machine_right ~ '^[a-z_.]+:read$'),
  company        text        not null check (company ~ '^[A-Za-z][A-Za-z0-9_-]{2,79}$'),
  why            text        not null check (length(why) between 3 and 1000),
  days           integer     not null check (days between 1 and 90),
  asked_by       text        not null check (length(asked_by) between 1 and 255),
  asked_subject  text        check (length(asked_subject) between 1 and 255),
  asked_at       timestamptz not null default clock_timestamp(),
  approved_by    text        check (length(approved_by) between 1 and 255),
  approved_at    timestamptz,
  until          timestamptz,
  ended_by       text        check (length(ended_by) between 1 and 255),
  ended_at       timestamptz,
  check ((approved_by is null) = (approved_at is null) and (until is null) = (approved_at is null)
         and approved_by <> asked_by),
  check ((ended_by is null) = (ended_at is null))
);
comment on column tenancy.product_link.id is 'dataclass:INTERNAL';
comment on column tenancy.product_link.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.product_link.client_id is 'dataclass:INTERNAL';
comment on column tenancy.product_link.product is 'dataclass:INTERNAL';
comment on column tenancy.product_link.machine_right is 'dataclass:INTERNAL';
comment on column tenancy.product_link.company is 'dataclass:CONFIDENTIAL';
comment on column tenancy.product_link.why is 'dataclass:CONFIDENTIAL';
comment on column tenancy.product_link.days is 'dataclass:INTERNAL';
comment on column tenancy.product_link.asked_by is 'dataclass:INTERNAL';
comment on column tenancy.product_link.asked_subject is 'dataclass:INTERNAL';
comment on column tenancy.product_link.asked_at is 'dataclass:INTERNAL';
comment on column tenancy.product_link.approved_by is 'dataclass:INTERNAL';
comment on column tenancy.product_link.approved_at is 'dataclass:INTERNAL';
comment on column tenancy.product_link.until is 'dataclass:INTERNAL';
comment on column tenancy.product_link.ended_by is 'dataclass:INTERNAL';
comment on column tenancy.product_link.ended_at is 'dataclass:INTERNAL';
create unique index product_link_one on tenancy.product_link (tenant_id, client_id, machine_right, company)
  where approved_at is not null and ended_at is null;
alter table tenancy.product_link enable row level security;
alter table tenancy.product_link force row level security;
create policy product_link_tenant on tenancy.product_link for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.product_link from public;
grant select, insert, update (approved_by, approved_at, until, ended_by, ended_at) on tenancy.product_link to app_rw;
grant select on tenancy.product_link to app_ro;

create function tenancy.product_link_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    me text := current_setting('app.actor_id', true);
  begin
    if tg_op = 'INSERT' then
      if new.asked_by is distinct from me or new.approved_at is not null or new.ended_at is not null then
        raise exception 'a link is asked for by the one who acts' using errcode = '42501';
      end if;
      new.asked_at := clock_timestamp();
      return new;
    end if;
    if (new.id, new.tenant_id, new.client_id, new.product, new.machine_right, new.company, new.why, new.days,
        new.asked_by, new.asked_subject, new.asked_at)
       is distinct from (old.id, old.tenant_id, old.client_id, old.product, old.machine_right, old.company, old.why,
        old.days, old.asked_by, old.asked_subject, old.asked_at)
       or old.ended_at is not null then
      raise exception 'a link never changes' using errcode = '42501';
    end if;
    if new.ended_at is not null then
      if new.ended_by is distinct from me
         or (new.approved_by, new.approved_at, new.until) is distinct from (old.approved_by, old.approved_at, old.until) then
        raise exception 'a link is ended by the one who acts' using errcode = '42501';
      end if;
      new.ended_at := clock_timestamp();
      return new;
    end if;
    if old.approved_at is not null or new.approved_by is distinct from me or new.approved_by = old.asked_by
       or old.asked_at < clock_timestamp() - interval '14 days' then
      raise exception 'a link is approved once, by another person, within 14 days' using errcode = '42501';
    end if;
    new.approved_at := clock_timestamp();
    new.until := new.approved_at + make_interval(days => old.days);
    return new;
  end
  $$;
revoke all on function tenancy.product_link_rules() from public;
create trigger product_link_rules before insert or update on tenancy.product_link
  for each row execute function tenancy.product_link_rules();
-- An erased workspace has no link. Who asked, approved and ended it is in the audit ledger.
select tenancy.erasure_covers('erase', array['tenancy.product_link']);
