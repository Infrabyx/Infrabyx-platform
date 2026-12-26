-- Erasing stored files (PR-LD-24; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026; R1-D-673).
-- Off: a row is written only by an erasure, and an erasure needs the owner's yes. One row for each file:
-- what the store held when the data was closed, and what became of it.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.object_erasure (
  tenant_id  text        not null,
  erasure_id text        not null check (erasure_id ~ '^ers_[0-9A-HJKMNP-TV-Z]{26}$'),
  -- SHA-256 of the storage key.
  file_hash  text        not null check (file_hash ~ '^[0-9a-f]{64}$'),
  -- What the store held at the closing: buckets and ids of versions. No other content may go. Null in a
  -- repetition after a restore until the store has answered.
  held       text[]      check (cardinality(held) <= 10000),
  tried_at   timestamptz,
  -- Why the last try left it: the store's own reason.
  reason     text        check (reason ~ '^[a-z_]{1,40}$'),
  -- No version of it was left then, in any region.
  erased_at  timestamptz,
  -- Something was there again after that, so it is tried again.
  back_at    timestamptz,
  primary key (tenant_id, erasure_id, file_hash)
);
comment on column connectors.object_erasure.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.erasure_id is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.file_hash is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.held is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.reason is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.tried_at is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.back_at is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.erased_at is 'dataclass:INTERNAL';

alter table connectors.object_erasure enable row level security;
alter table connectors.object_erasure force row level security;
create policy object_erasure_tenant on connectors.object_erasure for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.object_erasure from public;
grant select, insert, update (held, tried_at, reason, erased_at, back_at) on connectors.object_erasure to app_rw;
grant select on connectors.object_erasure to app_ro;

create function connectors.object_erasure_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
declare
  act text := coalesce(current_setting('app.action', true), '');
begin
  -- Only a file that this erasure names.
  if exists (select 1 from unnest(tenancy.erasure_targets(new.erasure_id)) t
              where encode(sha256(convert_to(t, 'UTF8')), 'hex') = new.file_hash) then
    -- The closing notes what is there; a repetition after a restore notes it again.
    if num_nulls(new.tried_at, new.reason, new.erased_at, new.back_at) = 4
       and ((tg_op = 'INSERT' and act = 'tenancy.erasure.close' and new.held is not null)
            or (act = 'tenancy.erasure.repeat' and (tg_op = 'INSERT' or old.held is null or new.held = old.held))) then
      return new;
    end if;
    -- A batch notes each try, and what is there again, with the time of the database.
    if tg_op = 'UPDATE' and tenancy.erasure_in_batch(new.erasure_id)
       and (old.held is null or new.held = old.held) then
      if old.erased_at is null or old.back_at >= old.erased_at then
        if new.erased_at is distinct from old.erased_at then
          if new.held is null or new.reason is not null then
            raise exception 'a file is erased with its note, and without a reason' using errcode = '42501';
          end if;
          new.erased_at := clock_timestamp();
        end if;
        new.tried_at := clock_timestamp();
        new.back_at := old.back_at;
      else
        new.erased_at := old.erased_at;
        new.back_at := clock_timestamp();
        new.tried_at := null;
      end if;
      return new;
    end if;
  end if;
  raise exception 'connectors.object_erasure is written by an erasure only' using errcode = '42501';
end $$;
revoke all on function connectors.object_erasure_rules() from public;
create trigger object_erasure_rules
  before insert or update on connectors.object_erasure
  for each row execute function connectors.object_erasure_rules();
