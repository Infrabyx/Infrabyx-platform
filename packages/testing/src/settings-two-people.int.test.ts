// @IPB-07-AT (settings) a tenant marks a setting "needs two people" (config/0018; LawDocs PR-LD-67,
// R1-D-741), with the real approvals engine: one person sets the mark and two take it off, every
// change of the setting then waits for a checker, and the database holds it without the service.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PgSettingsStore,
  SETTING_CHANGE_ACTION,
  SETTING_WITHDRAW_ACTION,
  SettingsRegistry,
  SettingsService,
  defaultRegistry,
  settingGuardStatus,
  syncSettingGuard,
  twoPeopleKey,
  type SettingChangePayload,
  type SettingDef,
  type SettingWithdrawPayload,
} from "@infrabyx/config/settings";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "@infrabyx/tenancy";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const OWN = "ld.setting.change";
const years: SettingDef = {
  key: "ld.keep.years",
  tier: "TENANT",
  type: "int",
  default: 8,
  min: 7,
  max: 15,
  locked: false,
  userOverride: false,
  change: ["ORG_ADMIN", "ORG_OWNER"],
  mc: false,
  approvalActions: [OWN],
  source: "PR-LD-67 fixture",
};
const kind: SettingDef = {
  ...years,
  key: "ld.keep.years.{kind}",
  pattern: "^ld\\.keep\\.years\\.([a-z0-9_-]+)$",
};
const other: SettingDef = { ...years, key: "ld.keep.years_other" };
const theme: SettingDef = {
  ...years,
  key: "ld.theme",
  userOverride: true,
  changeAt: { USER: ["self"] },
};
const machine: SettingDef = { ...years, key: "ld.keep.years.run", change: ["system"] };
const registry = new SettingsRegistry([
  ...defaultRegistry.all(),
  years,
  other,
  theme,
  machine,
  kind,
]);

let db: TestDatabase;
let engine: ApprovalsEngine;
let settings: SettingsService;
let n = 0;
let now: Date | null;
let tnt: string;
const as = (id: string, ...roles: string[]): KernelContext =>
  withTenant(tnt, roles, { principal: { id } });
const one = () => as("usr_one", "ORG_ADMIN");
const two = () => as("usr_two", "ORG_CHECKER");
const at = () => ({ tier: "TENANT", scopeId: tnt }) as const;
const set = (key: string, value: unknown, by = one()) => settings.set(by, key, at(), value);
const mark = (key: string) => set(twoPeopleKey(key), true);
const value = (key: string, scope = {}) =>
  settings.get(one(), key as "org.calendar.entity", scope) as Promise<unknown>;

beforeAll(async () => {
  db = await startPostgres();
  await syncSettingGuard(db.admin, registry);
  engine = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "LD" });
  settings = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    approvals: engine,
    product: "LD",
    registry,
    now: () => now ?? new Date(),
  });
  const run = (tx: Parameters<SettingsService["applyApproved"]>[0], p: unknown, id: string) =>
    settings.applyApproved(tx, p as SettingChangePayload, id);
  engine.register(SETTING_CHANGE_ACTION, { execute: (tx, p, r) => run(tx, p, r.id).then() });
  engine.register(SETTING_WITHDRAW_ACTION, {
    execute: (tx, p, r) =>
      settings.applyApprovedWithdrawal(tx, p as unknown as SettingWithdrawPayload, r.id),
  });
  engine.register(OWN, {
    execute: async (tx, p, r) => {
      const c = p as unknown as SettingChangePayload & { from?: string };
      await settings.scheduleApproved(
        tx,
        {
          key: c.key,
          tier: c.tier,
          scopeId: c.scopeId,
          value: c.value,
          reason: "The board agreed",
          ...(c.from ? { effectiveFrom: c.from } : {}),
        },
        r.id,
      );
    },
  });
});
afterAll(async () => db?.end());
beforeEach(async () => {
  now = null;
  tnt = `tnt_two${++n}`;
  await db.admin.query("insert into tenancy.tenant (id, product, name) values ($1, 'LD', $1)", [
    tnt,
  ]);
});

