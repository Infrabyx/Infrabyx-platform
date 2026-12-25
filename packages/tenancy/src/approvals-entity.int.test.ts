// A level decided by one legal entity's officer (Operations Hub PR-OH-22; R1-D-582) and a delayed
// approval in its approver's name (PR-OH-24; R1-D-583), on PostgreSQL with every migration applied.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine, type ApprovalRecord } from "./approvals/engine.js";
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
const audit = new RecordingAudit();
const stopped: ApprovalRecord[] = [];
const ran: KernelContext[] = [];
let failWith: Error | null = null;
/** What the product's identity provider says now. */
let idp: Map<string, { active: boolean; roles: string[] } | null>;
let scope: Record<string, unknown> | null = null;
let onScope: (() => Promise<void>) | null = null;

const people = Object.fromEntries(
  ["maker", "head1", "head2", "wide", "gone", "off", "chk"].map((n) => [n, newId("usr")]),
) as Record<"maker" | "head1" | "head2" | "wide" | "gone" | "off" | "chk", string>;
const P = people;
const NOBODY = newId("usr");
const user = (id: string, roles: string[], extra: Partial<KernelContext> = {}): KernelContext => ({
  tenantId: "tnt_a",
  ...extra,
  principal: { id, type: "user", roles },
});
const maker = () => user(P.maker, ["ORG_ADMIN"]);
const claimed = (id: string, entityId = "ent_1") =>
  user(id, ["ORG_MEMBER", "FN:HEAD"], { entityId });
const TIMER: KernelContext = {
  tenantId: "tnt_a",
  principal: { id: "svc_timer", type: "service", roles: ["SVC_WORKFLOW"] },
};
const trigger = { kind: "timer" as const, ref: "sca_1" };
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; name?: string }) => e.code ?? e.name,
  );
const LEVELS = [
  { checkerRoles: ["FN:HEAD"], entityRef: "ent_1" },
  { checkerRoles: ["FN:HEAD"], entityRef: "ent_2" },
];
const make = async (action: string, levels?: typeof LEVELS, c = maker()) =>
  (
    await kernel.mutate(c, (tx) =>
      engine.request(tx, {
        action,
        riskClass: "R2",
        payload: { n: 1 },
        ...(levels ? { levels } : {}),
      }),
    )
  ).id;
/** The delay is over. */
const due = (id: string) =>
  db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [id],
  );
/** Change a request in a way its content guard (tenancy/0049) refuses, as only a test needs. */
const unguardedContent = async <T>(fn: () => Promise<T>): Promise<T> => {
  const guard = (what: string) =>
    db.admin.query(
      `alter table tenancy.approval_request ${what} trigger approval_request_content_guard`,
    );
  await guard("disable");
  try {
    return await fn();
  } finally {
    await guard("enable");
  }
};
const row = async (id: string) =>
  (await db.admin.query("select * from tenancy.approval_request where id = $1", [id])).rows[0];
const assign = (userId: string, entityRef: string | null, revoked = false) =>
  db.admin.query(
    `insert into tenancy.function_assignment
       (id, tenant_id, user_id, function, request_id, maker_id, approved_by, reason, entity_ref,
        revoked_at, revoked_by)
     values ($1, 'tnt_a', $2, 'FN:HEAD', 'apr_x', 'usr_a', 'usr_b', 'test assignment', $3,
             case when $4 then now() end, case when $4 then 'usr_a' end)`,
    [newId("fna"), userId, entityRef, revoked],
  );

