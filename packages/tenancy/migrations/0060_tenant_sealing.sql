-- Expand: a tenant's own encryption key (PR-FBX-917; R1-D-754).
--   * `tenancy.tenant_key`: which key the tenant chose, who asked and who agreed. An approved row never
--     changes or goes, because values may be sealed under its key. It holds the key's address, never
--     key material.
--   * `tenancy.tenant_key_event`: what happened with it, for the tenant to see; only added to.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.tenant_key (
  id             text        primary key check (id ~ '^tky_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id      text        not null references tenancy.tenant (id),
  kind           text        not null check (kind in ('OWNED', 'IMPORTED', 'PLATFORM')),
  key_ref        text        check (length(key_ref) between 3 and 300),
  why            text        not null check (length(why) between 3 and 1000),
  asked_by       text        not null check (length(asked_by) between 1 and 255),
  asked_subject  text        check (length(asked_subject) between 1 and 255),
  asked_at       timestamptz not null default clock_timestamp(),
  approved_by    text        check (length(approved_by) between 1 and 255),
  approved_at    timestamptz,
  withdrawn_at   timestamptz,
  check ((kind = 'PLATFORM') = (key_ref is null)),
  check ((approved_by is null) = (approved_at is null) and approved_by <> asked_by),
  check (approved_at is null or withdrawn_at is null)
);
comment on column tenancy.tenant_key.id is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.kind is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.key_ref is 'dataclass:CONFIDENTIAL';
comment on column tenancy.tenant_key.why is 'dataclass:CONFIDENTIAL';
comment on column tenancy.tenant_key.asked_by is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.asked_subject is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.asked_at is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.approved_by is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.approved_at is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key.withdrawn_at is 'dataclass:INTERNAL';
create index tenant_key_current on tenancy.tenant_key (tenant_id, approved_at desc)
  where approved_at is not null;
alter table tenancy.tenant_key enable row level security;
alter table tenancy.tenant_key force row level security;
create policy tenant_key_tenant on tenancy.tenant_key for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.tenant_key from public;
grant select, insert, update (approved_by, approved_at, withdrawn_at) on tenancy.tenant_key to app_rw;
grant select on tenancy.tenant_key to app_ro;

create function tenancy.tenant_key_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    me text := current_setting('app.actor_id', true);
  begin
    if tg_op = 'INSERT' then
      if new.asked_by is distinct from me or new.approved_at is not null or new.withdrawn_at is not null then
        raise exception 'a key is asked for by the one who acts' using errcode = '42501';
      end if;
      new.asked_at := clock_timestamp();
      return new;
    end if;
    if (new.id, new.tenant_id, new.kind, new.key_ref, new.why, new.asked_by, new.asked_subject, new.asked_at)
       is distinct from (old.id, old.tenant_id, old.kind, old.key_ref, old.why, old.asked_by,
        old.asked_subject, old.asked_at)
       or old.approved_at is not null or old.withdrawn_at is not null then
      raise exception 'a chosen key never changes' using errcode = '42501';
    end if;
    if new.withdrawn_at is not null then
      new.withdrawn_at := clock_timestamp();
      return new;
    end if;
    if new.approved_by is distinct from me or new.approved_by = old.asked_by
       or old.asked_at < clock_timestamp() - interval '14 days' then
      raise exception 'a key is approved once, by another person, within 14 days' using errcode = '42501';
    end if;
    new.approved_at := clock_timestamp();
    return new;
  end
  $$;
revoke all on function tenancy.tenant_key_rules() from public;
create trigger tenant_key_rules before insert or update on tenancy.tenant_key
  for each row execute function tenancy.tenant_key_rules();

create table tenancy.tenant_key_event (
  id         text        primary key check (id ~ '^tke_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id  text        not null references tenancy.tenant (id),
  key_id     text        not null references tenancy.tenant_key (id),
  kind       text        not null
             check (kind in ('asked', 'material_brought', 'approved', 'withdrawn', 'unavailable', 'available')),
  status     text        check (status in ('refused', 'disabled', 'unknown')),
  at         timestamptz not null default clock_timestamp(),
  by         text        not null check (length(by) between 1 and 255),
  check ((status is not null) = (kind = 'unavailable'))
);
comment on column tenancy.tenant_key_event.id is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key_event.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key_event.key_id is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key_event.kind is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key_event.status is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key_event.at is 'dataclass:INTERNAL';
comment on column tenancy.tenant_key_event.by is 'dataclass:INTERNAL';
create index tenant_key_event_key on tenancy.tenant_key_event (tenant_id, key_id, at desc);
alter table tenancy.tenant_key_event enable row level security;
alter table tenancy.tenant_key_event force row level security;
create policy tenant_key_event_tenant on tenancy.tenant_key_event for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.tenant_key_event from public;
grant select, insert on tenancy.tenant_key_event to app_rw;
grant select on tenancy.tenant_key_event to app_ro;

-- An erased workspace has no value left that these keys could open. The ledger keeps who chose them.
select tenancy.erasure_covers('erase', array['tenancy.tenant_key_event', 'tenancy.tenant_key']);
