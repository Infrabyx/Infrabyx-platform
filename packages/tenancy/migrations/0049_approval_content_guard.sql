-- @infrabyx/tenancy 0049: what an approval request asks for is fixed when it is made (LawDocs
-- PR-LD-33; R1-D-625). The engine compares the payload with `payload_digest` before it is approved
-- and before it runs; this keeps the digest from being changed with it, and also who asked, the
-- checkers and the delay it needs, and what a checker is shown. `summary` and `diff` may be emptied
-- (an erasure), never rewritten. The sealed bytes and their key id stay free for a change of key.
-- Expand-only: one trigger; no update of the engine touches these columns.
set lock_timeout = '5s';
set statement_timeout = '60s';

create function tenancy.approval_content_guard() returns trigger
  language plpgsql
  set search_path = pg_catalog, pg_temp
as $$
begin
  if (new.id, new.tenant_id, new.action, new.risk_class, new.payload_digest, new.payload_class,
      new.maker_id, new.maker_type, new.required_checkers, new.delay_minutes, new.levels, new.financial)
       is distinct from
     (old.id, old.tenant_id, old.action, old.risk_class, old.payload_digest, old.payload_class,
      old.maker_id, old.maker_type, old.required_checkers, old.delay_minutes, old.levels, old.financial)
     or (new.summary is not null and new.summary is distinct from old.summary)
     or (new.diff is not null and new.diff is distinct from old.diff) then
    raise exception 'what approval request % asks for is fixed when it is made', old.id using errcode = '42501';
  end if;
  return new;
end;
$$;
alter function tenancy.approval_content_guard() owner to app_migrate;
revoke all on function tenancy.approval_content_guard() from public;
create trigger approval_request_content_guard before update on tenancy.approval_request
  for each row execute function tenancy.approval_content_guard();
