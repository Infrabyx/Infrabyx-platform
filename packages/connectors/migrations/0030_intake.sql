-- @infrabyx/connectors 0030: a tenant's own files, checked and sealed before use (PR-FBX-104, steps 2 to 4
-- of docs/phases/R1-staged-import-plan.md; R1-D-675). Expand-only: seven tables under forced RLS by
-- tenant. Off: the code takes no file until the owner's decision is named for a product.
-- Cells and files are sealed under the tenant's key before they come here. They go once a batch is closed
-- for its days and a second person approved, or when the file was never ready. The findings, counts,
-- hashes and the log of who opened what stay.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.intake_batch (
  id          text        primary key check (id ~ '^itb_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id   text        not null,
  -- Its keys are made with the product's name.
  product     text        not null check (product ~ '^[a-z][a-z0-9_-]{0,59}$'),
  state       text        not null default 'draft' check (state in ('draft', 'staged', 'checked', 'closed')),
  -- Invented data. Outside production every batch is one.
  rehearsal   boolean     not null,
  -- How long the sealed rows stay after the closing, at the least.
  retain_days integer     not null check (retain_days between 30 and 3650),
  -- The owner's decision that both switches named.
  decision    text        not null check (length(decision) between 1 and 100),
  created_by  text        not null check (length(created_by) between 1 and 200),
  created_at  timestamptz not null default now(),
  -- Goes up with every file, so that a check of older files cannot be stored.
  revision    integer     not null default 0 check (revision >= 0),
  checked_at  timestamptz,
  -- The complete counts of the last check: by template and code. The list of findings is cut at 5,000.
  counts      jsonb       check (jsonb_typeof(counts) = 'object'),
  closed_at   timestamptz,
  closed_by   text        check (length(closed_by) between 1 and 200),
  constraint intake_batch_closed check ((state = 'closed') = (closed_at is not null) and (closed_at is null) = (closed_by is null)),
  unique (tenant_id, id)
);
create index intake_batch_tenant_idx on connectors.intake_batch (tenant_id, created_at);

create table connectors.intake_file (
  id            text        primary key check (id ~ '^itf_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id     text        not null,
  batch_id      text        not null,
  template      text        not null check (template ~ '^[a-z][a-z0-9_]{0,59}$'),
  version       text        not null check (length(version) between 1 and 100),
  -- taking: the clear copy may be in quarantine, for the scan. sealed: the sealed form is here, and the
  -- clear copy may still be there. ready: it was read back, and the clear copy is gone.
  state         text        not null default 'taking' check (state in ('taking', 'sealed', 'ready', 'refused')),
  -- Where the clear copy is or was. Null once it is gone for good.
  clear_key     text        check (length(clear_key) between 1 and 1000),
  refused_for   text        check (refused_for ~ '^[a-z][a-z0-9_]{0,59}$'),
  -- HMAC of the file's SHA-256 under the batch's own key: a file of a few rows can be guessed.
  file_hash     text        not null check (file_hash ~ '^[0-9a-f]{64}$'),
  index_version text        not null check (length(index_version) between 1 and 100),
  size_bytes    integer     not null check (size_bytes between 1 and 18874368),
  row_count     integer     not null check (row_count between 1 and 200000),
  -- In the order of the cells of a sealed row.
  columns       text[]      not null check (cardinality(columns) between 1 and 500),
  part_count    integer     check (part_count between 1 and 100),
  scanned_by    text        check (length(scanned_by) between 1 and 200),
  scanned_at    timestamptz,
  added_by      text        not null check (length(added_by) between 1 and 200),
  added_at      timestamptz not null default now(),
  ready_at      timestamptz,
  constraint intake_file_ready check (state <> 'ready' or (clear_key is null and ready_at is not null and scanned_at is not null)),
  constraint intake_file_refused check ((state = 'refused') = (refused_for is not null)),
  foreign key (tenant_id, batch_id) references connectors.intake_batch (tenant_id, id),
  unique (tenant_id, id)
);
create unique index intake_file_once on connectors.intake_file (batch_id, template) where state <> 'refused';
create index intake_file_clear_idx on connectors.intake_file (tenant_id, added_at) where clear_key is not null;

-- The file itself, sealed in parts.
create table connectors.intake_part (
  tenant_id text    not null,
  file_id   text    not null,
  part_no   integer not null check (part_no >= 1),
  sealed    bytea   not null,
  key_id    text    not null check (length(key_id) between 1 and 500),
  primary key (file_id, part_no),
  foreign key (tenant_id, file_id) references connectors.intake_file (tenant_id, id)
);

-- Its rows, each sealed for its own place.
create table connectors.intake_row (
  tenant_id text    not null,
  file_id   text    not null,
  row_no    integer not null check (row_no >= 1),
  sealed    bytea   not null,
  key_id    text    not null check (length(key_id) between 1 and 500),
  -- HMAC of the record's own id under the batch's key. Null: the row has none.
  id_index  text    check (id_index ~ '^[0-9a-f]{64}$'),
  primary key (file_id, row_no),
  foreign key (tenant_id, file_id) references connectors.intake_file (tenant_id, id)
);
create index intake_row_id_idx on connectors.intake_row (file_id, id_index) where id_index is not null;

create table connectors.intake_finding (
  tenant_id   text    not null,
  file_id     text    not null,
  no          integer not null check (no between 1 and 10000),
  row_no      integer not null check (row_no >= 1),
  column_name text    check (column_name ~ '^[a-z][a-z0-9_]{0,59}$'),
  code        text    not null check (code ~ '^[a-z][a-z0-9_]{0,59}$'),
  -- Found by the product's own rules.
  own         boolean not null,
  primary key (file_id, no),
  foreign key (tenant_id, file_id) references connectors.intake_file (tenant_id, id)
);

-- Who opened which rows, when and why. Written before anything is opened.
create table connectors.intake_access (
  id        text        primary key check (id ~ '^ita_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text        not null,
  file_id   text        not null,
  act       text        not null check (act in ('check', 'read', 'find')),
  -- Null with `find`: no row has that id.
  from_row  integer     check (from_row >= 1),
  to_row    integer     check (to_row >= from_row),
  purpose   text        not null check (length(purpose) between 10 and 500),
  opened_by text        not null check (length(opened_by) between 1 and 200),
  opened_at timestamptz not null default now(),
  constraint intake_access_rows check ((from_row is null) = (to_row is null) and (from_row is not null or act = 'find')),
  foreign key (tenant_id, file_id) references connectors.intake_file (tenant_id, id)
);
create index intake_access_file_idx on connectors.intake_access (tenant_id, file_id, opened_at);

-- The deletion of a batch that a second person approved. The rows go in parts.
create table connectors.intake_deletion (
  batch_id    text        primary key,
  tenant_id   text        not null,
  approval_id text        not null unique check (approval_id ~ '^apr_[0-9A-HJKMNP-TV-Z]{26}$'),
  asked_by    text        not null check (length(asked_by) between 1 and 200),
  started_by  text        not null check (length(started_by) between 1 and 200),
  started_at  timestamptz not null default now(),
  rows_gone   bigint      not null default 0 check (rows_gone >= 0),
  finished_at timestamptz,
  foreign key (tenant_id, batch_id) references connectors.intake_batch (tenant_id, id)
);

alter table connectors.intake_batch enable row level security;
alter table connectors.intake_batch force row level security;
create policy intake_batch_tenant on connectors.intake_batch for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.intake_batch from public;
grant select on connectors.intake_batch to app_ro;
alter table connectors.intake_file enable row level security;
alter table connectors.intake_file force row level security;
create policy intake_file_tenant on connectors.intake_file for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.intake_file from public;
grant select on connectors.intake_file to app_ro;
alter table connectors.intake_part enable row level security;
alter table connectors.intake_part force row level security;
create policy intake_part_tenant on connectors.intake_part for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.intake_part from public;
grant select on connectors.intake_part to app_ro;
alter table connectors.intake_row enable row level security;
alter table connectors.intake_row force row level security;
create policy intake_row_tenant on connectors.intake_row for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.intake_row from public;
grant select on connectors.intake_row to app_ro;
alter table connectors.intake_finding enable row level security;
alter table connectors.intake_finding force row level security;
create policy intake_finding_tenant on connectors.intake_finding for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.intake_finding from public;
grant select on connectors.intake_finding to app_ro;
alter table connectors.intake_access enable row level security;
alter table connectors.intake_access force row level security;
create policy intake_access_tenant on connectors.intake_access for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.intake_access from public;
grant select on connectors.intake_access to app_ro;
alter table connectors.intake_deletion enable row level security;
alter table connectors.intake_deletion force row level security;
create policy intake_deletion_tenant on connectors.intake_deletion for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.intake_deletion from public;
grant select on connectors.intake_deletion to app_ro;

comment on column connectors.intake_batch.id is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.product is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.state is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.rehearsal is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.retain_days is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.decision is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.created_by is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.created_at is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.revision is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.checked_at is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.counts is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.closed_at is 'dataclass:INTERNAL';
comment on column connectors.intake_batch.closed_by is 'dataclass:INTERNAL';
comment on column connectors.intake_file.id is 'dataclass:INTERNAL';
comment on column connectors.intake_file.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.intake_file.batch_id is 'dataclass:INTERNAL';
comment on column connectors.intake_file.template is 'dataclass:INTERNAL';
comment on column connectors.intake_file.version is 'dataclass:INTERNAL';
comment on column connectors.intake_file.state is 'dataclass:INTERNAL';
comment on column connectors.intake_file.clear_key is 'dataclass:INTERNAL';
comment on column connectors.intake_file.refused_for is 'dataclass:INTERNAL';
comment on column connectors.intake_file.file_hash is 'dataclass:INTERNAL';
comment on column connectors.intake_file.index_version is 'dataclass:INTERNAL';
comment on column connectors.intake_file.size_bytes is 'dataclass:INTERNAL';
comment on column connectors.intake_file.row_count is 'dataclass:INTERNAL';
comment on column connectors.intake_file.columns is 'dataclass:INTERNAL';
comment on column connectors.intake_file.part_count is 'dataclass:INTERNAL';
comment on column connectors.intake_file.scanned_by is 'dataclass:INTERNAL';
comment on column connectors.intake_file.scanned_at is 'dataclass:INTERNAL';
comment on column connectors.intake_file.added_by is 'dataclass:INTERNAL';
comment on column connectors.intake_file.added_at is 'dataclass:INTERNAL';
comment on column connectors.intake_file.ready_at is 'dataclass:INTERNAL';
comment on column connectors.intake_part.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.intake_part.file_id is 'dataclass:INTERNAL';
comment on column connectors.intake_part.part_no is 'dataclass:INTERNAL';
comment on column connectors.intake_part.sealed is 'dataclass:REGULATED';
comment on column connectors.intake_part.key_id is 'dataclass:INTERNAL';
comment on column connectors.intake_row.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.intake_row.file_id is 'dataclass:INTERNAL';
comment on column connectors.intake_row.row_no is 'dataclass:INTERNAL';
comment on column connectors.intake_row.sealed is 'dataclass:REGULATED';
comment on column connectors.intake_row.key_id is 'dataclass:INTERNAL';
comment on column connectors.intake_row.id_index is 'dataclass:INTERNAL';
comment on column connectors.intake_finding.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.intake_finding.file_id is 'dataclass:INTERNAL';
comment on column connectors.intake_finding.no is 'dataclass:INTERNAL';
comment on column connectors.intake_finding.row_no is 'dataclass:INTERNAL';
comment on column connectors.intake_finding.column_name is 'dataclass:INTERNAL';
comment on column connectors.intake_finding.code is 'dataclass:INTERNAL';
comment on column connectors.intake_finding.own is 'dataclass:INTERNAL';
comment on column connectors.intake_access.id is 'dataclass:INTERNAL';
comment on column connectors.intake_access.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.intake_access.file_id is 'dataclass:INTERNAL';
comment on column connectors.intake_access.act is 'dataclass:INTERNAL';
comment on column connectors.intake_access.from_row is 'dataclass:INTERNAL';
comment on column connectors.intake_access.to_row is 'dataclass:INTERNAL';
comment on column connectors.intake_access.purpose is 'dataclass:CONFIDENTIAL';
comment on column connectors.intake_access.opened_by is 'dataclass:INTERNAL';
comment on column connectors.intake_access.opened_at is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.batch_id is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.approval_id is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.asked_by is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.started_by is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.started_at is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.rows_gone is 'dataclass:INTERNAL';
comment on column connectors.intake_deletion.finished_at is 'dataclass:INTERNAL';

grant insert, update (state, revision, checked_at, counts, closed_at, closed_by) on connectors.intake_batch to app_rw;
grant insert, update (state, clear_key, refused_for, part_count, scanned_by, scanned_at, ready_at) on connectors.intake_file to app_rw;
grant insert, delete on connectors.intake_part, connectors.intake_row, connectors.intake_finding to app_rw;
grant insert on connectors.intake_access to app_rw;
grant insert, update (rows_gone, finished_at) on connectors.intake_deletion to app_rw;
grant select on connectors.intake_batch, connectors.intake_file, connectors.intake_part, connectors.intake_row,
  connectors.intake_finding, connectors.intake_access, connectors.intake_deletion to app_rw;

-- draft -> staged -> checked, back to staged with a new file, and closed for good. The time is the server's.
create function connectors.intake_batch_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if new.state <> 'draft' or new.revision <> 0 or num_nonnulls(new.checked_at, new.counts, new.closed_at) > 0 then
      raise exception 'a batch begins as a draft' using errcode = '42501';
    end if;
    new.created_at := clock_timestamp();
    return new;
  end if;
  if old.state = 'closed' then
    raise exception 'this batch is closed' using errcode = '42501';
  end if;
  if new.state = 'draft' and old.state <> 'draft' then
    raise exception 'a batch with files is no draft again' using errcode = '42501';
  end if;
  if new.revision < old.revision then
    raise exception 'the revision of a batch only goes up' using errcode = '42501';
  end if;
  if new.state = 'checked' then
    if new.revision <> old.revision or new.counts is null
       or exists (select 1 from connectors.intake_file f where f.batch_id = new.id and f.state in ('taking', 'sealed')) then
      raise exception 'a check needs files that are ready' using errcode = '42501';
    end if;
    new.checked_at := clock_timestamp();
  elsif new.state = 'staged' then
    -- A file came in: what the last check found is not about it.
    new.counts := null;
    new.checked_at := null;
  else
    new.counts := old.counts;
    new.checked_at := old.checked_at;
  end if;
  if new.state = 'closed' then
    if exists (select 1 from connectors.intake_file f where f.batch_id = new.id and f.state in ('taking', 'sealed')) then
      raise exception 'a file of this batch is not finished' using errcode = '42501';
    end if;
    new.closed_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger intake_batch_rules before insert or update on connectors.intake_batch
  for each row execute function connectors.intake_batch_rules();

-- taking -> sealed -> ready, or refused before it was ready. A file that is ready stays as it is.
create function connectors.intake_file_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
declare
  batch text;
begin
  -- The batch's row is locked: no file comes in while it is closed or checked.
  select b.state into batch from connectors.intake_batch b where b.id = new.batch_id for no key update;
  if tg_op = 'INSERT' then
    if batch is distinct from 'closed' and new.state = 'taking' and new.clear_key is not null then
      new.added_at := clock_timestamp();
      return new;
    end if;
    raise exception 'a file comes into an open batch, and is not ready at once' using errcode = '42501';
  end if;
  if old.state = 'ready' or (old.state = 'refused' and new.state <> 'refused') then
    raise exception 'this file is settled' using errcode = '42501';
  end if;
  if new.state = 'taking' and old.state <> 'taking'
     or new.state = 'ready' and old.state <> 'sealed'
     -- Noted as gone with the last step, or after the refusal: never together with it.
     or new.clear_key is distinct from old.clear_key
        and (new.clear_key is not null or new.state <> 'ready' and old.state <> 'refused') then
    raise exception 'a file goes on in order' using errcode = '42501';
  end if;
  if new.state = 'ready' then new.ready_at := clock_timestamp(); end if;
  return new;
end $$;
create trigger intake_file_rules before insert or update on connectors.intake_file
  for each row execute function connectors.intake_file_rules();

-- Sealed content comes in while the file is taken. It goes when the file was refused, or by an approved
-- deletion, never before the days are over.
create function connectors.intake_sealed_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from connectors.intake_file f where f.id = new.file_id and f.state = 'taking') then
      return new;
    end if;
    raise exception 'sealed content comes with its file only' using errcode = '42501';
  end if;
  if exists (
    select 1 from connectors.intake_file f
     where f.id = old.file_id
       and (f.state = 'refused'
            or exists (select 1 from connectors.intake_deletion d where d.batch_id = f.batch_id and d.finished_at is null))
  ) then
    return old;
  end if;
  raise exception 'sealed rows go only by an approved deletion' using errcode = '42501';
end $$;
create trigger intake_part_rules before insert or delete on connectors.intake_part
  for each row execute function connectors.intake_sealed_rules();
create trigger intake_row_rules before insert or delete on connectors.intake_row
  for each row execute function connectors.intake_sealed_rules();

-- The findings are those of the last check, and stay once the batch is closed.
create function connectors.intake_finding_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if exists (select 1 from connectors.intake_file f join connectors.intake_batch b on b.id = f.batch_id
              where f.id = coalesce(new.file_id, old.file_id) and b.state <> 'closed') then
    return coalesce(new, old);
  end if;
  raise exception 'this batch is closed' using errcode = '42501';
end $$;
create trigger intake_finding_rules before insert or delete on connectors.intake_finding
  for each row execute function connectors.intake_finding_rules();

create function connectors.intake_access_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  new.opened_at := clock_timestamp();
  new.opened_by := coalesce(nullif(current_setting('app.actor_id', true), ''), new.opened_by);
  return new;
end $$;
create trigger intake_access_rules before insert on connectors.intake_access
  for each row execute function connectors.intake_access_rules();

create function connectors.intake_deletion_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if new.finished_at is not null or new.rows_gone <> 0 or not exists (
      select 1 from connectors.intake_batch b
       where b.id = new.batch_id and b.state = 'closed'
         and b.closed_at <= clock_timestamp() - make_interval(days => b.retain_days)
    ) then
      raise exception 'the rows of this batch must stay for now' using errcode = '42501';
    end if;
    if exists (select 1 from connectors.intake_file f where f.batch_id = new.batch_id and f.clear_key is not null) then
      raise exception 'a clear copy of this batch is not removed yet' using errcode = '42501';
    end if;
    if not tenancy.approval_was_used(new.approval_id, 'connectors.intake.delete', 'batchId', new.batch_id) then
      raise exception 'nobody approved the deletion of this batch' using errcode = '42501';
    end if;
    new.started_at := clock_timestamp();
    return new;
  end if;
  if old.finished_at is not null or new.rows_gone < old.rows_gone then
    raise exception 'this deletion is finished' using errcode = '42501';
  end if;
  if new.finished_at is not null then
    if exists (select 1 from connectors.intake_file f where f.batch_id = new.batch_id
                and (exists (select 1 from connectors.intake_row r where r.file_id = f.id)
                     or exists (select 1 from connectors.intake_part p where p.file_id = f.id))) then
      raise exception 'rows of this batch are left' using errcode = '42501';
    end if;
    new.finished_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger intake_deletion_rules before insert or update on connectors.intake_deletion
  for each row execute function connectors.intake_deletion_rules();

revoke all on function connectors.intake_batch_rules(), connectors.intake_file_rules(), connectors.intake_sealed_rules(),
  connectors.intake_finding_rules(), connectors.intake_access_rules(), connectors.intake_deletion_rules() from public;

-- What an erased workspace leaves: nothing of it.
select tenancy.erasure_covers('erase', array[
  'connectors.intake_part', 'connectors.intake_row', 'connectors.intake_finding', 'connectors.intake_access',
  'connectors.intake_deletion', 'connectors.intake_file', 'connectors.intake_batch'
]);
