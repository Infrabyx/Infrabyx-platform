// The register of data principal requests on PostgreSQL, with the real Work Inbox and timers
// (Equator PR-EQ-026 (1); #345; R1-D-587).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { LocalKms, newId } from "@infrabyx/crypto";
import { FieldCrypto } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { InboxService, WorkflowTimers } from "@infrabyx/workflow";
import {
  RIGHTS_OUTER_DAYS,
  RightsRequests,
  type RightsErasure,
  type RightsImport,
  type RightsRequestsOptions,
} from "../index.js";

const DAY = 86_400_000;
const T = newId("tnt");
const OTHER = newId("tnt");
const DPO = newId("usr");
const DPO2 = newId("usr");
const OWNER = newId("usr");
const as = (id: string, roles: string[] = ["ORG_MEMBER"], tenant = T): KernelContext =>
  withTenant(tenant, roles, { principal: { id } });
const dpo = as(DPO, ["ORG_DPO"]);
const dpo2 = as(DPO2, ["ORG_DPO"]);
const service = withTenant(T, ["SVC_MOVE"], { principal: { id: "svc_move", type: "service" } });

let db: TestDatabase;
let inbox: InboxService;
let timers: WorkflowTimers;
let now: Date;
let settings: Record<string, unknown> = {};
let stepUp = true;
let ledger: Array<{ action: string; after?: unknown }> = [];
let events: Array<{ type: string; data: unknown }> = [];
const erasures = new Map<string, RightsErasure>();
let failing = false;
const kms = new LocalKms();

const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; name?: string }) => (e.code?.startsWith("IPB") ? e.code : (e.name ?? "")),
  );
const make = (over: Partial<RightsRequestsOptions> = {}, product = "EQR") =>
  new RightsRequests({
    kernel: db.kernel,
    audit: {
      record: (tx, e) => {
        ledger.push(e as never);
        return db.audit.record(tx, e);
      },
    },
    inbox,
    timers,
    kms,
    product,
    outbox: {
      publish: async (_tx, _s, e) => {
        events.push(e.envelope as never);
      },
    },
    settings: { get: async (_c, k) => settings[k] },
    deskRoles: ["ORG_DPO"],
    assertStepUp: () => {
      if (!stepUp) throw Object.assign(new Error("step up"), { code: "IPB-SEC-STEP" });
    },
    erasure: async (_tx, ref) => erasures.get(ref) ?? null,
    parts: [
      { key: "profile", load: async (_tx, ref) => ({ ref }) },
      { key: "case.notes", review: true, load: async () => ["about others"] },
      {
        key: "payments",
        load: async (tx: Tx) => {
          if (failing) await tx.query("select 1 / 0");
          return [];
        },
      },
    ],
    now: () => now,
    ...over,
  });
let desk: RightsRequests;

const user = async (id: string, roles: string[]) => {
  await db.admin.query(
    "insert into tenancy.user (id, idp_subject, status) values ($1, $2, 'active')",
    [id, `sub-${id}`],
  );
  await db.admin.query(
    "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, $3)",
    [T, id, roles],
  );
};
const items = async (id: string) =>
  (
    await db.admin.query<{ who: string; title: string }>(
      `select assignee_kind || ':' || assignee_id as who, title from workflow.inbox_item
        where record_ref = $1 and resolved_at is null order by created_at, assignee_id`,
      [id],
    )
  ).rows;
const timersOf = async (id: string) =>
  (
    await db.admin.query<{ kind: string; fire_at: Date; state: string }>(
      "select kind, fire_at, state from workflow.timer where ref = $1 order by kind",
      [id],
    )
  ).rows;
