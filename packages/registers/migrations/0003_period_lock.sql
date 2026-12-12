-- @infrabyx/registers 0003: the period lock (PR-FBX-67; plan docs/phases/R1-registers-batch-plan.md
-- §1 (d); R1-D-440). Expand-only (IPB-09-28): one new table and one new column with a default.
-- `registers.period_lock` holds, per tenant, register and sheet, the last day of the closed periods;
-- it only moves later. A version written for a closed period carries `post_close = true`, and the
-- version guard now keeps that flag as immutable as the rest of the version.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table registers.period_lock (
  tenant_id      text        not null,
  register_code  text        not null check (register_code ~ '^[A-Z][A-Z0-9]{0,9}(-[A-Z0-9]{1,10}){0,4}$'),
  sheet          text        not null check (length(sheet) between 1 and 31),
  closed_until   date        not null,
  closed_by      text        not null check (length(closed_by) between 1 and 200),
  closed_at      timestamptz not null default now(),
  primary key (tenant_id, register_code, sheet)
);
comment on table registers.period_lock is 'The last closed day per register sheet; only moves later (PR-FBX-67)';
comment on column registers.period_lock.tenant_id is 'dataclass:INTERNAL';
comment on column registers.period_lock.register_code is 'dataclass:INTERNAL';
comment on column registers.period_lock.sheet is 'dataclass:INTERNAL';
comment on column registers.period_lock.closed_until is 'dataclass:INTERNAL';
comment on column registers.period_lock.closed_by is 'dataclass:INTERNAL';
comment on column registers.period_lock.closed_at is 'dataclass:INTERNAL';

-- A close never moves back and is never removed.
create function registers.period_lock_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'a closed register period is never reopened'
      using errcode = 'P0001', hint = 'register_period_closed';
  end if;
  if new.tenant_id <> old.tenant_id or new.register_code <> old.register_code or new.sheet <> old.sheet
     or new.closed_until <= old.closed_until then
    raise exception 'a register period closes only later: % is not after %', new.closed_until, old.closed_until
      using errcode = 'P0001', hint = 'register_period_closed';
  end if;
  return new;
end;
$$;
create trigger period_lock_guard before update or delete on registers.period_lock
  for each row execute function registers.period_lock_guard();
create trigger period_lock_no_truncate before truncate on registers.period_lock
  for each statement execute function registers.row_version_refuse_truncate();

alter table registers.period_lock enable row level security;
alter table registers.period_lock force row level security;
create policy period_lock_tenant on registers.period_lock for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on registers.period_lock to app_rw;
grant select on registers.period_lock to app_ro;

alter table registers.row_version add column post_close boolean not null default false;
comment on column registers.row_version.post_close is 'dataclass:INTERNAL';

-- The version guard of 0001, with `post_close` among the columns a version never changes.
create or replace function registers.row_version_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if old.retain_until > now() then
      raise exception 'register row % version % is retained until %', old.row_id, old.version, old.retain_until
        using errcode = 'P0001', hint = 'register_row_retained';
    end if;
    return old;
  end if;
  if new.tenant_id <> old.tenant_id or new.row_id <> old.row_id or new.version <> old.version
     or new.register_code <> old.register_code or new.definition_version <> old.definition_version
     or new.sheet <> old.sheet or new.data <> old.data or new.data_sha256 <> old.data_sha256
     or new.retain_until <> old.retain_until or new.created_by <> old.created_by
     or new.created_at <> old.created_at or new.post_close <> old.post_close then
    raise exception 'a register row version is immutable: correct it with a new version'
      using errcode = 'P0001', hint = 'register_row_immutable';
  end if;
  if not ((old.state = 'pending' and new.state in ('current', 'rejected'))
          or (old.state = 'current' and new.state = 'superseded')
          or old.state = new.state) then
    raise exception 'register row state % cannot become %', old.state, new.state
      using errcode = 'P0001', hint = 'register_row_state';
  end if;
  return new;
end;
$$;
