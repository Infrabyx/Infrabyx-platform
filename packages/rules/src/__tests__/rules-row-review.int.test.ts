// LawDocs PR-LD-58 (R1-D-710): a row that asks for a review answers only while a released one stands
// for exactly that row. PostgreSQL with every platform migration applied.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { RowReviewInput, RuleSetBody } from "@infrabyx/contracts/ports";
import { ApprovalsEngine } from "@infrabyx/tenancy";
import {
  agentContext,
  platformContext,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { rowFingerprint, RulesService } from "../index.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let svc: RulesService;
const maker = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_maker" } });
const checker = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_checker" } });
const other = withTenant("tnt_b", ["ORG_ADMIN"], { principal: { id: "usr_other" } });
const staff = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "usr_staff");
const officer = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_officer");

const body = (max = 10): RuleSetBody => ({
  format: "ipb.decision_table.v1",
  hit_policy: "first",
  inputs: [
    { name: "kind", type: "string", dataClass: "INTERNAL" },
    { name: "amount", type: "integer", dataClass: "INTERNAL" },
  ],
  outputs: [{ name: "effect", type: "string", dataClass: "INTERNAL", statutory: true }],
  rows: [
    { id: "paper", when: `kind == "will"`, then: { effect: "PAPER" }, verify: false },
    {
      id: "deed",
      when: `kind == "deed" && amount <= ${max}`,
      then: { effect: "ELECTRONIC" },
      citation: "Test Act 2013, s. 3",
      verify: false,
      review: true,
    },
    {
      id: "note",
      when: `kind == "note"`,
      then: { effect: "ELECTRONIC" },
      verify: false,
      review: true,
    },
  ],
});
const dayIn = (n: number) =>
  new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const said = (ruleSetId: string, version: number, rowId = "deed"): RowReviewInput => ({
  ruleSetId,
  version,
  rowId,
  reviewer: "Asha  Example",
  qualification: "Advocate",
  enrolment: "X/1/2001",
  reviewedOn: dayIn(-1),
  goodUntil: dayIn(30),
  keptAt: "file of opinions, no. 1",
});
const run = async (c: KernelContext, id: string, by = c) => {
  await approvals.decide(c, id, "approve");
  await db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [id],
  );
  await approvals.execute(by, id);
};
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code ?? String(e),
  );
const put = async (ruleSetId: string, b: RuleSetBody) => {
  const { version } = await svc.saveDraft(maker, ruleSetId, b);
  await run(checker, (await svc.publish(maker, ruleSetId, version)).approvalId);
  return version;
};
const create = async (key: string, purpose?: "projection") =>
  (await svc.createRuleSet(maker, { key, ownerModule: "sgn", ...(purpose && { purpose }) }))
    .ruleSetId;
const release = async (m: RowReviewInput) => {
  const r = await svc.enterRowReview(maker, m);
  await run(checker, r.approvalId);
  return r.id;
};
const ask = (ruleSetId: string, kind: string, amount = 1, c = maker) =>
  svc.evaluate(c, { ruleSetId }, { kind, amount });

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name)
     values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B'), ('tnt_platform', 'LD', 'Platform') on conflict do nothing`,
  );
  approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "LD" });
  svc = new RulesService({
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    product: "LD",
    evalTimeoutMs: 2000,
  });
});
afterAll(async () => db?.end());

