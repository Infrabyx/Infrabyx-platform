-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'workflow.inbox', 'workflow.outbox', 'workflow.checklist_item', 'workflow.checklist_run',
  'workflow.inbox_snooze', 'workflow.inbox_item', 'workflow.obligation_task', 'workflow.obligation',
  'workflow.scheduled_action', 'workflow.timer'
]);

-- A document that must be kept until a date stays until then, with the proof of its delivery.
select tenancy.erasure_covers('erase', array[
  'workflow.document_issue'
],
  'a signed document that must be kept until its date (`retain_until`)',
  p_keep_if => 'retain_until > now()');

select tenancy.erasure_covers('erase', array[
  'workflow.document_delivery'
],
  'the proof that a document was delivered that must itself be kept until its date',
  p_keep_if => 'exists (select 1 from workflow.document_issue i where i.id = issue_id and i.retain_until > now())');

select tenancy.erasure_covers('erase', array[
  'workflow.document_delivery_presign'
],
  'the proof that a document was delivered that must itself be kept until its date',
  p_keep_if => 'exists (select 1 from workflow.document_delivery d join workflow.document_issue i on i.id = d.issue_id where d.id = delivery_id and i.retain_until > now())');
