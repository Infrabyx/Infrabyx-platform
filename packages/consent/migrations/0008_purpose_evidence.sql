-- @infrabyx/consent 0008: evidence on a purpose record and itemised notice sets (Equator PR-EQ-008;
-- the owner's approval of 23 Dec 2026; R1-D-553; DPDP Act 2023 s.5, s.6, s.9). Expand-only: every
-- new column is nullable, and no row is changed.
-- (1) `consent.notice_set`: one itemised notice per tenant, code and language, over several
--     purposes, with one SHA-256 over its exact content. Content never changes; a change is a new
--     version. One person approves it, other than its maker. A product may require two: then the
--     data protection officer and a legal reviewer approve, two different people, neither the maker.
--     Whether two are needed is fixed on the draft, and the database holds it to that.
-- (2) `consent.surface_copy`: the exact words a consent screen showed, under their SHA-256.
-- (3) `consent.purpose_record`: who gave the consent (the person, a guardian or assisted), on what
--     basis, channel and screen, against which set, with what evidence, and until when. A guardian's
--     consent says how and when the guardian was verified (s.9(1)).
-- Sets and copies hold no personal data and are never deleted. The new columns go with their record
-- under the purge rule of 0004, which is unchanged.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table consent.notice_set (
  id                 text        primary key check (id ~ '^cst_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id          text        not null,
  code               text        not null check (code ~ '^[a-z][a-z0-9_]{0,39}$'),
  language           text        not null check (language ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  version            integer     not null check (version between 1 and 100000),
  -- Canonical JSON (RFC 8785) of the items and the general part, as text, so that the hash is over
  -- exactly these bytes.
  content            text        not null check (length(content) between 2 and 1000000 and content is json object),
  sha256             text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  state              text        not null default 'draft' check (state in ('draft', 'published', 'retired')),
  maker_id           text        not null,
  legal_required     boolean     not null default false,
  approved_by        text,
  approved_at        timestamptz,
  legal_approved_by  text,
  legal_approved_at  timestamptz,
  published_at       timestamptz,
  retired_at         timestamptz,
  created_at         timestamptz not null default now(),
  unique (tenant_id, code, language, version),
  unique (id, tenant_id, sha256),
  constraint notice_set_approver_not_maker check (approved_by is null or approved_by <> maker_id),
  constraint notice_set_legal_not_maker check (legal_approved_by is null or legal_approved_by <> maker_id),
  constraint notice_set_two_people check (
    approved_by is null or legal_approved_by is null or approved_by <> legal_approved_by),
  constraint notice_set_approval_dated check (
    (approved_by is null) = (approved_at is null) and (legal_approved_by is null) = (legal_approved_at is null)),
  constraint notice_set_published_approved check (
    published_at is null
    or (approved_by is not null and (not legal_required or legal_approved_by is not null))),
  constraint notice_set_state_dated check (
    (state <> 'published' or published_at is not null) and (state <> 'draft' or published_at is null)
    and (state = 'retired') = (retired_at is not null))
);
comment on column consent.notice_set.id is 'dataclass:INTERNAL';
comment on column consent.notice_set.tenant_id is 'dataclass:INTERNAL';
comment on column consent.notice_set.code is 'dataclass:INTERNAL';
comment on column consent.notice_set.language is 'dataclass:INTERNAL';
comment on column consent.notice_set.version is 'dataclass:INTERNAL';
comment on column consent.notice_set.content is 'dataclass:PUBLIC';
comment on column consent.notice_set.sha256 is 'dataclass:PUBLIC';
comment on column consent.notice_set.state is 'dataclass:INTERNAL';
comment on column consent.notice_set.maker_id is 'dataclass:INTERNAL';
comment on column consent.notice_set.legal_required is 'dataclass:INTERNAL';
comment on column consent.notice_set.approved_by is 'dataclass:INTERNAL';
comment on column consent.notice_set.approved_at is 'dataclass:INTERNAL';
comment on column consent.notice_set.legal_approved_by is 'dataclass:INTERNAL';
comment on column consent.notice_set.legal_approved_at is 'dataclass:INTERNAL';
comment on column consent.notice_set.published_at is 'dataclass:INTERNAL';
comment on column consent.notice_set.retired_at is 'dataclass:INTERNAL';
comment on column consent.notice_set.created_at is 'dataclass:INTERNAL';
create unique index notice_set_one_published on consent.notice_set (tenant_id, code, language)
  where state = 'published';

create function consent.notice_set_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'a notice set is retired, never deleted' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    new.sha256 := encode(sha256(convert_to(new.content, 'UTF8')), 'hex');
    if new.state <> 'draft' or new.approved_by is not null or new.legal_approved_by is not null then
      raise exception 'a notice set starts as a draft' using errcode = '42501';
    end if;
    return new;
  end if;
  if (new.id, new.tenant_id, new.code, new.language, new.version, new.content, new.sha256, new.maker_id,
      new.legal_required, new.created_at)
     is distinct from
     (old.id, old.tenant_id, old.code, old.language, old.version, old.content, old.sha256, old.maker_id,
      old.legal_required, old.created_at) then
    raise exception 'notice set % is immutable; add a new version', old.id using errcode = '42501';
  end if;
  if old.state = 'retired' then
    raise exception 'notice set % is retired', old.id using errcode = '42501';
  end if;
  if (old.approved_by is not null
      and (new.approved_by, new.approved_at) is distinct from (old.approved_by, old.approved_at))
     or (old.legal_approved_by is not null
      and (new.legal_approved_by, new.legal_approved_at)
          is distinct from (old.legal_approved_by, old.legal_approved_at))
     or (old.published_at is not null and new.published_at is distinct from old.published_at) then
    raise exception 'an approval of notice set % is recorded once', old.id using errcode = '42501';
  end if;
  if not (new.state = old.state or (old.state = 'draft' and new.state in ('published', 'retired'))
      or (old.state = 'published' and new.state = 'retired')) then
    raise exception 'notice set % cannot move from % to %', old.id, old.state, new.state using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger notice_set_guard before insert or update or delete on consent.notice_set
  for each row execute function consent.notice_set_guard();
alter table consent.notice_set enable row level security;
alter table consent.notice_set force row level security;
create policy notice_set_read on consent.notice_set for select
  using (tenant_id = current_setting('app.tenant_id', true));
create policy notice_set_insert on consent.notice_set for insert
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy notice_set_update on consent.notice_set for update
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on consent.notice_set to app_rw;
grant select on consent.notice_set to app_ro;

create table consent.surface_copy (
  tenant_id   text        not null,
  sha256      text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  body        text        not null check (length(body) between 1 and 20000),
  created_at  timestamptz not null default now(),
  primary key (tenant_id, sha256),
  constraint surface_copy_hash check (sha256 = encode(sha256(convert_to(body, 'UTF8')), 'hex'))
);
comment on column consent.surface_copy.tenant_id is 'dataclass:INTERNAL';
comment on column consent.surface_copy.sha256 is 'dataclass:INTERNAL';
comment on column consent.surface_copy.body is 'dataclass:PUBLIC';
comment on column consent.surface_copy.created_at is 'dataclass:INTERNAL';
create trigger surface_copy_append_only before update or delete on consent.surface_copy
  for each row execute function consent.append_only();
alter table consent.surface_copy enable row level security;
alter table consent.surface_copy force row level security;
create policy surface_copy_read on consent.surface_copy for select
  using (tenant_id = current_setting('app.tenant_id', true));
create policy surface_copy_insert on consent.surface_copy for insert
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on consent.surface_copy to app_rw;
grant select on consent.surface_copy to app_ro;

alter table consent.purpose_record
  add column basis                  text,
  add column channel                text,
  add column surface_id             text,
  add column copy_sha256            text,
  add column notice_set_id          text,
  add column notice_set_sha256      text,
  add column actor_type             text,
  add column guardian_ref           text,
  add column guardian_link_id       text,
  add column guardian_verified_by   text,
  add column guardian_verified_ref  text,
  add column guardian_verified_at   timestamptz,
  add column evidence               jsonb,
  add column consent_manager_ref    text,
  add column expires_at             timestamptz;
comment on column consent.purpose_record.basis is 'dataclass:INTERNAL';
comment on column consent.purpose_record.channel is 'dataclass:INTERNAL';
comment on column consent.purpose_record.surface_id is 'dataclass:INTERNAL';
comment on column consent.purpose_record.copy_sha256 is 'dataclass:INTERNAL';
comment on column consent.purpose_record.notice_set_id is 'dataclass:INTERNAL';
comment on column consent.purpose_record.notice_set_sha256 is 'dataclass:INTERNAL';
comment on column consent.purpose_record.actor_type is 'dataclass:INTERNAL';
comment on column consent.purpose_record.guardian_ref is 'dataclass:CONFIDENTIAL';
comment on column consent.purpose_record.guardian_link_id is 'dataclass:CONFIDENTIAL';
comment on column consent.purpose_record.guardian_verified_by is 'dataclass:INTERNAL';
comment on column consent.purpose_record.guardian_verified_ref is 'dataclass:CONFIDENTIAL';
comment on column consent.purpose_record.guardian_verified_at is 'dataclass:CONFIDENTIAL';
comment on column consent.purpose_record.evidence is 'dataclass:CONFIDENTIAL';
comment on column consent.purpose_record.consent_manager_ref is 'dataclass:CONFIDENTIAL';
comment on column consent.purpose_record.expires_at is 'dataclass:INTERNAL';

-- Added not valid, so no long lock on a large ledger; every row already there passes (the new
-- columns are null), and every new row is checked.
alter table consent.purpose_record
  add constraint purpose_record_basis check (
    basis in ('consent', 'legitimate_use_s7', 'legal_claim_s17_1_a', 'legal_obligation', 's16_transfer')
    and (action = 'withdrawn' or basis = 'consent')) not valid,
  add constraint purpose_record_channel check (
    channel in ('web', 'mobile', 'whatsapp', 'sms', 'ivr', 'assisted', 'paper', 'api')) not valid,
  add constraint purpose_record_surface check (
    length(surface_id) between 1 and 120 and (copy_sha256 is null or surface_id is not null)) not valid,
  add constraint purpose_record_copy foreign key (tenant_id, copy_sha256)
    references consent.surface_copy (tenant_id, sha256) not valid,
  add constraint purpose_record_notice_set foreign key (notice_set_id, tenant_id, notice_set_sha256)
    references consent.notice_set (id, tenant_id, sha256) not valid,
  add constraint purpose_record_notice_set_hash check (
    (notice_set_id is null) = (notice_set_sha256 is null)) not valid,
  add constraint purpose_record_actor check (
    actor_type in ('self', 'guardian', 'assisted')) not valid,
  -- A guardian is another person, and a consent they give says how and when they were verified.
  add constraint purpose_record_guardian check (
    case when actor_type = 'guardian'
      then guardian_ref is not null and guardian_ref <> subject_ref and length(guardian_ref) between 3 and 120
           and (action = 'withdrawn' or (guardian_verified_by is not null and guardian_verified_at is not null))
      else guardian_ref is null and guardian_link_id is null and guardian_verified_by is null
           and guardian_verified_ref is null and guardian_verified_at is null
    end) not valid,
  add constraint purpose_record_guardian_detail check (
    (guardian_link_id is null or length(guardian_link_id) between 1 and 120)
    and (guardian_verified_by is null or guardian_verified_by ~ '^[a-z][a-z0-9_.]{0,59}$')
    and (guardian_verified_ref is null or length(guardian_verified_ref) between 1 and 200)
    and (guardian_verified_at is null or guardian_verified_at <= recorded_at + interval '5 minutes')) not valid,
  add constraint purpose_record_evidence check (
    jsonb_typeof(evidence) = 'object' and length(evidence::text) <= 20000) not valid,
  add constraint purpose_record_manager check (length(consent_manager_ref) between 1 and 200) not valid,
  add constraint purpose_record_expiry check (
    expires_at is null or (action = 'granted' and expires_at > recorded_at)) not valid;