describe('a setting that "needs two people" in one tenant (PR-LD-67)', () => {
  it("one person sets the mark; then a change waits for a second one", async () => {
    expect(await set("ld.keep.years", 9)).toMatchObject({ status: "applied" });
    expect(await mark("ld.keep.years")).toMatchObject({ status: "applied" });
    const asked = await set("ld.keep.years", 10);
    if (asked.status !== "pending") throw new Error("applied alone");
    expect(await value("ld.keep.years")).toBe(9);
    expect((await engine.get(one(), asked.requestId)).riskClass).toBe("R2");
    await expect(engine.decide(one(), asked.requestId, "approve")).rejects.toMatchObject({
      code: "IPB-SEC-007",
    });
    await engine.decide(two(), asked.requestId, "approve");
    expect(await value("ld.keep.years")).toBe(10);
    // The setting's page says who may check it.
    const again = await set("ld.keep.years", null);
    expect(again.status).toBe("pending");
    expect((await settings.attention(one())).pending).toMatchObject([
      { count: 1, checkers: [{ riskClass: "R2", checkerRole: null }] },
    ]);
  });

  it("two people take the mark off, and removing it is the same as saying no", async () => {
    await mark("ld.keep.years");
    for (const off of [false, null]) {
      const asked = await set(twoPeopleKey("ld.keep.years"), off);
      if (asked.status !== "pending") throw new Error("taken off alone");
      expect((await set("ld.keep.years", 11)).status).toBe("pending");
      await engine.decide(two(), asked.requestId, off === null ? "approve" : "reject");
    }
    expect((await set("ld.keep.years", 12)).status).toBe("applied");
    expect(await value("ld.keep.years")).toBe(12);
  });

  it("counts for the keys below it, and for nothing else", async () => {
    await mark("ld.keep.years");
    expect((await set("ld.keep.years.nda", 9)).status).toBe("pending");
    expect((await set("ld.keep.years_other", 9)).status).toBe("applied");
    await mark("ld.keep");
    expect((await set("ld.keep.years_other", 10)).status).toBe("pending");
    // What only the system changes is not a person's to agree on.
    const job = withTenant(tnt, ["SVC_JOB"], { principal: { id: "svc_job", type: "service" } });
    expect((await set("ld.keep.years.run", 9, job)).status).toBe("applied");
    // Another tenant is not touched.
    const mine = tnt;
    tnt = `${mine}b`;
    await db.admin.query("insert into tenancy.tenant (id, product, name) values ($1, 'LD', $1)", [
      tnt,
    ]);
    expect((await set("ld.keep.years", 9)).status).toBe("applied");
  });

  it("leaves a person's own choice to that person", async () => {
    await mark("ld.theme");
    expect((await set("ld.theme", 9)).status).toBe("pending");
    const own = await settings.set(one(), "ld.theme", { tier: "USER", scopeId: "usr_one" }, 10);
    expect(own.status).toBe("applied");
  });

  it("names a setting that people may change, and counts at once", async () => {
    for (const key of ["ld.nothing", "ld.keep.years.run", "org.settings", "ld.keep.year"])
      await expect(mark(key)).rejects.toMatchObject({ code: "IPB-UX-008" });
    await expect(mark("org.settings.two_people.ld.keep.years")).rejects.toMatchObject({
      code: "IPB-UX-008",
    });
    await expect(
      settings.propose(one(), twoPeopleKey("ld.keep.years"), at(), true, {
        effectiveFrom: new Date(Date.now() + 86_400_000),
      }),
    ).rejects.toThrow(/at once/);
  });

  it("a product's own approval writes the value with its reason and day", async () => {
    await mark("ld.keep.years");
    const from = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const ask = async (action: string, extra = {}) => {
      const payload = { key: "ld.keep.years", ...at(), value: 13, ...extra };
      const { id } = await db.kernel.mutate(one(), (tx) =>
        engine.request(tx, { action, riskClass: "R2", payload }),
      );
      await engine.decide(two(), id, "approve");
      return id;
    };
    const id = await ask(OWN, { from });
    const { items } = await settings.versions(one(), "ld.keep.years", at());
    expect(items[0]).toMatchObject({
      status: "SCHEDULED",
      effectiveFrom: from,
      reason: "The board agreed",
      approvalRequestId: id,
      value: 13,
    });
    // One person does not take back what two decided.
    expect(await settings.withdraw(one(), items[0]!.id, { reason: "No" })).toMatchObject({
      status: "pending",
    });
    now = new Date(Date.parse(from) + 1000);
    expect(await value("ld.keep.years")).toBe(13);
  });

  it("a change that one person planned before the mark does not begin after it", async () => {
    const from = new Date(Date.now() + 86_400_000);
    const v = await settings.propose(one(), "ld.keep.years", at(), 14, { effectiveFrom: from });
    expect((await settings.submit(one(), v.id)).status).toBe("scheduled");
    await mark("ld.keep.years");
    now = new Date(from.getTime() + 1000);
    expect(await value("ld.keep.years")).toBe(8);
    const job = withTenant(tnt, ["SVC_JOB"], { principal: { id: "svc_job", type: "service" } });
    expect((await settings.activateDue(job)).activated).toEqual([]);
  });

  it("the database holds it when the service is passed by", async () => {
    expect(await settingGuardStatus(db.admin, registry)).toMatchObject({ inSync: true });
    const write = (key: string, v: number) =>
      db.kernel.mutate(one(), async (tx) => {
        await tx.query(
          `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
           values ($4, $1, 'TENANT', $2, $2, to_jsonb($3::int), 'usr_one')
           on conflict (key, tier, scope_id) do update set value = excluded.value`,
          [key, tnt, v, newId("set")],
        );
        tx.markAudited();
      });
    await write("ld.keep.years", 9);
    await mark("ld.keep.years");
    await expect(write("ld.keep.years", 10)).rejects.toThrow(/under maker-checker/);
    await expect(write("ld.keep.years.nda", 10)).rejects.toThrow(/under maker-checker/);
    await write("ld.keep.years_other", 10);
    await write("ld.keep.years.run", 10);
    await expect(
      db.kernel.mutate(one(), async (tx) => {
        await tx.query("delete from config.setting_value where key like 'org.settings.two%'");
        tx.markAudited();
      }),
    ).rejects.toThrow(/under maker-checker/);
  });
});
