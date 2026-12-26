-- @infrabyx/audit 0014: one row's captured changes, read through the index (Finbyx PR-FBX-116;
-- IPB-02 (audit; row-level security); R1-D-650). Expand-only: one function, no change to a table.
-- Under row security PostgreSQL may use an index only for leakproof operators, and jsonb equality is
-- not one. So a reader of one row's changes went through every captured change of the table.
--   * SECURITY DEFINER, owned by `capture_writer`, whose own read policy is `true`: the index
--     `capture_row_idx` (tenant_id, table_name, row_key) then serves all three columns.
--   * The function holds the tenant's rule itself, with the same words as `capture_tenant_read`: the
--     tenant of the transaction, and without one no row. The caller cannot name a tenant.
--   * It only reads, and only what the caller's role may select from `audit.capture` already.
set lock_timeout = '5s';
set statement_timeout = '60s';

create function audit.row_changes(p_table text, p_row_key jsonb, p_before_seq bigint, p_limit integer)
  -- The columns by name, not `setof audit.capture`: nothing then depends on the table's type.
  returns table (
    tenant_id text, seq bigint, table_name text, op text, row_key jsonb, before_values jsonb,
    after_values jsonb, actor_id text, entity_id text, branch_id text, breakglass_id text,
    trace_id text, action text, reason text, db_user text, db_role text, txid bigint,
    occurred_at timestamptz, prev_hash text, entry_hash text, lane smallint, lane_seq bigint)
  language sql stable security definer set search_path = pg_catalog, pg_temp
  rows 20
  as $$
    select c.tenant_id, c.seq, c.table_name, c.op, c.row_key, c.before_values, c.after_values,
           c.actor_id, c.entity_id, c.branch_id, c.breakglass_id, c.trace_id, c.action, c.reason,
           c.db_user, c.db_role, c.txid, c.occurred_at, c.prev_hash, c.entry_hash, c.lane, c.lane_seq
      from audit.capture c
     where c.tenant_id = current_setting('app.tenant_id', true)
       and c.table_name = p_table
       and c.row_key = p_row_key
       and (p_before_seq is null or c.seq < p_before_seq)
     order by c.seq desc
     limit least(greatest(p_limit, 1), 500)
  $$;
comment on function audit.row_changes(text, jsonb, bigint, integer) is
  'One row''s captured changes in the transaction''s tenant, the newest first (audit/0014).';
revoke all on function audit.row_changes(text, jsonb, bigint, integer) from public;
grant execute on function audit.row_changes(text, jsonb, bigint, integer) to app_rw, app_ro;
alter function audit.row_changes(text, jsonb, bigint, integer) owner to capture_writer;
