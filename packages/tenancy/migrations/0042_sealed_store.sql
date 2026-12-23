-- @infrabyx/tenancy 0042: a sealed store, a product schema that the application roles cannot reach
-- (Equator PR-EQ-027; owner, 23 Dec 2026; R1-D-559; `SealedStore`). Expand-only and opt-in: nothing
-- changes until a product's own migration calls `tenancy.register_sealed_store`.
--   * `tenancy.sealed_store`: the registered stores, one schema each;
--   * `tenancy.sealed_access`: who read or wrote which rows of which store, and why. Append-only,
--     forced RLS; each store's role sees its own rows only and the application roles have no right;
--   * `tenancy.register_sealed_store(schema, store)`: SECURITY INVOKER, for migrations only. Makes the
--     role `sealed_<store>`, takes every right in the schema from the application and service roles,
--     and gives that role SELECT and INSERT on its tables, the ledger append and the access log.
--     Call it again after each new table. An UPDATE or DELETE right is the product's own grant.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.sealed_store (
  store          text        primary key check (store ~ '^[a-z][a-z0-9_]{1,30}$'),
  schema_name    text        not null unique check (schema_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  registered_at  timestamptz not null default now()
);
comment on column tenancy.sealed_store.store is 'dataclass:INTERNAL';
comment on column tenancy.sealed_store.schema_name is 'dataclass:INTERNAL';
comment on column tenancy.sealed_store.registered_at is 'dataclass:INTERNAL';
revoke all on tenancy.sealed_store from public;
grant select on tenancy.sealed_store to app_migrate;

create table tenancy.sealed_access (
  id           text        primary key check (id ~ '^sac_[0-9A-HJKMNP-TV-Z]{26}$'),
  access_id    text        not null check (access_id ~ '^sac_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id    text        not null references tenancy.tenant (id),
  store        text        not null references tenancy.sealed_store (store),
  actor_id     text        not null check (length(actor_id) between 1 and 255),
  op           text        not null check (op in ('read', 'write', 'log')),
  purpose      text        not null check (purpose ~ '^[a-z][a-z0-9_]{1,62}$'),
  table_name   text        not null check (table_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  row_ids      text[]      not null check (cardinality(row_ids) <= 500),
  occurred_at  timestamptz not null default now()
);
comment on column tenancy.sealed_access.id is 'dataclass:INTERNAL';
comment on column tenancy.sealed_access.access_id is 'dataclass:INTERNAL';
comment on column tenancy.sealed_access.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.sealed_access.store is 'dataclass:INTERNAL';
comment on column tenancy.sealed_access.actor_id is 'dataclass:CONFIDENTIAL';
comment on column tenancy.sealed_access.op is 'dataclass:INTERNAL';
comment on column tenancy.sealed_access.purpose is 'dataclass:CONFIDENTIAL';
comment on column tenancy.sealed_access.table_name is 'dataclass:INTERNAL';
comment on column tenancy.sealed_access.row_ids is 'dataclass:CONFIDENTIAL';
comment on column tenancy.sealed_access.occurred_at is 'dataclass:INTERNAL';
create index sealed_access_log_idx on tenancy.sealed_access (tenant_id, store, id);
alter table tenancy.sealed_access enable row level security;
alter table tenancy.sealed_access force row level security;
create policy sealed_access_read on tenancy.sealed_access for select
  using (tenant_id = current_setting('app.tenant_id', true) and current_user = 'sealed_' || store);
create policy sealed_access_append on tenancy.sealed_access for insert
  with check (tenant_id = current_setting('app.tenant_id', true)
              and current_user = 'sealed_' || store
              and actor_id = current_setting('app.actor_id', true)
              and occurred_at = now());
revoke all on tenancy.sealed_access from public;

create function tenancy.sealed_access_refuse_change() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    raise exception 'tenancy.sealed_access is append-only' using errcode = 'insufficient_privilege';
  end
  $$;
revoke all on function tenancy.sealed_access_refuse_change() from public;
create trigger sealed_access_no_change before update or delete on tenancy.sealed_access
  for each row execute function tenancy.sealed_access_refuse_change();
create trigger sealed_access_no_truncate before truncate on tenancy.sealed_access
  for each statement execute function tenancy.sealed_access_refuse_change();

-- Roles named `sealed_*` that hold more than a sealed store's role may: a login, an elevated right, or
-- membership of another role. Read by the function below, and granted to nobody.
create view tenancy.sealed_role_unsafe with (security_invoker = true) as
  select r.rolname from pg_roles r
   where r.rolname like 'sealed\_%'
     and (r.rolcanlogin or r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication
          or exists (select 1 from pg_auth_members m where m.member = r.oid));
revoke all on tenancy.sealed_role_unsafe from public;

create function tenancy.register_sealed_store(p_schema text, p_store text) returns void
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
                 or rolname like 'svc\_%' or (rolname like 'sealed\_%' and rolname <> v_role) loop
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
    execute format('grant execute on function tenancy.tenant_sandbox() to %I', v_role);
    execute format('grant insert on audit.ledger to %I', v_role);
    execute format('grant select, insert on tenancy.sealed_access to %I', v_role);
  end
  $$;
revoke all on function tenancy.register_sealed_store(text, text) from public;
