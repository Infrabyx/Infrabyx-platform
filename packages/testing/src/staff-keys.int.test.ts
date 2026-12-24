// The passkeys on platform staff accounts, and whether staff can still get in, on PostgreSQL (owner
// answers #342 and #343; R1-D-578, R1-D-579; tenancy/0045).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type {
  IdentityPasskey,
  IdentityPasskeyEvent,
  VerifiedClaims,
} from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import {
  BreakGlass,
  PgKernel,
  PgOutbox,
  STAFF_ACCESS_WARNINGS,
  StaffElevation,
  StaffKeys,
  staffAccessReadiness,
  warnStaffAccess,
} from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { platformContext, withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const P = "tnt_platform";
const A = newId("tnt");
const [ANA, BEN, SEC, DPO, OPS] = [1, 2, 3, 4, 5].map(() => newId("usr")) as [
  string,
  string,
  string,
  string,
  string,
];
const ROLES: Record<string, string[]> = {
  [ANA]: ["PLT_SUPER_ADMIN"],
  [BEN]: ["PLT_SUPER_ADMIN"],
  [SEC]: ["PLT_SECURITY_OFFICER"],
  [DPO]: ["PLT_DPO"],
  [OPS]: ["PLT_RELEASE_MANAGER"],
};
let db: TestDatabase;
let kernel: PgKernel;
let keys: StaffKeys;

/** The identity provider: keys by subject; a subject in `down` cannot be read. */
const idp = new Map<string, IdentityPasskey[]>();
const down = new Set<string>();
/** Its events, by subject; `keeps` false: the realm keeps none. */
const told = new Map<string, IdentityPasskeyEvent[]>();
let keeps = true;
let broken = false;
let page = 100;
let keptFrom = 0;
const asked: Date[] = [];
const identity = {
  passkeyEventsOf: async (tid: string, sub: string, since: Date) => {
    expect(tid).toBe(P);
    if (!keeps) throw Object.assign(new Error("none kept"), { meta: { reason: "not_enabled" } });
    if (broken) throw new Error("the event store is down");
    asked.push(since);
    const all = (told.get(sub) ?? []).filter((e) => new Date(e.at) >= since);
    const events = all.slice(0, page);
    return {
      events,
      from: new Date(Math.max(since.getTime(), keptFrom)).toISOString(),
      ...(all.length > page ? { until: events.at(-1)!.at } : {}),
    };
  },
  passkeysOf: async (tid: string, sub: string) => {
    expect(tid).toBe(P);
    if (down.has(sub)) throw new Error("the identity provider does not answer");
    return idp.get(sub) ?? [];
  },
};
const give = (id: string, key: string, kind: IdentityPasskey["kind"], at = new Date()) =>
  idp.set(`sub-${id}`, [
    ...(idp.get(`sub-${id}`) ?? []),
    { id: key, kind, createdAt: at.toISOString() },
  ]);
const DAY = 86_400_000;

const at = (id: string): KernelContext => platformContext(ROLES[id], P, id);
const claims = (id: string, over: Partial<VerifiedClaims> = {}): VerifiedClaims => ({
  sub: `sub-${id}`,
  uid: id,
  tid: P,
  typ: "user",
  roles: ROLES[id] as never,
  acr: "aal3",
  amr: ["pwd", "hwk"],
  auth_time: Math.floor(Date.now() / 1000),
  iat: 1,
  exp: 9_999_999_999,
  ...over,
});
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { refusal?: string; reason?: string } }) =>
      e.meta?.refusal ?? e.code,
  );
const events = async (type: string) =>
  (
    await db.admin.query<{ envelope: { data: Record<string, unknown> } }>(
      "select envelope from tenancy.outbox where envelope->>'type' like $1 order by created_at, id",
      [`%.${type}.%`],
    )
  ).rows.map((r) => r.envelope.data);
