// Legal holds and the fixed lock of files (docs/phases/R1-keeping-periods-plan.md; R1-D-726), against a
// real database and the memory STORAGE.
import { recordClasses } from "@infrabyx/contracts/keeping";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { newId, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/fakes";
import {
  FileLocks,
  keepingCheck,
  LegalHolds,
  lockUntil,
  type FileLockOptions,
} from "@infrabyx/tenancy";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startPostgres, type TestDatabase } from "./postgres.js";

const [A, B] = ["tnt_keepa", "tnt_keepb"];
const DAY = 86_400_000;
const PEOPLE: Record<string, [string, string]> = {
  usr_owner: [A, "ORG_OWNER"],
  usr_admin: [A, "ORG_ADMIN"],
  usr_check: [A, "ORG_CHECKER"],
  usr_third: [A, "ORG_ADMIN"],
  usr_maker: [A, "ORG_MAKER"],
  usr_other: [B, "ORG_OWNER"],
};
const ID = Object.fromEntries(Object.keys(PEOPLE).map((n) => [n, newId("usr")]));
const confirmed = { by: "counsel", on: "2026-12-01" };
const period = (countsFrom: string, over: object = {}) => ({
  source: { text: "An example rule", readOn: "2026-12-01" },
  confirmed,
  countsFrom,
  keep: { count: 3, unit: "years" as const },
  ...over,
});
const classes = recordClasses([
  { class: "example.order", name: "Orders", periods: [period("completion")], atEnd: "review" },
  { class: "example.letter", name: "Letters", periods: [period("filing")], atEnd: "erase" },
  {
    class: "example.unread",
    name: "Not read by counsel",
    periods: [period("filing", { confirmed: null })],
    atEnd: "erase",
  },
]);

let db: TestDatabase;
let holds: LegalHolds;
let storage: MemoryStorage;
let locks: FileLocks;
let clock: number;
const at = (id: string, over: Partial<KernelContext> = {}): KernelContext => ({
  tenantId: PEOPLE[id]![0],
  principal: { id: ID[id]!, type: "user", roles: [PEOPLE[id]![1]] },
  ...over,
});
const job = (tenantId = A): KernelContext => ({
  tenantId,
  principal: { id: "svc_tenant_job", type: "service", roles: ["SVC_TENANT_JOB"] },
});
const claims = (id: string): VerifiedClaims =>
  ({
    sub: `sub-${id}`,
    uid: ID[id]!,
    tid: PEOPLE[id]![0],
    typ: "user",
    auth_time: Math.floor(clock / 1000),
  }) as VerifiedClaims;
const key = () => `tenant/${A}/orders/${ulid()}.pdf`;
const body = new TextEncoder().encode("a letter");
const meta = { bucketClass: "REGULATED" as const };
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "went through",
    (e: { meta?: { refusal?: string }; code?: string; name: string }) =>
      e.meta?.refusal ?? e.code ?? e.name,
  );
const make = (over: Partial<FileLockOptions> = {}) =>
  new FileLocks({
    kernel: db.kernel,
    audit: db.audit,
    storage,
    classes,
    holds,
    now: () => clock,
    ...over,
  });
const start = async (recordClass: string) => {
  const c = await locks.askStart(at("usr_admin"), claims("usr_admin"), {
    recordClass,
    why: "The board decided it",
  });
  return locks.approveStart(at("usr_check"), claims("usr_check"), c.id);
};
const sql = (ctx: KernelContext, text: string, values: unknown[] = []) =>
  db.kernel.mutate(
    ctx,
    async (tx) => {
      const r = await tx.query(text, values);
      tx.markAudited();
      return r;
    },
    { action: "test.sql" },
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values ($1, 'LD', 'A'), ($2, 'LD', 'B')`,
    [A, B],
  );
  for (const [id, [tenant, role]] of Object.entries(PEOPLE)) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      ID[id],
      `sub-${id}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, array[$3])",
      [tenant, ID[id], role],
    );
  }
  holds = new LegalHolds({ kernel: db.kernel, audit: db.audit });
});
beforeEach(() => {
  clock = Date.now();
  storage = new MemoryStorage(() => new Date(clock));
  locks = make();
});
afterAll(() => db?.end());

