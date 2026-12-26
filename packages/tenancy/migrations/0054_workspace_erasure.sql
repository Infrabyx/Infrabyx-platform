-- Erasing a whole workspace (PR-LD-20; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026; R1-D-674).
-- Off: nothing here deletes a row outside a batch of an erasure, and an erasure needs the owner's yes.
--
--   erasure_table      every table of the database, and what an erased workspace leaves in it. Each package
--                      names its own in a migration with `erasure_covers`, and so does a product. A
--                      table that nobody names stops the request.
--   svc_workspace_eraser   the only role that deletes. It cannot sign in, and no other role holds it. It
--                      sees the rows of the transaction's own tenant, and runs two functions.
--   workspace_closure  the workspaces that are closed. The kernel refuses them.
set lock_timeout = '5s';
set statement_timeout = '60s';

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'svc_workspace_eraser') then
    create role svc_workspace_eraser nologin nosuperuser nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end
$$;
grant usage on schema tenancy to svc_workspace_eraser;

-- ---- closed workspaces

create table tenancy.workspace_closure (
  tenant_id  text        not null references tenancy.tenant (id),
  erasure_id text        not null references tenancy.erasure (id),
  closed_at  timestamptz not null default clock_timestamp(),
  -- After a cancellation or a lapse. Two erasures can close one workspace: it is open when both are.
  opened_at  timestamptz,
  primary key (tenant_id, erasure_id)
);
comment on column tenancy.workspace_closure.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.workspace_closure.erasure_id is 'dataclass:INTERNAL';
comment on column tenancy.workspace_closure.closed_at is 'dataclass:INTERNAL';
comment on column tenancy.workspace_closure.opened_at is 'dataclass:INTERNAL';
alter table tenancy.workspace_closure enable row level security;
alter table tenancy.workspace_closure force row level security;
create policy workspace_closure_tenant on tenancy.workspace_closure for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy workspace_closure_reader on tenancy.workspace_closure
  for select to svc_workspace_eraser using (true);
revoke all on tenancy.workspace_closure from public;
grant select, insert, update (opened_at) on tenancy.workspace_closure to app_rw;
grant select on tenancy.workspace_closure to app_ro, svc_workspace_eraser;

create function tenancy.workspace_closure_rules() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    act text := coalesce(current_setting('app.action', true), '');
    e   record;
  begin
    select x.kind, x.tenant_id, x.started_at into e from tenancy.erasure x where x.id = new.erasure_id;
    if e.kind = 'workspace' and e.tenant_id = new.tenant_id then
      if tg_op = 'INSERT' and new.opened_at is null
         and act in ('tenancy.erasure.close', 'tenancy.erasure.repeat') then
        new.closed_at := clock_timestamp();
        return new;
      end if;
      if tg_op = 'UPDATE' and old.opened_at is null and e.started_at is null
         and act in ('tenancy.erasure.cancel', 'tenancy.erasure.lapse') then
        new.opened_at := clock_timestamp();
        return new;
      end if;
      -- The register holds a purge that a restored database believes to be cancelled.
      if tg_op = 'UPDATE' and new.opened_at is null and act = 'tenancy.erasure.repeat' then
        return new;
      end if;
    end if;
    raise exception 'a workspace is closed and opened by its erasure only' using errcode = '42501';
  end
  $$;
revoke all on function tenancy.workspace_closure_rules() from public;
create trigger workspace_closure_rules before insert or update on tenancy.workspace_closure
  for each row execute function tenancy.workspace_closure_rules();

-- For the kernel, in every transaction: is the transaction's own workspace closed. Nothing else.
create function tenancy.workspace_closed() returns boolean
  language sql stable security definer set search_path = pg_catalog
  as $$
    select exists (select 1 from tenancy.workspace_closure c
                    where c.tenant_id = current_setting('app.tenant_id', true) and c.opened_at is null)
  $$;
-- For the jobs that look for work in all workspaces: the ids of the closed ones.
create function tenancy.closed_workspaces() returns text[]
  language sql stable security definer set search_path = pg_catalog
  as $$ select coalesce(array_agg(distinct c.tenant_id), '{}')
          from tenancy.workspace_closure c where c.opened_at is null $$;
