-- @infrabyx/registers 0004: source-fed registers (PR-FBX-66; plan docs/phases/R1-registers-batch-plan.md
-- §1 (c); R1-D-445). Expand-only (IPB-09-28): one nullable column. A manual row of a sheet fed from a
-- product's own records carries the id of the record it completes (`RegisterSource.idColumn`) in
-- `source_id`; registers stores none of the product's records. The version guard keeps `source_id` as
-- immutable as the rest of the version. The unique index on current rows is registers/0005, built
-- concurrently.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table registers.row_version add column source_id text
  check (source_id is null or length(source_id) between 1 and 256);
comment on column registers.row_version.source_id is 'dataclass:CONFIDENTIAL';

-- The version guard of 0003, with `source_id` among the columns a version never changes.
create or replace function registers.row_version_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if old.retain_until > now() then
      raise exception 'register row % version % is retained until %', old.row_id, old.version, old.retain_until
        using errcode = 'P0001', hint = 'register_row_retained';
    end if;
    return old;
  end if;
  if new.tenant_id <> old.tenant_id or new.row_id <> old.row_id or new.version <> old.version
     or new.register_code <> old.register_code or new.definition_version <> old.definition_version
     or new.sheet <> old.sheet or new.data <> old.data or new.data_sha256 <> old.data_sha256
     or new.retain_until <> old.retain_until or new.created_by <> old.created_by
     or new.created_at <> old.created_at or new.post_close <> old.post_close
     or new.source_id is distinct from old.source_id then
    raise exception 'a register row version is immutable: correct it with a new version'
      using errcode = 'P0001', hint = 'register_row_immutable';
  end if;
  if not ((old.state = 'pending' and new.state in ('current', 'rejected'))
          or (old.state = 'current' and new.state = 'superseded')
          or old.state = new.state) then
    raise exception 'register row state % cannot become %', old.state, new.state
      using errcode = 'P0001', hint = 'register_row_state';
  end if;
  return new;
end;
$$;