const ledger = async (action: string) =>
  (
    await db.admin.query<{ resource_id: string }>(
      "select * from audit.ledger where tenant_id = $1 and action = $2 order by seq",
      [P, action],
    )
  ).rows;
const readiness = () => staffAccessReadiness(kernel, at(ANA));

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ($1, 'EQ', 'A'), ($2, 'PLATFORM', 'P')",
    [A, P],
  );
  for (const [id, roles] of Object.entries(ROLES)) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      id,
      `sub-${id}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, $3)",
      [P, id, roles],
    );
  }
  kernel = new PgKernel({ pool: db.pool, audit: db.audit });
  keys = new StaffKeys({
    kernel,
    audit: db.audit,
    outbox: new PgOutbox(),
    product: "EQ",
    identity,
  });
});
afterAll(() => db?.end());

describe("owner answer #342: a clear warning before anybody is locked out", () => {
  it("says that the keys were never read, then that nobody holds one, then who is missing", async () => {
    expect((await readiness()).warnings).toEqual(["keys_never_read"]);
    await keys.sync();
    expect((await readiness()).warnings).toEqual(["no_passkey"]);

    // A second factor after a password cannot prove the level that break-glass asks for.
    give(ANA, "ana-2f", "second_factor", new Date(Date.now() - DAY));
    await keys.sync();
    expect((await readiness()).warnings).toEqual(["no_passkey"]);

    give(ANA, "ana-1", "passkey");
    await keys.sync();
    expect((await readiness()).warnings).toEqual(["break_glass", "elevation"]);

    give(SEC, "sec-1", "passkey");
    await keys.sync();
    expect(await readiness()).toMatchObject({
      administrators: { people: 2, withPasskey: 1 },
      securityOfficers: { people: 1, withPasskey: 1 },
      dataProtectionOfficers: 1,
      warnings: ["elevation"],
    });

    give(BEN, "ben-1", "passkey");
    await keys.sync();
    const ok = await readiness();
    expect(ok.warnings).toEqual([]);
    expect(ok.keysReadAt).toBeInstanceOf(Date);
  });

  it("warns of an old read and a missing data protection officer, and logs at start-up without stopping", async () => {
    await db.admin.query(
      "update tenancy.staff_key_read set last_read_at = now() - interval '25 hours'",
    );
    await db.admin.query(`update tenancy."user" set status = 'disabled' where id = $1`, [DPO]);
    const lines: string[] = [];
    expect(await warnStaffAccess(kernel, at(ANA), (m) => lines.push(m))).toEqual([
      "keys_stale",
      "no_dpo",
    ]);
    expect(lines).toEqual([STAFF_ACCESS_WARNINGS.keys_stale.en, STAFF_ACCESS_WARNINGS.no_dpo.en]);
    await db.admin.query(`update tenancy."user" set status = 'active' where id = $1`, [DPO]);
    await keys.sync();
    expect(await warnStaffAccess(kernel, at(ANA), (m) => lines.push(m))).toEqual([]);

    const metas: string[] = [];
    const broken = { read: () => Promise.reject(new Error("no database")) };
    expect(await warnStaffAccess(broken, at(ANA), (_m, x) => metas.push(x.warning))).toEqual([]);
    expect(metas).toEqual(["staff_access.unchecked"]);
    expect(await code(staffAccessReadiness(kernel, withTenant(A, ["ORG_OWNER"])))).toBe(
      "IPB-SEC-005",
    );
  });
});

describe("owner answer #342: break-glass asks for the passkey and tells the DPO", () => {
  const bg = () =>
    new BreakGlass({ kernel, audit: db.audit, outbox: new PgOutbox(), product: "EQ" });

  it("refuses to ask or approve without it, and publishes the notice with the approval", async () => {
    const why = "production incident INC-42";
    expect(await code(bg().request(at(ANA), claims(ANA, { acr: "aal2" }), why, 60))).toBe(
      "passkey",
    );
    expect(await code(bg().request(at(ANA), claims(BEN), why, 60))).toBe("passkey_person");
    const g = await bg().request(at(ANA), claims(ANA), why, 60);
    expect(await code(bg().approve(at(SEC), claims(SEC, { amr: ["pwd"] }), g.id))).toBe("passkey");
    expect(await code(bg().approve(at(ANA), claims(ANA), g.id))).toBe("IPB-SEC-009");
    expect(await events("BreakGlassGranted")).toEqual([]);
    expect(await bg().approve(at(SEC), claims(SEC), g.id)).toMatchObject({ state: "active" });
    expect(await events("BreakGlassGranted")).toMatchObject([
      { grant_id: g.id, requester_id: ANA, approver_id: SEC },
    ]);
  });

  it("reads the keys of both people, and does not wait for an identity provider that is down", async () => {
    const own = new BreakGlass({
      kernel,
      audit: db.audit,
      outbox: new PgOutbox(),
      product: "EQ",
      keys,
    });
    const before = (await events("StaffKeyAdded")).length;
    give(ANA, "ana-new", "passkey");
    const g = await own.request(at(ANA), claims(ANA), "production incident INC-43", 60);
    expect(await events("StaffKeyAdded")).toHaveLength(before + 1);
    down.add(`sub-${SEC}`);
    expect(await own.approve(at(SEC), claims(SEC), g.id)).toMatchObject({ state: "active" });
    down.clear();
  });

  it("does not start without a way to tell the DPO", () => {
    expect(
      () => new BreakGlass({ kernel, audit: db.audit, product: "EQ", outbox: undefined as never }),
    ).toThrow(/outbox/);
  });
});

describe("owner answer #343: a new key on a staff account", () => {
  it("is announced once to the security officer and the other administrators, never to the person", async () => {
    // Ana's old second factor was there before her account was first read with it: it was announced,
    // because the watch had begun; the first read of all announced nothing.
    const before = (await events("StaffKeyAdded")).length;
    give(BEN, "ben-2", "passkey");
    expect(await keys.sync()).toMatchObject({ people: 5, added: 1, announced: 1, removed: 0 });
    expect(await keys.sync()).toMatchObject({ added: 0, announced: 0 });
    const all = await events("StaffKeyAdded");
    expect(all).toHaveLength(before + 1);
    expect(all.at(-1)).toMatchObject({ user_id: BEN, kind: "passkey" });
    expect([...(all.at(-1)!.recipient_ids as string[])].sort()).toEqual([ANA, SEC].sort());
    expect((await ledger("security.staff_key.added")).at(-1)).toMatchObject({ resource_id: BEN });
  });

  it("keeps an account's older keys quiet when it is read for the first time", async () => {
    const NEW = newId("usr");
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      NEW,
      `sub-${NEW}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, '{PLT_AUDITOR_RO}')",
      [P, NEW],
    );
    give(NEW, "new-old", "passkey", new Date(Date.now() - 30 * DAY));
    give(NEW, "new-new", "passkey");
    expect(await readiness()).toMatchObject({
      unread: 1,
      keysReadAt: null,
      warnings: ["keys_unread"],
    });
    expect(await keys.sync()).toMatchObject({ added: 2, announced: 1 });
  });

  it("drops a listing that a later read has overtaken", async () => {
    // The job lists Ben, then waits for somebody else; meanwhile Ben adds a key and is read again.
    let hold: () => void = () => {};
    let listed: () => void = () => {};
    const benListed = new Promise<void>((r) => (listed = r));
    const go = new Promise<void>((r) => (hold = r));
    const slow = new StaffKeys({
      kernel,
      audit: db.audit,
      outbox: new PgOutbox(),
      product: "EQ",
      identity: {
        passkeysOf: async (tid, sub) => {
          const out = await identity.passkeysOf(tid, sub);
          if (sub === `sub-${BEN}`) {
            listed();
            await go;
          }
          return out;
        },
      },
    });
    const run = slow.sync();
    await benListed;
    const old = idp.get(`sub-${BEN}`)!;
    give(BEN, "ben-late", "passkey");
    await keys.syncPerson(at(BEN), BEN);
    hold();
    expect(await run).toMatchObject({ added: 0, removed: 0 });
    expect(await keys.sync()).toMatchObject({ added: 0, removed: 0 });
    idp.set(`sub-${BEN}`, old);
    expect(await keys.sync()).toMatchObject({ removed: 1 });
  });

  it("records a removed key, and announces it again if it comes back", async () => {
    const all = idp.get(`sub-${BEN}`)!;
    idp.set(`sub-${BEN}`, all.slice(0, 1));
    expect(await keys.sync()).toMatchObject({ added: 0, removed: 1 });
    expect((await ledger("security.staff_key.removed")).at(-1)).toMatchObject({ resource_id: BEN });
    idp.set(`sub-${BEN}`, all);
    expect(await keys.sync()).toMatchObject({ added: 1, announced: 1 });
  });

  it("leaves a person it cannot read as they were, reports them, and fails when it can read nobody", async () => {
    down.add(`sub-${BEN}`);
    expect(await keys.sync()).toMatchObject({ removed: 0, unread: [BEN] });
    for (const id of idp.keys()) down.add(id);
    for (const id of Object.keys(ROLES)) down.add(`sub-${id}`);
    await expect(keys.sync()).rejects.toThrow(/does not answer/);
    down.clear();
    const none = new StaffKeys({
      kernel,
      audit: db.audit,
      outbox: new PgOutbox(),
      product: "EQ",
      identity: {},
    });
    expect(await code(none.sync())).toBe("IPB-PORT-001");
    expect(await code(keys.sync(withTenant(A, ["ORG_OWNER"])))).toBe("IPB-SEC-005");
  });

  it("shows the approver of an elevation when the asker's keys were added, read at that moment", async () => {
    const o = { kernel, audit: db.audit, outbox: new PgOutbox(), product: "EQ" };
    const staff = new StaffElevation({ ...o, keys });
    const ask = {
      reason: "Repair the failed import of ticket 42",
      minutes: 60,
      scope: { tenantId: A, modules: ["docs"] },
    };
    const added = new Date(Date.now() - 1000);
    give(OPS, "ops-1", "passkey", added);
    const before = (await events("StaffKeyAdded")).length;
    const g = await staff.request(at(OPS), claims(OPS), ask);
    expect(g.requesterKeys).toEqual([{ addedAt: added, kind: "passkey" }]);
    expect(await events("StaffKeyAdded")).toHaveLength(before + 1);
    const seen = (await staff.list(at(ANA))).find((x) => x.id === g.id);
    expect(seen?.requesterKeys).toEqual([{ addedAt: added, kind: "passkey" }]);

    down.add(`sub-${OPS}`);
    await expect(staff.request(at(OPS), claims(OPS), ask)).rejects.toThrow(/does not answer/);
    down.clear();
  });

  it("announces a key added and removed between two reads, once (#347 (1))", async () => {
    const sub = `sub-${SEC}`;
    let n = 0;
    const tell = (what: "added" | "removed", t: number, o: Partial<IdentityPasskeyEvent> = {}) => {
      const e = { id: `ev-${++n}`, what, kind: "passkey" as const, at: new Date(t).toISOString() };
      told.set(sub, [...(told.get(sub) ?? []), { ...e, ...o }]);
    };
    // The keys of the tests before have no event of their own here. One of the last few seconds would
    // account for an event below, and does on a fast machine: they are of yesterday.
    await db.admin.query(
      "update tenancy.staff_key set added_at = now() - interval '1 day' where user_id = $1",
      [SEC],
    );
    // The watch began an hour ago, so the events below come after it.
    await db.admin.query(
      "update tenancy.staff_key_read set first_read_at = now() - interval '1 hour'",
    );
    await keys.sync();
    const count = async () => (await events("StaffKeyAdded")).length;
    let before = await count();
    const t = Date.now();

    // One came and went, with both events; its real id is kept, for the ledger.
    tell("added", t - 5000);
    tell("removed", t - 4000, { keyId: "sec-gone" });
    expect(await keys.sync()).toMatchObject({
      added: 0,
      announced: 1,
      unseen: 1,
      eventsRead: true,
      unread: [],
    });
    expect((await events("StaffKeyAdded")).at(-1)).toMatchObject({
      user_id: SEC,
      kind: "passkey",
      added_at: new Date(t - 5000).toISOString(),
      removed_at: new Date(t - 4000).toISOString(),
    });
    expect((await ledger("security.staff_key.added")).at(-1)).toMatchObject({ resource_id: SEC });
    // Read again, with the same events in the overlap: nothing new.
    expect(await keys.sync()).toMatchObject({ announced: 0, unseen: 0 });
    expect(await count()).toBe(before + 1);

    // A key that stays accounts for one event of its kind only: another within the same seconds, and
    // removed by an administrator, which leaves no event of the person's own, is told of as well.
    before = await count();
    give(SEC, "sec-stays", "passkey", new Date(t - 2500));
    tell("added", t - 2400);
    tell("added", t - 2000);
    expect(await keys.sync()).toMatchObject({ added: 1, announced: 2, unseen: 1 });
    // Its removal is stored late: the same key, no second notice.
    tell("removed", t - 1500, { keyId: "sec-late" });
    expect(await keys.sync()).toMatchObject({ announced: 0 });
    // A second factor is another kind.
    tell("added", t - 1000, { kind: "second_factor" });
    expect(await keys.sync()).toMatchObject({ unseen: 1 });
    expect(await count()).toBe(before + 3);

    // The removal of a key that is known is no news, and it counts as held by nobody.
    idp.set(
      sub,
      idp.get(sub)!.filter((k) => k.id !== "sec-stays"),
    );
    tell("removed", Date.now(), { keyId: "sec-stays" });
    expect(await keys.sync()).toMatchObject({ removed: 1, unseen: 0 });
    expect((await readiness()).securityOfficers).toEqual({ people: 1, withPasskey: 1 });
    // Without the "added" event, the removal alone still tells.
    tell("removed", Date.now(), { kind: "passkey", keyId: "ben-ghost" });
    const ben = `sub-${BEN}`;
    told.set(ben, [told.get(sub)!.pop()!]);
    expect(await keys.sync()).toMatchObject({ unseen: 1 });
    expect(await keys.sync()).toMatchObject({ unseen: 0 });
  });

  it("says when the events are not read, and catches up from the last read once they are", async () => {
    keeps = false;
    expect(await keys.sync()).toMatchObject({ eventsRead: false, unread: [] });
    expect((await readiness()).warnings).toContain("key_events_off");
    const old = new StaffKeys({
      kernel,
      audit: db.audit,
      outbox: new PgOutbox(),
      product: "EQ",
      identity: { passkeysOf: identity.passkeysOf },
    });
    expect(await old.sync()).toMatchObject({ eventsRead: false });
    keeps = true;
    // The last read of events was long ago, the keys were read since: the events start from there.
    await db.admin.query(
      "update tenancy.staff_key_read set events_from = now() - interval '6 hours'",
    );
    asked.length = 0;
    expect(await keys.sync()).toMatchObject({ eventsRead: true });
    const hours = asked.map((d) => (Date.now() - d.getTime()) / 3_600_000);
    expect(Math.max(...hours)).toBeCloseTo(6, 1);
    expect((await readiness()).warnings).not.toContain("key_events_off");
  });

  it("keeps and announces a listed key when the events fail or are too many", async () => {
    const sub = `sub-${SEC}`;
    const count = async () => (await events("StaffKeyAdded")).length;
    const before = await count();
    const from = async () =>
      (
        await db.admin.query<{ at: Date }>(
          "select events_from as at from tenancy.staff_key_read where user_id = $1",
          [SEC],
        )
      ).rows[0]!.at.getTime();
    const was = await from();
    // A failing event store hides nothing that is listed, and the next read starts where this one did.
    broken = true;
    give(SEC, "sec-while-down", "passkey", new Date());
    expect(await keys.sync()).toMatchObject({ added: 1, announced: 1, eventsRead: false });
    expect(await from()).toBe(was);
    broken = false;
    // More events than one read takes: it goes on from the last one, and says so until it is through.
    const t = Date.now() - 600_000;
    const at = (n: number) => new Date(t + n * 60_000).toISOString();
    told.set(sub, [
      { id: "f-1", what: "added", kind: "passkey", at: at(0) },
      { id: "f-2", what: "added", kind: "passkey", at: at(2) },
      { id: "f-3", what: "added", kind: "passkey", at: at(4) },
    ]);
    page = 2;
    const one = await keys.sync();
    expect(one).toMatchObject({ unseen: 2, eventsRead: true });
    expect(one.eventGaps).toContain(SEC);
    expect(await from()).toBe(t + 120_000);
    const two = await keys.sync();
    expect(two).toMatchObject({ unseen: 1 });
    expect(two.eventGaps).not.toContain(SEC);
    // A long read stops right after a key that is listed; another came and went seconds later. Its event
    // is not taken for the first key's, which already has its own.
    const late = t - 7_200_000;
    const iso = (ms: number) => new Date(late + ms).toISOString();
    await db.admin.query(
      `update tenancy.staff_key_read set events_from = $1, first_read_at = least(first_read_at, $1)
        where user_id = $2`,
      [iso(-1000), SEC],
    );
    give(SEC, "sec-edge", "passkey", new Date(late));
    told.set(sub, [
      { id: "g-0", what: "removed", kind: "passkey", at: iso(-10), keyId: "sec-stays" },
      { id: "g-1", what: "added", kind: "passkey", at: iso(20) },
      { id: "g-2", what: "added", kind: "passkey", at: iso(3000) },
    ]);
    expect(await keys.sync()).toMatchObject({ added: 1, announced: 1, unseen: 0 });
    expect(await keys.sync()).toMatchObject({ announced: 1, unseen: 1 });
    page = 100;
    // The provider deleted events from before this read: said, not taken for "nothing happened".
    keptFrom = Date.now();
    expect((await keys.sync()).eventGaps).toContain(SEC);
    keptFrom = 0;
    expect(await count()).toBe(before + 6);
  });

  it("does not announce the old key a new member removed before their first read", async () => {
    const id = newId("usr");
    const gone = new Date(Date.now() - 1_800_000).toISOString();
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      id,
      `sub-${id}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, $3)",
      [P, id, ["PLT_SUPPORT"]],
    );
    idp.set(`sub-${id}`, []);
    told.set(`sub-${id}`, [
      { id: "old-1", what: "removed", kind: "passkey", at: gone, keyId: "old-key" },
    ]);
    expect(await keys.sync()).toMatchObject({ unseen: 0 });
    expect(await keys.sync()).toMatchObject({ unseen: 0 });
  });

  it("lets SQL delete no key and change no date, and shows a tenant nothing", async () => {
    const raw = (sql: string) =>
      code(kernel.mutate(at(ANA), async (tx) => void (await tx.query(sql))));
    expect(await raw("delete from tenancy.staff_key")).toBe("42501");
    expect(await raw("update tenancy.staff_key set added_at = now() - interval '1 year'")).toBe(
      "42501",
    );
    expect(await raw("update tenancy.staff_key_read set first_read_at = now()")).toBe("42501");
    const rows = await kernel.read(withTenant(A, ["ORG_OWNER"]), (tx) =>
      tx.query("select 1 from tenancy.staff_key union all select 1 from tenancy.staff_key_read"),
    );
    expect(rows.rows).toEqual([]);
    expect(await lintRls(db.admin, { schemas: ["tenancy"] })).toEqual([]);
  });
});