revoke all on function tenancy.workspace_closed(), tenancy.closed_workspaces() from public;
grant execute on function tenancy.workspace_closed() to app_rw, app_ro, app_external;
-- A sealed store's transaction asks too: those that are there, and in `register_sealed_store` the next.
do $$
declare
  s record;
begin
  for s in select 'sealed_' || x.store as role from tenancy.sealed_store x
            where exists (select 1 from pg_roles r where r.rolname = 'sealed_' || x.store) loop
    execute format('grant execute on function tenancy.workspace_closed() to %I', s.role);
  end loop;
end
$$;
-- As in 0042, with the two changes named in it.
create or replace function tenancy.register_sealed_store(p_schema text, p_store text) returns void
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    v_role   text := 'sealed_' || p_store;
    v_other  text;
    v_bad    text;
    r        record;
  begin
    if p_store is null or p_store !~ '^[a-z][a-z0-9_]{1,30}$' then
      raise exception 'a sealed store name is a lower-case letter and 1 to 30 of a-z 0-9 _';
    end if;
    if p_schema is null or p_schema !~ '^[a-z][a-z0-9_]{0,62}$'
       or p_schema in ('public', 'information_schema', 'tenancy', 'audit', 'config') or p_schema like 'pg\_%'
       or not exists (select 1 from pg_namespace where nspname = p_schema) then
      raise exception 'schema % cannot be a sealed store', p_schema;
    end if;
    -- One store, one schema, for good.
    insert into tenancy.sealed_store (store, schema_name) values (p_store, p_schema)
      on conflict (store) do nothing;
    select schema_name into v_other from tenancy.sealed_store where store = p_store;
    if v_other <> p_schema then
      raise exception 'sealed store % is schema %', p_store, v_other;
    end if;

    select string_agg(c.relname, ', ') into v_bad
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = p_schema
       and (c.relkind in ('v', 'm', 'f')
            or (c.relkind in ('r', 'p')
                and (not c.relrowsecurity or not c.relforcerowsecurity
                     or not exists (select 1 from pg_attribute a
                                     where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped))));
    if v_bad is not null then
      raise exception 'sealed store %: % must be tables with tenant_id and forced row level security', p_store, v_bad;
    end if;
    if to_regclass('audit.capture_table') is not null then
      execute 'select string_agg(t.rel_name, '', '') from audit.capture_table t where t.rel_name like $1'
        into v_bad using replace(p_schema, '_', '\_') || '.%';
      if v_bad is not null then
        raise exception 'sealed store %: % is captured, which copies its rows out of the store', p_store, v_bad;
      end if;
    end if;

    if not exists (select 1 from pg_roles where rolname = v_role) then
      execute format('create role %I nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole', v_role);
    end if;
    -- Roles are cluster-wide: one that was there already must be as harmless as one made here.
    if exists (select 1 from tenancy.sealed_role_unsafe u where u.rolname = v_role) then
      raise exception 'role % exists with rights a sealed store''s role may not have', v_role;
    end if;

    for r in select rolname from pg_roles
              where rolname in ('app_rw', 'app_ro', 'app_external', 'capture_writer')
                 -- What `erasure_covers` gave the eraser stays: it cannot sign in, and nobody holds it.
                 or (rolname like 'svc\_%' and rolname <> 'svc_workspace_eraser') or (rolname like 'sealed\_%' and rolname <> v_role) loop
      if exists (select 1 from pg_auth_members m join pg_roles x on x.oid = m.member join pg_roles g on g.oid = m.roleid
                  where x.rolname = r.rolname and g.rolname = v_role) then
        raise exception 'role % is a member of %', r.rolname, v_role;
      end if;
      execute format('revoke all on schema %I from %I', p_schema, r.rolname);
      execute format('revoke all on all tables in schema %I from %I', p_schema, r.rolname);
      execute format('revoke all on all sequences in schema %I from %I', p_schema, r.rolname);
      execute format('revoke all on all functions in schema %I from %I', p_schema, r.rolname);
    end loop;
    execute format('revoke all on schema %I from public', p_schema);
    execute format('revoke all on all tables in schema %I from public', p_schema);
    execute format('revoke all on all sequences in schema %I from public', p_schema);
    execute format('revoke all on all functions in schema %I from public', p_schema);

    execute format('grant usage on schema %I to %I', p_schema, v_role);
    execute format('grant select, insert on all tables in schema %I to %I', p_schema, v_role);
    -- What a kernel transaction needs: its sandbox flag, the ledger append and the access log.
    execute format('grant usage on schema tenancy, audit to %I', v_role);
    execute format('grant execute on function tenancy.tenant_sandbox(), tenancy.workspace_closed() to %I', v_role);
    execute format('grant insert on audit.ledger to %I', v_role);
    execute format('grant select, insert on tenancy.sealed_access to %I', v_role);
  end
  $$;
