-- What an erased workspace leaves in the tables of this package (PR-LD-20; R1-D-674; tenancy/0054). Off:
-- nothing here deletes a row. A new table of this package is named in the migration that makes it.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('erase', array[
  'registers.row_sealed'
],
  'a register that must be kept until its date (`retain_until`)',
  p_keep_if => 'retain_until > now() or exists (select 1 from registers.row_version v where v.row_id = row_sealed.row_id and v.version = row_sealed.version and v.retain_until > now())');

select tenancy.erasure_covers('erase', array[
  'registers.row_version'
],
  'a register that must be kept until its date (`retain_until`)',
  p_keep_if => 'retain_until > now()');

select tenancy.erasure_covers('stay', array[
  'registers.period_lock'
],
  'until when a register is closed, and by whom: ids and dates');
