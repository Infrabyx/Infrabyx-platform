// Equator PR-EQ-043 (R1-D-591): a product's own check in the publishing transaction, the platform
// roles that check a publication, several versions waiting for their dates, and full answers from a
// simulation. PostgreSQL with every platform migration applied.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { ParameterScheduleBody, RuleSetBody } from "@infrabyx/contracts/ports";
import { ApprovalsEngine } from "@infrabyx/tenancy";
import { platformContext, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { RulesService, type PublishingVersion, type RulesServiceOptions } from "../service.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let svc: RulesService;
let check: NonNullable<RulesServiceOptions["publishCheck"]>;
const seen: PublishingVersion[] = [];

const maker = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_maker" } });
const checker = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_checker" } });
const staff = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "usr_staff");
const officer = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_officer");
const legal = platformContext(["PLT_LEGAL_REVIEWER"], "tnt_platform", "usr_legal");

const body = (limit: number): RuleSetBody => ({
  format: "ipb.decision_table.v1",
  hit_policy: "first",
  inputs: [{ name: "amount", type: "integer", dataClass: "INTERNAL" }],
  outputs: [{ name: "level", type: "integer", dataClass: "INTERNAL", statutory: false }],
  rows: [{ id: "small", when: `amount <= ${limit}`, then: { level: limit }, verify: false }],
});
const schedule = (value: number): ParameterScheduleBody => ({
  format: "ipb.parameter_schedule.v1",
  type: "integer",
  reason: "Test notification",
  entries: [
    {
      value,
      effectiveFrom: "2020-04-01",
      citation: {
        instrumentRef: "Test Act 2013",
        section: "r. 3",
        url: "https://example.org/notification",
      },
    },
  ],
});

const run = async (c: KernelContext, id: string) => {
  await approvals.decide(c, id, "approve");
  await db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [id],
  );
  await approvals.execute(c, id);
};
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code ?? String(e),
  );
const draft = async (ruleSetId: string, limit: number) =>
  (await svc.saveDraft(maker, ruleSetId, body(limit))).version;
const put = async (ruleSetId: string, limit: number, effectiveFrom?: Date) => {
  const version = await draft(ruleSetId, limit);
  const { approvalId } = await svc.publish(
    maker,
    ruleSetId,
    version,
    effectiveFrom ? { effectiveFrom } : {},
  );
  await run(checker, approvalId);
  return version;
};
const create = async (key: string) =>
  (await svc.createRuleSet(maker, { key, ownerModule: "cmp" })).ruleSetId;
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
const rows = async (ruleSetId: string) =>
  (
    await db.admin.query(
      `select version, state, effective_from, effective_to from rules.rule_set_version
        where rule_set_id = $1 order by version`,
      [ruleSetId],
    )
  ).rows;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_platform', 'EQ', 'Platform') on conflict do nothing",
  );
  approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "EQ" });
  svc = new RulesService({
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    product: "EQ",
    evalTimeoutMs: 2000,
    publishPlatformCheckerRoles: ["PLT_LEGAL_REVIEWER"],
    publishCheck: (tx, v) => check(tx, v),
  });
});
beforeEach(() => {
  seen.length = 0;
  check = async (_tx, v) => void seen.push(v);
});
afterAll(async () => db?.end());

describe("the product's own check", () => {
  it("reads and refuses in the publishing transaction; nothing is published", async () => {
    const id = await create("eq.check.rules");
    const v1 = await draft(id, 10);
    const { approvalId } = await svc.publish(maker, id, v1);
    check = async (tx, v) => {
      seen.push(v);
      const r = await tx.query<{ state: string }>(
        "select state from rules.rule_set_version where rule_set_id = $1",
        [id],
      );
      throw new Error(`no opinion on file while ${r.rows[0]!.state}`);
    };
    await expect(run(checker, approvalId)).rejects.toThrow("no opinion on file while pending");
    expect(seen).toMatchObject([
      { kind: "ruleset", ruleSetId: id, key: "eq.check.rules", version: v1, approvalId },
    ]);
    expect(seen[0]!.effectiveFrom).toBeInstanceOf(Date);
    expect(await rows(id)).toMatchObject([{ state: "pending_approval" }]);
    expect((await approvals.get(checker, approvalId)).state).toBe("approved");
    check = async () => {};
    await approvals.execute(checker, approvalId);
    expect(await rows(id)).toMatchObject([{ state: "published" }]);
  });
});

