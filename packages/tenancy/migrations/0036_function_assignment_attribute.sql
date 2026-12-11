-- infrabyx:no-transaction
-- @infrabyx/tenancy 0036: a declared attribute on a function assignment (Finbyx PR-FBX-82; R1-D-421),
-- for example HEAD for the ALCO's head (ALM Directions Chapter II para 8). The function's policy
-- declares which attributes it takes and whether each is unique: at most one active holder per
-- tenant, or per entity, carries a unique one. `attribute_unique` records that at assignment, as
-- `single_holder` does, so the partial index counts only unique attributes. Expand-only: existing
-- rows keep a null attribute. The guard of 0013 is replaced so both columns, like the others, are
-- written once with the row (changing a holder's attribute is a revocation and a new assignment).
-- Every statement is idempotent; the index is built concurrently (PR-UDF-031). If a run fails
-- part-way, drop an invalid index with DROP INDEX CONCURRENTLY IF EXISTS before re-running.
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table tenancy.function_assignment
  add column if not exists attribute text check (attribute is null or attribute ~ '^[A-Z][A-Z0-9_]{0,31}$'),
  add column if not exists attribute_unique boolean not null default false;
comment on column tenancy.function_assignment.attribute is 'dataclass:INTERNAL';
comment on column tenancy.function_assignment.attribute_unique is 'dataclass:INTERNAL';

create or replace function tenancy.function_assignment_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'tenancy.function_assignment keeps every assignment; revoke it instead' using errcode = '42501';
  end if;
  if old.revoked_at is not null then
    raise exception 'function assignment % is already revoked', old.id using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id
      or new.user_id is distinct from old.user_id or new.function is distinct from old.function
      or new.request_id is distinct from old.request_id or new.maker_id is distinct from old.maker_id
      or new.approved_by is distinct from old.approved_by or new.reason is distinct from old.reason
      or new.assigned_at is distinct from old.assigned_at or new.entity_ref is distinct from old.entity_ref
      or new.register_ref is distinct from old.register_ref
      or new.single_holder is distinct from old.single_holder
      or new.attribute is distinct from old.attribute
      or new.attribute_unique is distinct from old.attribute_unique then
    raise exception 'only the revocation of function assignment % may change', old.id using errcode = '42501';
  end if;
  return new;
end
$$;

create unique index concurrently if not exists function_assignment_attribute_unique_idx
  on tenancy.function_assignment (tenant_id, function, coalesce(entity_ref, ''), attribute)
  where revoked_at is null and attribute_unique;
