// A delayed approval in its approver's name through the timers and the Work Inbox (Operations Hub
// PR-OH-24; R1-D-583), and the officers of an entity asked by name (PR-OH-22; R1-D-582).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { IpbError } from "@infrabyx/contracts/errors";
import { newId } from "@infrabyx/crypto";
import { ConflictError, type ApprovalsEngine, type DecisionCheck } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { createWorkflow } from "../setup.js";
import type { ApprovalWorkflow, InboxService, WorkflowTimers } from "../index.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let inbox: InboxService;
let timers: WorkflowTimers;
let workflow: ApprovalWorkflow;
let active = true;
let failWith: Error | null = null;
/** The product's own check (LDC-95), when a test sets one. */
let own: DecisionCheck | null = null;
const ran: string[] = [];
const asked: Array<[string, readonly string[], readonly string[] | undefined]> = [];

const MAKER = newId("usr");
const CHK = newId("usr");
const HEAD1 = newId("usr");
const HEAD2 = newId("usr");
const ctx = (id: string, roles: string[]): KernelContext =>
  withTenant("tnt_a", roles, { principal: { id } });
const maker = ctx(MAKER, ["ORG_ADMIN"]);
const chk = ctx(CHK, ["ORG_CHECKER"]);
const make = async (action: string, levels?: { checkerRoles: string[]; entityRef?: string }[]) =>
  (
    await db.kernel.mutate(maker, (tx) =>
      approvals.request(tx, {
        action,
        riskClass: "R2",
        payload: {},
        ...(levels ? { levels } : {}),
      }),
    )
  ).id;
const sca = async (approvalId: string) =>
  (
    await db.admin.query<{ id: string; state: string; last_error_code: string | null }>(
      "select id, state, last_error_code from workflow.scheduled_action where approval_id = $1",
      [approvalId],
    )
  ).rows[0]!;
/** Approved and past its delay, its timer due. */
const waiting = async (
  action = "ref.late",
  levels?: { checkerRoles: string[]; entityRef?: string }[],
) => {
  const id = await make(action, levels);
  await approvals.decide(chk, id, "approve");
  if (levels) await approvals.decide(ctx(HEAD1, ["ORG_VIEWER"]), id, "approve");
  await db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [id],
  );
  const s = await sca(id);
  await db.admin.query(
    "update workflow.scheduled_action set execute_at = now() - interval '1 minute' where id = $1",
    [s.id],
  );
  await dueNow(s.id);
  return { id, sca: s.id };
};
const dueNow = (ref: string) =>
  db.admin.query(
    "update workflow.timer set fire_at = now() - interval '1 minute' where ref = $1 and state = 'scheduled'",
    [ref],
  );
const items = async (id: string) =>
  (
    await db.admin.query<{ type: string; who: string }>(
      `select type, assignee_kind || ':' || assignee_id as who from workflow.inbox_item
        where record_ref = $1 and resolved_at is null order by type, assignee_id`,
      [id],
    )
  ).rows.map((r) => `${r.type}>${r.who}`);

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_platform', 'LD', 'P') on conflict do nothing",
  );
  for (const id of [MAKER, CHK, HEAD1, HEAD2]) {
    await db.admin.query("insert into tenancy.user (id, idp_subject) values ($1, $1)", [id]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id) values ('tnt_a', $1)",
      [id],
    );
  }
  for (const [id, entity] of [
    [HEAD1, "ent_1"],
    [HEAD2, "ent_2"],
  ])
    await db.admin.query(
      `insert into tenancy.function_assignment
         (id, tenant_id, user_id, function, request_id, maker_id, approved_by, reason, entity_ref)
       values ($1, 'tnt_a', $2, 'FN:HEAD', 'apr_x', 'usr_a', 'usr_b', 'test assignment', $3)`,
      [newId("fna"), id, entity],
    );
  ({ approvals, inbox, timers, workflow } = createWorkflow({
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    approverNow: async (_tx, id) => ({ active, roles: id === CHK ? ["ORG_CHECKER"] : [] }),
    decisionCheck: async (tx, r, ask) => own?.(tx, r, ask),
    notifier: {
      requested: async (_tx, r, roles, people) => void asked.push([r.id, roles, people]),
      reminder: async () => undefined,
      escalated: async () => undefined,
    },
  }));
  approvals.register("ref.late", {
    checkerRoles: ["ORG_CHECKER"],
    delayMinutes: 60,
    runDelayedAs: "approver",
    execute: async (tx) => {
      if (failWith) throw failWith;
      ran.push(tx.ctx.principal.id);
    },
  });
  approvals.register("ref.plain", {
    checkerRoles: ["ORG_CHECKER"],
    delayMinutes: 60,
    execute: async () => {
      if (failWith) throw failWith;
    },
  });
  approvals.register("ref.level", { checkerRoles: ["FN:HEAD"] });
  approvals.register("ref.late_levels", {
    checkerRoles: ["ORG_CHECKER"],
    delayMinutes: 60,
    runDelayedAs: "approver",
    execute: async () => {
      if (failWith) throw failWith;
    },
  });
});
beforeEach(() => {
  active = true;
  failWith = null;
  own = null;
  ran.length = 0;
  asked.length = 0;
});
afterAll(async () => db?.end());

