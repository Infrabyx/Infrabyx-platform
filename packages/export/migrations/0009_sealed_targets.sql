-- @infrabyx/export 0009: a target whose files only the tenant can open (PR-UDF-166 (3); owner's
-- answer #384; R1-D-700). Expand-only; a target without a certificate is as before.
-- (1) `export.storage_target`: the certificate that archives are sealed for, its fingerprint, and the
--     proof that the tenant opened a sealed test file. The certificate is part of what the second
--     person approves, so it never changes: a new certificate is a new target.
-- (2) `export.delivery`: the certificate a delivery was sealed for and the SHA-256 of the sealed file.
-- The database refuses an ACTIVE target whose test file was not opened, and an unsealed delivery to
-- a sealed target, also from an app of an older release during a rolling deployment.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table export.storage_target
  add column seal_certificate  text check (seal_certificate is null or char_length(seal_certificate) <= 16384),
  add column seal_fingerprint  text check (seal_fingerprint is null or seal_fingerprint ~ '^[0-9a-f]{64}$'),
  add column seal_not_after    timestamptz,
  add column seal_test_path    text,
  add column seal_code_sha256  text check (seal_code_sha256 is null or seal_code_sha256 ~ '^[0-9a-f]{64}$'),
  add column seal_confirmed_at timestamptz,
  add column seal_confirmed_by text;
comment on column export.storage_target.seal_certificate is 'dataclass:INTERNAL';
comment on column export.storage_target.seal_fingerprint is 'dataclass:INTERNAL';
comment on column export.storage_target.seal_not_after is 'dataclass:INTERNAL';
comment on column export.storage_target.seal_test_path is 'dataclass:INTERNAL';
comment on column export.storage_target.seal_code_sha256 is 'dataclass:INTERNAL';
comment on column export.storage_target.seal_confirmed_at is 'dataclass:INTERNAL';
comment on column export.storage_target.seal_confirmed_by is 'dataclass:INTERNAL';

alter table export.delivery
  add column sealed_fingerprint text check (sealed_fingerprint is null or sealed_fingerprint ~ '^[0-9a-f]{64}$'),
  add column sealed_sha256      text check (sealed_sha256 is null or sealed_sha256 ~ '^[0-9a-f]{64}$');
comment on column export.delivery.sealed_fingerprint is 'dataclass:INTERNAL';
comment on column export.delivery.sealed_sha256 is 'dataclass:INTERNAL';

create function export.storage_target_sealed() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and (
       new.seal_certificate is distinct from old.seal_certificate
       or new.seal_fingerprint is distinct from old.seal_fingerprint) then
    raise exception 'a storage target''s certificate is fixed at registration'
      using errcode = 'check_violation';
  end if;
  if new.state = 'ACTIVE' and new.seal_fingerprint is not null and new.seal_confirmed_at is null then
    raise exception 'the sealed test file of this storage target has not been opened'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger storage_target_sealed before insert or update on export.storage_target
  for each row execute function export.storage_target_sealed();

create function export.delivery_sealed() returns trigger
language plpgsql as $$
declare
  wanted text;
begin
  -- From the request on, so that an app of an older release leaves no request that nobody can finish.
  if new.state in ('requested', 'delivering', 'delivered') then
    select t.seal_fingerprint into wanted from export.storage_target t where t.id = new.target_id;
    if new.sealed_fingerprint is distinct from wanted then
      raise exception 'this storage target takes only files sealed for its certificate'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger delivery_sealed before insert or update on export.delivery
  for each row execute function export.delivery_sealed();
