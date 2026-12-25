// A delayed action of the platform's own tenant, carried out by the timer (Equator PR-EQ-056;
// R1-D-628): in platform scope where every approval was given in it, for that one run only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PgSettingsStore,
  SETTING_CHANGE_ACTION,
  SettingsRegistry,
  SettingsService,
  defaultRegistry,
  type SettingChangePayload,
  type SettingDef,
} from "@infrabyx/config/settings";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { ApprovalsEngine } from "@infrabyx/tenancy";
import { platformContext, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { createWorkflow } from "../setup.js";
import { timerContext, type WorkflowTimers } from "../timers.js";

const P = "tnt_platform";
const def: SettingDef = {
  key: "ref.platform.limit",
  tier: "PLATFORM",
  type: "int",
  default: 1,
  locked: false,
  userOverride: false,
  change: ["PLT_SUPER_ADMIN"],
  mc: "R4",
  source: "PR-EQ-056 fixture",
};
const staff = platformContext(["PLT_SUPER_ADMIN"], P, "usr_staff");
const officer = platformContext(["PLT_SECURITY_OFFICER"], P, "usr_officer");
const legal = platformContext(["PLT_SECURITY_OFFICER"], P, "usr_legal");
/** Somebody of the platform's own tenant, acting as in any organisation. */
const inTenant = (id: string, role: string, tenantId = P) =>
  withTenant(tenantId, [role], { principal: { id } });

let db: TestDatabase;
let approvals: ApprovalsEngine;
let timers: WorkflowTimers;
let settings: SettingsService;
let last: KernelContext | undefined;
let seen: string | undefined;
const ran: { by: string; scope: string | undefined }[] = [];

const make = async (ctx: KernelContext, action: string) =>
  (
    await db.kernel.mutate(ctx, (tx) =>
      approvals.request(tx, { action, riskClass: "R4", payload: { n: 1 } }),
    )
  ).id;
const tick = async (id: string) => {
  await db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [id],
  );
  await db.admin.query(
    `update workflow.timer set fire_at = now() - interval '1 minute' where state = 'scheduled'
        and ref = (select id from workflow.scheduled_action where approval_id = $1)`,
    [id],
  );
  await timers.tick();
};
const stateOf = async (ctx: KernelContext, id: string) => (await approvals.get(ctx, id)).state;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_platform', 'EQ', 'P') on conflict do nothing",
  );
  ({ approvals, timers } = createWorkflow({
    kernel: db.kernel,
    audit: db.audit,
    product: "EQ",
    approverNow: async () => ({ active: true, roles: ["PLT_SECURITY_OFFICER"] }),
  }));
  const note = async (tx: { ctx: KernelContext }) => {
    last = tx.ctx;
    // What an executor or an observer reads with the context it is given.
    if (tx.ctx.scope === "platform") seen = await db.kernel.read(tx.ctx, async (r) => r.ctx.scope);
    ran.push({ by: tx.ctx.principal.id, scope: tx.ctx.scope });
  };
  const roles = {
    checkerRoles: ["ORG_CHECKER"],
    platformCheckerRoles: ["PLT_SECURITY_OFFICER"],
    delayMinutes: 60,
  };
  approvals.register("ref.late", { ...roles, execute: note });
  approvals.register("ref.fails", {
    ...roles,
    execute: () => Promise.reject(new Error("no")),
  });
  approvals.register("ref.own", { ...roles, runDelayedAs: "approver", execute: note });
  settings = new SettingsService({
    kernel: db.kernel,
    audit: db.audit,
    product: "EQ",
    store: new PgSettingsStore(),
    registry: new SettingsRegistry([...defaultRegistry.all(), def]),
    approvals,
  });
  approvals.register(SETTING_CHANGE_ACTION, {
    ...roles,
    execute: async (tx, payload, request) => {
      await settings.applyApproved(tx, payload as unknown as SettingChangePayload, request.id);
    },
  });
});
beforeEach(() => void (ran.length = 0));
afterAll(async () => db?.end());