describe("a delayed approval in its approver's name, by the timer (PR-OH-24)", () => {
  it("runs as the approver and settles the scheduled action", async () => {
    const w = await waiting();
    await timers.tick();
    expect(ran).toEqual([CHK]);
    expect((await sca(w.id)).state).toBe("executed");
    expect(await items(w.id)).toEqual([]);
  });

  it("a failed check ends the timer, asks the checkers once, and never runs by itself", async () => {
    const w = await waiting();
    active = false;
    await timers.tick();
    expect(await sca(w.id)).toMatchObject({
      state: "failed",
      last_error_code: "approver_inactive",
    });
    expect(await items(w.id)).toEqual(["job_failed>role:ORG_CHECKER"]);
    active = true;
    await db.admin.query(
      "update workflow.timer set state = 'scheduled', fire_at = now() - interval '1 minute' where ref = $1",
      [w.sca],
    );
    await timers.tick();
    expect(ran).toEqual([]);
    expect((await approvals.get(maker, w.id)).state).toBe("approved");
    // The maker may not run it; an eligible person may.
    await expect(
      workflow.executeScheduled(ctx(MAKER, ["ORG_CHECKER"]), w.sca),
    ).rejects.toMatchObject({ code: "IPB-SEC-007" });
    expect((await workflow.executeScheduled(chk, w.sca)).state).toBe("executed");
    expect(ran).toEqual([CHK]);
    expect((await sca(w.id)).state).toBe("executed");
    expect(await items(w.id)).toEqual([]);
  });

  it("one the timer gave up can still be run by a checker, or cancelled (R1-D-630)", async () => {
    const giveUp = async (...a: Parameters<typeof waiting>) => {
      const w = await waiting(...a);
      failWith = new Error("the list of checkers is unusable");
      for (let i = 0; i < 6; i++) {
        await timers.tick();
        await dueNow(w.sca);
      }
      failWith = null;
      expect((await sca(w.id)).state).toBe("failed");
      return w;
    };
    const run = await giveUp();
    await expect(
      workflow.executeScheduled(ctx(MAKER, ["ORG_CHECKER"]), run.sca),
    ).rejects.toMatchObject({ code: "IPB-SEC-007" });
    expect((await workflow.executeScheduled(chk, run.sca)).state).toBe("executed");
    expect((await sca(run.id)).state).toBe("executed");
    // Once only.
    await expect(workflow.executeScheduled(chk, run.sca)).rejects.toThrow(/is executed/);
    const drop = await giveUp();
    expect((await workflow.cancelScheduled(maker, drop.sca)).state).toBe("cancelled");
    expect((await sca(drop.id)).state).toBe("cancelled");
    // Those told are those who may run it: the officers of the last level's entity.
    const two = await giveUp("ref.late_levels", [
      { checkerRoles: ["ORG_CHECKER"] },
      { checkerRoles: ["FN:HEAD"], entityRef: "ent_1" },
    ]);
    expect((await items(two.id)).filter((i) => i.startsWith("job_failed"))).toEqual([
      `job_failed>user:${HEAD1}`,
    ]);
    // An action that never runs in its approver's name is not left to a person.
    const plain = await giveUp("ref.plain");
    await expect(workflow.executeScheduled(chk, plain.sca)).rejects.toThrow(/is failed/);
    await expect(workflow.cancelScheduled(maker, plain.sca)).rejects.toThrow(/is failed/);
  });

  it("the product's own check is asked again when it runs, by the timer and by a person (LDC-95)", async () => {
    const w = await waiting();
    own = async (_tx, r, ask) => (r.id === w.id && ask.decision === null ? "not now" : undefined);
    await timers.tick();
    expect(ran).toEqual([]);
    expect(await sca(w.id)).toMatchObject({ state: "failed", last_error_code: "approver_role" });
    await expect(workflow.executeScheduled(chk, w.sca)).rejects.toMatchObject({
      code: "IPB-UX-011",
      detail: "not now",
    });
    own = null;
    expect((await workflow.executeScheduled(chk, w.sca)).state).toBe("executed");
  });

  it("a stopped action can be cancelled", async () => {
    const w = await waiting();
    active = false;
    await timers.tick();
    expect((await workflow.cancelScheduled(maker, w.sca)).state).toBe("cancelled");
    expect((await sca(w.id)).state).toBe("cancelled");
    expect(await items(w.id)).toEqual([]);
  });

  it("a mandate approval waits for its adapter: the timer reports no failure", async () => {
    const id = (
      await db.kernel.mutate(maker, (tx) =>
        approvals.request(tx, {
          action: "payments.mandate.change",
          riskClass: "R4",
          payload: { operation: "x" },
        }),
      )
    ).id;
    await approvals.decide(chk, id, "approve");
    await approvals.decide(ctx(HEAD1, ["ORG_CHECKER"]), id, "approve").catch(() => undefined);
    const s = await sca(id);
    await dueNow(s.id);
    await timers.tick();
    expect((await sca(id)).state).toBe("scheduled");
    expect((await items(id)).filter((x) => x.startsWith("job_failed"))).toEqual([]);
  });

  for (const [action, error, last] of [
    ["ref.late", new ConflictError("the limit was already changed"), "ConflictError"],
    ["ref.plain", new ConflictError("the limit was already changed"), "ConflictError"],
    ["ref.plain", new IpbError("IPB-UX-012"), "IPB-UX-012"],
  ] as const)
    it(`an executor's ${last} is a failure to retry and report, not "already done" (${action})`, async () => {
      const w = await waiting(action);
      failWith = error;
      for (let i = 0; i < 5; i++) {
        await dueNow(w.sca);
        await timers.tick();
      }
      expect(await sca(w.id)).toMatchObject({ state: "failed", last_error_code: last });
      expect(await items(w.id)).toContain("job_failed>role:ORG_CHECKER");
    });
});

