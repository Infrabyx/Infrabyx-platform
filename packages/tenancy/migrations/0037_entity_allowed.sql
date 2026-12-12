-- @infrabyx/tenancy 0037: one legal-entity check for every package (Finbyx PR-FBX-91; batch 63,
-- R1-D-436). Expand-only: one function. The kernel already sets `app.entity_id` per transaction
-- from the verified context (`KernelContext.entityId`, '' when there is none). A table scoped by
-- legal entity as well as by tenant adds a second, restrictive policy:
--   using (tenancy.entity_allowed(legal_entity_id)) with check (tenancy.entity_allowed(legal_entity_id))
-- A row without an entity is visible to every context of its tenant, as before. A row of an entity
-- is visible only in a context of that entity: a context without an entity, or of another entity,
-- does not see it (owner decision 1 of batch 63). `workflow` 0009 uses it; products may too.
set lock_timeout = '5s';
set statement_timeout = '60s';

create function tenancy.entity_allowed(p_entity text) returns boolean
  language sql stable parallel safe security invoker set search_path = pg_catalog
  as $$
    select p_entity is null
        or p_entity = nullif(current_setting('app.entity_id', true), '')
  $$;
revoke all on function tenancy.entity_allowed(text) from public;
grant execute on function tenancy.entity_allowed(text) to app_rw, app_ro, app_migrate;
comment on function tenancy.entity_allowed(text) is
  'Legal-entity RLS (R1-D-436): true for a row without an entity, or of the transaction''s own app.entity_id.';
