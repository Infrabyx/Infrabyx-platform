-- @infrabyx/registers 0002: REGULATED register values, sealed (R1-D-330; plan §6c; owner answer
-- R1-D-328 (3)). Expand-only: one new table, nothing in 0001 changes.
-- A REGULATED column's value never reaches `row_version.data`: it is sealed with the tenant's field
-- envelope (PL1-C-04, AES-256-GCM; C-14 KMS context; C-15 tenant key) and kept here, one row per
-- version and column, as `value_enc`, `value_key_id`, `value_alg`. A `lookup` column also keeps its
-- blind index (PL1-C-05, HMAC-SHA-256 under a tenant- and scope-specific key) and the root version.
-- Like its version, a sealed value is never changed and never deleted before `retain_until`, which
-- a trigger copies from the version; truncation is refused. There is no purge and no delete grant.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table registers.row_sealed (
  tenant_id       text        not null,
  row_id          text        not null,
  version         integer     not null,
  column_key      text        not null check (column_key ~ '^[a-z][a-z0-9_]{0,62}$'),
  value_enc       bytea       not null check (octet_length(value_enc) between 29 and 16384),
  value_key_id    text        not null check (length(value_key_id) between 1 and 256),
  value_alg       text        not null check (value_alg = 'aes-256-gcm'),
  lookup_index    text        check (lookup_index ~ '^[0-9a-f]{64}$'),
  lookup_version  text        check (lookup_version ~ '^[1-9][0-9]{0,5}$'),
  retain_until    timestamptz not null,
  created_at      timestamptz not null default now(),
  primary key (tenant_id, row_id, version, column_key),
  foreign key (tenant_id, row_id, version) references registers.row_version (tenant_id, row_id, version),
  constraint row_sealed_lookup check ((lookup_index is null) = (lookup_version is null))
);
create index row_sealed_lookup on registers.row_sealed (tenant_id, column_key, lookup_index)
  where lookup_index is not null;
comment on table registers.row_sealed is 'Sealed REGULATED register values; never changed, never deleted before retain_until (R1-D-330)';
comment on column registers.row_sealed.tenant_id is 'dataclass:INTERNAL';
comment on column registers.row_sealed.row_id is 'dataclass:INTERNAL';
comment on column registers.row_sealed.version is 'dataclass:INTERNAL';
comment on column registers.row_sealed.column_key is 'dataclass:INTERNAL';
comment on column registers.row_sealed.value_enc is 'dataclass:REGULATED';
comment on column registers.row_sealed.value_key_id is 'dataclass:INTERNAL';
comment on column registers.row_sealed.value_alg is 'dataclass:INTERNAL';
comment on column registers.row_sealed.lookup_index is 'dataclass:CONFIDENTIAL';
comment on column registers.row_sealed.lookup_version is 'dataclass:INTERNAL';
comment on column registers.row_sealed.retain_until is 'dataclass:INTERNAL';
comment on column registers.row_sealed.created_at is 'dataclass:INTERNAL';

-- The retention date is the version's, whatever the insert says.
create function registers.row_sealed_retain() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  select v.retain_until into new.retain_until from registers.row_version v
   where v.tenant_id = new.tenant_id and v.row_id = new.row_id and v.version = new.version;
  if new.retain_until is null then
    raise exception 'no register row version for this sealed value'
      using errcode = 'P0001', hint = 'register_row_missing';
  end if;
  return new;
end;
$$;
create trigger row_sealed_retain before insert on registers.row_sealed
  for each row execute function registers.row_sealed_retain();

create function registers.row_sealed_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if old.retain_until > now() then
      raise exception 'sealed register value of % version % is retained until %', old.row_id, old.version, old.retain_until
        using errcode = 'P0001', hint = 'register_row_retained';
    end if;
    return old;
  end if;
  raise exception 'a sealed register value is immutable: correct the row with a new version'
    using errcode = 'P0001', hint = 'register_row_immutable';
end;
$$;
create trigger row_sealed_guard before update or delete on registers.row_sealed
  for each row execute function registers.row_sealed_guard();
create trigger row_sealed_no_truncate before truncate on registers.row_sealed
  for each statement execute function registers.row_version_refuse_truncate();

alter table registers.row_sealed enable row level security;
alter table registers.row_sealed force row level security;
create policy row_sealed_tenant on registers.row_sealed for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on registers.row_sealed to app_rw;
grant select on registers.row_sealed to app_ro;
