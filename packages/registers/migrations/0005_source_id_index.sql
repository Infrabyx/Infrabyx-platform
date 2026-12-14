-- infrabyx:no-transaction
-- @infrabyx/registers 0005: one current manual row per source record (PR-FBX-66, R1-D-445). Built
-- concurrently so register writes continue while it builds; partial, so rows of sheets without a
-- source add nothing to it. A failed concurrent build leaves an invalid index and this file
-- unrecorded, so a re-run first drops whatever is there and builds it again.
set lock_timeout = '5s';
set statement_timeout = '3600s';
drop index concurrently if exists registers.row_version_source_current_idx;
create unique index concurrently row_version_source_current_idx
  on registers.row_version (tenant_id, register_code, sheet, source_id)
  where state = 'current' and source_id is not null;
