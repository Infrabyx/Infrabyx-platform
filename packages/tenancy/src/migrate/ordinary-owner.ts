// For tests: a database whose owner is no superuser, as on Amazon RDS, Cloud SQL and Azure. There the
// owner stands under row-level security like everybody else, and so does every function it owns.
import type pg from "pg";

/** The role that owns such a test database. It cannot sign in. */
export const ORDINARY_OWNER = "ipb_test_owner";

/**
 * Give the client's database to an ordinary owner and run `migrate` as that owner. The client must be a
 * superuser's, and is one again afterwards. Call it under the lock that the test databases of one
 * server migrate under: roles belong to the server.
 */
export async function asOrdinaryOwner<T>(
  c: pg.Client | pg.PoolClient,
  migrate: () => Promise<T>,
): Promise<T> {
  await c.query(`do $$ begin
    if not exists (select 1 from pg_roles where rolname = '${ORDINARY_OWNER}') then
      create role ${ORDINARY_OWNER} nologin nosuperuser nobypassrls createdb createrole;
    end if;
    execute format('alter database %I owner to ${ORDINARY_OWNER}', current_database());
    -- A managed database lets its owner install this one; a plain server does not.
    if exists (select 1 from pg_available_extensions where name = 'vector') then
      create extension if not exists vector;
    end if;
  end $$`);
  // The platform's roles that a superuser made here before. On a server of its own the owner makes them.
  const { rows } = await c.query<{ rolname: string }>(
    `select rolname from pg_roles r where rolname ~ '^(app|svc)_|^capture_writer$'
        and not exists (select 1 from pg_auth_members m
                         where m.roleid = r.oid and m.member = '${ORDINARY_OWNER}'::regrole
                           and m.admin_option and m.set_option and m.inherit_option)`,
  );
  for (const { rolname } of rows)
    await c.query(
      `grant "${rolname}" to ${ORDINARY_OWNER} with admin true, set true, inherit true`,
    );
  // It also lets its owner create event triggers, which `audit/0003` does: here the superuser adds them
  // as soon as their functions exist.
  await c.query(`
    create schema ipb_test_managed;
    create function ipb_test_managed.guard() returns event_trigger
      language plpgsql security definer set search_path = pg_catalog as $f$
      begin
        if to_regprocedure('audit.capture_guard_drop()') is not null
           and not exists (select 1 from pg_event_trigger where evtname = 'ipb_capture_guard_drop') then
          create event trigger ipb_capture_guard_ddl on ddl_command_end
            execute function audit.capture_guard_ddl();
          create event trigger ipb_capture_guard_drop on sql_drop
            execute function audit.capture_guard_drop();
        end if;
      end $f$;
    create event trigger ipb_test_managed_guard on ddl_command_end
      when tag in ('CREATE FUNCTION') execute function ipb_test_managed.guard()`);
  await c.query(`set session authorization ${ORDINARY_OWNER}`);
  try {
    return await migrate();
  } finally {
    await c.query("reset session authorization");
    await c.query(
      "drop event trigger ipb_test_managed_guard; drop schema ipb_test_managed cascade",
    );
  }
}
