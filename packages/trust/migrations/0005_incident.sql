-- @infrabyx/trust 0005: the record of an incident of the organisation itself (common part C4;
-- docs/phases/R1-incident-record-plan.md; IPB-02 §02.4.8; R1-D-729). Expand-only: two new tables, both
-- empty until a product uses them. Nothing here sends anything.
--   * `trust.incident`: its number, once in each organisation.
--   * `trust.incident_entry`: what was written about it, one after another. An entry stays as it is; a
--     later one corrects it. A clock that does not count needs two people: the second one confirms.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table trust.incident (
  id           text        primary key check (id ~ '^inc_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id    text        not null check (length(tenant_id) between 1 and 64),
  number       text        not null check (number ~ '^INC-[0-9]{4}-[0-9]{6}$'),
  -- Set when a job or another record brought it, so that the same one is entered once.
  source_key   text        check (source_key ~ '^[A-Za-z0-9_.:/-]{3,120}$'),
  recorded_at  timestamptz not null default clock_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  unique (tenant_id, source_key)
);
comment on column trust.incident.id is 'dataclass:INTERNAL';
comment on column trust.incident.tenant_id is 'dataclass:INTERNAL';
comment on column trust.incident.number is 'dataclass:INTERNAL';
comment on column trust.incident.source_key is 'dataclass:INTERNAL';
comment on column trust.incident.recorded_at is 'dataclass:INTERNAL';

create table trust.incident_entry (
  id           text        primary key check (id ~ '^ien_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id    text        not null,
  incident_id  text        not null,
  seq          integer     not null check (seq >= 1),
  kind         text        not null check (kind in ('opened', 'update', 'told', 'not_needed', 'confirmed', 'taken_back')),
  ref          text,
  body         jsonb       not null check (jsonb_typeof(body) = 'object' and pg_column_size(body) <= 200000),
  written_by   text        not null check (length(written_by) between 1 and 255),
  subject      text        check (length(subject) between 1 and 255),
  written_at   timestamptz not null default clock_timestamp(),
  unique (tenant_id, incident_id, seq),
  unique (tenant_id, incident_id, id),
  foreign key (tenant_id, incident_id) references trust.incident (tenant_id, id),
  foreign key (tenant_id, incident_id, ref) references trust.incident_entry (tenant_id, incident_id, id),
  check ((seq = 1) = (kind = 'opened')),
  check ((kind in ('confirmed', 'taken_back')) = (ref is not null))
);
comment on column trust.incident_entry.id is 'dataclass:INTERNAL';
comment on column trust.incident_entry.tenant_id is 'dataclass:INTERNAL';
comment on column trust.incident_entry.incident_id is 'dataclass:INTERNAL';
comment on column trust.incident_entry.seq is 'dataclass:INTERNAL';
comment on column trust.incident_entry.kind is 'dataclass:INTERNAL';
comment on column trust.incident_entry.ref is 'dataclass:INTERNAL';
comment on column trust.incident_entry.body is 'dataclass:CONFIDENTIAL';
comment on column trust.incident_entry.written_by is 'dataclass:INTERNAL';
comment on column trust.incident_entry.subject is 'dataclass:INTERNAL';
comment on column trust.incident_entry.written_at is 'dataclass:INTERNAL';
create unique index incident_entry_ref_once on trust.incident_entry (tenant_id, ref) where ref is not null;

alter table trust.incident enable row level security;
alter table trust.incident force row level security;
create policy incident_tenant on trust.incident for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on trust.incident from public;
grant select, insert on trust.incident to app_rw;
grant select on trust.incident to app_ro;
create trigger incident_once before update or delete on trust.incident
  for each row execute function trust.refuse_change();
create trigger incident_keep before truncate on trust.incident
  for each statement execute function trust.refuse_change();

alter table trust.incident_entry enable row level security;
alter table trust.incident_entry force row level security;
create policy incident_entry_tenant on trust.incident_entry for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on trust.incident_entry from public;
grant select, insert on trust.incident_entry to app_rw;
grant select on trust.incident_entry to app_ro;
create trigger incident_entry_once before update or delete on trust.incident_entry
  for each row execute function trust.refuse_change();
create trigger incident_entry_keep before truncate on trust.incident_entry
  for each statement execute function trust.refuse_change();

-- These rules hold for SQL that goes round the service too.
create function trust.incident_entry_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  other trust.incident_entry%rowtype;
begin
  if new.written_by is distinct from current_setting('app.actor_id', true) then
    raise exception 'an entry is written by the one who acts' using errcode = '42501';
  end if;
  new.written_at := clock_timestamp();
  if new.ref is not null then
    select * into other from trust.incident_entry
     where tenant_id = new.tenant_id and incident_id = new.incident_id and id = new.ref;
    if not found or other.kind <> all (case when new.kind = 'confirmed' then array['not_needed'] else array['told', 'not_needed'] end) then
      raise exception 'this entry cannot be answered so' using errcode = '23514';
    end if;
    if new.kind = 'confirmed' and (other.written_by in (new.written_by, new.subject)
        or other.subject in (new.written_by, new.subject)) then
      raise exception 'a second person confirms it' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;
revoke all on function trust.incident_entry_rules() from public;
create trigger incident_entry_rules before insert on trust.incident_entry
  for each row execute function trust.incident_entry_rules();

select tenancy.erasure_covers('stay', array['trust.incident', 'trust.incident_entry'],
  'the evidence of an incident, of its clocks and of who was told');