describe("a legal hold", () => {
  let left: string[] = [];
  const ask = (ctx: KernelContext, records: { id: string; subjectRefs: string[] }[]) =>
    db.kernel.read(ctx, (tx) => {
      left = [];
      return holds.cleanUpCheck((x) => left.push(...x.ids))(
        { tenantId: ctx.tenantId, resourceType: "feedback.item", records },
        tx,
      );
    });
  const erasure = {
    id: "ers_x",
    tenantId: A,
    kind: "account" as const,
    targets: ["c1"],
    cutoff: null,
  };

  it("keeps a class, a record, a person or everything, until a second person agrees", async () => {
    const records = [
      { id: "r1", subjectRefs: ["usr_1"] },
      { id: "r2", subjectRefs: [] },
    ];
    const cases = [
      [{ holds: "all" }, ["r1", "r2"]],
      [{ holds: "class", ref: "feedback.item" }, ["r1", "r2"]],
      [{ holds: "class", ref: "example.order" }, []],
      [{ holds: "record", ref: "r2" }, ["r2"]],
      [{ holds: "person", ref: "usr_1" }, ["r1"]],
    ] as const;
    for (const [scope, held] of cases) {
      const h = await holds.place(at("usr_owner"), scope, "Letter of the court of 1 Dec");
      expect(await ask(job(), records)).toEqual(held);
      expect(left).toEqual(held); // what the job left out, for its report (PR-FBX-919)
      // Another tenant knows nothing of it.
      expect(await ask(job(B), records)).toEqual([]);
      expect(await refusal(holds.lift(at("usr_admin"), h.id))).toBe("not_asked");
      await holds.askLift(at("usr_admin"), h.id, "The case is over");
      expect(await refusal(holds.lift(at("usr_admin"), h.id))).toBe("same_person");
      expect(await refusal(holds.lift(at("usr_owner"), h.id))).toBe("placed_it");
      expect(await ask(job(), records)).toEqual(held);
      expect((await holds.lift(at("usr_check"), h.id)).lifted?.by).toBe(ID.usr_check);
      expect(await ask(job(), records)).toEqual([]);
    }
    expect(await holds.list(at("usr_owner"))).toEqual([]);
    expect(await holds.list(at("usr_owner"), { lifted: true })).toHaveLength(cases.length);
  });

  it("stops every erasure, unless the product knows that it is about something else", async () => {
    const check = (c = holds.erasureCheck()) => db.kernel.read(job(), (tx) => c(tx, erasure));
    expect(await check()).toBe("clear");
    const h = await holds.place(at("usr_owner"), { holds: "record", ref: "r9" }, "A case");
    expect(await check()).toBe("stop");
    expect(await check(holds.erasureCheck(async (_tx, x) => x.id !== h.id))).toBe("clear");
    await holds.askLift(at("usr_admin"), h.id, "It is over");
    await holds.lift(at("usr_check"), h.id);
  });

  it("is placed by a person with the role, and nobody changes or lifts it with SQL", async () => {
    const place = (ctx: KernelContext) => refusal(holds.place(ctx, { holds: "all" }, "A case"));
    expect(await place(at("usr_maker"))).toBe("role");
    expect(await place(job())).toBe("not_a_person");
    // The kernel refuses break-glass before anybody is asked.
    expect(await place(at("usr_owner", { breakGlassGrantId: "bg_1" }))).toBe("IPB-SEC-009");
    // An address or a name is no id.
    expect(
      await refusal(
        holds.place(at("usr_owner"), { holds: "person", ref: "a@example.test" }, "A case"),
      ),
    ).toBe("23514");
    const h = await holds.place(at("usr_owner"), { holds: "class", ref: "x.y" }, "A case");
    const lift = `lifted_by = '${ID.usr_owner}', lifted_at = now()`;
    for (const set of [
      `${lift}, lift_asked_by = '${ID.usr_admin}', lift_asked_at = now(), lift_why = 'over'`,
      `lift_asked_by = '${ID.usr_admin}', lift_asked_at = now(), lift_why = 'over'`,
      "why = 'another'",
    ])
      expect(
        await refusal(
          sql(at("usr_owner"), `update tenancy.legal_hold set ${set} where id = $1`, [h.id]),
        ),
      ).toMatch(/42501|23514/);
    expect(await refusal(sql(at("usr_owner"), "delete from tenancy.legal_hold"))).toBe("42501");
    await holds.askLift(at("usr_admin"), h.id, "It is over");
    await holds.lift(at("usr_check"), h.id);
  });
});

