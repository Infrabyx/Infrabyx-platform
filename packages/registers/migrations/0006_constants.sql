-- @infrabyx/registers 0006: the constants a version was computed with (LawDocsComply PR-LDC-75;
-- R1-D-641). Expand-only (IPB-09-28): one nullable column. A derived column can read a value that
-- its tenant set and may change later; the values it read stay with the version, so that the row can
-- be computed again as it was. The version guard keeps them as immutable as the rest.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table registers.row_version add column constants jsonb
  check (constants is null or (jsonb_typeof(constants) = 'object' and pg_column_size(constants) <= 16384));
comment on column registers.row_version.constants is 'dataclass:CONFIDENTIAL';

-- The version guard of 0004, with `constants` among the columns a version never changes.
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
     or new.source_id is distinct from old.source_id
     or new.constants is distinct from old.constants then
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
