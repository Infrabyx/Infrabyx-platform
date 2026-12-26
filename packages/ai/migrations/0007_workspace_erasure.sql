-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'ai.inbox', 'ai.outbox', 'ai.chunk', 'ai.retrieval_index', 'ai.default_model', 'ai.model_event',
  'ai.model', 'ai.image', 'ai.prompt_version'
]);

-- OWNER-QUESTIONS #30: a run is kept 180 days, and longer under a hold. The clean-up removes it then.
select tenancy.erasure_reads('ai.run_hold');
select tenancy.erasure_covers('erase', array[
  'ai.run'
],
  'the log of what a model was asked is kept 180 days, and longer under a hold',
  p_keep_if => 'created_at > now() - interval ''180 days'' or exists (select 1 from ai.run_hold h where h.run_id = run.id and h.released_at is null)');

select tenancy.erasure_covers('stay', array[
  'ai.run_hold', 'ai.resource_erasure'
],
  'the evidence of a hold, and of what was erased before: ids and counts');