const days = (n: number, from = now) => new Date(from.getTime() + n * DAY);

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ($1, 'EQ', 'A'), ($2, 'EQ', 'B')",
    [T, OTHER],
  );
  inbox = new InboxService({ kernel: db.kernel, audit: db.audit, product: "EQR" });
  timers = new WorkflowTimers({ kernel: db.kernel, audit: db.audit });
  desk = make();
  await user(DPO, ["ORG_DPO"]);
  await user(DPO2, ["ORG_DPO"]);
  await user(OWNER, ["ORG_OWNER"]);
});
afterAll(async () => {
  await db?.end();
});
beforeEach(() => {
  now = new Date();
  settings = {};
  stepUp = true;
  failing = false;
  ledger = [];
  events = [];
});

describe("a person asks, and the desk answers", () => {
  it("two dates, one open request of a kind, sealed words, ids only elsewhere", async () => {
    const p = as(newId("usr"));
    const { request, joined } = await desk.receive(p, {
      kind: "grievance",
      text: "Nobody called me back",
    });
    expect(joined).toBe(false);
    expect(request).toMatchObject({ status: "open", outcome: null, version: 1 });
    expect(request.dueAt).toBe(days(30).toISOString());
    expect(request.outerDueAt).toBe(days(RIGHTS_OUTER_DAYS).toISOString());
    expect((await timersOf(request.id)).map((t) => [t.kind, t.fire_at.toISOString()])).toEqual([
      ["eqr.rights.due", days(23).toISOString()],
      ["eqr.rights.outer", days(85).toISOString()],
    ]);
    expect((await items(request.id)).map((i) => i.who)).toEqual(["role:ORG_DPO"]);
    const again = await desk.receive(p, { kind: "grievance", text: "They still have not called" });
    expect([again.joined, again.request.id, again.request.outerDueAt]).toEqual([
      true,
      request.id,
      request.outerDueAt,
    ]);
    expect((await desk.receive(p, { kind: "access", text: null })).joined).toBe(false);
    expect((await desk.mineOne(p, request.id)).entries.map((e) => [e.kind, e.text])).toEqual([
      ["request", "Nobody called me back"],
      ["request", "They still have not called"],
    ]);
    const raw = await db.admin.query("select * from consent.rights_entry where request_id = $1", [
      request.id,
    ]);
    expect(raw.rows).toHaveLength(2);
    for (const r of raw.rows as { body_enc: Buffer }[])
      expect(r.body_enc.toString("latin1")).not.toContain("call");
    expect(JSON.stringify([ledger, events, await items(request.id)])).not.toContain("called");
    expect(events[0]).toMatchObject({ data: { request_id: request.id, kind: "grievance" } });
  });

  it("a tenant's own key seals the words, asked for anew in each transaction (PR-FBX-917)", async () => {
    let keyId = "local:own:1";
    let asked = 0;
    const own = make(
      {
        cryptoIn: async (tx) => {
          asked++;
          expect(tx.ctx.tenantId).toBe(T);
          return new FieldCrypto({ kms, keyIdFor: () => keyId, alsoOpens: () => true });
        },
      },
      "OWN",
    );
    const p = as(newId("usr"));
    const { request } = await own.receive(p, { kind: "grievance", text: "The first of two" });
    keyId = "local:own:2";
    await own.receive(p, { kind: "grievance", text: "The second of two" });
    const raw = await db.admin.query<{ body_key_id: string }>(
      "select body_key_id from consent.rights_entry where request_id = $1 order by seq",
      [request.id],
    );
    expect(raw.rows.map((r) => r.body_key_id)).toEqual(["local:own:1", "local:own:2"]);
    asked = 0;
    expect((await own.mineOne(p, request.id)).entries.map((e) => e.text)).toEqual([
      "The first of two",
      "The second of two",
    ]);
    expect(asked).toBe(1);
  });

  it("two sends at once make one request", async () => {
    const p = as(newId("usr"));
    const r = await Promise.all(
      [1, 2, 3].map(() => desk.receive(p, { kind: "access", text: null })),
    );
    expect(new Set(r.map((x) => x.request.id)).size).toBe(1);
    expect(r.filter((x) => !x.joined)).toHaveLength(1);
  });

  it("a question stops the tenant's own date, never the outer one; the answer moves it on", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "correction", text: "My address is wrong" });
    const q = await desk.ask(dpo, request.id, { version: 1, text: "Which address?" });
    expect(q.status).toBe("waiting");
    expect((await items(request.id)).map((i) => i.who)).toEqual([`user:${p.principal.id}`]);
    expect(await code(desk.ask(dpo, request.id, { version: 2, text: "And again?" }))).toBe(
      "ConflictError",
    );
    now = days(10);
    const a = await desk.answer(p, request.id, "The one on the invoice");
    expect([a.status, a.dueAt, a.outerDueAt]).toEqual([
      "open",
      new Date(Date.parse(request.dueAt) + 10 * DAY).toISOString(),
      request.outerDueAt,
    ]);
    await desk.ask(dpo, request.id, { version: 3, text: "Which invoice?" });
    now = days(75);
    const late = await desk.answer(p, request.id, "The first one");
    expect(late.dueAt).toBe(late.outerDueAt);
    expect(await code(desk.answer(p, request.id, "More"))).toBe("ConflictError");
  });

  it("settings shorten both dates, and a value past 90 days is refused", async () => {
    settings = { "priv.requests.answer_days": 15, "priv.requests.outer_days": 10 };
    const { request } = await desk.receive(as(newId("usr")), { kind: "access", text: null });
    expect([request.dueAt, request.outerDueAt]).toEqual([
      days(10).toISOString(),
      days(10).toISOString(),
    ]);
    settings = { "priv.requests.outer_days": 120 };
    expect(await code(desk.receive(as(newId("usr")), { kind: "access", text: null }))).toBe(
      "IPB-UX-016",
    );
    settings = {};
  });

  it("what is refused at the door", async () => {
    const p = as(newId("usr"));
    const n = { name: "A Person", relationship: "sister", contact: "+91 9000000000" };
    expect(await code(desk.receive(p, { kind: "grievance", text: "short" }))).toBe("IPB-CMS-001");
    expect(await code(desk.receive(p, { kind: "nomination", text: null }))).toBe("IPB-CMS-001");
    expect(await code(desk.receive(p, { kind: "access", text: null, nominee: n }))).toBe(
      "IPB-CMS-001",
    );
    expect(await code(desk.receive(p, { kind: "access", text: "my number 2345 6789 0124" }))).toBe(
      "IPB-CMS-001",
    );
    expect(await code(desk.receive(service, { kind: "access", text: null }))).toBe("IPB-SEC-004");
    expect((await desk.receive(p, { kind: "nomination", text: null, nominee: n })).joined).toBe(
      false,
    );
  });

  it("nobody reads or touches another person's request, in this tenant or another", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "access", text: null });
    const q = as(newId("usr"));
    expect(await desk.mine(q)).toEqual([]);
    for (const c of [q, as(p.principal.id, ["ORG_MEMBER"], OTHER)]) {
      expect(await code(desk.mineOne(c, request.id))).toBe("NotFoundError");
      expect(await code(desk.withdraw(c, request.id))).toBe("NotFoundError");
    }
    expect(await code(desk.detail(q, request.id))).toBe("IPB-UX-011");
    expect(await code(desk.queue(q))).toBe("IPB-UX-011");
    expect(await code(desk.detail(as(DPO, ["ORG_DPO"], OTHER), request.id))).toBe("NotFoundError");
    const agent = withTenant(T, ["ORG_DPO"], { principal: { id: "agt_x", type: "agent" } });
    expect(
      await code(
        desk.reply(agent, request.id, {
          version: 1,
          outcome: "fulfilled",
          text: "Here it is, all.",
        }),
      ),
    ).toBe("IPB-SEC-004");
  });

  it("the desk never answers its own request, under either id", async () => {
    const { request } = await desk.receive(dpo, { kind: "access", text: null });
    const reply = {
      version: 1,
      outcome: "refused",
      reason: "not_a_right",
      text: "No, not this time.",
    } as const;
    expect(await code(desk.reply(dpo, request.id, reply))).toBe("IPB-SEC-007");
    expect(await code(desk.detail(as(`sub-${DPO}`, ["ORG_DPO"]), request.id))).toBe("IPB-SEC-007");
    expect((await desk.queue(dpo)).find((x) => x.id === request.id)?.own).toBe(true);
    expect((await desk.reply(dpo2, request.id, reply)).outcome).toBe("refused");
    expect((await timersOf(request.id)).map((t) => t.state)).toEqual(["cancelled", "cancelled"]);
    expect(await code(desk.reply(dpo2, request.id, { ...reply, version: 2 }))).toBe(
      "ConflictError",
    );
    // A customer known by another reference is recognised by the product's own rule.
    const cust = await desk.receive(as("cust-77"), { kind: "access", text: null });
    const linked = make({ isSelf: (_tx, ref) => ref === "cust-77" }, "EQA");
    expect(await code(linked.detail(dpo, cust.request.id))).toBe("IPB-SEC-007");
  });

  it("withdrawing is the person's own, and a new request may follow", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "access", text: null });
    expect(await desk.withdraw(p, request.id)).toMatchObject({
      status: "closed",
      outcome: "withdrawn",
    });
    expect(await items(request.id)).toEqual([]);
    expect(await code(desk.withdraw(p, request.id))).toBe("ConflictError");
    expect((await desk.receive(p, { kind: "access", text: null })).joined).toBe(false);
  });
});

