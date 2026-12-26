-- Erasing stored files (PR-LD-24; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026; R1-D-673).
-- Off: a row is written only in a batch of an erasure, and an erasure needs the owner's yes. One row
-- for each file that a batch has tried, so that a long list goes on where it stopped.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.object_erasure (
  tenant_id  text        not null,
  erasure_id text        not null check (erasure_id ~ '^ers_[0-9A-HJKMNP-TV-Z]{26}$'),
  -- SHA-256 of the storage key.
  file_hash  text        not null check (file_hash ~ '^[0-9a-f]{64}$'),
  tried_at   timestamptz not null default clock_timestamp(),
  -- No version of it is left, in any region.
  erased_at  timestamptz,
  primary key (tenant_id, erasure_id, file_hash)
);
comment on column connectors.object_erasure.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.erasure_id is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.file_hash is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.tried_at is 'dataclass:INTERNAL';
comment on column connectors.object_erasure.erased_at is 'dataclass:INTERNAL';

alter table connectors.object_erasure enable row level security;
alter table connectors.object_erasure force row level security;
create policy object_erasure_tenant on connectors.object_erasure for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.object_erasure from public;
grant select, insert, update (tried_at, erased_at) on connectors.object_erasure to app_rw;
grant select on connectors.object_erasure to app_ro;

create function connectors.object_erasure_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  -- Only a file that this erasure names.
  if tenancy.erasure_in_batch(new.erasure_id) and (tg_op = 'INSERT' or old.erased_at is null)
     and exists (select 1 from unnest(tenancy.erasure_targets(new.erasure_id)) t
                  where encode(sha256(convert_to(t, 'UTF8')), 'hex') = new.file_hash) then
    return new;
  end if;
  raise exception 'connectors.object_erasure is written by an erasure only' using errcode = '42501';
end $$;
revoke all on function connectors.object_erasure_rules() from public;
create trigger object_erasure_rules
  before insert or update on connectors.object_erasure
  for each row execute function connectors.object_erasure_rules();