describe("a later date from the product's own check (PR-EQ-059)", () => {
  it("is the one published, for rules and for a schedule; an earlier one is refused", async () => {
    const id = await create("eq.later.rules");
    await put(id, 10);
    const day = inDays(2);
    check = async () => ({ effectiveFrom: day });
    const v2 = await put(id, 20);
    const r = await rows(id);
    expect(r[1]).toMatchObject({ version: v2, state: "published", effective_from: day });
    expect(r[0].effective_to).toEqual(day);
    const v3 = await draft(id, 30);
    const { approvalId } = await svc.publish(maker, id, v3, { effectiveFrom: inDays(9) });
    let first = true;
    const attempt = (aid: string) => {
      const go = first ? run(checker, aid) : approvals.execute(checker, aid);
      first = false;
      return go;
    };
    for (const bad of [inDays(8), new Date("x")]) {
      check = async () => ({ effectiveFrom: bad });
      expect(await code(attempt(approvalId))).toBe("IPB-RULE-003");
    }
    expect((await rows(id))[2]).toMatchObject({ state: "pending_approval" });
    const key = "stat.test.later";
    await svc.createSchedule(staff, { key });
    check = async () => ({ effectiveFrom: day });
    const { version } = await svc.saveScheduleDraft(staff, key, schedule(1));
    await run(legal, (await svc.publishSchedule(staff, key, version)).approvalId);
    const s = await db.admin.query(
      "select effective_from from rules.parameter_schedule_version where key = $1",
      [key],
    );
    expect(s.rows).toEqual([{ effective_from: day }]);
  });
});

describe("the platform roles that check a publication", () => {
  it("are the ones named, also for a schedule, which the product's check sees too", async () => {
    const key = "stat.test.levels";
    await svc.createSchedule(staff, { key });
    const { version } = await svc.saveScheduleDraft(staff, key, schedule(5));
    const { approvalId } = await svc.publishSchedule(staff, key, version);
    expect(await code(approvals.decide(officer, approvalId, "approve"))).toBe("IPB-UX-011");
    await run(legal, approvalId);
    expect(seen).toMatchObject([{ kind: "schedule", key, version, body: { type: "integer" } }]);
  });

  it("the tenant's own checkers stay as they are", async () => {
    const id = await create("eq.check.tenant");
    await put(id, 10);
    expect(await rows(id)).toMatchObject([{ state: "published" }]);
  });

  it("refuses a role that is not platform staff or never approves", () => {
    for (const role of ["ORG_ADMIN", "PLT_SUPPORT", "PLT_FINANCE", "PLT_AUDITOR_RO", "PLT_OTHER"])
      expect(
        () =>
          new RulesService({
            kernel: db.kernel,
            audit: db.audit,
            approvals: new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "EQ" }),
            product: "EQ",
            publishPlatformCheckerRoles: [role],
          }),
        role,
      ).toThrow(/not a platform role that may check/);
  });
});