describe("an erasure needs two people and never runs from here", () => {
  it("is closed as done only against the product's own approved erasure of this person", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "erasure", text: null });
    const reply = (ref?: string) =>
      desk.reply(dpo, request.id, {
        version: 1,
        outcome: "fulfilled",
        text: "Your data was erased.",
        ...(ref ? { erasureRef: ref } : {}),
      });
    const e = { personRef: p.principal.id, approvedBy: [DPO2], completedAt: now };
    erasures.set("e_other", { ...e, personRef: "usr_someone" });
    erasures.set("e_open", { ...e, completedAt: null });
    erasures.set("e_nobody", { ...e, approvedBy: [] });
    erasures.set("e_mine", { ...e, approvedBy: [DPO2, DPO] });
    erasures.set("e_self", { ...e, approvedBy: [p.principal.id] });
    erasures.set("e_ok", e);
    for (const ref of [undefined, "e_none", "e_other", "e_open", "e_nobody"])
      expect(await code(reply(ref)), String(ref)).toBe("IPB-CMS-001");
    expect(await code(reply("e_mine"))).toBe("IPB-SEC-007");
    expect(await code(reply("e_self"))).toBe("IPB-SEC-007");
    // The other id of the same person: the caller here signs in by subject.
    const bySub = as(`sub-${DPO}`, ["ORG_DPO"]);
    expect(
      await code(
        desk.reply(bySub, request.id, {
          version: 1,
          outcome: "fulfilled",
          text: "Your data was erased.",
          erasureRef: "e_mine",
        }),
      ),
    ).toBe("IPB-SEC-007");
    expect((await reply("e_ok")).outcome).toBe("fulfilled");
    expect(ledger.at(-1)).toBeDefined();
    const row = await db.admin.query(
      "select erasure_ref, erasure_approved_by, closed_by from consent.rights_request where id = $1",
      [request.id],
    );
    expect(row.rows).toEqual([
      { erasure_ref: "e_ok", erasure_approved_by: [DPO2], closed_by: DPO },
    ]);
  });

  it("without the product's look-up it can only be refused, with a reason", async () => {
    const none = make({ erasure: undefined as never }, "EQB");
    const { request } = await none.receive(as(newId("usr")), { kind: "erasure", text: null });
    const r = { version: 1, text: "We must keep these records." };
    expect(
      await code(none.reply(dpo, request.id, { ...r, outcome: "fulfilled", erasureRef: "e_ok" })),
    ).toBe("IPB-CMS-001");
    expect(await code(none.reply(dpo, request.id, { ...r, outcome: "refused" }))).toBe(
      "IPB-CMS-001",
    );
    expect(
      (await none.reply(dpo, request.id, { ...r, outcome: "refused", reason: "legal_obligation" }))
        .reason,
    ).toBe("legal_obligation");
  });
});

