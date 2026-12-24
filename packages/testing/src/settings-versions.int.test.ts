// @IPB-07-AT (settings) effective-dated values on PostgreSQL (config/0007; Finbyx PR-FBX-15 part
// (2), R1-D-500, R1-D-503): the lifecycle with the ledger, the value in force at an instant from
// the versions or from the history before them, maker-checker carrying the date, the trigger's
// append-and-transition rule, RLS, the backfill job and the USER erasure.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApprovalGateway } from "@infrabyx/contracts/kernel";
import {
  PgSettingsStore,
  SettingsRegistry,
  SettingsService,
  defaultRegistry,
  type SettingDef,
} from "@infrabyx/config/settings";
import { newId } from "@infrabyx/crypto";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const IST = 330;
const ist = (local: string) => new Date(Date.parse(`${local}Z`) - IST * 60_000);
const businessCalendar = {
  isBusinessDay: (d: string) => {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    return wd !== 0 && wd !== 6;
  },
};
const fee: SettingDef = {
  key: "fbx.loan.processing_fee_bps",
  tier: "TENANT",
  type: "int",
  default: 100,
  min: 0,
  locked: false,
  userOverride: false,
  change: ["FBX_CREDIT_HEAD"],
  mc: false,
  effectiveMode: "next_business_date",
  source: "PR-FBX-15 fixture",
};
const rate: SettingDef = { ...fee, key: "fbx.loan.rate_bps", default: 1200, mc: "R4" };
/** Only the system changes it: a product's own approved action does, on a day (PR-FBX-103). */
const codes: SettingDef = {
  ...fee,
  key: "fbx.pay.return_codes",
  change: ["system"],
  effectiveMode: "immediate",
  minNoticeDays: 30,
};
const IDLE = "trust.auth.session_idle_minutes";
const T = { tier: "TENANT", scopeId: "tnt_a" } as const;
const TA = { tenantId: "tnt_a" };

let db: TestDatabase;
let svc: SettingsService;
let clock = ist("2026-12-18T10:00:00.000").getTime(); // a Friday
const requests: string[] = [];
const maker = withTenant("tnt_a", ["FBX_CREDIT_HEAD"], { principal: { id: "usr_maker" } });
const checker = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_checker" } });
const sweeper = withTenant("tnt_a", [], { principal: { id: "svc_sweep", type: "service" } });
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  );
const statuses = async (key: string) =>
  (
    await db.admin.query<{ status: string; value: unknown }>(
      "select status, value from config.setting_version where key = $1 order by seq",
      [key],
    )
  ).rows.map((r) => `${r.status}:${JSON.stringify(r.value)}`);

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx'), ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')",
  );
  // The engine's request, ledgered in the maker's transaction as the approvals engine does.
  const approvals: ApprovalGateway = {
    async request(tx, input) {
      const id = newId("apr");
      requests.push(id);
      await db.audit.record(tx, {
        action: "approvals.request.create",
        resourceType: "approval_request",
        resourceId: id,
        after: { action: input.action },
      });
      return { id };
    },
  };
  svc = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    product: "FBX",
    registry: new SettingsRegistry([...defaultRegistry.all(), fee, rate, codes]),
    businessCalendar,
    now: () => new Date(clock),
  });
});
afterAll(async () => db?.end());