-- `TenantSweep` leaves them out, or asks for them.
grant execute on function tenancy.closed_workspaces() to svc_tenant_sweep;

-- ---- what each table does

create table tenancy.erasure_table (
  -- `schema.table`, or `schema.*` for tables that a library makes by itself.
  name          text primary key check (name ~ '^[a-z_][a-z0-9_]*\.([a-z_][a-z0-9_]*|\*)$'),
  -- `erase`: the rows go. `strip`: the row stays as evidence, without its content. `stay`: kept, and
  -- why. `shared`: not a workspace's, and why.
  does          text not null check (does in ('erase', 'strip', 'stay', 'shared')),
  why           text check (length(why) between 10 and 300),
  tenant_column text not null default 'tenant_id' check (tenant_column ~ '^[a-z_][a-z0-9_]*$'),
  -- A row of an erased table for which this is true stays, such as one under a retention period.
  keep_if       text,
  -- For `strip`: what is set, and which rows still have it.
  sets          text,
  left_if       text,
  check ((does = 'erase') or keep_if is null),
  check ((does = 'strip') = (sets is not null) and (does = 'strip') = (left_if is not null)),
  check (why is not null or (does = 'erase' and keep_if is null)),
  check (name not like '%.*' or does in ('stay', 'shared'))
);
comment on table tenancy.erasure_table is 'No personal data: names of tables, and reasons.';
comment on column tenancy.erasure_table.name is 'dataclass:INTERNAL';
comment on column tenancy.erasure_table.does is 'dataclass:INTERNAL';
comment on column tenancy.erasure_table.why is 'dataclass:INTERNAL';
comment on column tenancy.erasure_table.tenant_column is 'dataclass:INTERNAL';
comment on column tenancy.erasure_table.keep_if is 'dataclass:INTERNAL';
comment on column tenancy.erasure_table.sets is 'dataclass:INTERNAL';
comment on column tenancy.erasure_table.left_if is 'dataclass:INTERNAL';
revoke all on tenancy.erasure_table from public;
grant select on tenancy.erasure_table to app_rw, app_ro, svc_workspace_eraser;

-- A foreign key with `on delete cascade` or `set null` acts as the table's owner, whom no row policy
-- stops. So the erasure of one workspace could reach a row of another that points to it by mistake.
create function tenancy.erasure_other_workspace() returns trigger
  language plpgsql security invoker set search_path = pg_catalog as $$
begin
  raise exception 'a row of another workspace in %.% points to one that is erased', tg_table_schema, tg_table_name
    using errcode = '23503';
end $$;
revoke all on function tenancy.erasure_other_workspace() from public;