describe("the summary of an access request", () => {
  const granted = async (over: Record<string, unknown> = {}, codeOnly = false) => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "access", text: null, codeOnly });
    await desk.reply(dpo, request.id, {
      version: 1,
      outcome: "fulfilled",
      text: "Your summary is ready.",
      ...(codeOnly ? {} : { releaseParts: ["case.notes"] }),
      ...over,
    });
    return { p, id: request.id };
  };

  it("comes after a step-up, for seven days, and is in the ledger without its content", async () => {
    const { p, id } = await granted();
    stepUp = false;
    expect(await code(desk.summary(p, id))).toBe("IPB-SEC-STEP");
    stepUp = true;
    expect(await desk.summary(p, id)).toMatchObject({
      complete: true,
      parts: [
        { key: "profile", state: "ok", data: { ref: p.principal.id } },
        { key: "case.notes", state: "ok" },
        { key: "payments", state: "ok" },
      ],
    });
    expect(ledger.at(-1)).toMatchObject({
      action: "consent.rights.summary",
      after: { complete: true, parts: ["profile:ok", "case.notes:ok", "payments:ok"] },
    });
    expect(JSON.stringify(ledger)).not.toContain("about others");
    expect(await code(desk.summary(as(newId("usr")), id))).toBe("NotFoundError");
    now = days(8);
    expect(await code(desk.summary(p, id))).toBe("ConflictError");
  });

  it("a part that fails, or that the desk holds back, is named and never called complete", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "access", text: null });
    expect((await desk.preview(dpo, request.id)).parts[1]).toMatchObject({
      data: ["about others"],
    });
    const text = "One part names other people.";
    expect(
      await code(desk.reply(dpo, request.id, { version: 1, outcome: "fulfilled", text })),
    ).toBe("IPB-CMS-001");
    expect(
      await code(
        desk.reply(dpo, request.id, {
          version: 1,
          outcome: "partly_fulfilled",
          reason: "other_people",
          text,
          releaseParts: ["payments"],
        }),
      ),
    ).toBe("IPB-CMS-001");
    await desk.reply(dpo, request.id, {
      version: 1,
      outcome: "partly_fulfilled",
      reason: "other_people",
      text,
    });
    failing = true;
    const s = await desk.summary(p, request.id);
    expect(s.complete).toBe(false);
    expect(s.parts.map((x) => [x.key, x.state, x.data !== undefined])).toEqual([
      ["profile", "ok", true],
      ["case.notes", "held", false],
      ["payments", "failed", false],
    ]);
    expect(await code(desk.preview(dpo, request.id))).toBe("ConflictError");
  });

  it("is not there for a request made with a one-time code", async () => {
    const { p, id } = await granted({}, true);
    expect((await desk.mineOne(p, id)).summaryUntil).toBeNull();
    expect(await code(desk.summary(p, id))).toBe("ConflictError");
  });
});