describe("effective-dated settings on PostgreSQL (PR-FBX-15, R1-D-503)", () => {
  it("schedules, activates on the sweep and answers the value at any instant", async () => {
    const before = new Date(clock);
    const d = await svc.propose(maker, fee.key, T, 150, { reason: "Revised schedule of charges" });
    expect(d.status).toBe("DRAFT");
    const s = (await svc.submit(maker, d.id)) as { effectiveFrom: string };
    expect(s).toEqual({
      status: "scheduled",
      versionId: d.id,
      effectiveFrom: ist("2026-12-21T00:00:00.000").toISOString(),
    });
    expect((await svc.explain(maker, fee.key, TA)).value).toBe(100);

    clock = ist("2026-12-21T09:00:00.000").getTime();
    // Due but not yet swept: reads already give the new value.
    expect((await svc.explain(maker, fee.key, TA)).value).toBe(150);
    expect(await code(svc.activateDue(maker))).toBe("IPB-UX-011");
    expect((await svc.activateDue(sweeper)).activated).toEqual([d.id]);
    expect((await svc.activateDue(sweeper)).activated).toEqual([]);
    expect(await statuses(fee.key)).toEqual(["ACTIVE:150"]);

    const at = await svc.valueAt(maker, fee.key, TA, before);
    expect([at.value, at.versionId]).toEqual([100, null]);
    const now = await svc.valueAt(maker, fee.key, TA, new Date(clock));
    expect([now.value, now.versionId, now.effectiveFrom]).toEqual([150, d.id, s.effectiveFrom]);

    // A second change, chosen for a later business date, supersedes the first when swept.
    const d2 = await svc.propose(maker, fee.key, T, 175, {
      effectiveFrom: ist("2026-12-24T00:00:00.000").toISOString(),
      reason: "Second revision",
    });
    await svc.submit(maker, d2.id);
    clock = ist("2026-12-24T00:00:01.000").getTime();
    expect((await svc.activateDue(sweeper)).activated).toEqual([d2.id]);
    expect(await statuses(fee.key)).toEqual(["SUPERSEDED:150", "ACTIVE:175"]);
    expect((await svc.valueAt(maker, fee.key, TA, ist("2026-12-23T23:59:59.000"))).value).toBe(150);
    expect((await svc.history(maker, fee.key, T)).items.map((c) => c.new)).toEqual([175, 150]);

    const led = await db.admin.query<{ action: string }>(
      `select action from audit.ledger
        where resource_id like $1
           or resource_id in (select id from config.setting_version where key = $2)
        order by seq`,
      [`${fee.key}@%`, fee.key],
    );
    expect(led.rows.map((r) => r.action.replace("settings.setting.", ""))).toEqual([
      "propose",
      "submit",
      "schedule",
      "activate",
      "change",
      "propose",
      "submit",
      "schedule",
      "supersede",
      "activate",
      "change",
    ]);
  });

  it("PR-UDF-143 records a change a limit refused: setting, tier, who and which limit, no value", async () => {
    const admin = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_admin" } });
    const refused = async () =>
      (
        await db.admin.query<Record<string, unknown>>(
          `select actor_id, resource_id, business_ids from audit.ledger
            where action = 'settings.setting.refused' order by seq`,
        )
      ).rows.map((r) => [r.actor_id, r.resource_id, r.business_ids]);
    const row = async () =>
      (await db.admin.query("select 1 from config.setting_version where key = $1", [fee.key]))
        .rowCount;
    const before = await row();
    expect(await code(svc.set(admin, IDLE, T, 4_000))).toBe("IPB-UX-008");
    expect(await code(svc.propose(maker, fee.key, T, -7, { reason: "Too low" }))).toBe(
      "IPB-UX-008",
    );
    // Not a limit: a wrong type and a role that may not change the key leave no such entry.
    expect(await code(svc.propose(maker, fee.key, T, "x", { reason: "Text" }))).toBe("IPB-UX-008");
    expect(await code(svc.set(maker, IDLE, T, 4_000))).toBe("IPB-UX-011");
    expect(await refused()).toEqual([
      ["usr_admin", `${IDLE}@TENANT:tnt_a`, ["limit:ceiling"]],
      ["usr_maker", `${fee.key}@TENANT:tnt_a`, ["limit:floor"]],
    ]);
    expect(await row()).toBe(before);
    // A write in the caller's own transaction: recorded by the caller once that has rolled back.
    const e = await db.kernel
      .mutate(admin, (tx) => svc.setIn(tx, IDLE, T, 4_000))
      .then(
        () => null,
        (x: unknown) => x,
      );
    expect(await refused()).toHaveLength(2);
    expect(await svc.recordRefusal(admin, e)).toBe(true);
    expect(await svc.recordRefusal(admin, new Error("other"))).toBe(false);
    expect(await refused()).toHaveLength(3);
  });

  it("carries the date through maker-checker and refuses a forged or late approval", async () => {
    clock = ist("2026-12-24T11:00:00.000").getTime(); // Thursday
    const d = await svc.propose(maker, rate.key, T, 1250, { reason: "Benchmark rate revised" });
    const s = await svc.submit(maker, d.id);
    expect(s.status).toBe("pending");
    const requestId = (s as { requestId: string }).requestId;
    const row = await db.admin.query<{ status: string; mc_request_id: string }>(
      "select status, mc_request_id from config.setting_version where id = $1",
      [d.id],
    );
    expect(row.rows[0]).toEqual({ status: "PENDING_APPROVAL", mc_request_id: requestId });

    const payload = {
      key: rate.key,
      tier: "TENANT",
      scopeId: "tnt_a",
      value: 1250,
      versionId: d.id,
      effectiveFrom: null,
      reason: null,
    } as const;
    expect(
      await code(
        db.kernel.mutate(checker, (tx) =>
          svc.applyApproved(tx, { ...payload, value: 1300 }, requestId),
        ),
      ),
    ).toBe("IPB-UX-014");
    await db.kernel.mutate(checker, (tx) => svc.applyApproved(tx, payload, requestId));
    const v = (await svc.versions(maker, rate.key, T)).items[0]!;
    expect([v.status, v.effectiveFrom, v.approvalRequestId]).toEqual([
      "SCHEDULED",
      ist("2026-12-25T00:00:00.000").toISOString(),
      requestId,
    ]);

    // A rejected request closes its version.
    const r = await svc.propose(maker, rate.key, T, 1275, {
      effectiveFrom: ist("2027-01-04T00:00:00.000").toISOString(),
      reason: "Alternative proposal",
    });
    const rs = (await svc.submit(maker, r.id)) as { requestId: string };
    expect(await db.kernel.mutate(checker, (tx) => svc.rejectRequest(tx, rs.requestId))).toBe(1);
    expect(
      (await svc.versions(maker, rate.key, T, { status: ["REJECTED"] })).items.map((x) => x.id),
    ).toEqual([r.id]);
  });

  it("is append-and-transition only and RLS-scoped", async () => {
    const id = (await svc.versions(maker, fee.key, T)).items.find((x) => x.status === "ACTIVE")!.id;
    const bad = (sql: string) =>
      db.admin.query(sql, [id]).then(
        () => "ok",
        (e: { message: string }) => e.message,
      );
    expect(await bad("update config.setting_version set value = '1'::jsonb where id = $1")).toMatch(
      /append-and-transition/,
    );
    expect(await bad("update config.setting_version set status = 'DRAFT' where id = $1")).toMatch(
      /cannot move/,
    );
    expect(
      await bad("update config.setting_version set effective_from = now() where id = $1"),
    ).toMatch(/keeps its effective_from/);
    const closed = (await svc.versions(maker, fee.key, T, { status: ["SUPERSEDED"] })).items[0]!.id;
    expect(
      await db.admin
        .query("update config.setting_version set superseded_by = null where id = $1", [closed])
        .then(
          () => "ok",
          (e: { message: string }) => e.message,
        ),
    ).toMatch(/closed/);

    const b = withTenant("tnt_b", ["FBX_CREDIT_HEAD"], { principal: { id: "usr_b" } });
    expect(await code(svc.versions(b, fee.key, T))).toBe("IPB-UX-011");
    const seen = await db.kernel.read(
      b,
      async (tx) =>
        (await tx.query("select 1 from config.setting_version where tenant_id = 'tnt_a'")).rowCount,
    );
    expect(seen).toBe(0);
    // A row written as someone else, or into another tenant, is refused by the policy.
    const forged = await code(
      db.kernel.mutate(b, (tx) =>
        tx.query(
          `insert into config.setting_version (id, key, tier, scope_id, tenant_id, value, created_by)
           values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', '1'::jsonb, 'usr_b')`,
          [newId("stv"), fee.key],
        ),
      ),
    );
    expect(forged).toBe("42501"); // insufficient_privilege: the row-level security policy
  });

  it("answers past instants from the history before any version, and the backfill seeds them", async () => {
    const admin = withTenant("tnt_b", ["ORG_ADMIN"], { principal: { id: "usr_admin_b" } });
    const B = { tier: "TENANT", scopeId: "tnt_b" } as const;
    await svc.set(admin, IDLE, B, 20);
    const t1 = new Date();
    await new Promise((r) => setTimeout(r, 20));
    await svc.set(admin, IDLE, B, 15);
    // A scope written before config/0007: history and value, no versions.
    await db.admin.query(
      "delete from config.setting_version where key = $1 and tenant_id = 'tnt_b'",
      [IDLE],
    );
    const atT1 = await svc.valueAt(admin, IDLE, { tenantId: "tnt_b" }, t1);
    expect([atT1.value, atT1.versionId]).toEqual([20, null]);

    const job = withTenant("tnt_b", [], { principal: { id: "svc_backfill", type: "service" } });
    expect(await code(svc.backfillVersions(admin))).toBe("IPB-UX-011");
    const r = await svc.backfillVersions(job);
    expect(r).toMatchObject({ scopes: 1, versions: 2 });
    expect(await svc.backfillVersions(job)).toEqual({ scopes: 0, versions: 0 });
    const seeded = await db.admin.query<{ status: string; value: number; backfilled: boolean }>(
      "select status, value, backfilled from config.setting_version where key = $1 and tenant_id = 'tnt_b' order by seq",
      [IDLE],
    );
    expect(seeded.rows).toEqual([
      { status: "SUPERSEDED", value: 20, backfilled: true },
      { status: "ACTIVE", value: 15, backfilled: true },
    ]);
    const after = await svc.valueAt(admin, IDLE, { tenantId: "tnt_b" }, t1);
    expect([after.value, after.versionId?.slice(0, 4)]).toEqual([20, "stv_"]);
    expect(await svc.get(admin, IDLE, { tenantId: "tnt_b" }, { asOf: t1 })).toBe(20);
    expect(await svc.get(admin, IDLE, { tenantId: "tnt_b" })).toBe(15);
  });

  it("erases a person's USER versions with their values", async () => {
    const u = withTenant("tnt_a", ["MEMBER"], { principal: { id: "usr_erased" } });
    const U = { tier: "USER", scopeId: "usr_erased" } as const;
    await svc.set(u, "ux.density", U, "compact");
    await svc.set(u, "ux.density", U, "comfortable");
    const job = withTenant("tnt_a", [], { principal: { id: "svc_erase", type: "service" } });
    const r = await svc.eraseUser(job, "usr_erased", {
      requestRef: "dpr_7",
      reason: "DPDP erasure request",
    });
    expect(r).toMatchObject({ values: 1, changes: 2, versions: 2 });
    const left = await db.admin.query(
      "select 1 from config.setting_version where scope_id = 'usr_erased'",
    );
    expect(left.rowCount).toBe(0);
  });

  it("a product's own approval schedules a value, all or nothing with its transaction (PR-FBX-103)", async () => {
    const start = clock;
    const request = newId("apr");
    const day = new Date(start + 31 * 86_400_000);
    const run = (effectiveFrom: Date, then: () => void = () => undefined) =>
      db.kernel.mutate(checker, async (tx) => {
        const r = await svc.scheduleApproved(
          tx,
          { key: codes.key, ...T, value: 7, effectiveFrom, reason: "Borrowers told" },
          request,
        );
        then();
        return r;
      });
    expect(await code(run(new Date(start + 29 * 86_400_000)))).toBe("IPB-UX-013");
    const fail = () => {
      throw new Error("the product's own step failed");
    };
    expect(await code(run(day, fail))).toMatch(/own step failed/);
    expect(await statuses(codes.key)).toEqual([]);
    const r = await run(day);
    expect(r.status).toBe("scheduled");
    expect((await svc.explain(checker, codes.key, TA)).value).toBe(100);
    clock = day.getTime() + 1000;
    expect((await svc.activateDue(sweeper)).activated).toContain(
      "versionId" in r ? r.versionId : "",
    );
    expect(await statuses(codes.key)).toEqual(["ACTIVE:7"]);
    const kept = await db.admin.query<{ mc_request_id: string }>(
      "select mc_request_id from config.setting_change where key = $1",
      [codes.key],
    );
    expect(kept.rows).toEqual([{ mc_request_id: request }]);
    clock = start;
  });
});
