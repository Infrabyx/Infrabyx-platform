-- @infrabyx/connectors 0031: files that live for days (Udofin PR-UDF-169; R1-D-717; question #390;
-- docs/phases/R1-udofin-short-lived-files-plan.md). Expand-only: one table under forced RLS by tenant.
-- Off: the code takes no file until the owner's decision is named for a product.
-- The table says what lies in the bucket class TRANSIENT, why it may lie there and until when. It holds
-- nothing of a file's content. A row stays when its file is gone: that is the proof that it went.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.transient_file (
  id           text        primary key check (id ~ '^slf_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id    text        not null,
  storage_key  text        not null unique check (length(storage_key) between 1 and 1000),
  sha256       text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes   bigint      not null check (size_bytes >= 1),
  purpose      text        not null check (purpose ~ '^[a-z][a-z0-9_]{0,59}$'),
  -- Why no copy is missed when it goes: the content is kept elsewhere for as long as the law asks, or no
  -- law asks for it.
  basis        text        not null check (basis in ('kept_elsewhere', 'no_duty')),
  reason       text        not null check (length(reason) between 10 and 500),
  life_days    integer     not null check (life_days between 1 and 30),
  last_day     date        not null,
  -- By which a legal hold can name it. Emptied when the file goes.
  subject_refs text[]      not null default '{}' check (cardinality(subject_refs) <= 50),
  -- taking: noted, and perhaps not written yet. there: it can be read until its last day. gone: every
  -- version is removed.
  state        text        not null default 'taking' check (state in ('taking', 'there', 'gone')),
  -- The owner's decision that both switches named.
  decision     text        not null check (length(decision) between 1 and 100),
  added_by     text        not null check (length(added_by) between 1 and 200),
  added_at     timestamptz not null default now(),
  -- A file under a legal hold: where its copy in REGULATED goes, and when the copy was proved.
  kept_key     text        check (length(kept_key) between 1 and 1000),
  kept_until   timestamptz,
  kept_at      timestamptz,
  gone_at      timestamptz,
  constraint transient_file_kept check (num_nonnulls(kept_key, kept_until) in (0, 2) and (kept_at is null or kept_key is not null)),
  constraint transient_file_gone check ((state = 'gone') = (gone_at is not null))
);
create index transient_file_open_idx on connectors.transient_file (tenant_id, last_day) where state <> 'gone';

comment on column connectors.transient_file.id is 'dataclass:INTERNAL';
comment on column connectors.transient_file.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.transient_file.storage_key is 'dataclass:INTERNAL';
comment on column connectors.transient_file.sha256 is 'dataclass:INTERNAL';
comment on column connectors.transient_file.size_bytes is 'dataclass:INTERNAL';
comment on column connectors.transient_file.purpose is 'dataclass:INTERNAL';
comment on column connectors.transient_file.basis is 'dataclass:INTERNAL';
comment on column connectors.transient_file.reason is 'dataclass:INTERNAL';
comment on column connectors.transient_file.life_days is 'dataclass:INTERNAL';
comment on column connectors.transient_file.last_day is 'dataclass:INTERNAL';
comment on column connectors.transient_file.subject_refs is 'dataclass:CONFIDENTIAL';
comment on column connectors.transient_file.state is 'dataclass:INTERNAL';
comment on column connectors.transient_file.decision is 'dataclass:INTERNAL';
comment on column connectors.transient_file.added_by is 'dataclass:INTERNAL';
comment on column connectors.transient_file.added_at is 'dataclass:INTERNAL';
comment on column connectors.transient_file.kept_key is 'dataclass:INTERNAL';
comment on column connectors.transient_file.kept_until is 'dataclass:INTERNAL';
comment on column connectors.transient_file.kept_at is 'dataclass:INTERNAL';
comment on column connectors.transient_file.gone_at is 'dataclass:INTERNAL';

alter table connectors.transient_file enable row level security;
alter table connectors.transient_file force row level security;
create policy transient_file_tenant on connectors.transient_file for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.transient_file from public;
-- No right to change the reason, the hash or the last day: a life is never made longer.
grant select, insert, update (state, subject_refs, kept_key, kept_until, kept_at, gone_at) on connectors.transient_file to app_rw;
grant select on connectors.transient_file to app_ro;

create function connectors.transient_file_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if new.state <> 'taking' or num_nonnulls(new.kept_key, new.kept_until, new.kept_at, new.gone_at) > 0 then
      raise exception 'a file is noted before it is written' using errcode = '42501';
    end if;
    if new.storage_key not like 'tenant/' || replace(new.tenant_id, '_', '\_') || '/%' then
      raise exception 'a file belongs to its tenant' using errcode = '42501';
    end if;
    new.added_at := clock_timestamp();
    if new.last_day <> (new.added_at at time zone 'UTC')::date + new.life_days then
      raise exception 'the last day is the day of today and its life' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.state = 'gone' then
    raise exception 'this file is gone' using errcode = '42501';
  end if;
  if new.state = 'taking' and old.state <> 'taking' then
    raise exception 'a file goes on in order' using errcode = '42501';
  end if;
  if old.kept_key is not null and (new.kept_key, new.kept_until) is distinct from (old.kept_key, old.kept_until)
     or old.kept_at is not null and new.kept_at is distinct from old.kept_at then
    raise exception 'where the copy of a held file lies stays noted' using errcode = '42501';
  end if;
  if new.kept_at is not null and old.kept_at is null then
    -- Noted where first, then copied: no copy can be forgotten.
    if old.kept_key is null then
      raise exception 'a copy is noted before it is written' using errcode = '42501';
    end if;
    new.kept_at := clock_timestamp();
  end if;
  if new.state = 'gone' then
    new.gone_at := clock_timestamp();
    new.subject_refs := '{}';
  elsif new.subject_refs <> old.subject_refs then
    raise exception 'the people of a file are noted once' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function connectors.transient_file_rules() from public;
create trigger transient_file_rules before insert or update on connectors.transient_file
  for each row execute function connectors.transient_file_rules();

select tenancy.erasure_covers('erase', array['connectors.transient_file']);