describe("reminders", () => {
  const due = (id: string) =>
    db.admin.query(
      "update workflow.timer set fire_at = now() - interval '1 minute' where ref = $1",
      [id],
    );

  it("go to the desk, and to every owner while nobody can answer", async () => {
    const { request } = await desk.receive(as(newId("usr")), { kind: "access", text: null });
    now = days(86);
    await due(request.id);
    await timers.tick();
    expect((await items(request.id)).map((i) => i.who)).toEqual([
      "role:ORG_DPO",
      "role:ORG_DPO",
      "role:ORG_DPO",
    ]);
    // The only data protection officer left asks about themself: nobody else can answer.
    await db.admin.query(`update tenancy."user" set status = 'disabled' where id = $1`, [DPO2]);
    try {
      now = new Date();
      const own = await desk.receive(dpo, { kind: "correction", text: "My name is misspelt" });
      const told = await items(own.request.id);
      expect(told.map((i) => i.who)).toEqual(["role:ORG_OWNER"]);
      expect(told[0]!.title).toContain("appoint a data protection officer");
    } finally {
      await db.admin.query(`update tenancy."user" set status = 'active' where id = $1`, [DPO2]);
    }
  });

  it("the queue puts the nearest outer date first and names nobody", async () => {
    const p = as(newId("usr"));
    const old = await desk.receive(p, { kind: "grievance", text: "Something went wrong" });
    now = days(86);
    const q = await desk.queue(dpo);
    const mine = q.find((x) => x.id === old.request.id)!;
    expect(mine).toMatchObject({ pinned: true, overdue: true, person: p.principal.id.slice(-6) });
    expect(JSON.stringify(q)).not.toContain(p.principal.id);
  });
});