-- For migrations, as the owner of the tables. It gives the eraser its narrow way in: rows of the
-- transaction's tenant, past the guards that keep everybody else from deleting them. It hides the rows of a
-- closed workspace from the jobs that look for work in all of them.
create function tenancy.erasure_covers(
  p_does text, p_tables text[], p_why text default null, p_keep_if text default null,
  p_sets text default null, p_left_if text default null, p_tenant_column text default 'tenant_id'
) returns void
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  declare
    t      text;
    rel    regclass;
    mine   text;
    o      record;
    def    text;
    verb   text := case p_does when 'strip' then 'update' else 'delete' end;
    worker text;
    was    text;
    states jsonb;
  begin
    foreach t in array p_tables loop
      select x.does into was from tenancy.erasure_table x where x.name = t;
      insert into tenancy.erasure_table as x (name, does, why, tenant_column, keep_if, sets, left_if)
      values (t, p_does, p_why, p_tenant_column, p_keep_if, p_sets, p_left_if)
      on conflict (name) do update set does = excluded.does, why = excluded.why,
        tenant_column = excluded.tenant_column, keep_if = excluded.keep_if, sets = excluded.sets,
        left_if = excluded.left_if;
      rel := case when t like '%.*' then null else to_regclass(t) end;
      if rel is null then
        if t not like '%.*' then
          raise exception 'erasure_covers: there is no table %', t;
        end if;
        continue;
      end if;
      if was in ('erase', 'strip') then
        execute format('drop policy if exists workspace_eraser_read on %s', rel);
        execute format('drop policy if exists workspace_eraser_erase on %s', rel);
        execute format('revoke all on %s from svc_workspace_eraser', rel);
      end if;
      if p_does <> 'shared' and exists (select 1 from pg_constraint k where k.contype = 'f'
                                          and (k.conrelid = rel or k.conrelid in (select q.relid from pg_partition_tree(rel) q))
                                          and k.confdeltype in ('c', 'n', 'd')) then
        execute format('create or replace trigger workspace_erasure_other before update or delete on %s for each row
                          when (current_user <> ''svc_workspace_eraser'' and current_setting(''app.action'', true) = ''tenancy.erasure.batch''
                                and old.%I::text is distinct from current_setting(''app.tenant_id'', true))
                          execute function tenancy.erasure_other_workspace()', rel, p_tenant_column);
      end if;
      if p_does not in ('erase', 'strip') then
        -- What a rule of an erased table asks about is still readable: `erasure_reads`.
        continue;
      end if;

      mine := format('%I::text = current_setting(''app.tenant_id'', true)', p_tenant_column);
      execute format('grant usage on schema %I to svc_workspace_eraser', split_part(t, '.', 1));
      execute format('grant select, %s on %s to svc_workspace_eraser', verb, rel);
      execute format('create policy workspace_eraser_read on %s for select to svc_workspace_eraser using (%s)',
                     rel, mine);
      execute format('create policy workspace_eraser_erase on %s for %s to svc_workspace_eraser using (%s)',
                     rel, verb, mine || coalesce(' and (' || p_keep_if || ') is false', ''));

      -- Every other rule about deleting stays as it is for everybody else.
      -- PostgreSQL asks for the right to whatever such a rule names, even when the first half settles it.
      for o in select distinct d.refclassid = 'pg_proc'::regclass as fn, d.refobjid
                 from pg_policy p join pg_depend d on d.classid = 'pg_policy'::regclass and d.objid = p.oid
                where p.polrelid = rel and not p.polpermissive and p.polroles = '{0}'::oid[] and d.refobjid <> rel
                  and d.refclassid in ('pg_proc'::regclass, 'pg_class'::regclass) loop
        if o.fn then
          execute format('grant execute on function %s to svc_workspace_eraser', o.refobjid::regprocedure);
        else
          execute format('grant select on %s to svc_workspace_eraser', o.refobjid::regclass);
        end if;
      end loop;
      for o in select p.polname, pg_get_expr(p.polqual, p.polrelid) as qual, pg_get_expr(p.polwithcheck, p.polrelid) as chk
                 from pg_policy p
                where p.polrelid = rel and not p.polpermissive and p.polroles = '{0}'::oid[]
                  and p.polcmd in ('*', 'r', case verb when 'update' then 'w' else 'd' end) loop
        if o.qual not like '%svc_workspace_eraser%' then
          execute format('alter policy %I on %s using (current_user = ''svc_workspace_eraser'' or (%s))%s',
                         o.polname, rel, o.qual,
                         coalesce(' with check (current_user = ''svc_workspace_eraser'' or (' || o.chk || '))', ''));
        end if;
      end loop;
      -- A partition has the triggers of its table, and may have its own, or a state of its own for one:
      -- so may a partition of a partition. A new trigger, and a state that is set, go down to all of them.
      select coalesce(jsonb_agg(jsonb_build_object('part', g.tgrelid::regclass::text, 'name', g.tgname, 'is', g.tgenabled)), '[]')
        into states
        from pg_partition_tree(rel) q join pg_trigger g on g.tgrelid = q.relid
       where g.tgparentid <> 0
         and exists (select 1 from pg_partition_tree(rel) q2 join pg_trigger p on p.tgrelid = q2.relid
                      where p.tgname = g.tgname and p.tgenabled <> g.tgenabled);
      for o in select g.tgrelid::regclass as part, g.tgname, g.tgenabled, g.tgqual is not null as conditional,
                      pg_get_triggerdef(g.oid) as def
                 from pg_trigger g
                where (g.tgrelid = rel or g.tgrelid in (select q.relid from pg_partition_tree(rel) q))
                  and not g.tgisinternal and g.tgparentid = 0
                  and (g.tgtype & 2) = 2 -- before
                  and (g.tgtype & case verb when 'update' then 16 else 8 end) <> 0 loop
        if o.def like '%svc_workspace_eraser%' then
          continue;
        end if;
        if o.conditional then
          raise exception 'erasure_covers: the trigger % of % has a condition; write it anew with "current_user <> ''svc_workspace_eraser''"',
            o.tgname, o.part;
        end if;
        def := regexp_replace(o.def, '^CREATE TRIGGER', 'CREATE OR REPLACE TRIGGER');
        def := regexp_replace(def, ' EXECUTE FUNCTION ', ' WHEN (current_user <> ''svc_workspace_eraser'') EXECUTE FUNCTION ');
        execute def;
        -- A replaced trigger is an ordinary one again.
        if o.tgenabled <> 'O' then
          execute format('alter table %s %s trigger %I', o.part, case o.tgenabled
            when 'A' then 'enable always' when 'R' then 'enable replica' else 'disable' end, o.tgname);
        end if;
      end loop;
      for o in select * from jsonb_to_recordset(states) as x (part text, name text, "is" text) loop
        execute format('alter table only %s %s trigger %I', o.part, case o."is"
          when 'A' then 'enable always' when 'R' then 'enable replica' when 'D' then 'disable' else 'enable' end, o.name);
      end loop;

      -- Nothing of a closed workspace is sent or started. The clean-ups go on: they only delete.
      for worker in select r.rolname from pg_roles r
                     where r.rolname ~ '^svc_' and r.rolname not in ('svc_workspace_eraser', 'svc_access_reader',
                             'svc_tenant_sweep', 'svc_rate_limit', 'svc_ai_run_sweep')
                       and has_any_column_privilege(r.oid, rel, 'select') loop
          execute format('drop policy if exists workspace_open_%s on %s', worker, rel);
          execute format('create policy workspace_open_%s on %s as restrictive for select to %I using (%I <> all ((select tenancy.closed_workspaces())::text[]))',
                         worker, rel, worker, p_tenant_column);
          execute format('grant usage on schema tenancy to %I', worker);
          execute format('grant execute on function tenancy.closed_workspaces() to %I', worker);
      end loop;
    end loop;
  end
  $$;
revoke all on function tenancy.erasure_covers(text, text[], text, text, text, text, text) from public;

-- A table that a `keep_if` asks about, when it is not itself erased.
create function tenancy.erasure_reads(p_table text) returns void
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    execute format('grant usage on schema %I to svc_workspace_eraser', split_part(p_table, '.', 1));
    execute format('grant select on %s to svc_workspace_eraser', p_table::regclass);
    execute format('drop policy if exists workspace_eraser_read on %s', p_table::regclass);
    execute format('create policy workspace_eraser_read on %s for select to svc_workspace_eraser using (tenant_id = current_setting(''app.tenant_id'', true))',
                   p_table::regclass);
  end
  $$;
revoke all on function tenancy.erasure_reads(text) from public;

-- ---- the two functions of the eraser

grant select on tenancy.erasure to svc_workspace_eraser; -- `erasure_tenant` lets it see its tenant's
grant execute on function tenancy.erasure_in_batch(text) to svc_workspace_eraser;

-- How many rows of the transaction's workspace a table still has to give, and how many stay in it.
create function tenancy.erasure_count(p_table text, out todo bigint, out kept bigint)
  language plpgsql stable security definer set search_path = pg_catalog
  as $$
  declare
    x tenancy.erasure_table;
  begin
    select * into strict x from tenancy.erasure_table where name = p_table and does in ('erase', 'strip');
    execute format('select count(*) filter (where %s), count(*) filter (where not (%1$s)) from %s
                     where %I::text = current_setting(''app.tenant_id'', true)',
                   case x.does when 'strip' then '(' || x.left_if || ')'
                               else coalesce('(' || x.keep_if || ') is false', 'true') end,
                   p_table::regclass, x.tenant_column) into todo, kept;
  end
  $$;

create function tenancy.erasure_rows(p_erasure text, p_table text, p_size integer) returns bigint
  language plpgsql volatile security definer set search_path = pg_catalog
  as $$
  declare
    x      tenancy.erasure_table;
    rel    regclass := p_table::regclass;
    name_  name := (select relname from pg_class where oid = p_table::regclass);
    which  text;
    act    text;
    leaf   text;
    n      bigint;
  begin
    if p_size not between 1 and 10000 or not tenancy.erasure_in_batch(p_erasure)
       or not exists (select 1 from tenancy.erasure e, jsonb_array_elements(e.plan) p
                       where e.id = p_erasure and e.kind = 'workspace'
                         and e.tenant_id = current_setting('app.tenant_id', true)
                         and p ->> 'place' = p_table and p ->> 'does' = 'erase')
       or not tenancy.workspace_closed() then
      raise exception 'rows of a workspace go in a batch of its erasure only' using errcode = '42501';
    end if;
    select * into strict x from tenancy.erasure_table where name = p_table and does in ('erase', 'strip');
    if x.does = 'strip' then
      which := format('(%s)', x.left_if);
      act := format('update %s set %s', rel, x.sets);
    else
      -- A row goes when no other row points to it: in a table that points to itself the last ones first,
      -- and never the one that a kept row of another table needs, also not by its `on delete cascade`.
      -- A key that only one partition has is asked of its whole table: that can only keep more.
      select string_agg(format(' and not exists (select 1 from %s c where %s%s)', r.child, (
               select string_agg(format('c.%I = %I.%I', a.attname, name_, b.attname), ' and ')
                 from unnest(k.conkey, k.confkey) as u (f, t)
                 join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.f
                 join pg_attribute b on b.attrelid = k.confrelid and b.attnum = u.t),
               case when r.child = rel then format(' and (c.tableoid, c.ctid) <> (%1$I.tableoid, %1$I.ctid)', name_)
                    else '' end), '')
        into leaf
        from pg_constraint k
        cross join lateral (select coalesce(pg_partition_root(k.conrelid), k.conrelid)::regclass as child,
                                   coalesce(pg_partition_root(k.confrelid), k.confrelid)::regclass as parent) r
       where k.contype = 'f' and r.parent = rel and k.conparentid = 0
         and (r.child = rel or k.confdeltype not in ('n', 'd'));
      which := coalesce('(' || x.keep_if || ') is false', 'true');
      act := format('delete from %s', rel);
    end if;
    -- The place of a row is its own only together with its partition. The rules are asked again for the
    -- row that goes, so nothing else can go by the way it was found.
    execute format('with p as materialized (select tableoid as t, ctid as c from %2$s
                      where %3$I::text = current_setting(''app.tenant_id'', true) and %4$s%5$s limit %6$s)
                    %1$s where ctid = any (array(select c from p)) and (tableoid, ctid) in (select t, c from p)
                       and %3$I::text = current_setting(''app.tenant_id'', true) and %4$s',
                   act, rel, x.tenant_column, which, coalesce(leaf, ''), p_size);
    get diagnostics n = row_count;
    return n;
  end
  $$;