describe("the review of one row (PR-LD-58)", () => {
  it("one row answers after its review, and the others are as they were", async () => {
    const id = await create("ld.sgn.one");
    const v = await put(id, body());
    expect(await ask(id, "will")).toMatchObject({ outcome: "MATCHED", ruleIds: ["paper"] });
    expect(await ask(id, "deed")).toMatchObject({
      outcome: "UNDETERMINED",
      reason: "row_not_reviewed",
      ruleIds: ["deed"],
      outputs: {},
    });
    const entered = await svc.enterRowReview(maker, said(id, v));
    // Entered is not released, and who entered it does not release it.
    expect((await ask(id, "deed")).reason).toBe("row_not_reviewed");
    expect(await code(approvals.decide(maker, entered.approvalId, "approve"))).toBeTruthy();
    // Whoever runs the approved request, the approval says who decided.
    await run(checker, entered.approvalId, maker);
    expect(await ask(id, "deed")).toMatchObject({
      outcome: "MATCHED",
      outputs: { effect: "ELECTRONIC" },
      rowReviews: [{ rowId: "deed", id: entered.id, goodUntil: dayIn(30) }],
    });
    expect((await ask(id, "note")).reason).toBe("row_not_reviewed");
    expect(await svc.rowReviews(maker, id)).toMatchObject({
      reviews: [{ id: entered.id, state: "released", same: true, reviewer: "Asha Example" }],
      missing: ["note"],
    });
  });

  it("a changed row loses its review, and an unchanged one keeps it in the next version", async () => {
    const id = await create("ld.sgn.changed");
    const v = await put(id, body(10));
    await release(said(id, v));
    await release(said(id, v, "note"));
    // The review can be made on the draft, before the changed row is in force.
    const draft = await svc.saveDraft(maker, id, body(20));
    expect((await svc.rowReviews(maker, id, draft.version)).missing).toEqual(["deed"]);
    await run(checker, (await svc.publish(maker, id, draft.version)).approvalId);
    expect((await ask(id, "deed")).reason).toBe("row_not_reviewed");
    expect((await ask(id, "note")).outcome).toBe("MATCHED");
    await release(said(id, draft.version));
    expect((await ask(id, "deed", 15)).outcome).toBe("MATCHED");
  });

  it("the last day counts, and the day after does not, with asOf too", async () => {
    const id = await create("ld.sgn.days");
    const v = await put(id, body());
    const at = new Date();
    const r = await release({ ...said(id, v), goodUntil: dayIn(0) });
    expect((await ask(id, "deed")).outcome).toBe("MATCHED");
    await db.admin.query("alter table rules.row_review disable trigger row_review_guard");
    await db.admin.query(
      "update rules.row_review set good_until = good_until - 1, reviewed_on = reviewed_on - 1 where id = $1",
      [r],
    );
    await db.admin.query("alter table rules.row_review enable trigger row_review_guard");
    expect((await ask(id, "deed")).reason).toBe("row_not_reviewed");
    const past = await svc.evaluate(
      maker,
      { ruleSetId: id, asOf: at },
      { kind: "deed", amount: 1 },
    );
    expect(past.reason).toBe("row_not_reviewed");
  });

  it("one person ends a review at once, and a new one replaces the old", async () => {
    const id = await create("ld.sgn.end");
    const v = await put(id, body());
    const first = await release(said(id, v));
    const second = await release({ ...said(id, v), goodUntil: dayIn(60) });
    const states = async () =>
      Object.fromEntries((await svc.rowReviews(maker, id)).reviews.map((r) => [r.id, r.state]));
    expect(await states()).toEqual({ [first]: "ended", [second]: "released" });
    await svc.endRowReview(maker, second, "the law has changed");
    expect((await ask(id, "deed")).reason).toBe("row_not_reviewed");
    expect(await code(svc.endRowReview(maker, second, "once more"))).toBe("IPB-RULE-003");
    // A review that was taken back before its release cannot be released.
    const third = await svc.enterRowReview(maker, said(id, v));
    await svc.endRowReview(maker, third.id, "a wrong date");
    expect(await code(run(checker, third.approvalId))).toBe("IPB-RULE-003");
  });

  it("simulate, project and collect hold a row back as well", async () => {
    const id = await create("ld.sgn.collect");
    const table = body();
    table.hit_policy = "collect";
    table.rows.push({ id: "all", when: "amount >= 0", then: { effect: "PAPER" }, verify: false });
    const v = await put(id, table);
    expect(await ask(id, "deed")).toMatchObject({ reason: "row_not_reviewed", ruleIds: ["deed"] });
    const sim = () =>
      svc.simulate(maker, { ruleSetId: id, version: v }, [{ kind: "deed", amount: 1 }], {
        answers: true,
      });
    expect((await sim()).answers).toMatchObject([{ reason: "row_not_reviewed", outputs: {} }]);
    await release(said(id, v));
    expect((await sim()).answers).toMatchObject([{ outcome: "MATCHED" }]);
    expect(await ask(id, "deed")).toMatchObject({ ruleIds: ["deed", "all"] });
    const p = await create("ld.sgn.project", "projection");
    await put(p, body());
    const seen = await svc.project(maker, { ruleSetId: p }, [
      { kind: "deed", amount: 1 },
      { kind: "will", amount: 1 },
    ]);
    expect(seen.results).toMatchObject([
      { outcome: "UNDETERMINED", reason: "row_not_reviewed", outputs: {} },
      { outcome: "MATCHED" },
    ]);
  });

  it("refuses an agent, a wrong day, a row without a review, and another tenant", async () => {
    const id = await create("ld.sgn.refuse");
    const v = await put(id, body());
    const m = said(id, v);
    expect(await code(svc.enterRowReview(agentContext("tnt_a"), m))).toBeTruthy();
    for (const wrong of [
      { reviewedOn: dayIn(1) },
      { goodUntil: dayIn(-2) },
      { goodUntil: dayIn(366) },
      { goodUntil: "2026-02-30" },
      { rowId: "paper" },
      { rowId: "none" },
      { reviewer: " " },
      { enrolment: "x".repeat(61) },
    ])
      expect(await code(svc.enterRowReview(maker, { ...m, ...wrong }))).toBe("IPB-RULE-001");
    expect(await code(svc.enterRowReview(other, m))).toBeTruthy();
    expect(await code(svc.rowReviews(other, id))).toBeTruthy();
    const both = body();
    both.rows[1]!.verify = true;
    expect(await code(svc.saveDraft(maker, id, both))).toBe("IPB-RULE-001");
  });

  it("a platform row is reviewed by the platform, and its reviewer is not shown to a tenant", async () => {
    const { ruleSetId } = await svc.createRuleSet(staff, { key: "ld.sgn.pf", ownerModule: "sgn" });
    const { version } = await svc.saveDraft(staff, ruleSetId, body());
    await run(officer, (await svc.publish(staff, ruleSetId, version)).approvalId);
    expect((await ask(ruleSetId, "deed")).reason).toBe("row_not_reviewed");
    expect(await code(svc.enterRowReview(maker, said(ruleSetId, version)))).toBeTruthy();
    const r = await svc.enterRowReview(staff, said(ruleSetId, version));
    await run(officer, r.approvalId);
    expect((await ask(ruleSetId, "deed")).outcome).toBe("MATCHED");
    expect(await code(svc.rowReviews(maker, ruleSetId))).toBeTruthy();
    expect(await code(svc.endRowReview(maker, r.id, "not mine to end"))).toBeTruthy();
  });

  it("the database keeps what a review says, and the ledger names no reviewer", async () => {
    const id = await create("ld.sgn.db");
    const v = await put(id, body());
    const r = await release(said(id, v));
    for (const set of [
      "good_until = good_until + 1",
      "fingerprint = repeat('0', 64)",
      "state = 'waiting'",
      "released_at = null",
    ])
      await expect(
        db.admin.query(`update rules.row_review set ${set} where id = $1`, [r]),
      ).rejects.toThrow();
    const ledger = await db.admin.query(
      "select count(*)::int as n from audit.ledger where row_to_json(ledger)::text like '%Asha%'",
    );
    expect(ledger.rows[0].n).toBe(0);
  });

  it("a fingerprint follows the row's law and the inputs it names, and nothing else", () => {
    const b = body();
    const print = rowFingerprint(b, "deed");
    const change = (f: (x: RuleSetBody) => void) => {
      const x = structuredClone(b);
      f(x);
      return rowFingerprint(x, "deed") === print;
    };
    expect(change((x) => (x.rows[1]!.help_key = "hlp.other"))).toBe(true);
    expect(change((x) => (x.rows[2]!.when = "false"))).toBe(true);
    expect(change((x) => x.inputs.push({ name: "z", type: "string", dataClass: "INTERNAL" }))).toBe(
      true,
    );
    expect(change((x) => (x.rows[1]!.citation = "Test Act 2013, s. 4"))).toBe(false);
    expect(change((x) => (x.rows[1]!.then = { effect: "PAPER" }))).toBe(false);
    expect(change((x) => (x.inputs[1]!.type = "number"))).toBe(false);
  });
});
