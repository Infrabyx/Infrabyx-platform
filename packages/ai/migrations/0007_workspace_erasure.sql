-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'ai.inbox', 'ai.outbox', 'ai.chunk', 'ai.retrieval_index', 'ai.default_model', 'ai.model_event',
  'ai.model', 'ai.image', 'ai.prompt_version'
]);

-- OWNER-QUESTIONS #30: a run is kept for the days of `ai.obs.run_retention_days` (180 or more), and longer
-- under a hold. The clean-up knows both, and goes on in a closed workspace.
select tenancy.erasure_covers('stay', array[
  'ai.run'
],
  'the log of what a model was asked is kept 180 days or longer, as set, and under a hold: the daily clean-up removes it then');

select tenancy.erasure_covers('stay', array[
  'ai.run_hold', 'ai.resource_erasure'
],
  'the evidence of a hold, and of what was erased before: ids and counts');
