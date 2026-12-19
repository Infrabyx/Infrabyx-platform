-- @infrabyx/config 0007: effective-dated setting values (Finbyx PR-FBX-15 part (2); R1-D-500,
-- R1-D-503; IPB-07-36, IPB-07-39). Expand-only. One row per proposed value at one scope, with the
-- lifecycle DRAFT → PENDING_APPROVAL → SCHEDULED → ACTIVE → SUPERSEDED (+ REJECTED, WITHDRAWN).
-- `setting_value` stays the projection of the value in force now; activation updates it, writes
-- `setting_change` and the ledger in the same transaction. A row is append-and-transition only: a
-- trigger allows only the lifecycle's moves and never changes the value, the scope or the instant
-- once set. No data is written here (migration lint, IPB-09-29): `SettingsService.backfillVersions`
-- (a batched, idempotent worker job) turns each stored value into an ACTIVE version and each earlier
-- change into a SUPERSEDED one, and every scope is seeded the same way before its first version is
-- written; until then a past-date read of a scope falls back to its `setting_change` history.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table config.setting_version (
  seq             bigint      generated always as identity primary key,
  id              text        not null unique check (id ~ '^stv_[0-9A-HJKMNP-TV-Z]{26}$'),
  key             text        not null check (key ~ '^[a-z0-9][a-z0-9_.-]*$'),
  tier            text        not null
                  check (tier in ('PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'UNIT', 'USER')),
  scope_id        text,
  tenant_id       text,
  -- null clears the value at this scope from effective_from.
  value           jsonb,
  -- null until approval for a version that takes effect as soon as it may.
  effective_from  timestamptz,
  status          text        not null default 'DRAFT'
                  check (status in ('DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'ACTIVE', 'SUPERSEDED',
                                    'REJECTED', 'WITHDRAWN')),
  reason          text        check (reason is null or length(reason) between 1 and 500),
  mc_request_id   text,
  created_by      text        not null,
  created_at      timestamptz not null default now(),
  decided_at      timestamptz,
  activated_at    timestamptz,
  superseded_at   timestamptz,
  superseded_by   text        check (superseded_by is null or superseded_by ~ '^stv_[0-9A-HJKMNP-TV-Z]{26}$'),
  backfilled      boolean     not null default false,
  constraint setting_version_scope check (
    (tier = 'PLATFORM' and scope_id is null and tenant_id is null)
    or (tier in ('PLAN', 'BRAND') and scope_id is not null and tenant_id is null)
    or (tier in ('TENANT', 'ENTITY', 'UNIT', 'USER') and scope_id is not null and tenant_id is not null)
  ),
  constraint setting_version_tenant_scope check (tier <> 'TENANT' or scope_id = tenant_id),
  -- A version in force, scheduled or past has its instant.
  constraint setting_version_instant check (
    effective_from is not null or status in ('DRAFT', 'PENDING_APPROVAL', 'REJECTED', 'WITHDRAWN')
  ),
  constraint setting_version_active check (status <> 'ACTIVE' or activated_at is not null),
  constraint setting_version_superseded check (
    status <> 'SUPERSEDED' or superseded_at is not null
  )
);
comment on column config.setting_version.seq is 'dataclass:INTERNAL';
comment on column config.setting_version.id is 'dataclass:INTERNAL';
comment on column config.setting_version.key is 'dataclass:INTERNAL';
comment on column config.setting_version.tier is 'dataclass:INTERNAL';
comment on column config.setting_version.scope_id is 'dataclass:INTERNAL';
comment on column config.setting_version.tenant_id is 'dataclass:INTERNAL';
comment on column config.setting_version.value is 'dataclass:CONFIDENTIAL';
comment on column config.setting_version.effective_from is 'dataclass:INTERNAL';
comment on column config.setting_version.status is 'dataclass:INTERNAL';
comment on column config.setting_version.reason is 'dataclass:CONFIDENTIAL';
comment on column config.setting_version.mc_request_id is 'dataclass:INTERNAL';
comment on column config.setting_version.created_by is 'dataclass:INTERNAL';
comment on column config.setting_version.created_at is 'dataclass:INTERNAL';
comment on column config.setting_version.decided_at is 'dataclass:INTERNAL';
comment on column config.setting_version.activated_at is 'dataclass:INTERNAL';
comment on column config.setting_version.superseded_at is 'dataclass:INTERNAL';
comment on column config.setting_version.superseded_by is 'dataclass:INTERNAL';
comment on column config.setting_version.backfilled is 'dataclass:INTERNAL';

-- One ACTIVE version per scope; one PENDING_APPROVAL or SCHEDULED version per scope and instant.
create unique index setting_version_active_uq on config.setting_version
  (key, tier, coalesce(scope_id, '')) where status = 'ACTIVE';
create unique index setting_version_pending_uq on config.setting_version
  (key, tier, coalesce(scope_id, ''), effective_from)
  where status in ('PENDING_APPROVAL', 'SCHEDULED');
-- The value in force at an instant: the latest instant at or before it, per scope.
create index setting_version_at_idx on config.setting_version
  (key, tier, scope_id, effective_from desc, seq desc)
  where status in ('SCHEDULED', 'ACTIVE', 'SUPERSEDED');
-- The activation sweep.
create index setting_version_due_idx on config.setting_version (effective_from)
  where status = 'SCHEDULED';
create index setting_version_request_idx on config.setting_version (mc_request_id)
  where mc_request_id is not null;
create index setting_version_tenant_idx on config.setting_version (tenant_id, key);

-- Append-and-transition only.
create function config.setting_version_guard() returns trigger
  language plpgsql
  set search_path = pg_catalog, config
as $$
begin
  if new.id <> old.id or new.key <> old.key or new.tier <> old.tier
     or new.scope_id is distinct from old.scope_id or new.tenant_id is distinct from old.tenant_id
     or new.value is distinct from old.value or new.created_by <> old.created_by
     or new.created_at <> old.created_at or new.backfilled <> old.backfilled
     or new.reason is distinct from old.reason then
    raise exception 'setting_version % is append-and-transition only', old.id
      using errcode = 'check_violation';
  end if;
  -- The instant is chosen once: given at proposal, or set at approval when it was left open.
  if new.effective_from is distinct from old.effective_from and old.effective_from is not null then
    raise exception 'setting_version % keeps its effective_from', old.id
      using errcode = 'check_violation';
  end if;
  if new.mc_request_id is distinct from old.mc_request_id and old.mc_request_id is not null then
    raise exception 'setting_version % keeps its approval request', old.id
      using errcode = 'check_violation';
  end if;
  if new.status <> old.status and not (
       (old.status = 'DRAFT' and new.status in ('PENDING_APPROVAL', 'SCHEDULED', 'ACTIVE', 'WITHDRAWN'))
    or (old.status = 'PENDING_APPROVAL' and new.status in ('SCHEDULED', 'ACTIVE', 'REJECTED', 'WITHDRAWN'))
    -- SUPERSEDED straight from SCHEDULED: its instant passed while a later version was in force.
    or (old.status = 'SCHEDULED' and new.status in ('ACTIVE', 'SUPERSEDED', 'WITHDRAWN'))
    or (old.status = 'ACTIVE' and new.status = 'SUPERSEDED')
  ) then
    raise exception 'setting_version % cannot move from % to %', old.id, old.status, new.status
      using errcode = 'check_violation';
  end if;
  if new.status = old.status and old.status in ('SUPERSEDED', 'REJECTED', 'WITHDRAWN')
     and row(new.*) is distinct from row(old.*) then
    raise exception 'setting_version % is closed', old.id using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger setting_version_guard before update on config.setting_version
  for each row execute function config.setting_version_guard();

alter table config.setting_version enable row level security;
alter table config.setting_version force row level security;
create policy setting_version_read on config.setting_version for select
  using (
    tenant_id = current_setting('app.tenant_id', true)
    or tenant_id is null
  );
create policy setting_version_insert on config.setting_version for insert
  with check (
    created_by = current_setting('app.actor_id', true)
    and (
      tenant_id = current_setting('app.tenant_id', true)
      or (tenant_id is null and current_setting('app.scope', true) = 'platform')
    )
  );
create policy setting_version_update on config.setting_version for update
  using (
    tenant_id = current_setting('app.tenant_id', true)
    or (tenant_id is null and current_setting('app.scope', true) = 'platform')
  )
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    or (tenant_id is null and current_setting('app.scope', true) = 'platform')
  );
grant select, insert, update on config.setting_version to app_rw;
grant select on config.setting_version to app_ro;

-- A person's USER versions go with their USER values on a DPDP erasure (config/0004's rule).
grant delete on config.setting_version to app_rw;
create policy setting_version_erase on config.setting_version for delete
  using (
    tier = 'USER'
    and tenant_id = current_setting('app.tenant_id', true)
    and exists (
      select 1 from config.setting_erasure e
       where e.tenant_id = setting_version.tenant_id and e.user_id = setting_version.scope_id
    )
  );
