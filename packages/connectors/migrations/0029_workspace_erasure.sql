-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'connectors.customer_device', 'connectors.customer_factor_reset', 'connectors.customer_known_key',
  'connectors.customer_otp_challenge', 'connectors.customer_otp_guard', 'connectors.customer_second_login',
  'connectors.customer_unused_account', 'connectors.customer_verified_email',
  'connectors.idempotency_record', 'connectors.kyc_aadhaar_otp_verify',
  'connectors.kyc_bank_account_verify', 'connectors.kyc_digilocker_pull', 'connectors.kyc_score_check',
  'connectors.search_document', 'connectors.search_removal', 'connectors.secret_handover',
  'connectors.session_revocation', 'connectors.statement_analysis', 'connectors.tally_read',
  'connectors.tally_journal', 'connectors.tally_agent'
]);

select tenancy.erasure_covers('erase', array[
  'connectors.web_snapshot'
],
  'a snapshot of a page that must be kept until its date (`retain_until`)',
  p_keep_if => 'coalesce(retain_until > now(), false)');

select tenancy.erasure_covers('stay', array[
  'connectors.customer_account_erasure'
],
  'hashes of accounts'' ids, so that an id is never given to anybody else');

select tenancy.erasure_covers('stay', array[
  'connectors.object_erasure'
],
  'hashes of the names of files that were erased: the evidence of the erasure');

-- Files and accounts of a workspace go in batches: where the next one goes on, and what was left.
create table connectors.workspace_erasure_part (
  tenant_id  text        not null,
  erasure_id text        not null check (erasure_id ~ '^ers_[0-9A-HJKMNP-TV-Z]{26}$'),
  place      text        not null check (place in ('storage:files', 'identity:account')),
  -- The place in the listing after the last batch. Null: from the start.
  position   text        check (length(position) <= 3000),
  -- What this pass has erased. Only a pass that finds nothing more ends the place.
  gone       bigint      not null default 0 check (gone >= 0),
  -- Which pass this is: `workspace_erasure_kept` says with it what the last one met.
  pass       bigint      not null default 0 check (pass >= 0),
  -- Why others could not go yet, with how many: `{"legal_hold": 2}`.
  waits      jsonb       not null default '{}' check (jsonb_typeof(waits) = 'object'),
  -- The end of a pass that left something to try again.
  paused_at  timestamptz,
  primary key (tenant_id, erasure_id, place)
);
comment on column connectors.workspace_erasure_part.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_part.erasure_id is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_part.place is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_part.position is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_part.gone is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_part.pass is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_part.waits is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_part.paused_at is 'dataclass:INTERNAL';
alter table connectors.workspace_erasure_part enable row level security;
alter table connectors.workspace_erasure_part force row level security;
create policy workspace_erasure_part_tenant on connectors.workspace_erasure_part for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.workspace_erasure_part from public;
grant select, insert, update (position, gone, pass, waits, paused_at) on connectors.workspace_erasure_part to app_rw;
grant select on connectors.workspace_erasure_part to app_ro;

-- Is this transaction a batch of the erasure of this whole workspace?
create function connectors.workspace_in_batch(p_erasure text) returns boolean
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select tenancy.erasure_in_batch(p_erasure)
       and exists (select 1 from tenancy.erasure e where e.id = p_erasure and e.kind = 'workspace')
  $$;
revoke all on function connectors.workspace_in_batch(text) from public;
grant execute on function connectors.workspace_in_batch(text) to app_rw;

create function connectors.workspace_erasure_part_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  -- After a restore everything is gone through again.
  if tg_op = 'UPDATE' and current_setting('app.action', true) = 'tenancy.erasure.repeat'
     and num_nulls(new.position, new.paused_at) = 2 and new.gone = 0 and new.pass = old.pass and new.waits = '{}' then
    return new;
  end if;
  if not connectors.workspace_in_batch(new.erasure_id) then
    raise exception 'connectors.workspace_erasure_part is written by a batch only' using errcode = '42501';
  end if;
  if new.paused_at is not null then new.paused_at := clock_timestamp(); end if;
  return new;
end $$;
revoke all on function connectors.workspace_erasure_part_rules() from public;
create trigger workspace_erasure_part_rules
  before insert or update on connectors.workspace_erasure_part
  for each row execute function connectors.workspace_erasure_part_rules();

-- Files that stay: under a lock with a date, or named by the product. A file can be in more than one bucket and
-- in both regions, so each is noted once, by the hash of its key.
create table connectors.workspace_erasure_kept (
  tenant_id  text   not null,
  erasure_id text   not null check (erasure_id ~ '^ers_[0-9A-HJKMNP-TV-Z]{26}$'),
  file_hash  text   not null check (file_hash ~ '^[0-9a-f]{64}$'),
  pass       bigint not null check (pass >= 0),
  primary key (tenant_id, erasure_id, file_hash)
);
comment on column connectors.workspace_erasure_kept.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_kept.erasure_id is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_kept.file_hash is 'dataclass:INTERNAL';
comment on column connectors.workspace_erasure_kept.pass is 'dataclass:INTERNAL';
alter table connectors.workspace_erasure_kept enable row level security;
alter table connectors.workspace_erasure_kept force row level security;
create policy workspace_erasure_kept_tenant on connectors.workspace_erasure_kept for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on connectors.workspace_erasure_kept from public;
grant select, insert, update (pass) on connectors.workspace_erasure_kept to app_rw;
grant select on connectors.workspace_erasure_kept to app_ro;
create function connectors.workspace_erasure_kept_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if not connectors.workspace_in_batch(new.erasure_id) then
    raise exception 'connectors.workspace_erasure_kept is written by a batch only' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function connectors.workspace_erasure_kept_rules() from public;
create trigger workspace_erasure_kept_rules
  before insert or update on connectors.workspace_erasure_kept
  for each row execute function connectors.workspace_erasure_kept_rules();

select tenancy.erasure_covers('stay', array[
  'connectors.workspace_erasure_part', 'connectors.workspace_erasure_kept'
],
  'the evidence of the erasure itself: counts, a place in a listing, and hashes of the names of files that stay');

-- As in 0027, and an account of a workspace that is erased as a whole.
create or replace function connectors.customer_account_erasure_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
declare
  act text := coalesce(current_setting('app.action', true), '');
begin
  if tg_op = 'DELETE' then
    if act in ('tenancy.erasure.cancel', 'tenancy.erasure.lapse')
       and old.erased_at is null and not tenancy.erasure_started(old.erasure_id) then
      return old;
    end if;
  elsif tg_op = 'INSERT' then
    if connectors.workspace_in_batch(new.erasure_id) then
      return new;
    end if;
    -- Only an account that this erasure names.
    if not exists (select 1 from unnest(tenancy.erasure_targets(new.erasure_id)) t
                    where connectors.customer_account_hash(t) = new.account_hash) then
      null;
    elsif (act in ('tenancy.erasure.close', 'tenancy.erasure.repeat') and num_nulls(new.erased_at, new.kept_at) = 2)
       or tenancy.erasure_in_batch(new.erasure_id) then
      return new;
    end if;
  elsif tenancy.erasure_in_batch(old.erasure_id) and num_nulls(old.erased_at, old.kept_at) = 2 then
    return new;
  end if;
  raise exception 'connectors.customer_account_erasure is written by an erasure only' using errcode = '42501';
end $$;