describe("the timer and the platform's own tenant (PR-EQ-056)", () => {
  it("carries out an approved setting of the tier PLATFORM", async () => {
    const r = await settings.set(
      staff,
      def.key as never,
      { tier: "PLATFORM", scopeId: null },
      7 as never,
      {},
    );
    if (r.status !== "pending") throw new Error(`expected a request, got ${r.status}`);
    await approvals.decide(officer, r.requestId, "approve");
    await tick(r.requestId);
    expect(await stateOf(staff, r.requestId)).toBe("executed");
    expect(await settings.get(staff, def.key as never)).toBe(7);
  });

  it("has platform scope for that run only, and says so in the ledger", async () => {
    const id = await make(staff, "ref.late");
    await approvals.decide(officer, id, "approve");
    await tick(id);
    expect(ran).toEqual([{ by: "svc_workflow_timers", scope: "platform" }]);
    expect(seen).toBe("platform");
    // Neither a context that looks the same nor the run's own, once it is over, is let in.
    const alike: KernelContext = { ...timerContext(P), scope: "platform" };
    expect(last?.scope).toBe("platform");
    for (const c of [alike, last!])
      await expect(db.kernel.read(c, async () => 1)).rejects.toMatchObject({ code: "IPB-SEC-005" });
    const r = await db.admin.query<{ scope: string }>(
      "select scope from tenancy.approval_decision where request_id = $1",
      [id],
    );
    expect(r.rows).toEqual([{ scope: "platform" }]);
  });

  it("gives it neither to an approval inside the tenant nor to another tenant's action", async () => {
    const own = await make(inTenant("usr_m", "ORG_ADMIN"), "ref.late");
    await approvals.decide(inTenant("usr_c", "ORG_CHECKER"), own, "approve");
    await tick(own);
    const other = await make(inTenant("usr_m", "ORG_ADMIN", "tnt_a"), "ref.late");
    await approvals.decide(inTenant("usr_c", "ORG_CHECKER", "tnt_a"), other, "approve");
    await tick(other);
    expect(ran).toEqual([
      { by: "svc_workflow_timers", scope: undefined },
      { by: "svc_workflow_timers", scope: undefined },
    ]);
  });

  it("needs every approval in platform scope, not only the last", async () => {
    const two = async (first: KernelContext) => {
      const id = await make(staff, "ref.late");
      const guard = (what: string) =>
        db.admin.query(
          `alter table tenancy.approval_request ${what} trigger approval_request_content_guard`,
        );
      await guard("disable");
      await db.admin.query(
        "update tenancy.approval_request set required_checkers = 2 where id = $1",
        [id],
      );
      await guard("enable");
      expect((await approvals.get(staff, id)).requiredCheckers).toBe(2);
      await approvals.decide(first, id, "approve");
      await approvals.decide(officer, id, "approve");
      await tick(id);
    };
    await two(inTenant("usr_c", "ORG_CHECKER"));
    await two(legal);
    expect(ran.map((r) => r.scope)).toEqual([undefined, "platform"]);
  });

  it("does not run what is not approved, and is not for anybody else to call", async () => {
    const id = await make(staff, "ref.late");
    const trigger = { kind: "timer", ref: "sca_x" } as const;
    await expect(approvals.executeDue(timerContext(P), id, trigger)).rejects.toThrow(/pending/);
    await approvals.decide(officer, id, "approve");
    await expect(approvals.executeDue(timerContext(P), id, trigger)).rejects.toMatchObject({
      code: "IPB-SEC-008",
    });
    for (const who of [
      officer,
      { tenantId: P, principal: { id: "svc_x", type: "service", roles: ["SVC_OTHER"] } } as const,
    ])
      await expect(approvals.executeDue(who, id, trigger)).rejects.toMatchObject({
        code: "IPB-SEC-005",
      });
    expect(ran).toEqual([]);
  });

  it("runs a request of the platform's as the timer, also where a tenant's runs as its approver", async () => {
    const id = await make(staff, "ref.own");
    await approvals.decide(officer, id, "approve");
    await tick(id);
    expect(ran).toEqual([{ by: "svc_workflow_timers", scope: "platform" }]);
  });

  it("tells the platform's own checkers when it gives up", async () => {
    const id = await make(staff, "ref.fails");
    await approvals.decide(officer, id, "approve");
    await db.admin.query(
      `update workflow.timer set attempts = 4 where kind = 'approval.execute'
          and ref = (select id from workflow.scheduled_action where approval_id = $1)`,
      [id],
    );
    await tick(id);
    const told = await db.admin.query(
      `select assignee_id as who from workflow.inbox_item
        where record_ref = $1 and type = 'job_failed'`,
      [id],
    );
    expect(told.rows).toEqual([{ who: "PLT_SECURITY_OFFICER" }]);
  });
});