describe("a level that names an entity (PR-OH-22)", () => {
  it("asks that entity's officers by name, level by level, or ORG_ADMIN when nobody holds it", async () => {
    const id = await make("ref.level", [
      { checkerRoles: ["FN:HEAD"], entityRef: "ent_1" },
      { checkerRoles: ["FN:HEAD"], entityRef: "ent_3" },
    ]);
    expect(await items(id)).toEqual([`approval>user:${HEAD1}`]);
    const seen = async (who: string) =>
      (await inbox.list(ctx(who, ["ORG_MEMBER", "FN:HEAD"]))).map((x) => x.recordRef);
    expect(await seen(HEAD1)).toContain(id);
    expect(await seen(HEAD2)).not.toContain(id);
    // A reminder names the same people, and ends with their level.
    await approvals.remind(maker, id);
    expect(await items(id)).toEqual([`approval>user:${HEAD1}`, `due>user:${HEAD1}`]);
    await approvals.decide(ctx(HEAD1, ["ORG_MEMBER"]), id, "approve");
    expect(await items(id)).toEqual(["approval>role:ORG_ADMIN"]);
    expect(asked).toEqual([
      [id, ["FN:HEAD"], [HEAD1]],
      [id, ["ORG_ADMIN"], undefined],
    ]);
  });
});