revoke all on function tenancy.erasure_count(text), tenancy.erasure_rows(text, text, integer) from public;

-- Whoever asks for a workspace's erasure looks at the counts first, in a read.
grant execute on function tenancy.erasure_count(text) to app_rw, app_ro;
grant execute on function tenancy.erasure_rows(text, text, integer) to app_rw;
grant execute on function tenancy.workspace_closed() to svc_workspace_eraser;

grant create on schema tenancy to svc_workspace_eraser;
alter function tenancy.workspace_closed() owner to svc_workspace_eraser;
alter function tenancy.closed_workspaces() owner to svc_workspace_eraser;
alter function tenancy.erasure_count(text) owner to svc_workspace_eraser;
alter function tenancy.erasure_rows(text, text, integer) owner to svc_workspace_eraser;
revoke create on schema tenancy from svc_workspace_eraser;

-- ---- the tables of this package

select tenancy.erasure_covers('erase', array[
  'tenancy.function_assignment', 'tenancy.entity_ecosystem_id', 'tenancy.legal_entity', 'tenancy.feed_key',
  'tenancy.idempotency_key', 'tenancy.rate_limit_counter', 'tenancy.inbox', 'tenancy.outbox',
  'tenancy.outbox_parked', 'tenancy.membership'
]);

-- The evidence of who asked and who decided stays, with the hash of the content; the content goes.
select tenancy.erasure_covers('strip', array[
  'tenancy.approval_request'
],
  'the evidence of who asked and who decided, which the audit ledger points to; its content goes and its hash stays',
  p_sets => 'payload = null, payload_enc = null, payload_key_id = null, summary = null, diff = null, cancel_reason = null, run_stop_reason = null',
  p_left_if => 'num_nonnulls(payload, payload_enc, payload_key_id, summary, diff, cancel_reason, run_stop_reason) > 0');

