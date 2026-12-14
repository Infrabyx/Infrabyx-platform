// Source-fed registers (PR-FBX-66, R1-D-445): a sheet whose record columns come from a product's own
// table, read in the caller's transaction under its RLS, merged with the manual columns the store
// keeps. Synthetic loans only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { RegisterDefinition, RegisterError } from "@infrabyx/contracts/registers";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { RegisterStore, type RegisterSource } from "../store.js";

let db: TestDatabase;
let store: RegisterStore;

const ctx = (id: string, tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, ["ORG_ADMIN"], { principal: { id } });
const maker = ctx("usr_maker");
const otherTenant = ctx("usr_b", "tnt_b");

const LOANS = RegisterDefinition.parse({
  code: "FR-A09",
  title: "Synthetic loan review register",
  version: "1.0.0",
  retention: { years: 8 },
  sheets: [
    {
      name: "Loans",
      columns: [
        {
          key: "loan_id",
          label: "Loan ID",
          type: "text",
          required: true,
          order: 1,
          dataClass: "INTERNAL",
          source: "loan.id",
        },
        {
          key: "amount",
          label: "Amount",
          type: "number",
          required: true,
          order: 2,
          dataClass: "CONFIDENTIAL",
          source: "loan.amount",
        },
        {
          key: "sanctioned",
          label: "Sanctioned on",
          type: "date",
          required: true,
          order: 3,
          dataClass: "INTERNAL",
          source: "loan.sanctioned_on",
        },
        {
          key: "review_due",
          label: "Review due",
          type: "date",
          required: false,
          order: 4,
          dataClass: "INTERNAL",
          derived: { expr: "EDATE({sanctioned},6)" },
        },
        {
          key: "remarks",
          label: "Remarks",
          type: "text",
          required: true,
          order: 5,
          dataClass: "CONFIDENTIAL",
        },
      ],
    },
    {
      name: "Notes",
      columns: [
        {
          key: "note",
          label: "Note",
          type: "text",
          required: true,
          order: 1,
          dataClass: "INTERNAL",
        },
      ],
    },
  ],
});

const loans: RegisterSource = {
  code: "FR-A09",
  sheet: "Loans",
  idColumn: "loan_id",
  async *rows(tx: Tx, asOf: Date) {
    const r = await tx.query<Record<string, unknown>>(
      `select id as loan_id, amount::float8 as amount, to_char(sanctioned_on, 'YYYY-MM-DD') as sanctioned
         from synthetic.loan where created_at <= $1 order by id`,
      [asOf],
    );
    yield* r.rows;
  },
};

const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string; problems?: Array<{ reason: string }> }) =>
      e instanceof RegisterError ? `${e.reason}:${e.problems[0]!.reason}` : (e.code ?? e.name),
  );

beforeAll(async () => {
  db = await startPostgres({ requirePlatform: true });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B') on conflict do nothing",
  );
  await db.admin.query(`
    create schema if not exists synthetic;
    create table if not exists synthetic.loan (
      tenant_id text not null, id text not null, amount numeric not null,
      sanctioned_on date not null, created_at timestamptz not null);
    alter table synthetic.loan enable row level security;
    alter table synthetic.loan force row level security;
    drop policy if exists loan_tenant on synthetic.loan;
    create policy loan_tenant on synthetic.loan using (tenant_id = current_setting('app.tenant_id', true));
    grant usage on schema synthetic to app_rw, app_ro;
    grant select on synthetic.loan to app_rw, app_ro;
    insert into synthetic.loan values
      ('tnt_a', 'L1', 500000, '2026-01-15', '2026-01-15T10:00:00Z'),
      ('tnt_a', 'L2', 250000, '2026-03-31', '2026-03-31T10:00:00Z'),
      ('tnt_a', 'L3', 100000, '2026-11-30', '2026-11-30T10:00:00Z'),
      ('tnt_b', 'L1', 999999, '2026-02-01', '2026-02-01T10:00:00Z');`);
  store = new RegisterStore({ kernel: db.kernel, audit: db.audit }).define(LOANS).source(loans);
});
afterAll(async () => db?.end());

