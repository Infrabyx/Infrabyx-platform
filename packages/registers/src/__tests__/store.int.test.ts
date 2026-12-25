// The register row store on PostgreSQL with every platform migration applied (templates item (a),
// part 2; ADR-0016, R1-D-323). Synthetic rows on CA-A01's filed Calendar layout.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import {
  RegisterDefinition,
  RegisterError,
  definitionFromIndex,
  type SheetLayout,
} from "@infrabyx/contracts/registers";
import { AuditService } from "@infrabyx/audit";
import { canonicalDigest, localTenantKeyId } from "@infrabyx/crypto";
import { ApprovalsEngine, FieldCrypto } from "@infrabyx/tenancy";
import { fakeKms, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { deriveRow } from "../derive.js";
import {
  REGISTER_PERIOD_ACTION,
  REGISTER_ROW_ACTION,
  RegisterPeriodClosed,
  RegisterStore,
} from "../store.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let store: RegisterStore;

const ctx = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id } });
const maker = ctx("usr_maker", ["ORG_ADMIN"]);
const checker = ctx("usr_checker", ["ORG_CHECKER"]);
const other = ctx("usr_other", ["ORG_ADMIN"], "tnt_b");

const INDEX = JSON.parse(
  readFileSync(
    new URL("../../../../docs/regulatory-templates/template index.json", import.meta.url),
    "utf8",
  ),
) as Array<{ code: string; title: string; sheets: SheetLayout[] }>;
const CALENDAR = (() => {
  const d = definitionFromIndex(
    INDEX.find((r) => r.code === "CA-A01")!,
    { version: "1.0.0" },
  );
  for (const c of d.sheets[0]!.columns) {
    if (c.key === "compliance") c.required = true;
    if (c.key === "done_on") c.type = "date";
    if (c.key === "status") Object.assign(c, { type: "enum", enum: ["Open", "Done"] });
  }
  return RegisterDefinition.parse(d);
})();
const row = (i: number, status = "Open") => ({
  frequency: i % 2 ? "Annual" : "Quarterly",
  compliance: `Synthetic filing ${i}`,
  status,
});
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string; message?: string }) =>
      e.reason ?? e.code ?? e.name,
  );

beforeAll(async () => {
  // In PLATFORM_MIGRATION_PACKAGES since its 1.0.0 (R1-D-335): resolved like every platform package.
  db = await startPostgres({ requirePlatform: true });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B') on conflict do nothing",
  );
  approvals = new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    fieldCrypto: new FieldCrypto({ kms: fakeKms(), keyIdFor: localTenantKeyId }),
  });
  store = new RegisterStore({
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    ledger: new AuditService({ kernel: db.kernel, sink: db.audit, product: "LD" }),
  }).define(CALENDAR);
  approvals.register(REGISTER_ROW_ACTION, store.approvalPolicy({ checkerRoles: ["ORG_CHECKER"] }));
});
afterAll(async () => db?.end());