describe("moving a register over", () => {
  const old = (over: Partial<RightsImport> = {}): RightsImport => ({
    sourceRef: `dsr_${newId("usr").slice(4)}`,
    personRef: newId("usr"),
    kind: "correction",
    createdAt: days(-20),
    outerDueAt: days(70),
    dueAt: days(10),
    waitingSince: null,
    entries: [
      { kind: "request", authorRef: "usr_a", at: days(-20), text: "Correct my name" },
      { kind: "question", authorRef: "usr_b", at: days(-19), text: "How is it spelt?" },
    ],
    ...over,
  });

  it("keeps every date and word, once", async () => {
    const i = old();
    const a = await desk.importOpen(service, i);
    expect(a.created).toBe(true);
    expect(await desk.importOpen(service, i)).toEqual({ id: a.id, created: false });
    const d = await desk.mineOne(as(i.personRef), a.id);
    expect([d.createdAt, d.dueAt, d.outerDueAt]).toEqual([
      i.createdAt.toISOString(),
      i.dueAt.toISOString(),
      i.outerDueAt.toISOString(),
    ]);
    expect(d.entries.map((e) => [e.text, e.at])).toEqual(
      i.entries.map((e) => [e.text, e.at.toISOString()]),
    );
    expect(await code(desk.importOpen(service, old({ personRef: i.personRef })))).toBe(
      "ConflictError",
    );
    expect(await code(desk.importOpen(dpo, old()))).toBe("IPB-SEC-004");
    const w = await desk.importOpen(service, old({ waitingSince: days(-2) }));
    expect(await items(w.id)).toEqual([]);
  });
});