describe("who lifts a hold, and who may be named (owner answer #397)", () => {
  const some = (...ids: string[]) =>
    new LegalHolds({
      kernel: db.kernel,
      audit: db.audit,
      people: async () =>
        ids.map((id) => ({
          id: ID[id]!,
          subject: `sub-${id}`,
          roles: [PEOPLE[id]![1]],
          rolesSince: {},
        })),
    });

  it("is two people who did not place it; a workspace with too few is told so", async () => {
    const h = await holds.place(at("usr_owner"), { holds: "class", ref: "x.two" }, "A case");
    expect(await refusal(holds.askLift(at("usr_owner"), h.id, "Over"))).toBe("placed_it");
    const few = some("usr_owner", "usr_admin");
    expect(await refusal(few.askLift(at("usr_admin"), h.id, "It is over"))).toBe("too_few_people");
    expect(await refusal(few.askLift(at("usr_owner"), h.id, "It is over"))).toBe("too_few_people");
    // PostgreSQL refuses the one who placed it as well.
    const set = `lift_asked_by = '${ID.usr_owner}', lift_asked_at = now(), lift_why = 'over'`;
    expect(
      await refusal(
        sql(at("usr_owner"), `update tenancy.legal_hold set ${set} where id = $1`, [h.id]),
      ),
    ).toBe("23514");
    await holds.askLift(at("usr_admin"), h.id, "It is over");
    // Somebody asked and has left since: one more person is enough.
    await some("usr_owner", "usr_check").lift(at("usr_check"), h.id);
    expect(await holds.list(at("usr_owner"))).toEqual([]);
  });

  it("a product names fewer of the roles, never others", async () => {
    const deps = { kernel: db.kernel, audit: db.audit };
    const owners = new LegalHolds({ ...deps, roles: ["ORG_OWNER"] });
    expect(await refusal(owners.place(at("usr_admin"), { holds: "all" }, "A case"))).toBe("role");
    expect(() => new LegalHolds({ ...deps, roles: ["ORG_MAKER"] })).toThrow(/only roles among/);
    expect(() => new LegalHolds({ ...deps, roles: [] })).toThrow(/name one/);
    expect(() => make({ roles: ["ORG_OWNER", "ORG_MAKER"] })).toThrow(/only roles among/);
    expect(() => make({ roles: ["ORG_CHECKER"] })).toThrow(/who can ask/);
    const l = make({ roles: ["ORG_OWNER", "ORG_CHECKER"] });
    const d = { recordClass: "example.letter", why: "The board decided it" };
    expect(await refusal(l.askStart(at("usr_admin"), claims("usr_admin"), d))).toBe("role");
  });
});

