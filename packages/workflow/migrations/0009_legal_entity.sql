-- infrabyx:no-transaction
-- @infrabyx/workflow 0009: checklists and obligations scoped by legal entity, and an idempotent
-- checklist start (Finbyx PR-FBX-91; batch 63 decisions 1 to 3, R1-D-436). Expand-only:
--   * `legal_entity_id` (nullable, the entity reference pattern of tenancy 0013) on checklist_run,
--     checklist_item, obligation and obligation_task, written once with the row: a run's items and
--     an obligation's tasks take their parent's (the service writes them; a trigger refuses a
--     change afterwards);
--   * on each of the four tables a second, restrictive policy, `tenancy.entity_allowed(legal_entity_id)`
--     (tenancy 0037): a row of an entity is seen and written only in a context of that entity, and
--     a context without an entity sees only rows without one. Existing rows have none and stay
--     visible as before;
--   * `idempotency_key` on checklist_run, unique per tenant, checklist code and entity (a partial
--     unique index, built concurrently, PR-UDF-031), so one subject gets one run.
-- 0007 and 0008 have shipped and are not edited; their unique keys are unchanged (decision 2: an
-- obligation list code stays unique per tenant). Every statement is idempotent; if a run fails
-- part-way, drop an invalid index with DROP INDEX CONCURRENTLY IF EXISTS before re-running.
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table workflow.checklist_run
  add column if not exists legal_entity_id text
    check (legal_entity_id is null or legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  add column if not exists idempotency_key text
    check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9_.:@/+=-]{8,128}$');
alter table workflow.checklist_item
  add column if not exists legal_entity_id text
    check (legal_entity_id is null or legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$');
alter table workflow.obligation
  add column if not exists legal_entity_id text
    check (legal_entity_id is null or legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$');
alter table workflow.obligation_task
  add column if not exists legal_entity_id text
    check (legal_entity_id is null or legal_entity_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$');
comment on column workflow.checklist_run.legal_entity_id is 'dataclass:INTERNAL';
comment on column workflow.checklist_run.idempotency_key is 'dataclass:INTERNAL';
comment on column workflow.checklist_item.legal_entity_id is 'dataclass:INTERNAL';
comment on column workflow.obligation.legal_entity_id is 'dataclass:INTERNAL';
comment on column workflow.obligation_task.legal_entity_id is 'dataclass:INTERNAL';

create or replace function workflow.legal_entity_once() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    if new.legal_entity_id is distinct from old.legal_entity_id then
      raise exception 'the legal entity of a % row is written once, with the row', tg_table_name
        using errcode = '42501';
    end if;
    return new;
  end
  $$;
revoke all on function workflow.legal_entity_once() from public;
create or replace trigger checklist_run_entity_once before update on workflow.checklist_run
  for each row execute function workflow.legal_entity_once();
create or replace trigger checklist_item_entity_once before update on workflow.checklist_item
  for each row execute function workflow.legal_entity_once();
create or replace trigger obligation_entity_once before update on workflow.obligation
  for each row execute function workflow.legal_entity_once();
create or replace trigger obligation_task_entity_once before update on workflow.obligation_task
  for each row execute function workflow.legal_entity_once();

do $$
declare
  t text;
begin
  foreach t in array array['checklist_run', 'checklist_item', 'obligation', 'obligation_task'] loop
    if not exists (select 1 from pg_policies where schemaname = 'workflow' and tablename = t
                   and policyname = t || '_entity') then
      execute format(
        'create policy %I on workflow.%I as restrictive for all '
        'using (tenancy.entity_allowed(legal_entity_id)) with check (tenancy.entity_allowed(legal_entity_id))',
        t || '_entity', t);
    end if;
  end loop;
end
$$;

create unique index concurrently if not exists checklist_run_idempotency
  on workflow.checklist_run (tenant_id, checklist_code, coalesce(legal_entity_id, ''), idempotency_key)
  where idempotency_key is not null;