describe("one person under two references, and the edges a second reader found", () => {
  const sub = (id: string, roles: string[]) => as(`sub-${id}`, roles);
  const token = (id: string, roles: string[]): KernelContext =>
    withTenant(T, roles, { principal: { id, subject: `sub-${id}` } });
  const refuse = { outcome: "refused", reason: "not_a_right", text: "No, not this time." } as const;

  it("whoever approved an erasure under one id cannot close it under the other", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "erasure", text: null });
    const close = (c: KernelContext, erasureRef: string) =>
      desk.reply(c, request.id, {
        version: 1,
        outcome: "fulfilled",
        text: "Your data was erased.",
        erasureRef,
      });
    erasures.set("x_sub", {
      personRef: p.principal.id,
      approvedBy: [`sub-${DPO}`],
      completedAt: now,
    });
    erasures.set("x_id", { personRef: p.principal.id, approvedBy: [DPO], completedAt: now });
    for (const c of [dpo, sub(DPO, ["ORG_DPO"]), token(DPO, ["ORG_DPO"])])
      for (const ref of ["x_sub", "x_id"]) expect(await code(close(c, ref))).toBe("IPB-SEC-007");
    expect((await close(dpo2, "x_sub")).outcome).toBe("fulfilled");
    const row = await db.admin.query(
      "select erasure_approved_by from consent.rights_request where id = $1",
      [request.id],
    );
    expect(row.rows).toEqual([{ erasure_approved_by: [DPO] }]);
  });

  it("an erasure from before the request, or dated ahead, does not answer it", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "erasure", text: null });
    for (const at of [days(-300), days(1)]) {
      erasures.set("x_when", { personRef: p.principal.id, approvedBy: [DPO2], completedAt: at });
      expect(
        await code(
          desk.reply(dpo, request.id, {
            version: 1,
            outcome: "fulfilled",
            text: "Your data was erased.",
            erasureRef: "x_when",
          }),
        ),
      ).toBe("IPB-CMS-001");
    }
  });

  it("a person who asked before they had an account finds their request, and cannot answer it", async () => {
    const id = newId("usr");
    const { request } = await desk.receive(sub(id, ["ORG_MEMBER"]), { kind: "access", text: null });
    await user(id, ["ORG_DPO"]);
    const later = token(id, ["ORG_DPO"]);
    expect(await code(desk.reply(later, request.id, { version: 1, ...refuse }))).toBe(
      "IPB-SEC-007",
    );
    expect((await desk.mine(later)).map((r) => r.id)).toEqual([request.id]);
    const more = await desk.receive(later, { kind: "access", text: "And my orders" });
    expect([more.joined, more.request.id]).toEqual([true, request.id]);
    await db.admin.query("update tenancy.user set status = 'disabled' where id = $1", [id]);
  });

  it("the inbox knows staff whose token has no user id: hidden from them, answered to them", async () => {
    const me = sub(DPO, ["ORG_DPO"]);
    const { request } = await desk.receive(me, { kind: "access", text: null });
    const seen = async (c: KernelContext) =>
      (await inbox.list(c, { recordRef: request.id })).map((i) => i.title);
    expect(await seen(me)).toEqual([]);
    expect(await seen(dpo2)).toHaveLength(1);
    const maker = await db.admin.query(
      "select maker_id from workflow.inbox_item where record_ref = $1",
      [request.id],
    );
    expect(maker.rows).toEqual([{ maker_id: request.id }]);
    await desk.reply(dpo2, request.id, { version: 1, ...refuse });
    expect(await seen(me)).toEqual(["Read the reply to your data request"]);
  });

  it("a sole owner without a data protection officer is told about their own request", async () => {
    await db.admin.query("update tenancy.user set status = 'disabled' where id = any($1)", [
      [DPO, DPO2],
    ]);
    try {
      const owner = as(OWNER, ["ORG_OWNER"]);
      const { request } = await desk.receive(owner, { kind: "access", text: null });
      expect(await inbox.list(owner, { recordRef: request.id })).toHaveLength(1);
    } finally {
      await db.admin.query("update tenancy.user set status = 'active' where id = any($1)", [
        [DPO, DPO2],
      ]);
    }
  });

  it("a summary without parts, or of a request partly fulfilled, is never complete", async () => {
    for (const parts of [[], [{ key: "profile", load: async () => 1 }]]) {
      const r = make({ parts }, parts.length ? "EQC" : "EQD");
      const p = as(newId("usr"));
      const { request } = await r.receive(p, { kind: "access", text: null });
      await r.reply(dpo, request.id, {
        version: 1,
        text: "Some of it is on hold.",
        ...(parts.length
          ? { outcome: "partly_fulfilled", reason: "legal_hold" }
          : { outcome: "fulfilled" }),
      });
      expect((await r.summary(p, request.id)).complete).toBe(false);
    }
  });

  it("a question close to the final date leaves the desk's warning", async () => {
    const { request } = await desk.receive(as(newId("usr")), { kind: "access", text: null });
    now = days(86);
    await desk.ask(dpo, request.id, { version: 1, text: "Which account?" });
    expect((await items(request.id)).map((i) => i.title)).toContain(
      "The final date of a data request is near",
    );
  });

  it("a timer set again while it fires keeps its new time", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "access", text: null });
    const later = days(40);
    timers.on("eqr.probe.again", async (c, t) => {
      await db.kernel.mutate(c, async (tx) => {
        await timers.schedule(tx, "eqr.probe.again", t.ref, later);
        await db.audit.record(tx, { action: "test.x", resourceType: "x", resourceId: "x" });
      });
      return "done";
    });
    await db.kernel.mutate(p, async (tx) => {
      await timers.schedule(tx, "eqr.probe.again", request.id, days(-1));
      await db.audit.record(tx, { action: "test.x", resourceType: "x", resourceId: "x" });
    });
    expect(await timers.fire(T, "eqr.probe.again", request.id)).toBe(true);
    expect((await timersOf(request.id)).find((t) => t.kind === "eqr.probe.again")).toMatchObject({
      state: "scheduled",
      fire_at: later,
    });
  });

  it("a repeated import still changes nothing after the person asked again", async () => {
    const i: RightsImport = {
      sourceRef: "dsr_again",
      personRef: newId("usr"),
      kind: "access",
      createdAt: days(-5),
      outerDueAt: days(80),
      dueAt: days(20),
      waitingSince: null,
      entries: [{ kind: "request", authorRef: "usr_a", at: days(-5), text: null }],
    };
    const a = await desk.importOpen(service, i);
    await desk.withdraw(as(i.personRef), a.id);
    await desk.receive(as(i.personRef), { kind: "access", text: null });
    expect(await desk.importOpen(service, i)).toEqual({ id: a.id, created: false });
  });
});

