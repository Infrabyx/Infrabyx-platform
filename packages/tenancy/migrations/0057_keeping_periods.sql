-- @infrabyx/tenancy 0057: legal holds and the fixed lock of files (docs/phases/R1-keeping-periods-plan.md;
-- owner's order of 29 Dec 2026, part C3; R1-D-726; IPB-02-24, -80, -81). Expand-only. Nothing is on, and
-- nothing here deletes.
--   * `tenancy.legal_hold`: what must stay, who said so, and which two others lifted it.
--   * `tenancy.file_lock_choice`: for one class of records in one tenant, that its files are locked. One
--     person asks and another approves, for the start and for the end.
--   * `tenancy.file_lock`: the locked files, with the day until which each is kept. A lock never becomes
--     shorter. The lock itself is the store's (STORAGE port); this is the list that lengthens it.
-- The triggers hold these rules for SQL that goes round the services.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.legal_hold (
  id              text        primary key check (id ~ '^hld_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id       text        not null references tenancy.tenant (id),
  holds           text        not null check (holds in ('all', 'class', 'record', 'person')),
  ref             text        check (ref is null or (length(ref) between 1 and 1024 and ref !~ '[[:space:][:cntrl:]@]')),
  why             text        not null check (length(why) between 3 and 1000),
  placed_by       text        not null check (length(placed_by) between 1 and 255),
  placed_subject  text        check (length(placed_subject) between 1 and 255),
  placed_at       timestamptz not null default clock_timestamp(),
  lift_asked_by   text        check (length(lift_asked_by) between 1 and 255),
  lift_subject    text        check (length(lift_subject) between 1 and 255),
  lift_asked_at   timestamptz,
  lift_why        text        check (length(lift_why) between 3 and 1000),
  lifted_by       text        check (length(lifted_by) between 1 and 255),
  lifted_at       timestamptz,
  check ((holds = 'all') = (ref is null)),
  check ((lift_asked_by is null) = (lift_asked_at is null) and (lift_asked_by is null) = (lift_why is null)),
  check ((lifted_by is null) = (lifted_at is null) and (lifted_at is null or lift_asked_at is not null)),
  check (lifted_by <> lift_asked_by and lifted_by <> placed_by),
  check (lift_asked_by <> placed_by)
);
comment on column tenancy.legal_hold.id is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.holds is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.ref is 'dataclass:CONFIDENTIAL';
comment on column tenancy.legal_hold.why is 'dataclass:CONFIDENTIAL';
comment on column tenancy.legal_hold.placed_by is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.placed_subject is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.placed_at is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.lift_asked_by is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.lift_subject is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.lift_asked_at is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.lift_why is 'dataclass:CONFIDENTIAL';
comment on column tenancy.legal_hold.lifted_by is 'dataclass:INTERNAL';
comment on column tenancy.legal_hold.lifted_at is 'dataclass:INTERNAL';
create index legal_hold_open_idx on tenancy.legal_hold (tenant_id, holds, ref) where lifted_at is null;
alter table tenancy.legal_hold enable row level security;
alter table tenancy.legal_hold force row level security;
create policy legal_hold_tenant on tenancy.legal_hold for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.legal_hold from public;
grant select, insert, update (lift_asked_by, lift_subject, lift_asked_at, lift_why, lifted_by, lifted_at) on tenancy.legal_hold to app_rw;
grant select on tenancy.legal_hold to app_ro;

create function tenancy.legal_hold_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    me text := current_setting('app.actor_id', true);
  begin
    -- The lock that a batch of an erasure holds: a hold waits for the batch, and the next batch sees it.
    perform tenancy.erasure_lock();
    if tg_op = 'INSERT' then
      if new.placed_by is distinct from me or new.lift_asked_at is not null then
        raise exception 'a hold is placed by the one who acts' using errcode = '42501';
      end if;
      new.placed_at := clock_timestamp();
      return new;
    end if;
    if (new.id, new.tenant_id, new.holds, new.ref, new.why, new.placed_by, new.placed_subject, new.placed_at)
       is distinct from (old.id, old.tenant_id, old.holds, old.ref, old.why, old.placed_by, old.placed_subject, old.placed_at)
       or old.lifted_at is not null then
      raise exception 'a hold never changes' using errcode = '42501';
    end if;
    if new.lifted_at is not null then
      if new.lifted_by is distinct from me or new.lifted_by = old.lift_asked_by
         or (new.lift_asked_by, new.lift_subject, new.lift_asked_at, new.lift_why)
            is distinct from (old.lift_asked_by, old.lift_subject, old.lift_asked_at, old.lift_why) then
        raise exception 'a hold is lifted by another person than the one who asked' using errcode = '42501';
      end if;
      new.lifted_at := clock_timestamp();
    elsif new.lift_asked_at is not null then
      if new.lift_asked_by is distinct from me then
        raise exception 'the lifting is asked for by the one who acts' using errcode = '42501';
      end if;
      new.lift_asked_at := clock_timestamp();
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.legal_hold_rules() from public;
create trigger legal_hold_rules before insert or update on tenancy.legal_hold
  for each row execute function tenancy.legal_hold_rules();

create table tenancy.file_lock_choice (
  id              text        primary key check (id ~ '^flc_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id       text        not null references tenancy.tenant (id),
  record_class    text        not null check (record_class ~ '^[a-z][a-z0-9_.-]{1,63}$'),
  why             text        not null check (length(why) between 3 and 1000),
  asked_by        text        not null check (length(asked_by) between 1 and 255),
  asked_subject   text        check (length(asked_subject) between 1 and 255),
  asked_at        timestamptz not null default clock_timestamp(),
  approved_by     text        check (length(approved_by) between 1 and 255),
  approved_at     timestamptz,
  stop_asked_by   text        check (length(stop_asked_by) between 1 and 255),
  stop_subject    text        check (length(stop_subject) between 1 and 255),
  stop_asked_at   timestamptz,
  stopped_by      text        check (length(stopped_by) between 1 and 255),
  stopped_at      timestamptz,
  check ((approved_by is null) = (approved_at is null) and approved_by <> asked_by),
  check ((stop_asked_by is null) = (stop_asked_at is null) and (stop_asked_at is null or approved_at is not null)),
  check ((stopped_by is null) = (stopped_at is null) and (stopped_at is null or stop_asked_at is not null)
         and stopped_by <> stop_asked_by)
);
comment on column tenancy.file_lock_choice.id is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.record_class is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.why is 'dataclass:CONFIDENTIAL';
comment on column tenancy.file_lock_choice.asked_by is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.asked_subject is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.asked_at is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.approved_by is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.approved_at is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.stop_asked_by is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.stop_subject is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.stop_asked_at is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.stopped_by is 'dataclass:INTERNAL';
comment on column tenancy.file_lock_choice.stopped_at is 'dataclass:INTERNAL';
create unique index file_lock_choice_one on tenancy.file_lock_choice (tenant_id, record_class)
  where approved_at is not null and stopped_at is null;
alter table tenancy.file_lock_choice enable row level security;
alter table tenancy.file_lock_choice force row level security;
create policy file_lock_choice_tenant on tenancy.file_lock_choice for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.file_lock_choice from public;
grant select, insert, update (approved_by, approved_at, stop_asked_by, stop_subject, stop_asked_at, stopped_by, stopped_at) on tenancy.file_lock_choice to app_rw;
grant select on tenancy.file_lock_choice to app_ro;

create function tenancy.file_lock_choice_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    me text := current_setting('app.actor_id', true);
  begin
    if tg_op = 'INSERT' then
      if new.asked_by is distinct from me or new.approved_at is not null then
        raise exception 'a lock is asked for by the one who acts' using errcode = '42501';
      end if;
      new.asked_at := clock_timestamp();
      return new;
    end if;
    if (new.id, new.tenant_id, new.record_class, new.why, new.asked_by, new.asked_subject, new.asked_at)
       is distinct from (old.id, old.tenant_id, old.record_class, old.why, old.asked_by, old.asked_subject, old.asked_at)
       or old.stopped_at is not null then
      raise exception 'the choice of a lock never changes' using errcode = '42501';
    end if;
    if old.approved_at is null then
      if new.approved_at is null or new.stop_asked_at is not null or new.approved_by is distinct from me
         or new.approved_by = old.asked_by or old.asked_at < clock_timestamp() - interval '14 days' then
        raise exception 'a lock is approved by another person, within 14 days' using errcode = '42501';
      end if;
      new.approved_at := clock_timestamp();
      return new;
    end if;
    if (new.approved_by, new.approved_at) is distinct from (old.approved_by, old.approved_at) then
      raise exception 'the choice of a lock never changes' using errcode = '42501';
    end if;
    if new.stopped_at is not null then
      if new.stopped_by is distinct from me or new.stopped_by = old.stop_asked_by
         or (new.stop_asked_by, new.stop_subject, new.stop_asked_at) is distinct from (old.stop_asked_by, old.stop_subject, old.stop_asked_at) then
        raise exception 'the end is approved by another person' using errcode = '42501';
      end if;
      new.stopped_at := clock_timestamp();
    elsif new.stop_asked_by is distinct from me then
      raise exception 'the end is asked for by the one who acts' using errcode = '42501';
    else
      new.stop_asked_at := clock_timestamp();
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.file_lock_choice_rules() from public;
create trigger file_lock_choice_rules before insert or update on tenancy.file_lock_choice
  for each row execute function tenancy.file_lock_choice_rules();

create table tenancy.file_lock (
  tenant_id     text        not null references tenancy.tenant (id),
  storage_key   text        not null check (length(storage_key) between 1 and 1024
                                            and starts_with(storage_key, 'tenant/' || tenant_id || '/')),
  record_class  text        not null check (record_class ~ '^[a-z][a-z0-9_.-]{1,63}$'),
  -- The day of each event the time counts from. Days alone.
  facts         jsonb       not null check (jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 2000),
  -- Ids of the people it is about, so that a hold on a person holds the file.
  subject_refs  text[]      not null default '{}' check (cardinality(subject_refs) <= 20),
  kept_until    date,
  -- Null while the file is not written yet.
  locked_until  timestamptz,
  added_at      timestamptz not null default clock_timestamp(),
  primary key (tenant_id, storage_key)
);
comment on column tenancy.file_lock.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.file_lock.storage_key is 'dataclass:INTERNAL';
comment on column tenancy.file_lock.record_class is 'dataclass:INTERNAL';
comment on column tenancy.file_lock.facts is 'dataclass:CONFIDENTIAL';
comment on column tenancy.file_lock.subject_refs is 'dataclass:CONFIDENTIAL';
comment on column tenancy.file_lock.kept_until is 'dataclass:INTERNAL';
comment on column tenancy.file_lock.locked_until is 'dataclass:INTERNAL';
comment on column tenancy.file_lock.added_at is 'dataclass:INTERNAL';
create index file_lock_due_idx on tenancy.file_lock (tenant_id, record_class, locked_until);
alter table tenancy.file_lock enable row level security;
alter table tenancy.file_lock force row level security;
create policy file_lock_tenant on tenancy.file_lock for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.file_lock from public;
grant select, insert, update (facts, subject_refs, kept_until, locked_until) on tenancy.file_lock to app_rw;
grant select on tenancy.file_lock to app_ro;

create function tenancy.file_lock_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    if tg_op = 'INSERT' then
      if not exists (select 1 from tenancy.file_lock_choice c where c.tenant_id = new.tenant_id
                       and c.record_class = new.record_class and c.approved_at is not null and c.stopped_at is null) then
        raise exception 'the files of this class are not locked' using errcode = '42501';
      end if;
      return new;
    end if;
    if (new.tenant_id, new.storage_key, new.record_class, new.added_at)
       is distinct from (old.tenant_id, old.storage_key, old.record_class, old.added_at)
       or (old.locked_until is not null and (new.locked_until is null or new.locked_until < old.locked_until)) then
      raise exception 'a lock never becomes shorter' using errcode = '42501';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.file_lock_rules() from public;
create trigger file_lock_rules before insert or update on tenancy.file_lock
  for each row execute function tenancy.file_lock_rules();

-- ---- what the erasure of a workspace leaves

select tenancy.erasure_covers('strip', array['tenancy.legal_hold'],
  'the evidence of who placed and lifted a hold, which the audit ledger points to; what it was about goes',
  p_sets => 'ref = case when ref is null then null else ''erased'' end, why = ''erased'', lift_why = case when lift_why is null then null else ''erased'' end',
  p_left_if => 'why <> ''erased''');
select tenancy.erasure_covers('strip', array['tenancy.file_lock_choice'],
  'the evidence of who locked the files of a class, which the audit ledger points to; the reason goes',
  p_sets => 'why = ''erased''', p_left_if => 'why <> ''erased''');
select tenancy.erasure_covers('erase', array['tenancy.file_lock']);
