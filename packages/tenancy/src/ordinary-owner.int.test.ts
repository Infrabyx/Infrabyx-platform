// The migrations and the functions that look past row-level security, where the owner of the database is
// no superuser, as on Amazon RDS, Cloud SQL and Azure (R1-D-671). Every other test here runs on such a
// database too (`freshDb`).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORDINARY_OWNER } from "./migrate/index.js";
import { lintRls } from "./rls-lint/index.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

let db: TestDb;
beforeAll(async () => {
  db = await freshDb();
});
afterAll(async () => db?.end());

const READER = "svc_access_reader";

describe("a database whose owner is no superuser (R1-D-671)", () => {
  it("@IPB-02-12 belongs to a role that stands under row-level security", async () => {
    const r = await db.admin.query(
      `select r.rolname, r.rolsuper, r.rolbypassrls,
              (select count(*)::int from pg_class c where c.relnamespace = 'tenancy'::regnamespace
                 and c.relkind = 'r' and c.relowner <> r.oid) as others
         from pg_database d join pg_roles r on r.oid = d.datdba where d.datname = current_database()`,
    );
    expect(r.rows).toEqual([
      { rolname: ORDINARY_OWNER, rolsuper: false, rolbypassrls: false, others: 0 },
    ]);
  });

  it("gives the reader its functions, and no right to create anything", async () => {
    const f = await db.admin.query(
      `select p.proname from pg_proc p
        where p.pronamespace = 'tenancy'::regnamespace and p.proowner = $1::regrole order by 1`,
      [READER],
    );
    expect(f.rows.map((r) => r.proname)).toEqual([
      "breakglass_active",
      "breakglass_scope",
      "breakglass_tenant_decided",
      "breakglass_tenant_log",
      "breakglass_tenant_pending",
      "breakglass_touch",
      "elevation_scope",
      "entitlement_lapses_due",
      "entitlement_lapses_now",
      "entitlement_lapses_open",
      "licence_notices_due",
    ]);
    const c = await db.admin.query(
      `select has_schema_privilege($1, 'tenancy', 'create') as may, rolcanlogin, rolsuper, rolbypassrls
         from pg_roles where rolname = $1`,
      [READER],
    );
    expect(c.rows).toEqual([
      { may: false, rolcanlogin: false, rolsuper: false, rolbypassrls: false },
    ]);
  });

  it("@IPB-02-12 the lint names an application role that could become the reader", async () => {
    expect(await lintRls(db.admin, { schemas: ["tenancy"] })).toEqual([]);
    // In a transaction that is undone: roles belong to the server, which other tests share.
    await db.admin.query("begin");
    try {
      await db.admin.query(`grant ${READER} to app_ro`);
      expect(await lintRls(db.admin, { schemas: ["tenancy"] })).toEqual([
        expect.objectContaining({ rule: "no-bypassrls", object: "app_ro" }),
      ]);
    } finally {
      await db.admin.query("rollback");
    }
  });
});
