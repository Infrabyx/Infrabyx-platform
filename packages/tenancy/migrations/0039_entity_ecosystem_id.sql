-- @infrabyx/tenancy 0039: a legal entity's ecosystem id (Finbyx PR-FBX-920; R1-D-459; Ecosystem
-- Spec §3.2 `reid`, §4.1 RE identifiers, §6.24 `lender_type`). Expand-only: one table.
-- The Operations Hub assigns an RE its `reid` (`re_` + ULID) at onboarding, and a non-RE lender
-- its ecosystem lender id (`lnd_` + ULID, `lender_type` NON_RE_SOCIETY). Every CloudEvent a tenant
-- produces for that entity carries it in `reid`. A row is written only by the executor of an
-- approved R3 request (`tenancy.entity_reid.set`); a correction is another request, which
-- supersedes the current row. Rows are never deleted while the tenant exists, so the id an event
-- carried at any time can still be read: no delete grant, and a trigger refuses a delete and any
-- change but superseding the current row once.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.entity_ecosystem_id (
  tenant_id        text        not null,
  legal_entity_id  text        not null,
  seq              integer     not null check (seq between 1 and 999),
  ecosystem_id     text        not null,
  lender_type      text        not null check (lender_type in ('RE', 'NON_RE_SOCIETY')),
  request_id       text        not null check (length(request_id) between 1 and 200),
  maker_id         text        not null check (length(maker_id) between 1 and 200),
  approved_by      text        not null check (length(approved_by) between 1 and 200),
  set_at           timestamptz not null default now(),
  superseded_at    timestamptz,
  primary key (tenant_id, legal_entity_id, seq),
  foreign key (tenant_id, legal_entity_id) references tenancy.legal_entity (tenant_id, id),
  -- An RE carries `re_` + ULID; a non-RE lender `lnd_` + ULID (Spec §3.2).
  check (
    (lender_type = 'RE' and ecosystem_id ~ '^re_[0-9A-HJKMNP-TV-Z]{26}$')
    or (lender_type = 'NON_RE_SOCIETY' and ecosystem_id ~ '^lnd_[0-9A-HJKMNP-TV-Z]{26}$')
  ),
  check (approved_by <> maker_id)
);
-- One current id per entity, and within a tenant one entity per current id.
create unique index entity_ecosystem_id_current
  on tenancy.entity_ecosystem_id (tenant_id, legal_entity_id) where superseded_at is null;
create unique index entity_ecosystem_id_unique
  on tenancy.entity_ecosystem_id (tenant_id, ecosystem_id) where superseded_at is null;

create function tenancy.entity_ecosystem_id_guard() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    if tg_op = 'DELETE' then
      raise exception 'tenancy.entity_ecosystem_id keeps every id while the tenant exists'
        using errcode = '42501';
    end if;
    if old.superseded_at is not null
        or new.superseded_at is null
        or (new.tenant_id, new.legal_entity_id, new.seq, new.ecosystem_id, new.lender_type,
            new.request_id, new.maker_id, new.approved_by, new.set_at)
           is distinct from
           (old.tenant_id, old.legal_entity_id, old.seq, old.ecosystem_id, old.lender_type,
            old.request_id, old.maker_id, old.approved_by, old.set_at) then
      raise exception 'an entity ecosystem id may only be superseded, once' using errcode = '42501';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.entity_ecosystem_id_guard() from public;
create trigger entity_ecosystem_id_guard before update or delete on tenancy.entity_ecosystem_id
  for each row execute function tenancy.entity_ecosystem_id_guard();

comment on table tenancy.entity_ecosystem_id is
  'A legal entity''s ecosystem id (reid or lnd_ id) and its history (PR-FBX-920, R1-D-459)';
comment on column tenancy.entity_ecosystem_id.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.legal_entity_id is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.seq is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.ecosystem_id is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.lender_type is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.request_id is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.maker_id is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.approved_by is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.set_at is 'dataclass:INTERNAL';
comment on column tenancy.entity_ecosystem_id.superseded_at is 'dataclass:INTERNAL';
alter table tenancy.entity_ecosystem_id enable row level security;
alter table tenancy.entity_ecosystem_id force row level security;
create policy entity_ecosystem_id_tenant on tenancy.entity_ecosystem_id for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on tenancy.entity_ecosystem_id to app_rw;
grant select on tenancy.entity_ecosystem_id to app_ro;