/** The tenant's list for `ref.late` names nobody who may check it. */
let badList = false;
const told: string[] = [];

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A')",
  );
  for (const [name, id] of Object.entries(P)) {
    await db.admin.query("insert into tenancy.user (id, idp_subject, status) values ($1, $2, $3)", [
      id,
      `sub-${name}`,
      name === "off" ? "disabled" : "active",
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id) values ('tnt_a', $1)",
      [id],
    );
  }
  await assign(P.head1, "ent_1");
  await assign(P.head2, "ent_2");
  await assign(P.wide, null);
  await assign(P.gone, "ent_1", true);
  await assign(P.off, "ent_1");
  await assign(P.maker, "ent_1");
  engine = new ApprovalsEngine({
    kernel,
    audit,
    product: "REF",
    approverNow: async (_tx, id) => idp.get(id) ?? null,
    tenantPolicy: async (_ctx, action) =>
      action === "ref.late" && badList ? { checkerRoles: ["ORG_MEMBER"] } : {},
    observers: [
      {
        async onStopped(_tx, r) {
          stopped.push(r);
        },
        async onCheckerListRefused(_tx, p) {
          told.push(p.action);
          throw new Error("the inbox fails");
        },
      },
      // One that writes and forgets the entry (the kernel undoes it), and one with nothing to do.
      { onCheckerListRefused: async () => undefined },
      { onCheckerListRefused: async () => false },
    ],
  });
  engine.register("ref.level", { checkerRoles: ["FN:HEAD"] });
  const execute = async (tx: Tx) => {
    ran.push(tx.ctx);
    if (failWith) throw failWith;
  };
  engine.register("ref.late", {
    checkerRoles: ["ORG_CHECKER"],
    delayMinutes: 60,
    runDelayedAs: "approver",
    approverScope: async () => {
      await onScope?.();
      return scope as never;
    },
    execute,
  });
  engine.register("ref.late_level", {
    checkerRoles: ["FN:HEAD"],
    delayMinutes: 60,
    runDelayedAs: "approver",
    execute,
  });
  engine.register("ref.plain", { checkerRoles: ["ORG_CHECKER"], delayMinutes: 60, execute });
});
beforeEach(() => {
  idp = new Map([
    [P.chk, { active: true, roles: ["ORG_CHECKER"] }],
    [P.head1, { active: true, roles: ["ORG_MEMBER"] }],
    [P.head2, { active: true, roles: ["ORG_MEMBER"] }],
    [P.maker, { active: true, roles: ["ORG_ADMIN", "ORG_CHECKER"] }],
  ]);
  audit.entries.length = 0;
  stopped.length = 0;
  ran.length = 0;
  failWith = null;
  scope = null;
  onScope = null;
});
afterAll(async () => db.end());

