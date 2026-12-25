// What the checkers approved is what runs (LawDocs PR-LD-33; R1-D-625): a payload altered in the
// database is refused at the approval and before the executor, sealed or not. On PostgreSQL.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { canonicalDigest, newId } from "@infrabyx/crypto";
import { MANDATE_APPROVAL_ACTION } from "@infrabyx/contracts";
import { ApprovalsEngine } from "./approvals/engine.js";
import { ApprovalAlteredError, ConflictError } from "./errors.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  readonly entries: (AuditEntryInput & { actor: string })[] = [];
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    this.entries.push({ ...e, actor: tx.ctx.principal.id });
    tx.markAudited();
    return { id: "led_x" };
  }
}

let db: TestDb;
let kernel: PgKernel;
let engine: ApprovalsEngine;
let audit: RecordingAudit;
const ran: Record<string, unknown>[] = [];
const user = (id: string, roles: string[]): KernelContext => ({
  tenantId: "tnt_a",
  principal: { id, type: "user", roles },
});
const maker = user("usr_maker", ["ORG_ADMIN"]);
const c1 = user("usr_c1", ["ORG_CHECKER"]);
const service: KernelContext = {
  tenantId: "tnt_a",
  principal: { id: "svc_x", type: "service", roles: [] },
};
const make = async (action: string, payload: Record<string, unknown> = { amount: 100 }) =>
  (await kernel.mutate(maker, (tx) => engine.request(tx, { action, riskClass: "R2", payload }))).id;
const alter = (id: string) =>
  db.admin.query(
    `update tenancy.approval_request set payload = '{"amount": 999999}'::jsonb where id = $1`,
    [id],
  );
const due = (id: string) =>
  db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [id],
  );
const state = async (id: string) =>
  (await db.admin.query("select state from tenancy.approval_request where id = $1", [id])).rows[0]
    .state;
const altered = () =>
  audit.entries.filter((e) => e.action === "approvals.request.altered").map((e) => e.resourceId);

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A')",
  );
});
afterAll(async () => {
  await db.end();
});
beforeEach(() => {
  ran.length = 0;
  audit = new RecordingAudit();
  engine = new ApprovalsEngine({ kernel, audit, product: "REF" });
  const execute = async (_tx: Tx, payload: Record<string, unknown>) => {
    ran.push(payload);
  };
  engine.register("ref.now", { checkerRoles: ["ORG_CHECKER"], execute });
  engine.register("ref.late", { checkerRoles: ["ORG_CHECKER"], delayMinutes: 60, execute });
  engine.register("ref.taken", { checkerRoles: ["ORG_CHECKER"] });
});

describe("a payload altered after the request was made", () => {
  it("is not approved: nothing runs, no decision is kept, and the ledger says so", async () => {
    const id = await make("ref.now");
    await alter(id);
    await expect(engine.decide(c1, id, "approve")).rejects.toBeInstanceOf(ApprovalAlteredError);
    expect(ran).toEqual([]);
    expect(await state(id)).toBe("pending");
    const d = await db.admin.query(
      "select 1 from tenancy.approval_decision where request_id = $1",
      [id],
    );
    expect(d.rows).toEqual([]);
    expect(altered()).toEqual([id]);
    // It can still be refused, so that it does not stay open.
    expect((await engine.decide(c1, id, "reject")).state).toBe("rejected");
  });

  it("is not run when it was altered during the delay", async () => {
    const id = await make("ref.late");
    await engine.decide(c1, id, "approve");
    await due(id);
    await alter(id);
    await expect(engine.execute(service, id)).rejects.toBeInstanceOf(ApprovalAlteredError);
    expect(ran).toEqual([]);
    expect(await state(id)).toBe("approved");
    expect(altered()).toEqual([id]);
    expect((await engine.cancel(maker, id)).state).toBe("cancelled");
  });

  it("is not handed out by consumeIn, nor marked executed for an action without executor", async () => {
    const id = await make("ref.taken");
    await engine.decide(c1, id, "approve");
    await alter(id);
    await expect(
      kernel.mutate(service, (tx) => engine.consumeIn(tx, id, "ref.taken")),
    ).rejects.toBeInstanceOf(ApprovalAlteredError);
    await expect(engine.execute(service, id)).rejects.toBeInstanceOf(ConflictError);
    expect(await state(id)).toBe("approved");
  });

  it("names neither the payload nor its digest in the error", async () => {
    const id = await make("ref.now");
    await alter(id);
    const e = (await engine.decide(c1, id, "approve").catch((x: unknown) => x)) as Error;
    expect(e.message).toContain(id);
    expect(e.message).not.toMatch(/999999|[0-9a-f]{64}/);
  });
});

describe("the database", () => {
  it.each([
    ["payload_digest", canonicalDigest({ amount: 999999 })],
    ["action", "ref.taken"],
    ["risk_class", "R3"],
    ["maker_id", "usr_other"],
    ["maker_type", "service"],
    ["payload_class", "PUBLIC"],
    ["required_checkers", 3],
    ["delay_minutes", 5],
    ["levels", '[{"checkerRoles": ["ORG_CHECKER"], "checkers": 1}]'],
    ["financial", true],
    ["summary", "harmless"],
    ["diff", '[{"field": "amount", "to": 1}]'],
  ])("keeps %s as it was when the request was made", async (column, value) => {
    const id = await make("ref.now");
    for (const run of [
      () =>
        kernel.mutate(service, async (tx) => {
          tx.markAudited();
          await tx.query(`update tenancy.approval_request set ${column} = $2 where id = $1`, [
            id,
            value,
          ]);
        }),
      () =>
        db.admin.query(`update tenancy.approval_request set ${column} = $2 where id = $1`, [
          id,
          value,
        ]),
    ])
      await expect(run()).rejects.toMatchObject({ code: "42501" });
  });
});

