-- infrabyx:no-transaction
-- @infrabyx/tenancy 0035: one active assignment per tenant, person, function and legal entity
-- (Finbyx PR-FBX-79; R1-D-388 (1), R1-D-413), so one person may hold a per-entity function (the
-- Compliance Officer, the CRO) for two entities of one tenant. A tenant-wide row (entity_ref null)
-- still has one active assignment per person and function. The new index is built concurrently
-- (PR-UDF-031) before 0011's is dropped; it is looser than 0011's only where the entity differs, so
-- it cannot fail on existing rows. 0011 has shipped and is not edited. If a run fails part-way,
-- drop an invalid index with DROP INDEX CONCURRENTLY IF EXISTS before re-running.
set lock_timeout = '5s';
set statement_timeout = '600s';
create unique index concurrently if not exists function_assignment_entity_active_idx
  on tenancy.function_assignment (tenant_id, user_id, function, coalesce(entity_ref, ''))
  where revoked_at is null;
drop index concurrently if exists tenancy.function_assignment_active_idx;
