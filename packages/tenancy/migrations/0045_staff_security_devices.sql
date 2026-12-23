-- @infrabyx/tenancy 0045: the passkeys on platform staff accounts (owner answer #343; R1-D-579;
-- `StaffKeys`). Expand-only: nothing is read until a product runs the job.
--   * `tenancy.staff_key`: one row for each passkey or security key that the identity provider listed on
--     the account of a member of the platform tenant: its id, its kind and its dates. Never the key,
--     its public half or the name the person gave it. A row is never deleted, and only `removed_at` changes;
--   * `tenancy.staff_key_read`: when each person's keys were first and last read, so that "no keys" and
--     "never read" differ, and so that the keys of the first read are not announced as new.
-- Both are the platform tenant's own rows (forced RLS, platform scope).
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.staff_key (
  tenant_id     text        not null references tenancy.tenant (id) check (tenant_id = 'tnt_platform'),
  user_id       text        not null references tenancy.user (id),
  key_id        text        not null check (length(key_id) between 1 and 255),
  kind          text        not null check (kind in ('passkey', 'second_factor')),
  added_at      timestamptz not null,
  first_seen_at timestamptz not null default now(),
  removed_at    timestamptz,
  primary key (tenant_id, user_id, key_id)
);
comment on column tenancy.staff_key.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.staff_key.user_id is 'dataclass:INTERNAL';
comment on column tenancy.staff_key.key_id is 'dataclass:INTERNAL';
comment on column tenancy.staff_key.kind is 'dataclass:INTERNAL';
comment on column tenancy.staff_key.added_at is 'dataclass:INTERNAL';
comment on column tenancy.staff_key.first_seen_at is 'dataclass:INTERNAL';
comment on column tenancy.staff_key.removed_at is 'dataclass:INTERNAL';

create table tenancy.staff_key_read (
  tenant_id     text        not null references tenancy.tenant (id) check (tenant_id = 'tnt_platform'),
  user_id       text        not null references tenancy.user (id),
  first_read_at timestamptz not null default now(),
  last_read_at  timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
comment on column tenancy.staff_key_read.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.staff_key_read.user_id is 'dataclass:INTERNAL';
comment on column tenancy.staff_key_read.first_read_at is 'dataclass:INTERNAL';
comment on column tenancy.staff_key_read.last_read_at is 'dataclass:INTERNAL';

alter table tenancy.staff_key enable row level security;
alter table tenancy.staff_key force row level security;
create policy staff_key_platform on tenancy.staff_key for all
  using (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform')
  with check (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform');
alter table tenancy.staff_key_read enable row level security;
alter table tenancy.staff_key_read force row level security;
create policy staff_key_read_platform on tenancy.staff_key_read for all
  using (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform')
  with check (tenant_id = current_setting('app.tenant_id', true) and current_setting('app.scope', true) = 'platform');

revoke all on tenancy.staff_key, tenancy.staff_key_read from public;
grant select, insert on tenancy.staff_key, tenancy.staff_key_read to app_rw;
grant update (removed_at) on tenancy.staff_key to app_rw;
grant update (last_read_at) on tenancy.staff_key_read to app_rw;
grant select on tenancy.staff_key, tenancy.staff_key_read to app_ro;