describe("other ways to alter a request", () => {
  const set = (id: string, what: string) =>
    db.admin.query(`update tenancy.approval_request set ${what} where id = $1`, [id]);

  it.each([
    "payload = 'null'::jsonb",
    "payload = '0'::jsonb",
    `payload = '""'::jsonb`,
    "payload = null, payload_enc = '\\x00', payload_key_id = 'k'",
  ])("is refused with %s, with an executor and without", async (what) => {
    for (const action of ["ref.now", "ref.taken"]) {
      const id = await make(action);
      await set(id, what);
      await expect(engine.decide(c1, id, "approve")).rejects.toBeInstanceOf(ApprovalAlteredError);
    }
    const late = await make("ref.taken");
    await engine.decide(c1, late, "approve");
    await set(late, what);
    await expect(engine.execute(service, late)).rejects.toBeInstanceOf(ApprovalAlteredError);
    expect(ran).toEqual([]);
  });

  it("a request in its approver's name is refused too, and the entry is the timer's", async () => {
    const [m, c] = [newId("usr"), newId("usr")];
    for (const id of [m, c]) {
      await db.admin.query("insert into tenancy.user (id, idp_subject) values ($1, $1)", [id]);
      await db.admin.query(
        "insert into tenancy.membership (tenant_id, user_id) values ('tnt_a', $1)",
        [id],
      );
    }
    const e = new ApprovalsEngine({
      kernel,
      audit,
      product: "REF",
      approverNow: async () => ({ active: true, roles: ["ORG_CHECKER"] }),
    });
    e.register("ref.own", {
      checkerRoles: ["ORG_CHECKER"],
      delayMinutes: 60,
      runDelayedAs: "approver",
      execute: async (_tx, p) => void ran.push(p),
    });
    const { id } = await kernel.mutate(user(m, ["ORG_ADMIN"]), (tx) =>
      e.request(tx, { action: "ref.own", riskClass: "R2", payload: { amount: 100 } }),
    );
    await e.decide(user(c, ["ORG_CHECKER"]), id, "approve");
    await due(id);
    await alter(id);
    const timer: KernelContext = {
      tenantId: "tnt_a",
      principal: { id: "svc_timer", type: "service", roles: ["SVC_WORKFLOW"] },
    };
    await expect(
      e.executeAsApprover(timer, id, { kind: "timer", ref: "sca_1" }),
    ).rejects.toBeInstanceOf(ApprovalAlteredError);
    expect(ran).toEqual([]);
    expect(audit.entries.at(-1)).toMatchObject({
      action: "approvals.request.altered",
      actor: "svc_timer",
      after: { trigger: { ref: "sca_1" } },
    });
  });

  it("an altered mandate approval is not consumed", async () => {
    const subject = { operation: "register", mandate: "mnd_1", maxAmountMinor: 100 } as const;
    const { id } = await kernel.mutate(maker, (tx) =>
      engine.request(tx, {
        action: MANDATE_APPROVAL_ACTION,
        riskClass: "R3",
        payload: { ...subject },
      }),
    );
    await db.admin.query(
      "update tenancy.approval_request set state = 'approved', payload = $2::jsonb where id = $1",
      [id, JSON.stringify({ ...subject, maxAmountMinor: 999 })],
    );
    await expect(
      engine.consumeMandateApproval(service, id, { ...subject, maxAmountMinor: 999 }),
    ).rejects.toBeInstanceOf(ApprovalAlteredError);
  });

  it("a ledger that fails does not hide the refusal", async () => {
    const id = await make("ref.now");
    await alter(id);
    audit.record = async () => {
      throw new Error("ledger down");
    };
    await expect(engine.decide(c1, id, "approve")).rejects.toBeInstanceOf(ApprovalAlteredError);
  });

  it("what a checker was shown can be emptied, for an erasure", async () => {
    const id = await make("ref.now");
    await set(id, "summary = null, diff = null");
  });
});

describe("an honest request still runs", () => {
  it("whatever the payload holds, as the database gives it back", async () => {
    const at = new Date("2026-12-25T00:00:00.000Z");
    class Money {
      cents = 5;
      toJSON() {
        return "0.05";
      }
    }
    const money = new Money();
    const id = await make("ref.now", {
      z: 1e21,
      a: 1e-7,
      neg: -0,
      big: Number.MAX_SAFE_INTEGER,
      frac: 0.1 + 0.2,
      text: 'é \u2028 "q" \\ 🙂',
      none: undefined,
      list: [1, undefined, null, { b: 1, a: undefined }],
      at,
      url: new URL("https://example.test/a?b=1"),
      money,
      empty: {},
    });
    expect((await engine.decide(c1, id, "approve")).state).toBe("executed");
    expect(ran[0]).toMatchObject({
      at: at.toISOString(),
      url: "https://example.test/a?b=1",
      money: "0.05",
      list: [1, null, null, { b: 1 }],
    });
  });

  it("and a payload that is not JSON is refused when the request is made", async () => {
    await expect(make("ref.now", { f: () => 1 })).rejects.toThrow(TypeError);
    await expect(make("ref.now", { n: Number.NaN })).rejects.toThrow(TypeError);
  });

  it("the digest of a plain payload is the one it always was", async () => {
    const p = { b: [1, { d: null, c: "x" }], a: undefined };
    const id = await make("ref.now", p);
    expect((await engine.get(c1, id)).payloadDigest).toBe(canonicalDigest(p));
  });
});