select tenancy.erasure_covers('strip', array[
  'tenancy.external_grant'
],
  'the evidence of who from outside could read, which the audit ledger points to; the names go',
  p_sets => 'grantee_name = ''erased'', organisation = ''erased'', purpose = ''erased''',
  p_left_if => '(grantee_name, organisation, purpose) <> (''erased'', ''erased'', ''erased'')');

-- Last of all: the row of the workspace itself keeps its id alone.
select tenancy.erasure_covers('strip', array[
  'tenancy.tenant'
],
  'the id of the workspace, which the audit ledger and the evidence point to; its name goes',
  p_sets => 'name = ''erased'', status = ''deleted'', deleted_at = now(), brand_id = null, plan_ref = null',
  p_left_if => 'status <> ''deleted''',
  p_tenant_column => 'id');

select tenancy.erasure_covers('strip', array[
  'tenancy.approval_decision'
],
  'the evidence of who decided, which the audit ledger points to; the reason in their words goes',
  p_sets => 'reason = null',
  p_left_if => 'reason is not null');

select tenancy.erasure_covers('stay', array[
  'tenancy.external_grant_source'
],
  'the evidence of what somebody from outside could read: ids and times');

select tenancy.erasure_covers('stay', array[
  'tenancy.breakglass_grant', 'tenancy.breakglass_tenant_approval', 'tenancy.breakglass_use',
  'tenancy.elevation_grant', 'tenancy.impersonation_session', 'tenancy.support_grant',
  'tenancy.support_read', 'tenancy.sealed_access'
],
  'the evidence of when staff of the platform could see this workspace, which the audit ledger points to');