describe("@IPB-02-AT-24 source-fed registers (PR-FBX-66)", () => {
  it("takes an entered text or integer id column that is not REGULATED", () => {
    const s = new RegisterStore({ kernel: db.kernel, audit: db.audit }).define(LOANS);
    expect(() => s.source({ ...loans, idColumn: "amount" })).toThrow(RegisterError);
    expect(() => s.source({ ...loans, idColumn: "review_due" })).toThrow(RegisterError);
    expect(() => s.source({ ...loans, idColumn: "missing" })).toThrow(RegisterError);
    expect(() => s.source({ ...loans, code: "XX-A01" })).toThrow(RegisterError);
  });

  it("a manual row gives the record's id and only the manual columns; one row per record", async () => {
    const r1 = await store.create(maker, "FR-A09", "Loans", {
      data: { loan_id: "L1", remarks: "Reviewed, no exceptions" },
    });
    expect(r1.data).toEqual({ loan_id: "L1", remarks: "Reviewed, no exceptions" });
    expect(
      await code(
        store.create(maker, "FR-A09", "Loans", {
          data: { loan_id: "L2", amount: 1, remarks: "x" },
        }),
      ),
    ).toBe("row_invalid:source_column");
    expect(await code(store.create(maker, "FR-A09", "Loans", { data: { remarks: "no id" } }))).toBe(
      "row_invalid:required",
    );
    expect(
      await code(
        store.create(maker, "FR-A09", "Loans", { data: { loan_id: "L1", remarks: "again" } }),
      ),
    ).toBe("ConflictError");
    // A correction keeps its record; moving to a record another row holds is refused.
    const r9 = await store.create(maker, "FR-A09", "Loans", {
      data: { loan_id: "L9", remarks: "A loan the product closed and purged" },
    });
    expect(
      await code(store.correct(maker, r9.rowId, { data: { loan_id: "L1", remarks: "x" } })),
    ).toBe("ConflictError");
    const v2 = await store.correct(maker, r1.rowId, {
      data: { loan_id: "L1", remarks: "Reviewed twice" },
    });
    expect(v2.version).toBe(2);
    // source_id is as immutable as the rest of a version.
    await expect(
      db.admin.query("update registers.row_version set source_id = 'L7' where row_id = $1", [
        r1.rowId,
      ]),
    ).rejects.toThrow(/immutable/);
  });

  it("listAsOf merges each record with its manual row, derived as of the date; orphans last", async () => {
    const rows = await store.listAsOf(maker, {
      code: "FR-A09",
      sheet: "Loans",
      asOf: new Date("2026-12-14T00:00:00Z"),
    });
    expect(rows.map((r) => `${r.sourceId}:${r.orphan}`)).toEqual([
      "L1:false",
      "L2:false",
      "L3:false",
      "L9:true",
    ]);
    expect(rows[0]).toMatchObject({
      data: {
        loan_id: "L1",
        amount: 500000,
        sanctioned: "2026-01-15",
        review_due: "2026-07-15",
        remarks: "Reviewed twice",
      },
      manual: { version: 2 },
    });
    expect(rows[1]).toMatchObject({
      manual: null,
      data: { loan_id: "L2", review_due: "2026-09-30" },
    });
    expect(rows[3]!.data).toEqual({
      loan_id: "L9",
      remarks: "A loan the product closed and purged",
    });
    // Before L3 was made, the source gives two records; the other tenant's L1 is never read.
    const earlier = await store.listAsOf(maker, {
      code: "FR-A09",
      sheet: "Loans",
      asOf: new Date("2026-06-30T00:00:00Z"),
    });
    expect(earlier.filter((r) => !r.orphan).map((r) => r.data["amount"])).toEqual([500000, 250000]);
    const b = await store.listAsOf(otherTenant, {
      code: "FR-A09",
      sheet: "Loans",
      asOf: new Date("2026-12-14T00:00:00Z"),
    });
    expect(b).toEqual([
      expect.objectContaining({
        sourceId: "L1",
        manual: null,
        data: expect.objectContaining({ amount: 999999 }),
      }),
    ]);
  });

  it("exportRows gives every sheet, orphans named apart", async () => {
    await store.create(maker, "FR-A09", "Notes", { data: { note: "Synthetic note" } });
    const out = await store.exportRows(maker, {
      code: "FR-A09",
      asOf: new Date("2026-12-14T00:00:00Z"),
    });
    expect(out.rows["Loans"]!.map((r) => r["loan_id"])).toEqual(["L1", "L2", "L3"]);
    expect(out.rows["Notes"]).toEqual([{ note: "Synthetic note" }]);
    expect(Object.keys(out.orphans)).toEqual(["Loans"]);
    expect(out.orphans["Loans"]).toHaveLength(1);
  });

  it("refuses a source row with a manual column, without its id, or an id twice; and a cap", async () => {
    const asOf = new Date("2026-12-14T00:00:00Z");
    const bad = (rows: Array<Record<string, unknown>>) =>
      new RegisterStore({ kernel: db.kernel, audit: db.audit })
        .define(LOANS)
        .source({ ...loans, rows: () => rows });
    const list = (s: RegisterStore) => s.listAsOf(maker, { code: "FR-A09", sheet: "Loans", asOf });
    const rec = { loan_id: "L1", amount: 1, sanctioned: "2026-01-01" };
    expect(await code(list(bad([{ ...rec, remarks: "x" }])))).toBe("row_invalid:source_column");
    expect(await code(list(bad([{ amount: 1, sanctioned: "2026-01-01" }])))).toBe(
      "row_invalid:required",
    );
    expect(await code(list(bad([rec, rec])))).toBe("row_invalid:source_column");
    expect(await code(list(bad([{ ...rec, amount: "1" }])))).toBe("row_invalid:type");
    await expect(
      store.listAsOf(maker, { code: "FR-A09", sheet: "Loans", asOf, maxRows: 2 }),
    ).rejects.toThrow(RangeError);
    await expect(store.listAsOf(maker, { code: "FR-A09", sheet: "Notes", asOf })).rejects.toThrow(
      /no source/,
    );
  });

  it("registers/0005 keeps one current row per record", async () => {
    const r = await db.admin.query<{ indexdef: string }>(
      "select indexdef from pg_indexes where schemaname = 'registers' and indexname = 'row_version_source_current_idx'",
    );
    expect(r.rows[0]?.indexdef).toMatch(/UNIQUE.*source_id.*WHERE/);
  });
});
