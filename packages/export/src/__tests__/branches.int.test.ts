// PR-FBX-117 (R1-D-721): an archive holds the rows of every branch, and an export that the database
// hides rows from by branch fails instead of ending without them. The same for a job of a tenant
// sweep.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExportMap } from "@infrabyx/contracts/export";
import { TenantSweep } from "@infrabyx/tenancy";
import { startPostgres, type TestDatabase } from "@infrabyx/testing";
import { exportWorkerContext } from "../service.js";
import { readSnapshot } from "../snapshot.js";

let db: TestDatabase;
const T = "tnt_branches";
const entity = (source: string) => ({ source, id: "id", fields: ["id", "branch_id"] });
const map = {
  map_version: "TST-EXPORT-1.0",
  entities: {
    account: entity("loans.account"),
    account_view: entity("loans.account_view"),
    wrapped: entity("loans.wrapped"),
    plain: entity("loans.plain"),
  },
} as unknown as ExportMap;

beforeAll(async () => {
  db = await startPostgres();
  const table = (name: string, rule: string) => `
    create table loans.${name} (id text primary key, tenant_id text not null, branch_id text);
    comment on column loans.${name}.id is 'dataclass:INTERNAL';
    comment on column loans.${name}.branch_id is 'dataclass:INTERNAL';
    alter table loans.${name} enable row level security;
    alter table loans.${name} force row level security;
    create policy ${name}_t on loans.${name} for all
      using (tenant_id = current_setting('app.tenant_id', true)${rule})
      with check (tenant_id = current_setting('app.tenant_id', true));
    grant select on loans.${name} to app_rw, app_ro;
    insert into loans.${name} values ('a1', '${T}', 'br_north'), ('a2', '${T}', 'br_south'),
      ('a3', '${T}', null), ('b1', 'tnt_other', 'br_north');`;
  await db.admin.query(`
    insert into tenancy.tenant (id, product, name) values ('${T}', 'LD', 'Branches');
    create schema loans;
    grant usage on schema loans to app_rw, app_ro;
    create function loans.may_see(b text) returns boolean language sql stable
      as $$ select tenancy.branch_allowed(b) $$;
    grant execute on function loans.may_see(text) to app_rw, app_ro;
    ${table("account", " and tenancy.branch_allowed(branch_id)")}
    ${table("wrapped", " and loans.may_see(branch_id)")}
    ${table("plain", "")}
    create view loans.account_view with (security_invoker = true) as select * from loans.account;
    comment on column loans.account_view.id is 'dataclass:INTERNAL';
    comment on column loans.account_view.branch_id is 'dataclass:INTERNAL';
    grant select on loans.account_view to app_rw, app_ro;`);
});
afterAll(async () => db?.end());

const ids = (ctx: Parameters<TestDatabase["kernel"]["read"]>[0]) =>
  db.kernel.read(ctx, async (tx) =>
    (await tx.query<{ id: string }>("select id from loans.account order by id")).rows.map(
      (r) => r.id,
    ),
  );

describe("PR-FBX-117 the rows of every branch", () => {
  it("an archive holds the rows of every branch, and of its own tenant only", async () => {
    const snap = await readSnapshot(db.kernel, exportWorkerContext(T), map, [
      "account",
      "account_view",
      "wrapped",
      "plain",
    ]);
    for (const d of snap.datasets)
      expect(d.rows.map((r) => r.id).sort(), d.name).toEqual(["a1", "a2", "a3"]);
  });

  it.each(["account", "account_view", "wrapped"])(
    "an export that rows of %s are hidden from fails and names the table",
    async (name) => {
      for (const over of [{ allBranches: false }, { allBranches: false, branchIds: ["br_north"] }])
        await expect(
          readSnapshot(db.kernel, { ...exportWorkerContext(T), ...over }, map, ["plain", name]),
        ).rejects.toMatchObject({
          code: "IPB-EXP-003",
          meta: { reason: "export_rows_hidden", tables: [`loans.${name}`] },
        });
    },
  );

  it("a table without a rule for branches is exported in any context", async () => {
    const ctx = { ...exportWorkerContext(T), allBranches: false };
    const snap = await readSnapshot(db.kernel, ctx, map, ["plain"]);
    expect(snap.datasets[0]?.rows).toHaveLength(3);
  });

  it("a job of a tenant sweep sees the rows of every branch", async () => {
    const sweep = new TenantSweep({ kernel: db.kernel, audit: db.audit });
    const seen = await sweep.run((ctx) => ids(ctx));
    expect(seen.find((r) => r.tenantId === T)?.value).toEqual(["a1", "a2", "a3"]);
  });
});