describe("the lock of files", () => {
  it("is off until two people start it, for a class that counsel has read", async () => {
    const put = () =>
      locks.put(job(), {
        key: key(),
        recordClass: "example.order",
        body,
        meta,
        facts: { completion: "2026-12-01" },
      });
    expect(await refusal(put())).toBe("file_lock_off");
    expect(storage.objects.size).toBe(0);
    const ask = (id: string, recordClass: string) =>
      locks.askStart(at(id), claims(id), { recordClass, why: "The board decided it" });
    expect(await refusal(ask("usr_admin", "example.unread"))).toBe("period_not_confirmed");
    expect(await refusal(ask("usr_check", "example.order"))).toBe("role");
    clock += 10 * 60_000;
    const old = { ...claims("usr_admin"), auth_time: Math.floor(clock / 1000) - 600 };
    expect(
      await refusal(
        locks.askStart(at("usr_admin"), old, { recordClass: "example.order", why: "The board" }),
      ),
    ).toBe("fresh_sign_in");
    const c = await ask("usr_admin", "example.order");
    expect(await refusal(ask("usr_owner", "example.order"))).toMatch(/Conflict|409|IPB/);
    expect(await refusal(locks.approveStart(at("usr_admin"), claims("usr_admin"), c.id))).toBe(
      "same_person",
    );
    expect(await refusal(put())).toBe("file_lock_off");
    // With SQL the asker does not get it through either.
    expect(
      await refusal(
        sql(
          at("usr_admin"),
          `update tenancy.file_lock_choice set approved_by = '${ID.usr_admin}', approved_at = now()`,
        ),
      ),
    ).toMatch(/42501|23514/);
    expect((await locks.approveStart(at("usr_check"), claims("usr_check"), c.id)).state).toBe("on");
    expect(await locks.isOn(job(), "example.order")).toBe(true);
    expect(await locks.isOn(job(B), "example.order")).toBe(false);
    const f = await put();
    expect(f.keptUntil).toBe("2029-12-01");
    expect(f.lockedUntil.getTime()).toBe(clock + 366 * DAY);
    expect((await storage.retentionOf(f.key)).mode).toBe("COMPLIANCE");
  });

  it("is lengthened before it ends, to the last day and no further", async () => {
    const k = key();
    const f = { recordClass: "example.order", body, meta };
    await locks.put(job(), { key: k, ...f, facts: { completion: "2026-12-01" } });
    expect(await locks.extendDue(job())).toMatchObject({ failed: [] });
    const untilOf = async () => Date.parse((await storage.retentionOf(k)).retainUntil!);
    const first = await untilOf();
    // Thirty days before the end of each lock.
    for (let i = 0; i < 4; i++) {
      clock = (await untilOf()) - 30 * DAY;
      await locks.extendDue(job());
    }
    expect(await untilOf()).toBe(Date.parse("2029-12-02T00:00:00+05:30"));
    expect(first).toBeLessThan(await untilOf());
    clock = Date.parse("2029-12-10T00:00:00Z");
    const run = await locks.extendDue(job());
    expect(run).toMatchObject({ extended: 0, failed: [] });
    expect(run.over).toBeGreaterThan(0);
    // It deletes nothing.
    expect(storage.objects.has(k)).toBe(true);
  });

  it("goes on while an event is missing or a hold stands", async () => {
    const [open, held] = [key(), key()];
    const f = { recordClass: "example.order", body, meta };
    await locks.put(job(), { key: open, ...f, facts: { completion: null } });
    await locks.put(job(), {
      key: held,
      ...f,
      facts: { completion: "2024-01-05" },
      subjectRefs: ["usr_7"],
    });
    const h = await holds.place(at("usr_owner"), { holds: "person", ref: "usr_7" }, "A case");
    clock = Date.parse("2027-01-04T06:00:00Z");
    await locks.extendDue(job());
    const left = async (k: string) =>
      (Date.parse((await storage.retentionOf(k)).retainUntil!) - clock) / DAY;
    expect(await left(open)).toBeGreaterThan(300);
    // Its own time ends on 5 Jan 2027; the hold carries it on.
    expect(await left(held)).toBe(366);
    expect(await locks.setFacts(job(), open, { completion: "2027-01-01" })).toEqual({
      keptUntil: "2030-01-01",
    });
    await holds.askLift(at("usr_admin"), h.id, "It is over");
    await holds.lift(at("usr_check"), h.id);
  });

  it("never becomes shorter, and the list belongs to one tenant", async () => {
    const k = key();
    await locks.put(job(), {
      key: k,
      recordClass: "example.order",
      body,
      meta,
      facts: { completion: "2026-12-01" },
    });
    const shorter = "update tenancy.file_lock set locked_until = now() where storage_key = $1";
    expect(await refusal(sql(job(), shorter, [k]))).toBe("42501");
    expect((await sql(job(B), shorter, [k])).rowCount).toBe(0);
    // The fact that makes the time shorter leaves the lock as it is.
    await locks.setFacts(job(), k, { completion: "2023-01-01" });
    await locks.extendDue(job());
    expect(Date.parse((await storage.retentionOf(k)).retainUntil!)).toBe(clock + 366 * DAY);
    expect(
      await refusal(
        locks.put(job(B), {
          key: k,
          recordClass: "example.order",
          body,
          meta,
          facts: {},
        }),
      ),
    ).toBe("RangeError");
  });

  it("takes in a file that is locked already, and none without a lock", async () => {
    const [locked, plain] = [key(), key()];
    await storage.putWithRetention(locked, body, new Date(clock + 5 * DAY), meta);
    await storage.put(plain, body, { bucketClass: "CONFIDENTIAL" });
    const d = { recordClass: "example.order", facts: { completion: "2026-12-01" } };
    expect((await locks.take(job(), { key: locked, ...d })).lockedUntil.getTime()).toBe(
      clock + 366 * DAY,
    );
    expect(await refusal(locks.take(job(), { key: plain, ...d }))).toBe("file_not_locked");
    expect((await locks.extendDue(job())).notLocked).toContain(plain);
  });

  it("says which file could not be lengthened, and tries it again", async () => {
    const k = key();
    let away = true;
    const flaky = Object.assign(Object.create(storage) as MemoryStorage, {
      extendRetention: async (x: string, u: Date) => {
        if (away) throw Object.assign(new Error("away"), { code: "IPB-PORT-002" });
        return storage.extendRetention(x, u);
      },
    });
    const l = make({ storage: flaky });
    await l.put(job(), {
      key: k,
      recordClass: "example.order",
      body,
      meta,
      facts: { completion: "2026-12-01" },
    });
    clock += 350 * DAY;
    expect((await l.extendDue(job())).failed).toContain(k);
    away = false;
    // A product that forgot the class hears of it, and the job does not fail.
    const forgot = await make({ classes: new Map() }).extendDue(job());
    expect(forgot.failed).toContain(k);
    expect((await l.extendDue(job())).failed).not.toContain(k);
    expect(Date.parse((await storage.retentionOf(k)).retainUntil!)).toBeGreaterThan(
      clock + 300 * DAY,
    );
  });

  it("ends by two people: nothing new is locked, and each lock runs to its day", async () => {
    const c = (await locks.list(at("usr_owner"))).find((x) => x.state === "on")!;
    const k = key();
    const d = { recordClass: "example.order", body, meta, facts: { completion: "2026-12-01" } };
    await locks.put(job(), { key: k, ...d });
    await locks.askEnd(at("usr_owner"), claims("usr_owner"), c.id);
    expect(await refusal(locks.approveEnd(at("usr_owner"), claims("usr_owner"), c.id))).toBe(
      "same_person",
    );
    expect(await locks.isOn(job(), "example.order")).toBe(true);
    expect((await locks.approveEnd(at("usr_admin"), claims("usr_admin"), c.id)).state).toBe(
      "ended",
    );
    const before = (await storage.retentionOf(k)).retainUntil;
    clock += 350 * DAY;
    expect(await locks.extendDue(job())).toMatchObject({ extended: 0, over: 0 });
    expect((await storage.retentionOf(k)).retainUntil).toBe(before);
    expect(await refusal(locks.put(job(), { key: key(), ...d }))).toBe("file_lock_off");
    clock = Date.now();
    expect((await start("example.order")).state).toBe("on");
  });
});

