// The tenant's own approval rule that could not be read (Equator PR-EQ-054 (2); R1-D-627): the
// request and the decision are refused, on the real engine and the real settings service.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgSettingsStore, SettingsService } from "@infrabyx/config/settings";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import type { ApprovalsEngine } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { createWorkflow } from "../setup.js";
import type { WorkflowTimers } from "../timers.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let timers: WorkflowTimers;
/** The settings cannot be read: another connection than the request's failed. */
let down = false;
const maker = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_maker" } });
const checker = (role: string) =>
  withTenant("tnt_a", [role], { principal: { id: `usr_${role.toLowerCase()}` } });
const make = () =>
  db.kernel.mutate(maker, (tx) =>
    approvals.request(tx, { action: "ref.pay", riskClass: "R2", payload: {} }),
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_b', 'EQ', 'B') on conflict do nothing",
  );
  const settings = new SettingsService({
    kernel: db.kernel,
    audit: db.audit,
    store: new PgSettingsStore(),
    product: "EQ",
  });
  ({ approvals, timers } = createWorkflow({
    kernel: db.kernel,
    audit: db.audit,
    product: "EQ",
    settings: {
      get: async (ctx: KernelContext, key: string) => {
        if (down) throw new Error("connection terminated");
        return settings.get(ctx, key as never);
      },
      explain: async (ctx: KernelContext, key: string) => {
        if (down && ctx.tenantId === "tnt_a") throw new Error("connection terminated");
        return settings.explain(ctx, key);
      },
    },
  }));
  approvals.register("ref.pay", { checkerRoles: ["ORG_CHECKER", "ORG_OWNER"] });
  approvals.register("ref.two", { checkerRoles: ["ORG_CHECKER", "ORG_OWNER"] });
  approvals.register("ref.part", { checkerRoles: ["ORG_CHECKER", "ORG_OWNER", "ORG_ADMIN"] });
  approvals.register("ref.later", {
    checkerRoles: ["ORG_CHECKER"],
    delayMinutes: 60,
    execute: async () => {
      if (down) throw new Error("not now");
    },
  });
  // The organisation lets its owner alone decide.
  await db.admin.query(
    `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
     values ($1, 'mc.checker_roles.ref_pay', 'TENANT', 'tnt_a', 'tnt_a', '["ORG_OWNER"]', 'usr_x')`,
    [newId("set")],
  );
});
afterAll(async () => db?.end());

describe("a tenant's stricter rule that cannot be read (PR-EQ-054)", () => {
  it("is not dropped: nothing is decided or asked until it can be read", async () => {
    const { id } = await make();
    await expect(approvals.decide(checker("ORG_CHECKER"), id, "approve")).rejects.toMatchObject({
      code: "IPB-UX-011",
    });
    down = true;
    await expect(approvals.decide(checker("ORG_CHECKER"), id, "approve")).rejects.toThrow(
      "connection terminated",
    );
    await expect(make()).rejects.toThrow("connection terminated");
    down = false;
    expect((await approvals.get(maker, id)).state).toBe("pending");
    await approvals.decide(checker("ORG_OWNER"), id, "approve");
  });

  it("nor is a stored value that is not usable left out", async () => {
    await db.admin.query(
      `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
       values ($1, 'mc.checker_roles.ref_two', 'TENANT', 'tnt_a', 'tnt_a', '"ORG_OWNER"', 'usr_x')`,
      [newId("set")],
    );
    await expect(
      db.kernel.mutate(maker, (tx) =>
        approvals.request(tx, { action: "ref.two", riskClass: "R2", payload: {} }),
      ),
    ).rejects.toThrow(/not usable/);
  });

  it("nor is a list that is stricter in part, after the platform's list changed", async () => {
    const put = (tier: string, scope: string | null, v: string[]) =>
      db.admin.query(
        `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
         values ($1, 'mc.checker_roles.ref_part', $2, $3, $4, $5, 'usr_x')`,
        [newId("set"), tier, scope, scope, JSON.stringify(v)],
      );
    await put("TENANT", "tnt_a", ["ORG_OWNER", "ORG_ADMIN"]);
    const ask = () =>
      db.kernel.mutate(maker, (tx) =>
        approvals.request(tx, { action: "ref.part", riskClass: "R2", payload: {} }),
      );
    const { id } = await ask();
    await put("PLATFORM", null, ["ORG_CHECKER", "ORG_OWNER"]);
    await expect(approvals.decide(checker("ORG_CHECKER"), id, "approve")).rejects.toThrow(
      /not usable/,
    );
  });

  it("does not stop the timers: the failure is told to the administrator, and others run", async () => {
    const later = async (tenantId: string, minutes: number) => {
      const as = (role: string) =>
        withTenant(tenantId, [role], { principal: { id: `usr_${tenantId}_${role}` } });
      const { id } = await db.kernel.mutate(as("ORG_ADMIN"), (tx) =>
        approvals.request(tx, { action: "ref.later", riskClass: "R4", payload: {} }),
      );
      await approvals.decide(as("ORG_CHECKER"), id, "approve");
      await db.admin.query(
        "update tenancy.approval_request set delay_until = now() - interval '1 hour' where id = $1",
        [id],
      );
      await db.admin.query(
        `update workflow.timer set attempts = 4, fire_at = now() - make_interval(mins => $2)
          where kind = 'approval.execute' and state = 'scheduled'
            and ref = (select id from workflow.scheduled_action where approval_id = $1)`,
        [id, minutes],
      );
      return id;
    };
    const a = await later("tnt_a", 30);
    const b = await later("tnt_b", 10);
    down = true;
    try {
      await timers.tick();
    } finally {
      down = false;
    }
    const r = await db.admin.query(
      `select approval_id as id, state from workflow.scheduled_action where approval_id = any($1)
        order by tenant_id`,
      [[a, b]],
    );
    expect(r.rows).toEqual([
      { id: a, state: "failed" },
      { id: b, state: "failed" },
    ]);
    const told = await db.admin.query(
      `select assignee_id as who from workflow.inbox_item
        where record_ref = $1 and type = 'job_failed'`,
      [a],
    );
    expect(told.rows).toEqual([{ who: "ORG_ADMIN" }]);
  });
});
