-- @infrabyx/audit/0015 — a capture registration can be retired where the owner of the database is no
-- superuser (R1-D-671).
--
-- `audit.retire_capture` (0008) makes sure that the table is empty before it is dropped, past row-level
-- security. Only a superuser could do that. The function is 0008's, with one step more for the owner of a
-- managed database (Amazon RDS, Cloud SQL, Azure). Everything it refuses, it still refuses.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- The function writes a line for each tenant, and the drop guard reads them back. The owner is a member of
-- `capture_writer`, which no application role is; that role has no right on the table of its own.
create policy capture_retirement_owner on audit.capture_retirement for all to capture_writer
  using (true) with check (true);

create or replace function audit.retire_capture(p_table regclass) returns void
  language plpgsql security definer set search_path = pg_catalog, audit
  as $$
  declare
    reg          record;
    t            record;
    v_migration  text := nullif(current_setting('ipb.migration', true), '');
    v_txid       bigint := txid_current();
    v_rls        text := current_setting('row_security');
    v_action     text := current_setting('app.action', true);
    v_reason     text := current_setting('app.reason', true);
    v_rows       boolean;
    v_count      bigint;
  begin
    -- Inside a migration: the runner's marker for this transaction, and its advisory lock
    -- (`@infrabyx/tenancy` migrate, key 7270140001).
    if v_migration is null or v_migration !~ '^.{1,200}/[0-9]{4}_[a-z0-9_]+\.sql$'
       or not exists (
         select 1 from pg_locks
          where locktype = 'advisory' and pid = pg_backend_pid() and granted
            and classid = 1 and objid = 2975172705 and objsubid = 1) then
      raise exception 'retire_capture: only inside a migration applied by the platform migration runner'
        using errcode = '42501';
    end if;
    select * into reg from audit.capture_table where rel = p_table;
    if not found then
      raise exception 'retire_capture: % is not registered for capture', p_table using errcode = '22023';
    end if;
    if p_table = 'audit.capture_retirement'::regclass then
      raise exception 'retire_capture: the retirement record is never retired' using errcode = '42501';
    end if;
    if not exists (select 1 from audit.capture_table where rel = 'audit.capture_retirement'::regclass) then
      raise exception 'retire_capture: audit.capture_retirement is not registered for capture; the retirement could not be chained'
        using errcode = '55000';
    end if;

    -- Empty, counted past row-level security, under a lock that holds until the drop.
    execute format('lock table %s in access exclusive mode', p_table);
    perform set_config('row_security', 'off', true);
    begin
      execute format('select exists (select 1 from %s)', p_table) into v_rows;
    exception when insufficient_privilege then
      -- The owner of a managed database stands under forced row-level security like everybody else. It
      -- lifts the force from its own table to count, and puts it back; nobody else can see the table
      -- before the end of this transaction.
      begin
        execute format('alter table %s no force row level security', p_table);
        execute format('select exists (select 1 from %s)', p_table) into v_rows;
        execute format('alter table %s force row level security', p_table);
      exception when insufficient_privilege then
        raise exception 'retire_capture: % cannot be read past row-level security; the role that installed audit/0015 must own the table',
          reg.rel_name using errcode = '42501';
      end;
    end;
    perform set_config('row_security', v_rls, true);
    if v_rows then
      raise exception 'retire_capture: % has rows; only an empty table can be retired', reg.rel_name
        using errcode = '55000';
    end if;

    -- The retirement, into the platform chain and the chain of each tenant holding capture rows of it.
    perform set_config('app.action', 'audit.capture.retire', true);
    perform set_config('app.reason', left(format('retire_capture %s in %s', reg.rel_name, v_migration), 500), true);
    for t in
      select x.tenant_id from (
        select tenant_id from audit.capture_lane
        union select tenant_id from audit.capture_head
        union select 'tnt_platform'
      ) x order by 1
    loop
      select count(*) into v_count from audit.capture c
       where c.tenant_id = t.tenant_id and c.table_name = reg.rel_name;
      if v_count > 0 or t.tenant_id = 'tnt_platform' then
        insert into audit.capture_retirement (tenant_id, rel_name, retired_txid, rel_oid, key_columns,
            registered_at, registered_by, table_rows, capture_rows, migration, retired_by)
          values (t.tenant_id, reg.rel_name, v_txid, p_table::oid, reg.key_columns,
            reg.registered_at, reg.registered_by, 0, v_count, v_migration, session_user::text);
      end if;
    end loop;
    perform set_config('app.action', coalesce(v_action, ''), true);
    perform set_config('app.reason', coalesce(v_reason, ''), true);

    -- End the registration, and refuse writes until the drop.
    delete from audit.capture_table where rel = p_table;
    execute format('create trigger ipb_capture_retired before insert or update or delete on %s for each row execute function audit.capture_refuse_retired()', p_table);
    execute format('alter table %s enable always trigger ipb_capture_retired', p_table);
  end
  $$;
