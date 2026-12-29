// A product's own check at the moment of a decision (LawDocsComply LDC-95; R1-D-740): it can refuse
// what the platform's rules allow, never allow what they refuse, and leaves nothing behind.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { ApprovalsEngine, type DecisionAsk, type DecisionCheck } from "./approvals/index.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

const audit: AuditSink = {
  async record(tx: Tx, _e: AuditEntryInput) {
    tx.markAudited();
    return { id: "led_x" };
  },
};

let db: TestDb;
let kernel: PgKernel;
let engine: ApprovalsEngine;
let check: DecisionCheck;
let asked: (DecisionAsk & { id: string; by: string })[];
let ran: number;
let n = 0;
let tenantId: string;

const user = (id: string, ...roles: string[]): KernelContext => ({
  tenantId,
  principal: { id, type: "user", roles },
});
const raise = async (payload: Record<string, unknown> = { kind: "law" }) =>
  (
    await kernel.mutate(user("usr_maker", "ORG_CHECKER"), (tx) =>
      engine.request(tx, { action: "ref.publish", riskClass: "R2", payload }),
    )
  ).id;
const decisions = async (id: string) =>
  (
    await db.admin.query<{ checker_id: string }>(
      "select checker_id from tenancy.approval_decision where request_id = $1",
      [id],
    )
  ).rows.map((r) => r.checker_id);

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
});
afterAll(async () => db?.end());
beforeEach(async () => {
  tenantId = `tnt_own${++n}`;
  await db.admin.query("insert into tenancy.tenant (id, product, name) values ($1, 'LDC', $1)", [
    tenantId,
  ]);
  asked = [];
  ran = 0;
  check = async () => undefined;
  engine = new ApprovalsEngine({
    kernel,
    audit,
    product: "LDC",
    decisionCheck: async (tx, r, ask) => {
      asked.push({ ...ask, id: r.id, by: tx.ctx.principal.id });
      return check(tx, r, ask);
    },
  });
  engine.register("ref.publish", {
    checkerRoles: ["ORG_CHECKER", "TEN_LEGAL"],
    execute: async () => void ran++,
  });
});

describe("a product's own check of a decision (LDC-95)", () => {
  it("refuses with its text and its own error, and nothing is decided", async () => {
    const id = await raise();
    check = async (tx) =>
      tx.ctx.principal.roles.includes("TEN_LEGAL") ? "only what states the law" : undefined;
    await expect(engine.decide(user("usr_l", "TEN_LEGAL"), id, "approve")).rejects.toMatchObject({
      code: "IPB-UX-011",
      detail: "only what states the law",
    });
    const own = new IpbError("IPB-SEC-005", { detail: "a reason of 20 characters" });
    check = async (_tx, _r, a) => ((a.reason ?? "").length < 20 ? own : undefined);
    await expect(engine.decide(user("usr_c", "ORG_CHECKER"), id, "approve", "ok")).rejects.toBe(
      own,
    );
    expect(await decisions(id)).toEqual([]);
    expect(ran).toBe(0);
    const done = await engine.decide(
      user("usr_c", "ORG_CHECKER"),
      id,
      "approve",
      "read against the published text",
    );
    expect([done.state, ran, await decisions(id)]).toEqual(["executed", 1, ["usr_c"]]);
    expect(asked.at(-1)).toEqual({
      id,
      by: "usr_c",
      decision: "approve",
      reason: "read against the published text",
      level: null,
    });
  });

  it("is not asked where the platform's own rules refuse, so it can never allow more", async () => {
    const id = await raise();
    await expect(engine.decide(user("usr_x", "ORG_VIEWER"), id, "approve")).rejects.toMatchObject({
      code: "IPB-UX-011",
    });
    await expect(
      engine.decide(user("usr_maker", "ORG_CHECKER"), id, "approve"),
    ).rejects.toMatchObject({ code: "IPB-SEC-007" });
    expect(asked).toEqual([]);
  });

  it("reads only: what it writes fails, nothing is decided, and a fault is no yes", async () => {
    const id = await raise();
    for (const sql of [
      "update tenancy.approval_request set state = 'approved' where state = 'pending'",
      "set local transaction_read_only = off",
    ]) {
      check = async (tx) => void (await tx.query(sql));
      await expect(engine.decide(user("usr_c", "ORG_CHECKER"), id, "approve")).rejects.toThrow(
        /read-only|read-write/,
      );
    }
    for (const answer of [null, false, "", 0]) {
      check = async () => answer as never;
      await expect(
        engine.decide(user("usr_c", "ORG_CHECKER"), id, "approve"),
      ).rejects.toMatchObject({ code: "IPB-UX-011" });
    }
    expect(await decisions(id)).toEqual([]);
    expect((await engine.get(user("usr_c", "ORG_CHECKER"), id)).state).toBe("pending");
  });

  it("sees the transaction it decides in, and leaves no setting behind", async () => {
    const id = await raise();
    check = async (tx, r) => {
      const seen = await tx.query("select 1 from tenancy.approval_request where id = $1", [r.id]);
      return seen.rows.length === 1 ? undefined : "not seen";
    };
    // The decision writes after the check, in the same transaction.
    expect((await engine.decide(user("usr_c", "ORG_CHECKER"), id, "reject", "no")).state).toBe(
      "rejected",
    );
  });

  it("keeps what it refuses out of the list, page by page, and does not open its values", async () => {
    const ids: string[] = [];
    for (const i of [0, 1, 2, 3, 4]) ids.push(await raise({ i }));
    const refused = new Set([ids[0], ids[2], ids[3]]);
    check = async (_tx, r) => (refused.has(r.id) ? "not yours" : undefined);
    const who = user("usr_l", "TEN_LEGAL");
    const first = await engine.listCheckable(who, { limit: 1 });
    expect(first.items.map((x) => x.id)).toEqual([ids[1]]);
    const second = await engine.listCheckable(who, { limit: 1, cursor: first.nextCursor! });
    expect(second.items.map((x) => x.id)).toEqual([ids[4]]);
    expect(second.nextCursor).toBeNull();
    expect(asked.every((a) => a.decision === null && a.by === "usr_l")).toBe(true);
    await expect(engine.openForChecker(who, ids[0]!)).rejects.toMatchObject({ code: "IPB-UX-011" });
    expect((await engine.openForChecker(who, ids[1]!)).payload).toEqual({ i: 1 });
  });
});