select tenancy.erasure_covers('stay', array[
  'tenancy.entitlement', 'tenancy.entitlement_notice'
],
  'the platform''s own record of what was licensed, and until when');

select tenancy.erasure_covers('stay', array[
  'tenancy.erasure', 'tenancy.erasure_approval', 'tenancy.erasure_step', 'tenancy.workspace_closure'
],
  'the evidence of the erasure itself: ids, times and counts');

select tenancy.erasure_covers('stay', array[
  'tenancy.erasure_register', 'tenancy.erasure_restore'
],
  'the register of erasures, kept in the platform''s own workspace: after a restore they are repeated with it');

select tenancy.erasure_covers('stay', array[
  'tenancy.staff_key', 'tenancy.staff_key_read'
],
  'the keys of the platform''s staff, kept in the platform''s own workspace');

select tenancy.erasure_covers('shared', array[
  'tenancy.user'
],
  'a person''s id here and at the identity provider, without a name or an address: the audit ledger points to it, and other workspaces may too');

select tenancy.erasure_covers('shared', array[
  'tenancy.sealed_store', 'tenancy.eco_inbox_jws_reader', 'tenancy.erasure_table'
],
  'settings of the installation: no row belongs to a workspace');

select tenancy.erasure_covers('shared', array[
  'meta.migration_checksums'
],
  'the migrations that ran: no row belongs to a workspace');

select tenancy.erasure_covers('shared', array[
  'pgboss.*'
],
  'jobs that wait: ids alone (QUEUE port); a job of a closed workspace is refused, and the queue removes it by itself');