describe("@infrabyx/registers: the row store (item (a), part 2)", () => {
  it("row history after an edit and an approval: versions and the ledger", async () => {
    const v1 = await store.create(maker, "CA-A01", "Calendar", { data: row(1) });
    expect(v1).toMatchObject({ version: 1, state: "current", definitionVersion: "1.0.0" });
    const v2 = await store.correct(maker, v1.rowId, { data: { ...row(1), done_on: "2026-11-27" } });
    expect(v2).toMatchObject({ version: 2, state: "current" });
    expect(v2.retainUntil).toEqual(v1.retainUntil);
    // A maker-checker correction waits as pending; the maker cannot approve it.
    const v3 = await store.correct(maker, v1.rowId, {
      data: { ...row(1, "Done"), done_on: "2026-11-27" },
      approval: { riskClass: "R2" },
    });
    expect(v3).toMatchObject({ version: 3, state: "pending" });
    expect((await store.get(maker, v1.rowId)).version).toBe(2);
    expect(await code(approvals.decide(maker, v3.approvalId!, "approve"))).toBe("IPB-SEC-007");
    expect(await code(store.correct(maker, v1.rowId, { data: row(1) }))).toBe("ConflictError");
    await approvals.decide(checker, v3.approvalId!, "approve");
    expect(await store.get(maker, v1.rowId)).toMatchObject({ version: 3, state: "current" });

    const h = await store.history(maker, v1.rowId);
    expect(h.versions.map((v) => `${v.version}:${v.state}`)).toEqual([
      "3:current",
      "2:superseded",
      "1:superseded",
    ]);
    expect((h.ledger as Array<{ action: string }>).map((e) => e.action)).toEqual([
      "registers.row.create",
      "registers.row.correct",
      "registers.row.request",
      "registers.row.correct",
    ]);
  });

  it("a rejected change never becomes current", async () => {
    const v1 = await store.create(maker, "CA-A01", "Calendar", { data: row(2) });
    const v2 = await store.correct(maker, v1.rowId, {
      data: row(2, "Done"),
      approval: { riskClass: "R2" },
    });
    await approvals.decide(checker, v2.approvalId!, "reject", "synthetic: not yet filed");
    expect(await store.refreshApproval(maker, v1.rowId)).toMatchObject({
      version: 2,
      state: "rejected",
    });
    expect((await store.get(maker, v1.rowId)).version).toBe(1);
  });

  it("the database refuses a delete before the retention date, a changed version, and a truncate", async () => {
    const v1 = await store.create(maker, "CA-A01", "Calendar", { data: row(3) });
    await expect(
      db.admin.query("delete from registers.row_version where row_id = $1", [v1.rowId]),
    ).rejects.toThrow(/retained until/);
    await expect(
      db.admin.query(
        `update registers.row_version set data = '{"compliance":"x"}'::jsonb where row_id = $1`,
        [v1.rowId],
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      db.admin.query("update registers.row_version set state = 'pending' where row_id = $1", [
        v1.rowId,
      ]),
    ).rejects.toThrow(/cannot become/);
    // Since 0002 the sealed table's foreign key refuses a plain truncate too; with cascade, both
    // tables' triggers refuse it.
    await expect(db.admin.query("truncate registers.row_version")).rejects.toThrow(
      /never truncated|referenced in a foreign key/,
    );
    await expect(db.admin.query("truncate registers.row_version cascade")).rejects.toThrow(
      /never truncated/,
    );
    // The application role has no delete grant at all.
    const g = await db.admin.query<{ ok: boolean }>(
      "select has_table_privilege('app_rw', 'registers.row_version', 'DELETE') as ok",
    );
    expect(g.rows[0]!.ok).toBe(false);
  });

  it("every value is checked against the definition before it is written", async () => {
    expect(
      await code(store.create(maker, "CA-A01", "Calendar", { data: { status: "Closed" } })),
    ).toBe("row_invalid");
    expect(await code(store.create(maker, "CA-A01", "Nope", { data: row(4) }))).toBe(
      "definition_invalid",
    );
    expect(await code(store.create(maker, "XX-A01", "Calendar", { data: row(4) }))).toBe(
      "definition_invalid",
    );
    const regulated = structuredClone(CALENDAR);
    regulated.code = "CA-A02";
    regulated.sheets[0]!.columns[0]!.dataClass = "REGULATED";
    expect(() => store.define(regulated)).toThrow(RegisterError);
  });

  it("lists current rows by filter with a keyset cursor, and RLS keeps them to the tenant", async () => {
    const tenant = ctx("usr_lister", ["ORG_ADMIN"], "tnt_b");
    const made = [];
    for (let i = 0; i < 5; i++)
      made.push(
        await store.create(tenant, "CA-A01", "Calendar", {
          data: row(100 + i, i % 2 ? "Done" : "Open"),
        }),
      );
    const p1 = await store.list(tenant, { code: "CA-A01", sheet: "Calendar", limit: 2 });
    expect(p1.items.length).toBe(2);
    const p2 = await store.list(tenant, {
      code: "CA-A01",
      sheet: "Calendar",
      limit: 2,
      cursor: p1.nextCursor!,
    });
    const p3 = await store.list(tenant, {
      code: "CA-A01",
      sheet: "Calendar",
      limit: 2,
      cursor: p2.nextCursor!,
    });
    expect(p3.nextCursor).toBeNull();
    expect([...p1.items, ...p2.items, ...p3.items].map((r) => r.rowId)).toEqual(
      made.map((m) => m.rowId).sort(),
    );
    const done = await store.list(tenant, {
      code: "CA-A01",
      sheet: "Calendar",
      where: { status: "Done" },
    });
    expect(done.items.map((r) => r.data["status"])).toEqual(["Done", "Done"]);
    expect(
      await code(store.list(tenant, { code: "CA-A01", sheet: "Calendar", where: { pan: "x" } })),
    ).toBe("row_invalid");
    expect(
      await code(
        store.list(tenant, { code: "CA-A01", sheet: "Calendar", cursor: "bm90LWEtY3Vyc29y" }),
      ),
    ).toBe("RangeError");
    // Tenant A sees none of tenant B's rows, and cannot read one.
    const a = await store.list(maker, {
      code: "CA-A01",
      sheet: "Calendar",
      where: { compliance: "Synthetic filing 100" },
    });
    expect(a.items).toEqual([]);
    expect(await code(store.get(maker, made[0]!.rowId))).toBe("NotFoundError");
    expect(await code(store.get(other, made[0]!.rowId))).toBeNull();
  });
});

describe("@infrabyx/registers: derived columns (PR-FBX-65, R1-D-439)", () => {
  const KYC = RegisterDefinition.parse({
    code: "KYC-A16",
    title: "Periodic Updation Tracker",
    version: "1.0.0",
    retention: { years: 8 },
    sheets: [
      {
        name: "Periodic Updation",
        columns: [
          {
            key: "customer",
            label: "Customer",
            type: "text",
            required: true,
            order: 1,
            dataClass: "INTERNAL",
          },
          {
            key: "risk",
            label: "Risk",
            type: "enum",
            enum: ["High", "Medium", "Low"],
            required: true,
            order: 2,
            dataClass: "INTERNAL",
          },
          {
            key: "last_updated",
            label: "Last updated",
            type: "date",
            required: false,
            order: 3,
            dataClass: "INTERNAL",
          },
          {
            key: "next_due",
            label: "Next due",
            type: "date",
            required: false,
            order: 4,
            dataClass: "INTERNAL",
            derived: {
              expr: 'IF({last_updated}="","",EDATE({last_updated},IF({risk}="High",24,IF({risk}="Medium",96,120))))',
            },
          },
          {
            key: "status",
            label: "Status",
            type: "text",
            required: false,
            order: 5,
            dataClass: "INTERNAL",
            derived: { expr: 'IF({next_due}="","",IF(TODAY()>{next_due},"Overdue","Not due"))' },
          },
        ],
      },
    ],
  });
  let at = new Date("2026-12-12T06:00:00Z");
  const kyc = () =>
    new RegisterStore({ kernel: db.kernel, audit: db.audit, now: () => at }).define(KYC);

  it("stores the computed columns, recomputes them on a correction and refuses a typed one", async () => {
    const s = kyc();
    const v1 = await s.create(maker, "KYC-A16", "Periodic Updation", {
      data: { customer: "Synthetic 1", risk: "High", last_updated: "2024-12-12" },
    });
    expect(v1.data).toMatchObject({ next_due: "2026-12-12", status: "Not due" });
    at = new Date("2026-12-13T06:00:00Z");
    const v2 = await s.correct(maker, v1.rowId, {
      data: { customer: "Synthetic 1", risk: "Medium", last_updated: "2024-12-12" },
    });
    expect(v2.data).toMatchObject({ next_due: "2032-12-12", status: "Not due" });
    const refused = await s
      .create(maker, "KYC-A16", "Periodic Updation", {
        data: { customer: "Synthetic 2", risk: "Low", status: "Not due" },
      })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(RegisterError);
    expect((refused as RegisterError).problems).toEqual([
      { reason: "derived_given", column: "status" },
    ]);
    expect(s.deriveOptions("KYC-A16", new Date("2026-12-12T19:00:00Z"))).toEqual({
      today: "2026-12-13",
    });
  });

  it("refuses a definition whose expression reads a column the sheet does not have", () => {
    const bad = structuredClone(KYC);
    bad.sheets[0]!.columns[3]!.derived = { expr: "EDATE({opened},6)" };
    expect(() => new RegisterStore({ kernel: db.kernel, audit: db.audit }).define(bad)).toThrow(
      RegisterError,
    );
  });
});

describe("@infrabyx/registers: constants of each tenant (PR-LDC-75)", () => {
  const LIMITS = RegisterDefinition.parse({
    code: "LIM-A01",
    version: "1.0.0",
    title: "Limits",
    retention: { years: 8 },
    sheets: [
      {
        name: "Exposures",
        columns: [
          { key: "name", label: "Name", type: "text", required: true },
          { key: "amount", label: "Amount", type: "number", required: false },
          {
            key: "flag",
            label: "Flag",
            type: "text",
            required: false,
            derived: { expr: 'IF({amount}>@limit,"Above","Within")' },
          },
          {
            key: "fee",
            label: "Fee",
            type: "number",
            required: false,
            derived: { expr: "{amount}*@rate" },
          },
        ].map((c, i) => ({ ...c, order: i + 1, dataClass: "INTERNAL" })),
      },
    ],
  });
  const at = new Date("2026-12-12T06:00:00Z");
  const seen: Array<{ tenant: string; code: string; at: Date }> = [];
  const make = () =>
    new RegisterStore({
      kernel: db.kernel,
      audit: db.audit,
      approvals,
      now: () => at,
      derive: {
        constants: () => ({ rate: 0.01, limit: 50, unused: "shared" }),
        tenantConstants: async (tx, code, when) => {
          const r = await tx.query<{ tenant_id: string; name: string; value: number }>(
            "select tenant_id, name, value from public.test_limit",
          );
          seen.push({ tenant: tx.ctx.tenantId, code, at: when });
          // Row-level security answers with this tenant's rows alone.
          expect(r.rows.every((x) => x.tenant_id === tx.ctx.tenantId)).toBe(true);
          return Object.fromEntries(r.rows.map((x) => [x.name, x.value]));
        },
      },
    }).define(LIMITS);
  const set = (tenant: string, value: number) =>
    db.admin.query(
      `insert into public.test_limit values ($1, 'limit', $2), ($1, 'own_unused', 1)
         on conflict (tenant_id, name) do update set value = excluded.value`,
      [tenant, value],
    );
  beforeAll(async () => {
    await db.admin.query(`create table public.test_limit
        (tenant_id text, name text, value int, primary key (tenant_id, name));
      alter table public.test_limit enable row level security;
      alter table public.test_limit force row level security;
      create policy t on public.test_limit using (tenant_id = current_setting('app.tenant_id', true));
      grant select on public.test_limit to app_rw`);
    await set("tnt_a", 100);
    await set("tnt_b", 1000);
  });
  const data = { name: "Synthetic", amount: 500 };

  it("computes each tenant's row with its own values and keeps those it used", async () => {
    const s = make();
    const a = await s.create(maker, "LIM-A01", "Exposures", { data });
    const b = await s.create(other, "LIM-A01", "Exposures", { data });
    expect(a.data).toMatchObject({ flag: "Above", fee: 5 });
    expect(b.data).toMatchObject({ flag: "Within", fee: 5 });
    expect([a.constants, b.constants]).toEqual([
      { limit: 100, rate: 0.01 },
      { limit: 1000, rate: 0.01 },
    ]);
    // The ledger's entry covers them.
    const after = {
      register_code: "LIM-A01",
      sheet: "Exposures",
      version: 1,
      state: a.state,
      data_sha256: a.dataSha256,
      constants_sha256: canonicalDigest(a.constants),
    };
    const ledger = await db.admin.query(
      "select after_digest from audit.ledger where resource_id = $1",
      [a.rowId],
    );
    expect(ledger.rows).toEqual([{ after_digest: canonicalDigest(after) }]);
    expect(seen.map((x) => x.tenant)).toEqual(["tnt_a", "tnt_b"]);
    expect(seen[0]).toMatchObject({ code: "LIM-A01", at });

    // The tenant raises its limit: the old version keeps the old one and can be computed again.
    await set("tnt_a", 900);
    const v2 = await s.correct(maker, a.rowId, { data });
    expect(v2).toMatchObject({ data: { flag: "Within" }, constants: { limit: 900 } });
    const old = (await s.versions(maker, a.rowId)).at(-1)!;
    expect(old.constants).toEqual({ limit: 100, rate: 0.01 });
    const again = deriveRow(LIMITS, "Exposures", old.data, {
      today: "2026-12-12",
      constants: old.constants!,
    });
    expect(again).toEqual(old.data);
    // An export computes with the tenant's values of now.
    expect(await s.deriveOptionsFor(other, "LIM-A01", at)).toMatchObject({
      today: "2026-12-12",
      constants: { limit: 1000, rate: 0.01 },
    });
    expect(() => s.deriveOptions("LIM-A01", at)).toThrow(/deriveOptionsFor/);
  });

  it("the kept values never change and are part of what a checker approves", async () => {
    const s = make();
    approvals.register(REGISTER_ROW_ACTION, s.approvalPolicy({ checkerRoles: ["ORG_CHECKER"] }));
    try {
      const p = await s.create(maker, "LIM-A01", "Exposures", {
        data,
        approval: { riskClass: "R2" },
      });
      const change = (value: string) =>
        db.admin.query("update registers.row_version set constants = $2 where row_id = $1", [
          p.rowId,
          value,
        ]);
      expect(await code(change('{"limit":1}'))).toBe("P0001");
      await db.admin.query("alter table registers.row_version disable trigger row_version_guard");
      try {
        await change('{"limit":1}');
      } finally {
        await db.admin.query("alter table registers.row_version enable trigger row_version_guard");
      }
      expect(await code(approvals.decide(checker, p.approvalId!, "approve"))).toBe("ConflictError");
    } finally {
      approvals.register(
        REGISTER_ROW_ACTION,
        store.approvalPolicy({ checkerRoles: ["ORG_CHECKER"] }),
      );
    }
  });

  it("a store with shared constants only writes and asks as before 0006", async () => {
    const shared = (limit: string | number) =>
      new RegisterStore({
        kernel: db.kernel,
        audit: db.audit,
        approvals,
        now: () => at,
        derive: { constants: () => ({ rate: 0.01, limit }) },
      }).define(LIMITS);
    const p = await shared(50).create(maker, "LIM-A01", "Exposures", {
      data,
      approval: { riskClass: "R2" },
    });
    expect(p.constants).toBeUndefined();
    // Without them the request names none either, so an older process can still approve it.
    const { rows } = await db.admin.query<{ constants: unknown }>(
      "select constants from registers.row_version where row_id = $1",
      [p.rowId],
    );
    expect(rows[0]).toEqual({ constants: null });
    // A tenant's value that is no value is refused with a reason, not by the database.
    const long = new RegisterStore({
      kernel: db.kernel,
      audit: db.audit,
      derive: { tenantConstants: async () => ({ rate: 1, limit: "9".repeat(5000) }) },
    }).define(LIMITS);
    await expect(long.create(maker, "LIM-A01", "Exposures", { data })).rejects.toThrow(RangeError);
  });

  it("writes no row when the tenant's values cannot be read, and names one that is missing", async () => {
    const failing = (read: () => Promise<undefined>) =>
      new RegisterStore({
        kernel: db.kernel,
        audit: db.audit,
        derive: { tenantConstants: read },
      }).define(LIMITS);
    const count = async () =>
      (await db.admin.query("select 1 from registers.row_version where register_code = 'LIM-A01'"))
        .rowCount;
    const before = await count();
    const down = failing(() => Promise.reject(new Error("settings are down")));
    await expect(down.create(maker, "LIM-A01", "Exposures", { data })).rejects.toThrow(
      "settings are down",
    );
    const none = await failing(() => Promise.resolve(undefined))
      .create(maker, "LIM-A01", "Exposures", { data })
      .catch((e: unknown) => e);
    expect((none as RegisterError).problems).toMatchObject([
      { reason: "derived_error", column: "flag" },
      { reason: "derived_error", column: "fee" },
    ]);
    expect(await count()).toBe(before);
  });
});

describe("@infrabyx/registers: the period lock and checker levels (PR-FBX-67, PR-UDF-097; R1-D-440)", () => {
  const LOG = RegisterDefinition.parse({
    code: "FR-A02",
    title: "Synthetic returns log",
    version: "1.0.0",
    retention: { years: 8 },
    sheets: [
      {
        name: "Log",
        periodColumn: "period",
        columns: [
          {
            key: "period",
            label: "Period",
            type: "date",
            required: true,
            order: 1,
            dataClass: "INTERNAL",
          },
          {
            key: "item",
            label: "Item",
            type: "text",
            required: true,
            order: 2,
            dataClass: "INTERNAL",
          },
        ],
      },
    ],
  });
  const owner = ctx("usr_owner", ["ORG_OWNER"]);
  let eng: ApprovalsEngine;
  let s: RegisterStore;
  beforeAll(() => {
    eng = new ApprovalsEngine({
      kernel: db.kernel,
      audit: db.audit,
      product: "LD",
      fieldCrypto: new FieldCrypto({ kms: fakeKms(), keyIdFor: localTenantKeyId }),
    });
    s = new RegisterStore({
      kernel: db.kernel,
      audit: db.audit,
      approvals: eng,
      ledger: new AuditService({ kernel: db.kernel, sink: db.audit, product: "LD" }),
    }).define(LOG);
    eng.register(
      REGISTER_ROW_ACTION,
      s.approvalPolicy({ checkerRoles: ["ORG_CHECKER", "ORG_OWNER"] }),
    );
    eng.register(REGISTER_PERIOD_ACTION, s.periodApprovalPolicy({ checkerRoles: ["ORG_CHECKER"] }));
  });

  it("refuses a periodColumn that is not a required, given date column", () => {
    const bad = structuredClone(LOG) as { sheets: Array<Record<string, unknown>> };
    bad.sheets[0]!["periodColumn"] = "item";
    expect(RegisterDefinition.safeParse(bad).success).toBe(false);
  });

  it("a close waits for its checker, only ever moves later, and the database holds it", async () => {
    const early = await s.create(maker, "FR-A02", "Log", {
      data: { period: "2026-09-30", item: "Synthetic Q2" },
    });
    expect(early.postClose).toBe(false);
    const req = await s.closePeriod(maker, "FR-A02", "Log", "2026-09-30");
    expect(req).toMatchObject({ state: "pending", closedUntil: "2026-09-30" });
    expect(await s.closedUntil(maker, "FR-A02", "Log")).toBeNull();
    expect(await code(eng.decide(maker, req.approvalId!, "approve"))).toBe("IPB-SEC-007");
    await eng.decide(checker, req.approvalId!, "approve");
    expect(await s.closedUntil(maker, "FR-A02", "Log")).toBe("2026-09-30");
    // Not later: refused before any request is made.
    expect(await code(s.closePeriod(maker, "FR-A02", "Log", "2026-06-30"))).toBe("not_later");
    expect(await code(s.closePeriod(maker, "FR-A02", "Log", "2026-02-30"))).toBe("row_invalid");
    // The database refuses a move back, a reopen and a truncate, even to a superuser; RLS keeps
    // the lock to its tenant.
    await expect(
      db.admin.query(
        "update registers.period_lock set closed_until = '2026-01-01' where tenant_id = 'tnt_a' and register_code = 'FR-A02'",
      ),
    ).rejects.toThrow(/closes only later/);
    await expect(
      db.admin.query(
        "delete from registers.period_lock where tenant_id = 'tnt_a' and register_code = 'FR-A02'",
      ),
    ).rejects.toThrow(/never reopened/);
    await expect(db.admin.query("truncate registers.period_lock")).rejects.toThrow(
      /never truncated/,
    );
    expect(await s.closedUntil(other, "FR-A02", "Log")).toBeNull();
    // A store without approvals closes at once (here for another tenant).
    const direct = new RegisterStore({ kernel: db.kernel, audit: db.audit }).define(LOG);
    expect(await direct.closePeriod(other, "FR-A02", "Log", "2026-03-31")).toMatchObject({
      state: "closed",
    });
    expect(await direct.closedUntil(other, "FR-A02", "Log")).toBe("2026-03-31");
  });

  it("a write into a closed period needs an R3 approval and is flagged post-close", async () => {
    // After the close above (2026-09-30).
    expect(
      await code(
        s.create(maker, "FR-A02", "Log", { data: { period: "2026-09-30", item: "Late" } }),
      ),
    ).toBe("approval_needed");
    expect(
      await code(
        s.create(maker, "FR-A02", "Log", {
          data: { period: "2026-08-31", item: "Late" },
          approval: { riskClass: "R2" },
        }),
      ),
    ).toBe("approval_needed");
    const late = await s.create(maker, "FR-A02", "Log", {
      data: { period: "2026-08-31", item: "Late" },
      approval: { riskClass: "R3" },
    });
    expect(late).toMatchObject({ state: "pending", postClose: true });
    await eng.decide(checker, late.approvalId!, "approve");
    expect(await s.get(maker, late.rowId)).toMatchObject({ state: "current", postClose: true });
    // An open period needs nothing; moving a row out of a closed period is still post-close.
    const open = await s.create(maker, "FR-A02", "Log", {
      data: { period: "2026-10-31", item: "On time" },
    });
    expect(open.postClose).toBe(false);
    expect(
      await code(s.correct(maker, late.rowId, { data: { period: "2026-10-31", item: "Moved" } })),
    ).toBe("approval_needed");
    // The ledger keeps the request and its approval (the entry's body carries `post_close`).
    const h = await s.history(maker, late.rowId);
    expect((h.ledger as Array<{ action: string }>).map((e) => e.action)).toEqual([
      "registers.row.request",
      "registers.row.create",
    ]);
    // The flag is as immutable as the rest of the version.
    await expect(
      db.admin.query("update registers.row_version set post_close = false where row_id = $1", [
        late.rowId,
      ]),
    ).rejects.toThrow(/immutable/);
    expect(new RegisterPeriodClosed("approval_needed", "2026-09-30").status).toBe(409);
  });

  it("a change's checker levels reach the engine, and a checker outside them is refused", async () => {
    const v1 = await s.create(maker, "FR-A02", "Log", {
      data: { period: "2026-11-30", item: "Levelled" },
    });
    const v2 = await s.correct(maker, v1.rowId, {
      data: { period: "2026-11-30", item: "Levelled, corrected" },
      approval: { riskClass: "R2", levels: [{ checkerRoles: ["ORG_OWNER"] }] },
    });
    expect(v2.state).toBe("pending");
    expect(await code(eng.decide(checker, v2.approvalId!, "approve"))).not.toBeNull();
    expect((await s.get(maker, v1.rowId)).version).toBe(1);
    await eng.decide(owner, v2.approvalId!, "approve");
    expect(await s.get(maker, v1.rowId)).toMatchObject({ version: 2, state: "current" });
    // A level outside the action's checker roles is refused when asked.
    expect(
      await code(
        s.correct(maker, v1.rowId, {
          data: { period: "2026-11-30", item: "Again" },
          approval: { riskClass: "R2", levels: [{ checkerRoles: ["ORG_AUDITOR"] }] },
        }),
      ),
    ).not.toBeNull();
  });
});
