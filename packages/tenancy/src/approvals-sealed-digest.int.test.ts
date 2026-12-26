// The digest beside a sealed payload cannot be found by trying (Finbyx PR-FBX-1015; R1-D-678): it is
// taken with a random part that is sealed with the payload. On PostgreSQL.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { DataClass } from "@infrabyx/contracts/data-class";
import { MANDATE_APPROVAL_ACTION } from "@infrabyx/contracts";
import { canonicalDigest, LocalKms, localTenantKeyId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "./approvals/engine.js";
import { ApprovalAlteredError } from "./errors.js";
import { FieldCrypto } from "./field-crypto.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

const entries: AuditEntryInput[] = [];
const audit: AuditSink = {
  record: async (tx: Tx, e: AuditEntryInput) => {
    entries.push(e);
    tx.markAudited();
    return { id: "led_x" };
  },
};
const user = (id: string): KernelContext => ({
  tenantId: "tnt_a",
  principal: { id, type: "user", roles: ["ORG_CHECKER"] },
});
const maker = user("usr_maker");
const checker = user("usr_c1");
const PAN = { pan: "ZZZZA1234Z" };
const crypto = new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId });

let db: TestDb;
let kernel: PgKernel;
let engine: ApprovalsEngine;
const ran: unknown[] = [];

const make = async (
  action: string,
  payload: Record<string, unknown>,
  payloadDataClass: DataClass = "REGULATED",
  riskClass: "R2" | "R3" = "R2",
) =>
  (
    await kernel.mutate(maker, (tx) =>
      engine.request(tx, { action, riskClass, payload, payloadDataClass }),
    )
  ).id;
const digestOf = async (id: string) => (await engine.get(maker, id)).payloadDigest;

/** The row as a version before R1-D-678 wrote it: no random part, and the plain digest. */
async function asBefore(id: string, payload: unknown, digest = canonicalDigest(payload)) {
  const f = await crypto.encryptField("tnt_a", "REGULATED", JSON.stringify(payload), {
    table: "tenancy.approval_request",
    column: "payload",
    rowId: id,
  });
  await db.admin.query("alter table tenancy.approval_request disable trigger user");
  await db.admin.query(
    "update tenancy.approval_request set payload_digest = $2, payload_enc = $3, payload_key_id = $4 where id = $1",
    [id, digest, Buffer.from(f.enc), f.keyId],
  );
  await db.admin.query("alter table tenancy.approval_request enable trigger user");
}

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A')",
  );
});
afterAll(async () => db?.end());
beforeEach(() => {
  entries.length = 0;
  ran.length = 0;
  engine = new ApprovalsEngine({ kernel, audit, product: "REF", fieldCrypto: crypto });
  engine.register("ref.now", {
    checkerRoles: ["ORG_CHECKER"],
    execute: async (_tx, payload) => void ran.push(payload),
  });
  engine.register("ref.taken", { checkerRoles: ["ORG_CHECKER"] });
});

describe("the digest of a sealed payload (PR-FBX-1015)", () => {
  it.each(["CONFIDENTIAL", "REGULATED"] as const)(
    "%s: neither the row nor any ledger entry holds one that can be made again",
    async (cls) => {
      const a = await make("ref.taken", PAN, cls);
      const b = await make("ref.taken", PAN, cls);
      expect(await digestOf(a)).not.toBe(await digestOf(b));
      await engine.decide(checker, a, "approve");
      const used = await kernel.mutate(maker, (tx) => engine.consumeIn(tx, a, "ref.taken"));
      expect(used.payload).toEqual(PAN);
      const ledger = JSON.stringify(entries);
      expect(ledger).toContain(await digestOf(a));
      expect(ledger).not.toContain(canonicalDigest(PAN));
      expect([await digestOf(a), await digestOf(b)]).not.toContain(canonicalDigest(PAN));
    },
  );

  it("the executor and the checker get the payload as its maker wrote it", async () => {
    const id = await make("ref.now", PAN);
    expect((await engine.openForChecker(checker, id)).payload).toEqual(PAN);
    await engine.decide(checker, id, "approve");
    expect(ran).toEqual([PAN]);
  });

  it("a request in clear keeps the plain digest", async () => {
    expect(await digestOf(await make("ref.now", { limit: 5 }, "INTERNAL"))).toBe(
      canonicalDigest({ limit: 5 }),
    );
  });

  it("a request sealed before still runs, and an altered one is still refused", async () => {
    const old = await make("ref.now", PAN);
    await asBefore(old, PAN);
    expect(await engine.covers(maker, old, PAN)).toBe(true);
    await engine.decide(checker, old, "approve");
    expect(ran).toEqual([PAN]);
    // Sealed again by the right key, with a payload that the digest was not taken of.
    const bad = await make("ref.now", PAN);
    await asBefore(bad, { pan: "ZZZZB1234Z" }, await digestOf(bad));
    await expect(engine.decide(checker, bad, "approve")).rejects.toBeInstanceOf(
      ApprovalAlteredError,
    );
    expect(ran).toEqual([PAN]);
  });

  it("covers says whether the request was made with a payload, sealed or not", async () => {
    for (const cls of ["INTERNAL", "REGULATED"] as const) {
      const id = await make("ref.taken", PAN, cls);
      expect(await engine.covers(maker, id, { ...PAN })).toBe(true);
      expect(await engine.covers(maker, id, { pan: "ZZZZB1234Z" })).toBe(false);
      expect(await engine.covers(maker, id, { ...PAN, more: 1 })).toBe(false);
    }
  });

  it("a sealed mandate request is used for its own subject only", async () => {
    const subject = { operation: "register", mandate: "mandate-key-0001", maxAmountMinor: 100 };
    const id = await make(MANDATE_APPROVAL_ACTION, subject, "REGULATED", "R3");
    engine.register(MANDATE_APPROVAL_ACTION, { checkerRoles: ["ORG_CHECKER"] });
    await engine.decide(checker, id, "approve");
    const use = (s: object) => engine.consumeMandateApproval(maker, id, s as never);
    await expect(use({ ...subject, maxAmountMinor: 200 })).rejects.toMatchObject({
      code: "IPB-UX-004",
    });
    expect((await use(subject)).state).toBe("executed");
  });
});
