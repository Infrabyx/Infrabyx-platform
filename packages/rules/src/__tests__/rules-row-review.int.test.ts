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
    expect((await approvals.get(maker, third.approvalId)).state).toBe("cancelled");
    expect(
      (await svc.rowReviews(maker, id)).reviews.map((r) => [r.replacedBy, r.endReason]),
    ).toEqual([
      [null, "a wrong date"],
      [null, "the law has changed"],
      [second, null],
    ]);
  });

  it("an older review never comes back after a newer one or after an ending", async () => {
    const id = await create("ld.sgn.older");
    const v = await put(id, body());
    const old = await svc.enterRowReview(maker, said(id, v));
    const older = await svc.enterRowReview(maker, { ...said(id, v), goodUntil: dayIn(5) });
    const now = await release({ ...said(id, v), goodUntil: dayIn(60) });
    expect(await code(run(checker, older.approvalId))).toBe("IPB-RULE-003");
    expect((await ask(id, "deed")).rowReviews).toMatchObject([{ id: now, goodUntil: dayIn(60) }]);
    await svc.endRowReview(maker, now, "Asha Example has changed her opinion");
    expect(await code(run(checker, old.approvalId))).toBe("IPB-RULE-003");
    expect((await ask(id, "deed")).reason).toBe("row_not_reviewed");
    // Entered after the ending, it is a new word.
    await release(said(id, v));
    expect((await ask(id, "deed")).outcome).toBe("MATCHED");
  });

  it("two reviews of one row released at once: one after the other, and one stands", async () => {
    const id = await create("ld.sgn.race");
    const v = await put(id, body());
    const ids = [
      await svc.enterRowReview(maker, said(id, v)),
      await svc.enterRowReview(maker, said(id, v)),
    ];
    for (const r of ids) await approvals.decide(checker, r.approvalId, "approve");
    await db.admin.query(
      "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = any($1)",
      [ids.map((r) => r.approvalId)],
    );
    const codes = await Promise.all(ids.map((r) => code(approvals.execute(checker, r.approvalId))));
    expect([null, "IPB-RULE-003"]).toContain(codes[0]);
    expect(codes[1]).toBeNull();
    const { reviews } = await svc.rowReviews(maker, id);
    expect(reviews.filter((r) => r.state === "released").map((r) => r.id)).toEqual([ids[1]!.id]);
  });

  it("who releases the table is told when a reviewed row takes over cases of an earlier one", async () => {
    const id = await create("ld.sgn.before");
    const rest = (f: (b: RuleSetBody) => void = () => undefined) => {
      const b = body();
      b.rows = [
        b.rows[0]!,
        { id: "rest", when: "true", then: { effect: "ELECTRONIC" }, verify: false, review: true },
      ];
      f(b);
      return b;
    };
    const v = await put(id, rest());
    await release(said(id, v, "rest"));
    const told = async (f: (b: RuleSetBody) => void) => {
      const { version } = await svc.saveDraft(maker, id, rest(f));
      const { approvalId } = await svc.publish(maker, id, version);
      const { summary } = await approvals.get(maker, approvalId);
      await approvals.cancel(maker, approvalId);
      await svc.reopen(maker, id, version);
      return summary;
    };
    const line = /may now answer cases that an earlier row took: rest$/;
    const more = { id: "more", when: `kind == "gift"`, then: { effect: "PAPER" }, verify: false };
    expect(await told((b) => b.rows.unshift(more))).not.toMatch(line);
    expect(await told((b) => (b.rows[0]!.then = { effect: "NONE" }))).not.toMatch(line);
    expect(await told((b) => b.rows.shift())).toMatch(line);
    expect(await told((b) => b.rows.reverse())).toMatch(line);
    expect(await told((b) => (b.rows[0]!.when = `kind == "wills"`))).toMatch(line);
    // A row that is written anew without the word is counted, whatever its id.
    expect(await told((b) => (b.rows[1] = { ...more, id: "rest2" }))).toMatch(
      /0 of 2 rows need a review, before 1 of 2/,
    );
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
    // A product can ask for a shorter life, and never for a longer one.
    const o = {
      kernel: db.kernel,
      audit: db.audit,
      approvals: new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "LD" }),
      product: "LD",
    };
    const short = new RulesService({ ...o, rowReviewMaxDays: 30 });
    expect(await code(short.enterRowReview(maker, m))).toBe("IPB-RULE-001");
    expect(await code(short.enterRowReview(maker, { ...m, goodUntil: dayIn(29) }))).toBeNull();
    for (const rowReviewMaxDays of [0, 367, 1.5])
      expect(() => new RulesService({ ...o, rowReviewMaxDays })).toThrow(RangeError);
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
    const seen = await db.kernel.read(maker, async (tx) => [
      (await tx.query("select id from rules.row_review where id = $1", [r.id])).rows.length,
      (await tx.query("select reviewer from rules.row_reviewer where review_id = $1", [r.id])).rows
        .length,
    ]);
    expect(seen).toEqual([1, 0]);
  });

  it("the database keeps what a review says, and the ledger names no reviewer", async () => {
    const id = await create("ld.sgn.db");
    const v = await put(id, body());
    const r = await release(said(id, v));
    await expect(
      db.kernel.mutate(
        maker,
        (tx) => tx.query("update rules.row_reviewer set reviewer = 'Somebody Else'"),
        {
          action: "x.y",
        },
      ),
    ).rejects.toThrow(/permission denied/);
    for (const set of [
      "good_until = good_until + 1",
      "fingerprint = repeat('0', 64)",
      "state = 'waiting'",
      "released_at = null",
    ])
      await expect(
        db.admin.query(`update rules.row_review set ${set} where id = $1`, [r]),
      ).rejects.toThrow();
    await svc.endRowReview(maker, r, "Asha Example has withdrawn it");
    const ledger = await db.admin.query(
      "select count(*)::int as n from audit.ledger where row_to_json(ledger)::text like '%Asha%'",
    );
    expect(ledger.rows[0].n).toBe(0);
  });

  // PR-LD-66 (R1-D-742), rules/0008.
  const held = (
    key: string,
    rows: unknown,
    day: string | null = null,
    owner = "tnt_a",
    c: KernelContext = maker,
  ) =>
    db.kernel.read(c, async (tx) => {
      const p = [owner, key, rows, day];
      const h = await tx.query<{ row_id: string; why: string }>(
        "select row_id, why from rules.rows_held($1, $2, $3::text[], $4::date) order by row_id",
        p,
      );
      const all = await tx.query<{ ok: boolean }>(
        "select rules.rows_reviewed($1, $2, $3::text[], $4::date) as ok",
        p,
      );
      const said = Object.fromEntries(h.rows.map((r) => [r.row_id, r.why]));
      expect(all.rows[0]!.ok).toBe(Array.isArray(rows) && rows.length > 0 && !h.rows.length);
      return said;
    });

  it("the database says which rows count until a day, and why another one does not", async () => {
    const key = "ld.sgn.held";
    const id = await create(key);
    expect(await held(key, ["deed"])).toEqual({ deed: "no_rule_set" });
    const v = await put(id, body());
    expect(await held(key, ["deed", "deed", "paper", "gone"])).toEqual({
      deed: "not_reviewed",
      paper: "no_review_asked",
      gone: "no_row",
    });
    const r = await svc.enterRowReview(maker, said(id, v));
    expect(await held(key, ["deed"])).toEqual({ deed: "waiting" });
    await run(checker, r.approvalId);
    expect(await held(key, ["deed"])).toEqual({});
    expect(await held(key, ["deed", "note"])).toEqual({ note: "not_reviewed" });
    expect(await held(key, ["deed"], dayIn(30))).toEqual({});
    expect(await held(key, ["deed"], dayIn(31))).toEqual({ deed: "expired" });
    // A day that has passed asks for today.
    expect(await held(key, ["deed"], "2020-01-01")).toEqual({});
    expect(await held(key, [])).toEqual({});
    expect(await held(key, null)).toEqual({});
    // A draft changes nothing; its publication does, on its day.
    const next = await svc.saveDraft(maker, id, body(11));
    expect(await held(key, ["deed"])).toEqual({});
    await run(checker, (await svc.publish(maker, id, next.version)).approvalId);
    expect(await held(key, ["deed"])).toEqual({ deed: "changed" });
    const again = await release(said(id, next.version));
    expect(await held(key, ["deed"])).toEqual({});
    await svc.endRowReview(maker, again, "the law was changed");
    expect(await held(key, ["deed"])).toEqual({ deed: "ended" });
  });

  it("another tenant's rule set is not there, and the platform's is asked by its name", async () => {
    const key = "ld.sgn.owner";
    const id = await create(key);
    await release(said(id, await put(id, body())));
    expect(await held(key, ["deed"], null, "tnt_a", other)).toEqual({ deed: "no_rule_set" });
    // The tenant's own table does not stand in for the platform's.
    expect(await held(key, ["deed"], null, "tnt_platform")).toEqual({ deed: "no_rule_set" });
    const { ruleSetId } = await svc.createRuleSet(staff, { key, ownerModule: "sgn" });
    const { version } = await svc.saveDraft(staff, ruleSetId, body());
    await run(officer, (await svc.publish(staff, ruleSetId, version)).approvalId);
    expect(await held(key, ["deed"], null, "tnt_platform")).toEqual({ deed: "not_reviewed" });
    const r = await svc.enterRowReview(staff, said(ruleSetId, version));
    await run(officer, r.approvalId);
    expect(await held(key, ["deed"], null, "tnt_platform", other)).toEqual({});
    await create("ld.sgn.projected", "projection");
    expect(await held("ld.sgn.projected", ["deed"])).toEqual({ deed: "no_rule_set" });
  });

  it("an answer that is held back names every row that was found, and why", async () => {
    const id = await create("ld.sgn.found");
    const table = body();
    table.hit_policy = "collect";
    for (const r of table.rows) r.when = r.id === "paper" ? "true" : `kind != "will"`;
    const v = await put(id, table);
    await release(said(id, v));
    expect(await ask(id, "deed")).toMatchObject({
      reason: "row_not_reviewed",
      outputs: {},
      ruleIds: ["note"],
      rowsFound: [
        { rowId: "paper", counts: true },
        { rowId: "deed", counts: true, goodUntil: dayIn(30) },
        { rowId: "note", counts: false, why: "not_reviewed" },
      ],
    });
    // One that answers says nothing of the kind.
    expect(await ask(id, "will")).not.toHaveProperty("rowsFound");
    const waits = await svc.enterRowReview(maker, said(id, v, "note"));
    const why = async () => (await ask(id, "deed")).rowsFound?.at(-1);
    expect(await why()).toEqual({
      rowId: "note",
      counts: false,
      why: "waiting",
      goodUntil: dayIn(30),
    });
    await run(checker, waits.approvalId);
    await svc.endRowReview(maker, waits.id, "a new judgment");
    expect(await why()).toMatchObject({ why: "ended" });
    // An unverified row says so as well.
    table.rows[2] = { ...table.rows[2]!, verify: true };
    delete table.rows[2].review;
    await put(id, table);
    expect(await ask(id, "deed")).toMatchObject({
      reason: "verify_row",
      rowsFound: [
        { rowId: "paper", counts: true },
        { rowId: "deed", counts: true, goodUntil: dayIn(30) },
        { rowId: "note", counts: false, why: "not_verified" },
      ],
    });
    // A row without its review is not said to count there either.
    table.rows[1]!.citation = "Test Act 2013, s. 9";
    await put(id, table);
    expect((await ask(id, "deed")).rowsFound?.[1]).toEqual({
      rowId: "deed",
      counts: false,
      why: "changed",
    });
  });

  it("fills in what an older release did not write, and keeps it with the body", async () => {
    const key = "ld.sgn.prints";
    const id = await create(key);
    const v = await put(id, body());
    await db.admin.query("alter table rules.rule_set_version disable trigger user");
    await db.admin.query(
      "update rules.rule_set_version set row_prints = null where rule_set_id = $1",
      [id],
    );
    await db.admin.query("alter table rules.rule_set_version enable trigger user");
    expect(await held(key, ["deed"])).toEqual({ deed: "not_reviewed" });
    await release(said(id, v));
    expect(await held(key, ["deed"])).toEqual({});
    await expect(
      db.admin.query(
        "update rules.rule_set_version set row_prints = '{}'::jsonb where rule_set_id = $1",
        [id],
      ),
    ).rejects.toThrow(/stay with its body/);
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
    expect(change((x) => (x.hit_policy = "collect"))).toBe(false);
  });
});
