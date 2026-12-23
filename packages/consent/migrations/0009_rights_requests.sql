-- @infrabyx/consent 0009: one register of what people ask about their own data (Equator PR-EQ-026 (1);
-- owner's approval of 24 Dec 2026, #345; R1-D-587; DPDP Act 2023 ss. 11 to 14).
-- (1) `consent.rights_request`: one row per request. A person has one open request of a kind. The
--     outer date never moves and is at most 90 days after the request; the tenant's own date may
--     move later, never past it. A closed request never changes. Nobody closes their own request
--     (withdrawing is theirs alone), and an erasure is closed as done only with the reference of an
--     approved erasure and by somebody who did not approve it.
-- (2) `consent.rights_entry`: what was written, sealed with the tenant's field key, in order.
--     Insert and read only.
-- Nothing is ever deleted here: a closed request is kept as long as the consent ledger, whose
-- shortest rule for a purpose record is 8 years. Expand-only: two new tables, empty until used.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table consent.rights_request (
  id                   text        primary key check (id ~ '^rrq_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id            text        not null,
  person_ref           text        not null check (length(person_ref) between 3 and 120),
  kind                 text        not null check (kind in ('access', 'correction', 'erasure', 'nomination', 'grievance')),
  status               text        not null default 'open' check (status in ('open', 'waiting', 'closed')),
  code_only            boolean     not null default false,
  created_at           timestamptz not null default now(),
  outer_due_at         timestamptz not null,
  own_due_at           timestamptz not null,
  waiting_since        timestamptz,
  outcome              text        check (outcome in ('fulfilled', 'partly_fulfilled', 'refused', 'withdrawn')),
  reason               text        check (reason in ('pending_dispute', 'legal_obligation', 'legal_hold', 'other_people', 'no_such_data', 'not_a_right')),
  released_parts       text[]      not null default '{}' check (cardinality(released_parts) <= 100),
  erasure_ref          text        check (erasure_ref ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  erasure_approved_by  text[]      check (cardinality(erasure_approved_by) between 1 and 20),
  closed_at            timestamptz,
  closed_by            text        check (length(closed_by) between 1 and 200),
  source_ref           text        check (source_ref ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  version              integer     not null default 1 check (version >= 1),
  unique (id, tenant_id),
  constraint rights_request_outer check (
    outer_due_at > created_at and outer_due_at <= created_at + interval '2160 hours'),
  constraint rights_request_own check (own_due_at > created_at and own_due_at <= outer_due_at),
  constraint rights_request_waiting check ((status = 'waiting') = (waiting_since is not null)),
  constraint rights_request_closed check (
    (status = 'closed') = (outcome is not null)
    and (status = 'closed') = (closed_at is not null) and (status = 'closed') = (closed_by is not null)),
  constraint rights_request_reason check (
    case when outcome in ('partly_fulfilled', 'refused') then reason is not null else reason is null end),
  constraint rights_request_other_person check (
    outcome is null or (outcome = 'withdrawn') = (closed_by = person_ref)),
  constraint rights_request_erasure check (
    case when kind = 'erasure' and outcome in ('fulfilled', 'partly_fulfilled')
      then erasure_ref is not null and erasure_approved_by is not null
           and not (closed_by = any (erasure_approved_by)) and not (person_ref = any (erasure_approved_by))
      else erasure_ref is null and erasure_approved_by is null
    end),
  constraint rights_request_released check (kind = 'access' or cardinality(released_parts) = 0)
);
comment on column consent.rights_request.id is 'dataclass:INTERNAL';
comment on column consent.rights_request.tenant_id is 'dataclass:INTERNAL';
comment on column consent.rights_request.person_ref is 'dataclass:CONFIDENTIAL';
comment on column consent.rights_request.kind is 'dataclass:INTERNAL';
comment on column consent.rights_request.status is 'dataclass:INTERNAL';
comment on column consent.rights_request.code_only is 'dataclass:INTERNAL';
comment on column consent.rights_request.created_at is 'dataclass:INTERNAL';
comment on column consent.rights_request.outer_due_at is 'dataclass:INTERNAL';
comment on column consent.rights_request.own_due_at is 'dataclass:INTERNAL';
comment on column consent.rights_request.waiting_since is 'dataclass:INTERNAL';
comment on column consent.rights_request.outcome is 'dataclass:INTERNAL';
comment on column consent.rights_request.reason is 'dataclass:INTERNAL';
comment on column consent.rights_request.released_parts is 'dataclass:INTERNAL';
comment on column consent.rights_request.erasure_ref is 'dataclass:INTERNAL';
comment on column consent.rights_request.erasure_approved_by is 'dataclass:INTERNAL';
comment on column consent.rights_request.closed_at is 'dataclass:INTERNAL';
comment on column consent.rights_request.closed_by is 'dataclass:INTERNAL';
comment on column consent.rights_request.source_ref is 'dataclass:INTERNAL';
comment on column consent.rights_request.version is 'dataclass:INTERNAL';
create unique index rights_request_one_open on consent.rights_request (tenant_id, person_ref, kind)
  where status <> 'closed';
create unique index rights_request_source on consent.rights_request (tenant_id, source_ref)
  where source_ref is not null;
create index rights_request_person on consent.rights_request (tenant_id, person_ref, created_at desc);
create index rights_request_queue on consent.rights_request (tenant_id, outer_due_at, id)
  where status <> 'closed';

create function consent.rights_request_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'a data request is kept as long as the consent ledger' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.status = 'closed' then
      raise exception 'a data request starts open' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status = 'closed' then
    raise exception 'data request % is closed', old.id using errcode = '42501';
  end if;
  if (new.id, new.tenant_id, new.person_ref, new.kind, new.code_only, new.created_at, new.outer_due_at, new.source_ref)
     is distinct from
     (old.id, old.tenant_id, old.person_ref, old.kind, old.code_only, old.created_at, old.outer_due_at, old.source_ref) then
    raise exception 'who asked, what, when and the outer date of data request % never change', old.id
      using errcode = '42501';
  end if;
  if new.own_due_at < old.own_due_at or new.version <> old.version + 1 then
    raise exception 'data request %: its own date only moves later, one version at a time', old.id
      using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger rights_request_guard before insert or update or delete on consent.rights_request
  for each row execute function consent.rights_request_guard();
alter table consent.rights_request enable row level security;
alter table consent.rights_request force row level security;
create policy rights_request_read on consent.rights_request for select
  using (tenant_id = current_setting('app.tenant_id', true));
create policy rights_request_insert on consent.rights_request for insert
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy rights_request_update on consent.rights_request for update
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on consent.rights_request to app_rw;
grant select on consent.rights_request to app_ro;

create table consent.rights_entry (
  id           text        primary key check (id ~ '^rre_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id    text        not null,
  request_id   text        not null,
  seq          integer     not null check (seq between 1 and 1000),
  kind         text        not null check (kind in ('request', 'question', 'answer', 'reply')),
  author_ref   text        not null check (length(author_ref) between 1 and 200),
  body_enc     bytea       not null check (octet_length(body_enc) between 1 and 200000),
  body_key_id  text        not null check (length(body_key_id) between 1 and 512),
  body_alg     text        not null check (body_alg = 'aes-256-gcm'),
  created_at   timestamptz not null default now(),
  unique (request_id, seq),
  foreign key (request_id, tenant_id) references consent.rights_request (id, tenant_id)
);
comment on column consent.rights_entry.id is 'dataclass:INTERNAL';
comment on column consent.rights_entry.tenant_id is 'dataclass:INTERNAL';
comment on column consent.rights_entry.request_id is 'dataclass:INTERNAL';
comment on column consent.rights_entry.seq is 'dataclass:INTERNAL';
comment on column consent.rights_entry.kind is 'dataclass:INTERNAL';
comment on column consent.rights_entry.author_ref is 'dataclass:CONFIDENTIAL';
comment on column consent.rights_entry.body_enc is 'dataclass:CONFIDENTIAL';
comment on column consent.rights_entry.body_key_id is 'dataclass:INTERNAL';
comment on column consent.rights_entry.body_alg is 'dataclass:INTERNAL';
comment on column consent.rights_entry.created_at is 'dataclass:INTERNAL';
create index rights_entry_tenant on consent.rights_entry (tenant_id, request_id);
create function consent.rights_entry_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
  if not exists (select 1 from consent.rights_request r where r.id = new.request_id and r.status <> 'closed') then
    raise exception 'data request % is closed', new.request_id using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger rights_entry_open before insert on consent.rights_entry
  for each row execute function consent.rights_entry_guard();
create trigger rights_entry_append_only before update or delete on consent.rights_entry
  for each row execute function consent.append_only();
alter table consent.rights_entry enable row level security;
alter table consent.rights_entry force row level security;
create policy rights_entry_read on consent.rights_entry for select
  using (tenant_id = current_setting('app.tenant_id', true));
create policy rights_entry_insert on consent.rights_entry for insert
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on consent.rights_entry to app_rw;
grant select on consent.rights_entry to app_ro;
