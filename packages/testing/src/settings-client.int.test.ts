// A setting with its own value for one client (common part C6; config/0017; R1-D-727), with the real
// approvals engine and the database guard: two people, a range, a first day, and the value that a case
// began with.
import {
  PgSettingsStore,
  SETTING_CHANGE_ACTION,
  SettingsRegistry,
  SettingsService,
  defaultRegistry,
  startOfDay,
  syncSettingGuard,
  type SettingChangePayload,
  type SettingDef,
} from "@infrabyx/config/settings";
import type { Tx } from "@infrabyx/contracts/kernel";
import { ApprovalsEngine, PgOutbox } from "@infrabyx/tenancy";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const KEY = "eqr.test.answer_days";
const def: SettingDef = {
  key: KEY,
  tier: "ENTITY",
  type: "int",
  default: 30,
  min: 7,
  max: 60,
  locked: false,
  userOverride: false,
  clientOverride: true,
  change: ["ORG_ADMIN"],
  mc: "R2",
  source: "test fixture",
};
const registry = new SettingsRegistry([...defaultRegistry.all(), def]);
const DAY = 86_400_000;
const at = (id: string, role: string, tenant = "tnt_a") =>
  withTenant(tenant, [role], { principal: { id }, entityId: `ent_${tenant}` });
const maker = at("usr_maker", "ORG_ADMIN");
const checker = at("usr_checker", "ORG_CHECKER");
const other = at("usr_other", "ORG_ADMIN", "tnt_b");
const job = withTenant("tnt_a", [], { principal: { id: "svc_sweep", type: "service" } });
const C1 = { tier: "CLIENT", scopeId: "cli_one" } as const;
const one = { clientId: "cli_one" };

let db: TestDatabase;
let engine: ApprovalsEngine;
let svc: SettingsService;
let ahead = 0;
const day = (n: number) =>
  new Date(Date.now() + ahead + 330 * 60_000 + n * DAY).toISOString().slice(0, 10);
const code = (p: Promise<unknown>) =>
  p.then(
    () => "went through",
    (e: { code?: string; message: string }) => e.code ?? e.message,
  );
const value = async (scope = {}, ctx = maker) => (await svc.explain(ctx, KEY, scope)).value;

/** The maker asks for a value from a day on; the checker agrees. */
async function agree(
  target: { tier: "CLIENT" | "ENTITY"; scopeId: string },
  v: number,
  from?: string,
) {
  const draft = await svc.propose(maker, KEY, target, v, {
    ...(from ? { effectiveFrom: startOfDay(from) } : {}),
    reason: "Agreed with the client",
  });
  const r = await svc.submit(maker, draft.id);
  if (r.status !== "pending") throw new Error(r.status);
  await engine.decide(checker, r.requestId, "approve");
}

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_b', 'EQ', 'B')",
  );
  engine = new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    outbox: new PgOutbox(),
    product: "EQ",
  });
  svc = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    approvals: engine,
    product: "EQ",
    registry,
    now: () => new Date(Date.now() + ahead),
  });
  engine.register(SETTING_CHANGE_ACTION, {
    checkerRoles: ["ORG_CHECKER"],
    execute: async (tx, payload, request) => {
      await svc.applyApproved(tx, payload as unknown as SettingChangePayload, request.id);
    },
  });
  await syncSettingGuard(db.admin, registry);
});
afterEach(() => {
  ahead = 0;
});
afterAll(() => db?.end());

describe("@IPB-07-AT-38 a value for one client (common part C6)", () => {
  it("holds for that client alone, before the company's and the default, once two people agree", async () => {
    await agree({ tier: "ENTITY", scopeId: "ent_tnt_a" }, 45);
    const r = await svc.set(maker, KEY, C1, 20);
    if (r.status !== "pending") throw new Error(r.status);
    expect(await value(one)).toBe(45);
    expect(await code(engine.decide(maker, r.requestId, "approve"))).toMatch(/^IPB-/);
    await engine.decide(checker, r.requestId, "approve");
    expect(await svc.explain(maker, KEY, one)).toMatchObject({
      value: 20,
      from: "CLIENT",
      fromScopeId: "cli_one",
    });
    expect(await value({ clientId: "cli_two" })).toBe(45);
    // A read that names no client gets the company's.
    expect(await value()).toBe(45);
    // Another tenant with a client of the same id sees nothing.
    expect(await value(one, other)).toBe(30);
  });

  it("nobody passes the range, one person alone does not set it, and an address is no id", async () => {
    for (const v of [6, 61]) expect(await code(svc.set(maker, KEY, C1, v))).toBe("IPB-UX-008");
    expect(await code(svc.set(checker, KEY, C1, 20))).toBe("IPB-UX-011");
    expect(await code(svc.set(maker, KEY, { tier: "CLIENT", scopeId: "a@example.test" }, 20))).toBe(
      "IPB-UX-011",
    );
    await expect(svc.explain(maker, KEY, { clientId: "a@example.test" })).rejects.toThrow(
      RangeError,
    );
    const raw = db.kernel.mutate(
      maker,
      async (tx: Tx) => {
        await tx.query(
          `update config.setting_value set value = '9' where key = $1 and tier = 'CLIENT'`,
          [KEY],
        );
        tx.markAudited();
      },
      { action: "test.raw" },
    );
    await expect(raw).rejects.toThrow(/under maker-checker/);
    await expect(
      db.admin.query(
        `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
         values ('set_01JD0000000000000000000001', $1, 'CLIENT', 'x', null, '9'::jsonb, 'usr_x')`,
        [KEY],
      ),
    ).rejects.toThrow(/setting_value_scope|maker-checker/);
  });

  it("begins on its day, reaches nothing back, and a case keeps what it began with", async () => {
    const began = new Date(Date.now() + ahead);
    const from = day(10);
    expect(
      await code(svc.propose(maker, KEY, C1, 25, { effectiveFrom: startOfDay(day(-1)) })),
    ).toBe("IPB-UX-013");
    await expect(
      svc.propose(maker, KEY, C1, 25, { effectiveFrom: startOfDay(day(400)) }),
    ).rejects.toThrow(/at most 366 days/);
    await agree(C1, 25, from);
    expect(await value(one)).toBe(20);
    // The eve is still the old value; the day is the new one, before any job has run.
    ahead = startOfDay(from).getTime() - 1000 - Date.now();
    expect(await value(one)).toBe(20);
    ahead += 60_000;
    expect(await value(one)).toBe(25);
    // The database looks at its own clock: a job whose clock runs ahead moves nothing.
    await expect(svc.activateDue(job)).rejects.toThrow(/under maker-checker/);
    const old = await svc.valueAt(maker, KEY, one, began);
    expect(old).toMatchObject({ value: 20, from: "CLIENT" });
    expect(old.versionId).toMatch(/^stv_/);
    const h = await svc.history(maker, KEY, C1);
    expect(h.items.map((c) => c.new)).toEqual([20]);
  });

  it("an approval after the day is refused, so that nothing begins in the past", async () => {
    const draft = await svc.propose(maker, KEY, { tier: "CLIENT", scopeId: "cli_late" }, 12, {
      effectiveFrom: startOfDay(day(2)),
    });
    const r = await svc.submit(maker, draft.id);
    if (r.status !== "pending") throw new Error(r.status);
    ahead = 3 * DAY;
    expect(await code(engine.decide(checker, r.requestId, "approve"))).toBe("IPB-UX-013");
    expect(await value({ clientId: "cli_late" })).toBe(45);
  });
});
