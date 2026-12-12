-- @infrabyx/tenancy 0038: the tenant feed key's epochs (Finbyx PR-FBX-90; batch 63 decisions 4 to 8,
-- approved by the owner on 12 Dec 2026; R1-D-436). Expand-only: one table.
-- Each row names one KMS MAC key of a tenant (never the key itself: the key never leaves the KMS)
-- and the epoch its pseudonyms carry (`ps_<epoch>_...`). Epochs start at 1 (decision 8). One epoch
-- per tenant is current (`retired_at` null); a rotation retires it and adds the next, under an R3
-- maker-checker request (decision 5). Rows are never deleted while the tenant exists, so earlier
-- epochs still resolve (decision 7): no delete grant, and a trigger refuses a delete and any change
-- but retiring the current epoch once.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.feed_key (
  tenant_id    text        not null references tenancy.tenant (id),
  epoch        integer     not null check (epoch between 1 and 9999),
  key_id       text        not null check (length(key_id) between 1 and 512),
  source       text        not null check (source in ('PLATFORM', 'BYOK')),
  request_id   text        check (length(request_id) between 1 and 200),
  created_by   text        not null check (length(created_by) between 1 and 200),
  created_at   timestamptz not null default now(),
  retired_at   timestamptz,
  primary key (tenant_id, epoch),
  -- A key is one tenant's feed key only: two tenants never share a pseudonym space.
  unique (key_id)
);
create unique index feed_key_current on tenancy.feed_key (tenant_id) where retired_at is null;

create function tenancy.feed_key_guard() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    if tg_op = 'DELETE' then
      raise exception 'tenancy.feed_key keeps every epoch while the tenant exists' using errcode = '42501';
    end if;
    if old.retired_at is not null
        or new.retired_at is null
        or (new.tenant_id, new.epoch, new.key_id, new.source, new.request_id, new.created_by, new.created_at)
           is distinct from
           (old.tenant_id, old.epoch, old.key_id, old.source, old.request_id, old.created_by, old.created_at) then
      raise exception 'feed key epoch % may only be retired, once', old.epoch using errcode = '42501';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.feed_key_guard() from public;
create trigger feed_key_guard before update or delete on tenancy.feed_key
  for each row execute function tenancy.feed_key_guard();

comment on table tenancy.feed_key is 'A tenant feed key epoch: the KMS MAC key id its pseudonyms use (R1-D-436)';
comment on column tenancy.feed_key.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.feed_key.epoch is 'dataclass:INTERNAL';
comment on column tenancy.feed_key.key_id is 'dataclass:INTERNAL';
comment on column tenancy.feed_key.source is 'dataclass:INTERNAL';
comment on column tenancy.feed_key.request_id is 'dataclass:INTERNAL';
comment on column tenancy.feed_key.created_by is 'dataclass:INTERNAL';
comment on column tenancy.feed_key.created_at is 'dataclass:INTERNAL';
comment on column tenancy.feed_key.retired_at is 'dataclass:INTERNAL';
alter table tenancy.feed_key enable row level security;
alter table tenancy.feed_key force row level security;
create policy feed_key_tenant on tenancy.feed_key for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on tenancy.feed_key to app_rw;
grant select on tenancy.feed_key to app_ro;