describe("the database holds the rules by itself", () => {
  it("refuses a delete, a moved date, a changed or reopened request, and self-closing", async () => {
    const p = as(newId("usr"));
    const { request } = await desk.receive(p, { kind: "erasure", text: null });
    const run = (sql: string) =>
      code(
        db.kernel.mutate(dpo, async (tx) => {
          await tx.query(sql, [request.id]);
          await db.audit.record(tx, { action: "test.x", resourceType: "x", resourceId: "x" });
        }),
      ).then((c) => c !== null);
    const set = (s: string) =>
      `update consent.rights_request set version = version + 1, ${s} where id = $1`;
    const closed = "status = 'closed', closed_at = now()";
    for (const sql of [
      "delete from consent.rights_request where id = $1",
      "delete from consent.rights_entry where request_id = $1",
      "update consent.rights_entry set seq = 9 where request_id = $1",
      set("outer_due_at = outer_due_at + interval '1 day'"),
      set("own_due_at = own_due_at - interval '1 day'"),
      set("person_ref = 'usr_other'"),
      set(`${closed}, outcome = 'refused', reason = 'not_a_right', closed_by = person_ref`),
      set(`${closed}, outcome = 'fulfilled', closed_by = '${DPO}'`),
      set(
        `${closed}, outcome = 'fulfilled', closed_by = '${DPO}', erasure_ref = 'e', erasure_approved_by = array['${DPO}']`,
      ),
      set(`${closed}, outcome = 'withdrawn', closed_by = '${DPO}'`),
    ])
      expect(await run(sql), sql).toBe(true);
    await desk.withdraw(p, request.id);
    expect(
      await run(set("status = 'open', outcome = null, closed_at = null, closed_by = null")),
    ).toBe(true);
    expect(
      await run(
        `insert into consent.rights_entry (id, tenant_id, request_id, seq, kind, author_ref, body_enc, body_key_id, body_alg)
         values ('${newId("rre")}', '${T}', $1, 5, 'request', 'x', '\\x00', 'k', 'aes-256-gcm')`,
      ),
    ).toBe(true);
  });
});
