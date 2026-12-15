-- @infrabyx/workflow 0010: which filed template and which approval of its text an issued document came
-- from (Udofin PR-UDF-095; batch 5 plan (b); R1-D-449). Expand-only: three nullable columns on
-- workflow.document_issue, written once with the row from the template policy in force at `issue`.
-- Older issues keep nulls; no backfill. A trigger refuses any later change of the three.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table workflow.document_issue
  add column template_code           text check (template_code ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$'),
  add column template_source_version text check (template_source_version ~ '^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$'),
  add column template_approval_id    text check (template_approval_id ~ '^[A-Za-z0-9_.:-]{3,200}$'),
  -- All three or none.
  add constraint document_issue_template_source check (
    (template_code is null) = (template_source_version is null)
    and (template_code is null) = (template_approval_id is null)
  );
comment on column workflow.document_issue.template_code is 'dataclass:INTERNAL';
comment on column workflow.document_issue.template_source_version is 'dataclass:INTERNAL';
comment on column workflow.document_issue.template_approval_id is 'dataclass:INTERNAL';

create function workflow.document_issue_template_source_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if new.template_code is distinct from old.template_code
     or new.template_source_version is distinct from old.template_source_version
     or new.template_approval_id is distinct from old.template_approval_id then
    raise exception 'a document issue''s template source is written once'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger document_issue_template_source_guard
  before update on workflow.document_issue
  for each row execute function workflow.document_issue_template_source_guard();