describe("a level that names a legal entity (PR-OH-22)", () => {
  it("is decided by that entity's own officer, level by level @IPB-SEC-007", async () => {
    const id = await make("ref.level", LEVELS);
    expect(await code(engine.decide(claimed(P.head2, "ent_2"), id, "approve"))).toBe("IPB-UX-011");
    const one = await engine.decide(user(P.head1, ["ORG_MEMBER"]), id, "approve");
    expect(one.currentLevel).toBe(2);
    expect(audit.entries.find((e) => e.action === "approvals.request.approve")?.after).toEqual({
      state: "pending",
      level: 1,
      entity_ref: "ent_1",
    });
    expect(await code(engine.decide(claimed(P.head1, "ent_2"), id, "approve"))).toBe("IPB-UX-011");
    expect((await engine.decide(user(P.head2, ["ORG_MEMBER"]), id, "approve")).state).toBe(
      "approved",
    );
  });

  it("refuses everyone else, whatever their context claims, and lists it for the officer only", async () => {
    const id = await make("ref.level", LEVELS);
    const cases: Array<[string, KernelContext, string]> = [
      ["another entity's officer", claimed(P.head2), "IPB-UX-011"],
      ["a tenant-wide holder", claimed(P.wide), "IPB-UX-011"],
      ["a revoked holder", claimed(P.gone), "IPB-UX-011"],
      ["a disabled person", claimed(P.off), "IPB-UX-011"],
      ["a claimed function", claimed(P.chk), "IPB-UX-011"],
      ["a person without a user row", claimed(NOBODY), "IPB-UX-011"],
      [
        "a service",
        { ...claimed("svc_x"), principal: { id: "svc_x", type: "service", roles: ["FN:HEAD"] } },
        "IPB-UX-011",
      ],
      ["the maker", claimed(P.maker), "IPB-SEC-007"],
      ["the maker under the other id", claimed("sub-maker"), "IPB-SEC-007"],
    ];
    for (const [who, c, want] of cases) {
      expect(await code(engine.decide(c, id, "approve")), who).toBe(want);
      expect(
        (await engine.listCheckable(c)).items.map((x) => x.id),
        who,
      ).not.toContain(id);
    }
    const mine = await engine.listCheckable(user(P.head1, ["ORG_MEMBER"]));
    expect(mine.items.map((x) => x.id)).toContain(id);
  });

  it("lists two entities of one action apart", async () => {
    const a = await make("ref.level", [LEVELS[0]!]);
    const b = await make("ref.level", [LEVELS[1]!]);
    const ids = async (p: string) =>
      (await engine.listCheckable(user(p, ["ORG_MEMBER"]))).items.map((x) => x.id);
    const one = await ids(P.head1);
    const two = await ids(P.head2);
    expect([one.includes(a), one.includes(b)]).toEqual([true, false]);
    expect([two.includes(a), two.includes(b)]).toEqual([false, true]);
  });

  it("one person decides once, and the maker never, under either id, also at an ordinary level", async () => {
    engine.register("ref.both", { checkerRoles: ["FN:HEAD"] });
    const id = await make("ref.both", [LEVELS[0]!, { checkerRoles: ["ORG_CHECKER"] } as never]);
    await engine.decide(user(P.head1, ["ORG_MEMBER"]), id, "approve");
    expect(await code(engine.decide(user("sub-head1", ["ORG_CHECKER"]), id, "approve"))).toBe(
      "ConflictError",
    );
    expect(await code(engine.decide(user("sub-maker", ["ORG_CHECKER"]), id, "approve"))).toBe(
      "IPB-SEC-007",
    );
    expect((await engine.decide(user(P.chk, ["ORG_CHECKER"]), id, "approve")).state).toBe(
      "approved",
    );
  });

  it("the database refuses the same decisions from an older process", async () => {
    const id = await make("ref.level", LEVELS);
    const insert = (checker: string, level: number | null) =>
      kernel
        .mutate(claimed(checker), async (tx) => {
          tx.markAudited();
          await tx.query(
            `insert into tenancy.approval_decision (request_id, tenant_id, maker_id, checker_id, decision, level)
             values ($1, 'tnt_a', $2, $3, 'approve', $4)`,
            [id, P.maker, checker, level],
          );
        })
        .then(
          () => "stored",
          (e: Error & { cause?: Error }) => `${e.message} ${e.cause?.message ?? ""}`,
        );
    for (const p of [P.head2, P.wide, P.gone, P.off, P.chk, "sub-maker"])
      expect(await insert(p, 1), p).toMatch(/own entity's officer/);
    expect(await insert(P.head1, null)).toMatch(/needs its level/);
    expect(await insert(P.head1, 1)).toBe("stored");
  });

  it("names the people to ask: the entity's officers, without the maker", async () => {
    const id = await make("ref.level", LEVELS);
    const r = await engine.get(maker(), id);
    const now = (x: ApprovalRecord) => kernel.read(maker(), (tx) => engine.checkerPeopleNow(tx, x));
    expect(await now(r)).toEqual([P.head1]);
    const plain = await engine.get(maker(), await make("ref.plain"));
    expect(await now(plain)).toBeNull();
  });

  it("refuses a level that is no entity's to decide", async () => {
    const bad = (levels: unknown) =>
      make("ref.level", levels as typeof LEVELS).then(
        () => "",
        (e: Error) => e.message,
      );
    expect(await bad([{ checkerRoles: ["FN:HEAD"], entityRef: "not a ref" }])).toMatch(/entityRef/);
    engine.register("ref.mixed", { checkerRoles: ["ORG_CHECKER", "FN:HEAD"] });
    const mixed = make("ref.mixed", [{ checkerRoles: ["ORG_CHECKER"], entityRef: "ent_1" }]);
    await expect(mixed).rejects.toThrow(/its roles are functions/);
  });

  it("takes ten levels and refuses eleven, in the engine and the database", async () => {
    const levels = (n: number) =>
      Array.from({ length: n }, () => ({ checkerRoles: ["FN:HEAD"], checkers: 3 })) as never;
    const id = await make("ref.level", levels(10));
    expect((await engine.get(maker(), id)).requiredCheckers).toBe(30);
    await expect(make("ref.level", levels(11))).rejects.toThrow(/1 to 10 levels/);
    await expect(
      unguardedContent(() =>
        db.admin.query(
          "update tenancy.approval_request set levels = levels || levels where id = $1",
          [id],
        ),
      ),
    ).rejects.toThrow(/levels_check/);
  });
});

describe("a delayed approval in its approver's name (PR-OH-24)", () => {
  const checker = () => user(P.chk, ["ORG_CHECKER"]);
  const approved = async () => {
    const id = await make("ref.late");
    await engine.decide(checker(), id, "approve");
    await due(id);
    audit.entries.length = 0;
    return id;
  };

  it("runs as the approver, with the timer as the trigger, and only the scope it may add", async () => {
    const id = await make("ref.late");
    const r = await engine.decide(checker(), id, "approve");
    expect([r.state, r.runDelayedAs, r.approvedBy]).toEqual(["approved", "approver", P.chk]);
    expect(await code(engine.executeAsApprover(TIMER, id, trigger))).toBe("IPB-SEC-008");
    await due(id);
    scope = {
      branchIds: ["br_1"],
      branchId: "br_1",
      tenantId: "tnt_b",
      scope: "platform",
      breakGlassGrantId: "bg_1",
      elevationGrantId: "elv_1",
      entityId: "ent_9",
      principal: { id: "x", type: "service", roles: ["PLT_SUPER_ADMIN"] },
    };
    audit.entries.length = 0;
    expect((await engine.executeAsApprover(TIMER, id, trigger)).state).toBe("executed");
    const c = ran[0]!;
    expect(c.principal).toEqual({
      id: P.chk,
      subject: "sub-chk",
      type: "user",
      roles: ["ORG_CHECKER"],
    });
    expect([c.tenantId, c.branchId, c.branchIds, c.entityId, c.scope]).toEqual([
      "tnt_a",
      "br_1",
      ["br_1"],
      undefined,
      undefined,
    ]);
    expect([c.breakGlassGrantId, c.elevationGrantId]).toEqual([undefined, undefined]);
    expect(audit.entries.map((e) => [e.action, e.actor])).toEqual([
      ["approvals.request.recheck", "svc_timer"],
      ["approvals.request.execute", P.chk],
    ]);
    expect(audit.entries[1]!.after).toEqual({
      state: "executed",
      trigger,
      fired_by: "svc_timer",
    });
    expect(await code(engine.executeAsApprover(TIMER, id, trigger))).toBe("ConflictError");
  });

  it("an approver the product's source does not know cannot approve it", async () => {
    const id = await make("ref.late");
    idp.set(P.chk, null);
    expect(await code(engine.decide(checker(), id, "approve"))).toBe("IPB-UX-011");
    idp.set(P.chk, { active: true, roles: ["ORG_MEMBER"] });
    expect(await code(engine.decide(checker(), id, "approve"))).toBe("IPB-UX-011");
    expect((await engine.decide(checker(), id, "reject")).state).toBe("rejected");
    const other = await make("ref.late");
    expect(await code(engine.decide(user("sub-maker", ["ORG_CHECKER"]), other, "approve"))).toBe(
      "IPB-SEC-007",
    );
  });

  const failing: Array<
    [string, string, () => Promise<unknown> | void, () => Promise<unknown> | void]
  > = [
    [
      "disabled on the platform",
      "approver_inactive",
      () => db.admin.query("update tenancy.user set status = 'disabled' where id = $1", [P.chk]),
      () => db.admin.query("update tenancy.user set status = 'active' where id = $1", [P.chk]),
    ],
    [
      "no longer a member",
      "approver_inactive",
      () => db.admin.query("delete from tenancy.membership where user_id = $1", [P.chk]),
      () =>
        db.admin.query("insert into tenancy.membership (tenant_id, user_id) values ('tnt_a', $1)", [
          P.chk,
        ]),
    ],
    [
      "disabled at the identity provider",
      "approver_inactive",
      () => void idp.set(P.chk, { active: false, roles: ["ORG_CHECKER"] }),
      () => void idp.set(P.chk, { active: true, roles: ["ORG_CHECKER"] }),
    ],
    [
      "without the role now",
      "approver_role",
      () => void idp.set(P.chk, { active: true, roles: ["ORG_MEMBER", "FN:HEAD"] }),
      () => void idp.set(P.chk, { active: true, roles: ["ORG_CHECKER"] }),
    ],
  ];
  for (const [name, reason, before, after] of failing)
    it(`stops for good when the approver is ${name}`, async () => {
      const id = await approved();
      await before();
      const r = await engine.executeAsApprover(TIMER, id, trigger);
      await after();
      expect([r.state, r.runStopReason]).toEqual(["approved", reason]);
      expect(ran).toEqual([]);
      expect(stopped.map((x) => x.id)).toEqual([id]);
      expect(audit.entries.map((e) => e.action)).toEqual(["approvals.request.stop"]);
      // Reinstated or not, it never runs by itself again.
      expect(await code(engine.executeAsApprover(TIMER, id, trigger))).toBe("ConflictError");
      expect(await code(engine.execute(TIMER, id))).toBe("IPB-UX-011");
      expect(ran).toEqual([]);
    });

  it("an unusable list of checkers is reported and not held against the approver (R1-D-630)", async () => {
    const id = await approved();
    badList = true;
    const log = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect(await code(engine.executeAsApprover(TIMER, id, trigger))).toBe("IPB-UX-011");
      // The first two messages are missed and the log says so; the third had nothing to say.
      expect(
        log.mock.calls.map(([l]) => (JSON.parse(String(l)) as { error: string }).error),
      ).toEqual(["unknown", "IPB-MOD-003"]);
    } finally {
      badList = false;
      log.mockRestore();
    }
    // In the ledger although the inbox failed; the request is not stopped, so it runs once corrected.
    expect(audit.entries.map((e) => e.action)).toEqual(["approvals.checker_list.refused"]);
    expect([told, ran.length, stopped.length]).toEqual([["ref.late"], 0, 0]);
    expect((await engine.executeAsApprover(TIMER, id, trigger)).state).toBe("executed");
  });

  it("stops when a role goes between the two checks, and runs nothing", async () => {
    const id = await approved();
    // The scope is read after the first check and before the transaction that runs the change.
    onScope = async () => void idp.set(P.chk, { active: true, roles: [] });
    const r = await engine.executeAsApprover(TIMER, id, trigger);
    expect([r.runStopReason, (await row(id)).state]).toEqual(["approver_role", "approved"]);
    expect([ran.length, stopped.length]).toEqual([0, 1]);
  });

  it("stops when an entity's officer lost the function, or holds it for another entity", async () => {
    const id = await make("ref.late_level", [LEVELS[0]!]);
    await engine.decide(user(P.head1, ["ORG_MEMBER"]), id, "approve");
    await due(id);
    expect((await row(id)).approved_entity).toBe("ent_1");
    const set = (at: string | null, by: string | null) =>
      db.admin.query(
        `alter table tenancy.function_assignment disable trigger function_assignment_guard;
         update tenancy.function_assignment set revoked_at = ${at ? "now()" : "null"}, revoked_by = ${by ? `'${by}'` : "null"}
          where user_id = '${P.head1}' and entity_ref = 'ent_1';
         alter table tenancy.function_assignment enable trigger function_assignment_guard`,
      );
    await set("now", "usr_a");
    await assign(P.head1, "ent_2");
    const r = await engine.executeAsApprover(TIMER, id, trigger);
    await set(null, null);
    expect(r.runStopReason).toBe("approver_role");
    // The entity's officer may now run it by hand; another entity's may not.
    expect(await code(engine.execute(claimed(P.head2), id))).toBe("IPB-UX-011");
    expect((await engine.execute(user(P.head1, ["ORG_MEMBER"]), id)).state).toBe("executed");
  });

  it("after a stop a service, the maker and an ineligible person are refused, also without the option", async () => {
    const id = await approved();
    idp.set(P.chk, null);
    await engine.executeAsApprover(TIMER, id, trigger);
    engine.register("ref.late", { checkerRoles: ["ORG_CHECKER"], delayMinutes: 60 });
    const svc = (action: string) => kernel.mutate(TIMER, (tx) => engine.consumeIn(tx, id, action));
    expect(await code(engine.execute(TIMER, id))).toBe("IPB-UX-011");
    expect(await code(svc("ref.late"))).toBe("IPB-UX-011");
    expect(await code(engine.execute(user(P.maker, ["ORG_CHECKER"]), id))).toBe("IPB-SEC-007");
    expect(await code(engine.execute(user(P.wide, ["ORG_MEMBER"]), id))).toBe("IPB-UX-011");
    // An older process, which knows nothing of this, is refused by the database.
    const direct = (c: KernelContext, set: string) =>
      kernel
        .mutate(c, async (tx) => {
          tx.markAudited();
          await tx.query(`update tenancy.approval_request set ${set} where id = $1`, [id]);
        })
        .then(
          () => "stored",
          (e: Error & { cause?: Error }) => `${e.message} ${e.cause?.message ?? ""}`,
        );
    expect(await direct(TIMER, "state = 'executed'")).toMatch(/run by a person/);
    expect(await direct(maker(), "state = 'executed'")).toMatch(/run by a person/);
    expect(await direct(checker(), "run_stopped_at = null, run_stop_reason = null")).toMatch(
      /stop of approval request/,
    );
    expect(await direct(checker(), "run_delayed_as = null")).toMatch(/fixed when it is made/);
    expect(await direct(checker(), `approved_by = '${P.wide}'`)).toMatch(/approver of approval/);
    expect((await engine.execute(checker(), id)).state).toBe("executed");
  });

  it("a stopped request is cancelled as today", async () => {
    engine.register("ref.late", {
      checkerRoles: ["ORG_CHECKER"],
      delayMinutes: 60,
      runDelayedAs: "approver",
    });
    const id = await approved();
    idp.set(P.chk, null);
    await engine.executeAsApprover(TIMER, id, trigger);
    expect((await engine.cancel(maker(), id)).state).toBe("cancelled");
  });

  it("a fault is not a failed check: it throws, and the next attempt checks again", async () => {
    const id = await make("ref.late_level", [LEVELS[0]!]);
    await engine.decide(user(P.head1, ["ORG_MEMBER"]), id, "approve");
    await due(id);
    failWith = new Error("the mail server is down");
    await expect(engine.executeAsApprover(TIMER, id, trigger)).rejects.toThrow(/mail server/);
    expect((await row(id)).run_stopped_at).toBeNull();
    failWith = null;
    expect((await engine.executeAsApprover(TIMER, id, trigger)).state).toBe("executed");
  });

  it("the one who completed it is the approver, whoever decided first", async () => {
    engine.register("ref.two", {
      checkerRoles: ["FN:HEAD"],
      delayMinutes: 60,
      runDelayedAs: "approver",
    });
    const id = await make("ref.two", LEVELS);
    await engine.decide(user(P.head1, ["ORG_MEMBER"]), id, "approve");
    expect((await row(id)).approved_by).toBeNull();
    await engine.decide(user(P.head2, ["ORG_MEMBER"]), id, "approve");
    const r = await row(id);
    expect([r.approved_by, r.approved_level, r.approved_entity]).toEqual([P.head2, 2, "ent_2"]);
  });

  it("only the timers' service may ask for it; other actions run as before", async () => {
    const id = await approved();
    expect(await code(engine.executeAsApprover(checker(), id, trigger))).toBe("IPB-SEC-005");
    const plain = await make("ref.plain");
    const r = await engine.decide(checker(), plain, "approve");
    expect([r.runDelayedAs, r.approvedBy]).toEqual([null, null]);
    await due(plain);
    expect(await code(engine.executeAsApprover(TIMER, plain, trigger))).toBe("ConflictError");
    expect((await engine.execute(TIMER, plain)).state).toBe("executed");
  });

  it("needs a source for the person's roles, and is never for a mandate", () => {
    const bare = new ApprovalsEngine({ kernel, audit, product: "REF" });
    expect(() => bare.register("ref.x", { runDelayedAs: "approver" })).toThrow(/approverNow/);
    expect(() => engine.register("ref.x", { approverScope: async () => null })).toThrow(
      /runDelayedAs/,
    );
  });
});
