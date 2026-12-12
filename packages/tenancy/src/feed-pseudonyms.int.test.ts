// Tenant feed pseudonyms (Finbyx PR-FBX-90; batch 63 decisions 4 to 8, R1-D-436; tenancy 0038), with
// RLS on, against LocalKms: the feed key is a KMS MAC key, its epochs are rows with the key id only,
// a rotation and a BYOK registration are R3 maker-checker requests, and earlier epochs still answer.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { RISK_PSEUDONYM } from "@infrabyx/contracts/events";
import type { KmsPort } from "@infrabyx/contracts/ports";
import { LocalKms, newId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "./approvals/engine.js";
import { TenantBootstrap } from "./bootstrap.js";
import { PLATFORM_TENANT_ID } from "./context.js";
import { FEED_KEY_ROTATE_ACTION, FeedPseudonyms } from "./feed-pseudonyms.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  readonly entries: Array<AuditEntryInput & { tenantId: string }> = [];
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    this.entries.push({ ...e, tenantId: tx.ctx.tenantId });
    tx.markAudited();
    return { id: "led_x" };
  }
}

/** LocalKms, counting the MAC calls and the keys made. */
class CountingKms extends LocalKms {
  macs = 0;
  made = 0;
  override async mac(keyId: string, m: Uint8Array): Promise<Uint8Array> {
    this.macs++;
    return super.mac(keyId, m);
  }
  override async createTenantMacKey(t: string): Promise<{ keyId: string }> {
    this.made++;
    return super.createTenantMacKey(t);
  }
}

let db: TestDb;
let kernel: PgKernel;
let feed: FeedPseudonyms;
const audit = new RecordingAudit();
const kms = new CountingKms();
let offsetMs = 0;
let tA: string;
let tB: string;
const platform: KernelContext = {
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id: "usr_padmin", type: "user", roles: ["PLT_SUPER_ADMIN"] },
};
const person = (tenantId: string, id: string, roles = ["ORG_OWNER"]): KernelContext => ({
  tenantId,
  principal: { id, type: "user", roles },
});
const err = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { reason?: string }; name?: string; message?: string }) =>
      e.meta?.reason ?? e.code ?? e.name,
  );

/** Raise, approve by another person, apply: one new epoch. */
async function rotate(tenantId: string): Promise<number> {
  const { requestId } = await feed.requestRotation(
    person(tenantId, "usr_maker"),
    "annual rotation of the feed key",
  );
  await feed.decide(person(tenantId, "usr_checker", ["ORG_ADMIN"]), requestId, "approve");
  return (await feed.apply(person(tenantId, "usr_maker"), requestId)).epoch;
}

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool, audit });
  feed = new FeedPseudonyms({
    kernel,
    audit,
    kms,
    approvals: new ApprovalsEngine({ kernel, audit, product: "FBX" }),
    now: () => new Date(Date.now() + offsetMs),
  });
  const boot = new TenantBootstrap({ kernel, audit, appEnv: "local" });
  tA = newId("tnt");
  tB = newId("tnt");
  await boot.bootstrap(platform, { tenantId: tA, product: "FBX", name: "Feed A" });
  await boot.bootstrap(platform, { tenantId: tB, product: "FBX", name: "Feed B" });
});
afterAll(async () => {
  await db?.end();
});