describe("several versions waiting for their dates", () => {
  it("each takes over from the one before it, in the order of the dates", async () => {
    const id = await create("eq.wait.rules");
    await put(id, 10);
    const soon = new Date(Date.now() + 3_000);
    const later = inDays(30);
    await put(id, 20, soon);
    const v3 = await draft(id, 30);
    // Now, before or at the date of the one that waits: refused.
    for (const o of [
      {},
      { effectiveFrom: new Date(soon.getTime() - 500) },
      { effectiveFrom: soon },
    ])
      expect(await code(svc.publish(maker, id, v3, o))).toBe("IPB-RULE-003");
    const { approvalId } = await svc.publish(maker, id, v3, { effectiveFrom: later });
    expect((await approvals.get(checker, approvalId)).summary).toContain("replacing v2");
    await run(checker, approvalId);
    expect((await rows(id)).map((r) => [r.version, r.state])).toEqual([
      [1, "retired"],
      [2, "retired"],
      [3, "published"],
    ]);
    const windows = await rows(id);
    expect(windows[0].effective_to).toEqual(windows[1].effective_from);
    expect(windows[1].effective_to).toEqual(windows[2].effective_from);
    const one = async () => (await svc.listRuleSets(maker)).find((r) => r.ruleSetId === id);
    expect(await one()).toMatchObject({
      publishedVersion: 1,
      scheduledVersion: 2,
      scheduledFrom: soon.toISOString(),
      scheduled: [
        { version: 2, effectiveFrom: soon.toISOString() },
        { version: 3, effectiveFrom: later.toISOString() },
      ],
    });
    expect((await svc.evaluate(maker, { ruleSetId: id }, { amount: 5 })).outputs).toEqual({
      level: 10,
    });
    await new Promise((r) => setTimeout(r, Math.max(0, soon.getTime() - Date.now()) + 300));
    expect((await svc.evaluate(maker, { ruleSetId: id }, { amount: 5 })).outputs).toEqual({
      level: 20,
    });
    expect(await one()).toMatchObject({
      publishedVersion: 2,
      scheduledVersion: 3,
      scheduled: [{ version: 3 }],
    });
  }, 30_000);

  it("a parameter schedule's versions wait in the same way", async () => {
    const key = "stat.test.waiting";
    await svc.createSchedule(staff, { key });
    for (const [i, d] of [undefined, inDays(10), inDays(20)].entries()) {
      const { version } = await svc.saveScheduleDraft(staff, key, schedule(i));
      const { approvalId } = await svc.publishSchedule(
        staff,
        key,
        version,
        d ? { effectiveFrom: d } : {},
      );
      await run(legal, approvalId);
    }
    const s = (await svc.listSchedules(staff)).find((x) => x.key === key);
    expect(s).toMatchObject({ publishedVersion: 1, scheduledVersion: 2 });
    expect(s!.scheduled!.map((x) => x.version)).toEqual([2, 3]);
    const { version } = await svc.saveScheduleDraft(staff, key, schedule(9));
    expect(
      await code(svc.publishSchedule(staff, key, version, { effectiveFrom: inDays(15) })),
    ).toBe("IPB-RULE-003");
  });
});

describe("a draft's full answers", () => {
  it("come back in the inputs' order only when asked for, and are stored nowhere", async () => {
    const id = await create("eq.sim.rules");
    await put(id, 10);
    const v2 = await draft(id, 777_001);
    const ref = { ruleSetId: id, version: v2 };
    const inputs = [{ amount: 5 }, { amount: 999_999_999 }, { amount: "x" }];
    expect(await svc.simulate(maker, ref, inputs)).not.toHaveProperty("answers");
    const r = await svc.simulate(maker, ref, inputs, { answers: true });
    expect(r.answers).toMatchObject([
      { outcome: "MATCHED", outputs: { level: 777_001 }, ruleIds: ["small"] },
      { outcome: "NO_MATCH", outputs: {}, ruleIds: [] },
      { outcome: "UNDETERMINED", outputs: {} },
    ]);
    const kept = await db.admin.query(
      `select to_jsonb(s)::text || (select string_agg(to_jsonb(l)::text, '') from audit.ledger l
          where l.resource_id = s.id) as t from rules.simulation_run s where s.id = $1`,
      [r.runId],
    );
    expect(kept.rows[0].t).toContain("rules.simulation.run");
    expect(kept.rows[0].t).not.toMatch(/777001|999999999/);
  });
});

it("PR-EQ-056: a schedule of the platform's is published by the timer once its delay is over", async () => {
  const key = "stat.test.by_timer";
  await svc.createSchedule(staff, { key });
  const { version } = await svc.saveScheduleDraft(staff, key, schedule(9));
  const { approvalId } = await svc.publishSchedule(staff, key, version);
  const timer: KernelContext = {
    tenantId: "tnt_platform",
    principal: { id: "svc_workflow_timers", type: "service", roles: ["SVC_WORKFLOW"] },
  };
  const trigger = { kind: "timer", ref: "sca_x" } as const;
  await approvals.decide(legal, approvalId, "approve");
  expect(await code(approvals.executeDue(timer, approvalId, trigger))).toBe("IPB-SEC-008");
  await db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [approvalId],
  );
  // As the timer did until now, without the scope the approval was given in.
  expect(await code(approvals.execute(timer, approvalId))).not.toBeNull();
  await approvals.executeDue(timer, approvalId, trigger);
  expect((await svc.getSchedule(staff, key)).state).toBe("published");
});