describe("what is over", () => {
  it("only a record whose every period is over lets an erasure go on", async () => {
    const check = (facts: Record<string, string | null>, c = "example.letter") =>
      db.kernel.read(job(), (tx) =>
        keepingCheck(
          classes,
          async () => [{ class: c, facts }],
          () => Date.parse("2026-12-29T06:00:00Z"),
        )(tx, { id: "ers_x", tenantId: A, kind: "objects", targets: ["k"], cutoff: null }),
      );
    expect(await check({ filing: "2023-12-28" })).toBe("clear");
    expect(await check({ filing: "2023-12-29" })).toBe("stop");
    expect(await check({ filing: null })).toBe("stop");
    expect(await check({ filing: "2000-01-01" }, "example.unread")).toBe("stop");
    expect(await check({ filing: "2000-01-01" }, "example.nobody")).toBe("stop");
  });

  it("a lock ends with the last day in India", () => {
    const k = { state: "kept" as const, lastDay: "2026-12-31", because: null, missing: [] };
    const o = { held: false, now: Date.parse("2026-12-29T00:00:00Z"), stepDays: 366 };
    expect(lockUntil(k, o)?.toISOString()).toBe("2026-12-31T18:30:00.000Z");
    expect(lockUntil({ ...k, state: "ended" }, o)).toBeNull();
    expect(lockUntil({ ...k, state: "ended" }, { ...o, held: true })).not.toBeNull();
  });
});