describe("PR-FBX-90 tenant feed pseudonyms (R1-D-436)", () => {
  it("a tenant without an epoch has no pseudonyms, and a rotation is due", async () => {
    expect(await err(feed.pseudonymOf(person(tA, "usr_maker"), "loan_1"))).toBe("NotFoundError");
    expect(await feed.rotationDue(person(tA, "usr_maker"))).toBe(true);
  });

  it("the maker alone cannot make an epoch: the checker is never the maker, and nothing is made before approval", async () => {
    const maker = person(tA, "usr_maker");
    const { requestId } = await feed.requestRotation(maker, "first feed key for the tenant");
    const before = kms.made;
    expect(await err(feed.apply(maker, requestId))).toBe("ConflictError");
    expect(kms.made).toBe(before);
    expect(await err(feed.decide(maker, requestId, "approve"))).toMatch(/^IPB-SEC-00[57]$/);
    expect(
      await err(feed.requestRotation(person(tA, "usr_clerk", ["ORG_MAKER"]), "not allowed here")),
    ).toBe("IPB-SEC-005");
    await feed.decide(person(tA, "usr_checker", ["ORG_ADMIN"]), requestId, "approve");
    expect(await feed.apply(maker, requestId)).toEqual({ epoch: 1 });
    expect(kms.made).toBe(before + 1);
    // The approval is used once.
    expect(await err(feed.apply(maker, requestId))).toBe("ConflictError");
  });

  it("a pseudonym is ps_<epoch>_<43>, stable within an epoch, different across ids and tenants", async () => {
    const a = person(tA, "usr_reader", ["ORG_MAKER"]);
    const p1 = await feed.pseudonymOf(a, "loan_01HZX");
    expect(p1.epoch).toBe(1);
    expect(p1.pseudonym).toMatch(RISK_PSEUDONYM);
    expect(p1.pseudonym.startsWith("ps_1_")).toBe(true);
    expect((await feed.pseudonymOf(a, "loan_01HZX")).pseudonym).toBe(p1.pseudonym);
    expect((await feed.pseudonymOf(a, "loan_01HZY")).pseudonym).not.toBe(p1.pseudonym);
    expect(await rotate(tB)).toBe(1);
    const pB = await feed.pseudonymOf(person(tB, "usr_reader"), "loan_01HZX");
    expect(pB.epoch).toBe(1);
    expect(pB.pseudonym).not.toBe(p1.pseudonym);
  });

  it("a batch MACs each distinct id once", async () => {
    const before = kms.macs;
    const r = await feed.pseudonymsOf(person(tA, "usr_reader"), ["a1", "a2", "a1", "a2", "a3"]);
    expect(r.pseudonyms.size).toBe(3);
    expect(kms.macs - before).toBe(3);
  });

  it("after a rotation the new epoch is current, and the old one still answers the same pseudonym", async () => {
    const a = person(tA, "usr_reader");
    const old = await feed.pseudonymOf(a, "party_7");
    expect(await rotate(tA)).toBe(2);
    const now = await feed.pseudonymOf(a, "party_7");
    expect(now.epoch).toBe(2);
    expect(now.pseudonym.startsWith("ps_2_")).toBe(true);
    expect(now.pseudonym.slice(5)).not.toBe(old.pseudonym.slice(5));
    expect(await feed.pseudonymOf(a, "party_7", { epoch: 1 })).toEqual(old);
    const epochs = await feed.epochs(a);
    expect(epochs.map((e) => [e.epoch, e.retiredAt === null])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(await feed.rotationDue(a)).toBe(false);
    expect(await feed.rotationDue(a, new Date(Date.now() + 366 * 86_400_000))).toBe(true);
  });

  it("epochs are never deleted, and only retired once; another tenant's are not seen", async () => {
    await expect(
      kernel.mutate(
        person(tA, "usr_maker"),
        async (tx) => {
          await audit.record(tx, { action: "test.x", resourceType: "t", resourceId: "x" });
          await tx.query("delete from tenancy.feed_key where epoch = 1");
        },
        { action: "test.x" },
      ),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^42501$/) });
    await expect(
      kernel.mutate(
        person(tA, "usr_maker"),
        async (tx) => {
          await audit.record(tx, { action: "test.x", resourceType: "t", resourceId: "x" });
          await tx.query("update tenancy.feed_key set retired_at = now() where epoch = 1");
        },
        { action: "test.x" },
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect((await feed.epochs(person(tB, "usr_reader"))).map((e) => e.epoch)).toEqual([1]);
  });

  it("BYOK: a key that does not MAC is refused; a MAC key is registered as the next epoch", async () => {
    const maker = person(tB, "usr_maker");
    for (const notPinned of ["local:platform", "no-such-key", "alias/feed-key"])
      expect(await err(feed.requestByok(maker, notPinned, "tenant's own key in its KMS"))).toBe(
        "key_not_pinned",
      );
    await kms.scheduleKeyDeletion("local:mac:byok:gone", 30);
    expect(
      await err(feed.requestByok(maker, "local:mac:byok:gone", "tenant's own key in its KMS")),
    ).toBe("disabled");
    const own = "local:mac:byok:tenant-b-own-key";
    const { requestId } = await feed.requestByok(maker, own, "tenant's own key in its KMS");
    await feed.decide(person(tB, "usr_checker", ["ORG_ADMIN"]), requestId, "approve");
    expect(await feed.apply(maker, requestId)).toEqual({ epoch: 2 });
    const p = await feed.pseudonymOf(person(tB, "usr_reader"), "loan_1");
    expect(p.pseudonym).toBe(
      `ps_2_${Buffer.from(await kms.mac(own, new TextEncoder().encode("loan_1"))).toString("base64url")}`,
    );
    const epochs = await feed.epochs(person(tB, "usr_reader"));
    expect(epochs[0]).toMatchObject({ epoch: 2, source: "BYOK" });
  });

  it("another tenant's feed key cannot be registered: a key is one tenant's only", async () => {
    const r = await db.admin.query<{ key_id: string }>(
      "select key_id from tenancy.feed_key where tenant_id = $1 and epoch = 1",
      [tA],
    );
    const theirs = r.rows[0]!.key_id;
    const maker = person(tB, "usr_maker");
    const { requestId } = await feed.requestByok(maker, theirs, "take over the other tenant key");
    await feed.decide(person(tB, "usr_checker", ["ORG_ADMIN"]), requestId, "approve");
    expect(await err(feed.apply(maker, requestId))).toBe("ConflictError");
    expect((await feed.epochs(person(tB, "usr_reader")))[0]!.epoch).toBe(2);
  });

  it("an approval for an epoch that has moved, or approved over a week ago, is refused before a key is made", async () => {
    const maker = person(tA, "usr_maker");
    const checker = person(tA, "usr_checker", ["ORG_ADMIN"]);
    const one = await feed.requestRotation(maker, "first of two rotations");
    const two = await feed.requestRotation(maker, "second of two rotations");
    await feed.decide(checker, one.requestId, "approve");
    await feed.decide(checker, two.requestId, "approve");
    expect((await feed.apply(maker, one.requestId)).epoch).toBe(3);
    const made = kms.made;
    expect(await err(feed.apply(maker, two.requestId))).toBe("ConflictError");
    expect(kms.made).toBe(made);
    const late = await feed.requestRotation(maker, "approved but left too long");
    await feed.decide(checker, late.requestId, "approve");
    offsetMs = 8 * 86_400_000;
    try {
      expect(await err(feed.apply(maker, late.requestId))).toBe("ConflictError");
    } finally {
      offsetMs = 0;
    }
    expect(kms.made).toBe(made);
  });

  it("the MAC key never appears in a row or a ledger entry: only its id is stored", async () => {
    const r = await db.admin.query<Record<string, unknown>>("select * from tenancy.feed_key");
    for (const row of r.rows) expect(Object.keys(row)).not.toContain("key");
    const ledger = JSON.stringify(audit.entries.filter((e) => e.action === FEED_KEY_ROTATE_ACTION));
    expect(ledger).not.toMatch(/key_id|local:mac/);
  });

  it("an adapter without mac cannot hold a feed key", async () => {
    const plain = new LocalKms() as KmsPort;
    const noMac = new FeedPseudonyms({
      kernel,
      audit,
      kms: { ...plain, descriptor: plain.descriptor, mac: undefined } as unknown as KmsPort,
    });
    expect(await err(noMac.pseudonymOf(person(tA, "usr_reader"), "x"))).toBe("unsupported");
  });
});
