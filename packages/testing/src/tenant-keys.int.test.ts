// A tenant's own encryption key (PR-FBX-917; R1-D-754), against a real database and the stand-in of the
// KMS: the grant names the tenant, two people choose, a grant taken back closes everything at once.
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { LocalOwnedKms, newId, randomBytes, wrapKeyMaterialForTest } from "@infrabyx/crypto";
import { isKeyUnavailable, TenantKeys, tenantFieldKeyId } from "@infrabyx/tenancy";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startPostgres, type TestDatabase } from "./postgres.js";

const [A, B] = [newId("tnt"), newId("tnt")];
const arn = (n: string) =>
  `arn:aws:kms:ap-south-1:${n.repeat(12)}:key/${"0000000" + n}-0000-4000-8000-000000000000`;
const [ONE, TWO] = [arn("1"), arn("2")];
const PEOPLE: Record<string, [string, string]> = {
  owner: [A, "ORG_OWNER"],
  check: [A, "ORG_CHECKER"],
  maker: [A, "ORG_MAKER"],
  other: [B, "ORG_OWNER"],
};
const ID = Object.fromEntries(Object.keys(PEOPLE).map((n) => [n, newId("usr")]));
const at = (n: string): KernelContext => ({
  tenantId: PEOPLE[n]![0],
  principal: { id: ID[n]!, type: "user", roles: [PEOPLE[n]![1]] },
});
const service: KernelContext = {
  tenantId: A,
  principal: { id: "svc_keys", type: "service", roles: ["SVC_KEYS"] },
};
const claims = (n: string) =>
  ({
    sub: `sub-${n}`,
    uid: ID[n]!,
    tid: PEOPLE[n]![0],
    typ: "user",
    auth_time: Math.floor(clock / 1000),
  }) as VerifiedClaims;
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "went through",
    (e: { meta?: { refusal?: string; reason?: string }; code?: string; name: string }) =>
      e.meta?.refusal ?? e.meta?.reason ?? e.code ?? e.name,
  );
const WHERE = { table: "app.person", column: "pan", rowId: "p1" };

let db: TestDatabase;
let clock: number;
let on: unknown;
let kms: LocalOwnedKms;
let keys: TenantKeys;
const ask = (ref = ONE) =>
  keys.ask(at("owner"), claims("owner"), { kind: "OWNED", keyRef: ref, why: "Our own key" });
const choose = async (ref = ONE) => {
  const k = await ask(ref);
  return keys.approve(at("check"), claims("check"), k.id);
};
const kinds = async () => (await keys.events(at("owner"))).map((e) => e.kind).reverse();

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values ($1, 'LD', 'A'), ($2, 'LD', 'B')`,
    [A, B],
  );
});
afterAll(() => db?.end());
beforeEach(async () => {
  clock = Date.now();
  on = true;
  await db.admin.query("truncate tenancy.tenant_key, tenancy.tenant_key_event");
  kms = new LocalOwnedKms();
  kms.grant(ONE, A);
  kms.grant(TWO, A);
  keys = new TenantKeys({
    kernel: db.kernel,
    audit: db.audit,
    kms,
    settings: { get: async () => on },
    now: () => clock,
    people: async (tenantId) =>
      Object.keys(PEOPLE)
        .filter((n) => PEOPLE[n]![0] === tenantId)
        .map((n) => ({ id: ID[n]!, subject: `sub-${n}`, roles: [PEOPLE[n]![1]], rolesSince: {} })),
  });
});

describe("a tenant's own key", () => {
  it("is off until the switch is on, and needs an owner or administrator with a fresh sign-in", async () => {
    on = false;
    expect(await refusal(ask())).toBe("tenant_keys_off");
    on = true;
    const why = { kind: "OWNED", keyRef: ONE, why: "Our own key" } as const;
    expect(await refusal(keys.ask(at("check"), claims("check"), why))).toBe("role");
    expect(await refusal(keys.ask(at("maker"), claims("maker"), why))).toBe("role");
    expect(await refusal(keys.ask(at("owner"), { ...claims("owner"), auth_time: 1 }, why))).toBe(
      "fresh_sign_in",
    );
    await expect(ask("arn:aws:kms:eu-west-1:111111111111:key/x")).rejects.toThrow(/India/);
  });

  it("is taken only when the grant is there and names this tenant alone", async () => {
    kms.revoke(ONE);
    expect(await refusal(ask())).toBe("key_unavailable");
    kms.grant(ONE, B);
    expect(await refusal(ask())).toBe("key_unavailable");
    kms.grant(ONE, "*");
    expect(await refusal(ask())).toBe("grant_not_bound");
    expect(await keys.list(at("owner"))).toEqual([]);
    kms.grant(ONE, A);
    const k = await ask();
    expect(k).toMatchObject({ kind: "OWNED", keyRef: ONE, state: "asked" });
    // And asked once more at the second yes.
    kms.revoke(ONE);
    expect(await refusal(keys.approve(at("check"), claims("check"), k.id))).toBe("key_unavailable");
    kms.grant(ONE, A);
    expect(await refusal(keys.approve(at("owner"), claims("owner"), k.id))).toBe("same_person");
    expect((await keys.approve(at("check"), claims("check"), k.id)).state).toBe("current");
    expect(await refusal(keys.approve(at("check"), claims("check"), k.id))).toMatch(/409|Conflict/);
    expect(await refusal(keys.approve(at("other"), claims("other"), k.id))).not.toBe(
      "went through",
    );
  });

  it("seals from then on; a grant taken back closes it, no other key is tried, a new grant opens it", async () => {
    const before = await keys.crypto(service);
    const old = await before.encryptField(A, "REGULATED", "AAAPL1234C", WHERE);
    expect(old.keyId).toBe(tenantFieldKeyId(kms, A));
    expect(await keys.keyId(service)).toBe(old.keyId);
    await choose();
    expect(await keys.keyId(service)).toBe(ONE);
    const inside = await db.kernel.read(service, async (tx) =>
      (await keys.cryptoIn(tx)).encryptField(A, "REGULATED", "x", WHERE),
    );
    expect(inside.keyId).toBe(ONE);
    const c = await keys.crypto(service);
    const s = await c.encryptField(A, "REGULATED", "AAAPL1234C", WHERE);
    expect(s.keyId).toBe(ONE);
    // What the platform's key sealed still opens, and moves to the new key.
    expect(await c.decryptFieldText(A, old, WHERE)).toBe("AAAPL1234C");
    const moved = await c.moveToCurrentKey(A, "REGULATED", old, WHERE);
    expect(moved.keyId).toBe(ONE);
    expect(await c.moveToCurrentKey(A, "REGULATED", moved, WHERE)).toBe(moved);

    expect(await keys.status(service)).toBe("usable");
    kms.revoke(ONE);
    expect(await keys.status(service)).toBe("refused");
    expect(await keys.status(service)).toBe("refused");
    const e: unknown = await keys.gate(service).catch((x: unknown) => x);
    expect(isKeyUnavailable(e)).toBe(true);
    const fresh = await keys.crypto(service);
    expect(await refusal(fresh.decryptField(A, s, WHERE))).toBe("key_unavailable");
    expect(await refusal(fresh.encryptField(A, "REGULATED", "x", WHERE))).toBe("key_unavailable");
    kms.grant(ONE, A);
    await keys.gate(service);
    expect(await fresh.decryptFieldText(A, s, WHERE)).toBe("AAAPL1234C");
    expect(await kinds()).toEqual(["asked", "approved", "unavailable", "available"]);
  });

  it("an opened value is forgotten within a minute, and an outage is no event of the key", async () => {
    await choose();
    let t = 0;
    const c = await keys.crypto(service, { ttlMs: 3_600_000, now: () => t });
    const s = await c.encryptField(A, "REGULATED", "v", WHERE);
    await c.decryptField(A, s, WHERE);
    kms.revoke(ONE);
    await c.decryptField(A, s, WHERE);
    t = 60_000;
    expect(await refusal(c.decryptField(A, s, WHERE))).toBe("key_unavailable");
    kms.grant(ONE, A);
    kms.away = true;
    expect(await keys.status(service)).toBe("away");
    expect(await refusal(keys.gate(service))).toBe("key_unavailable");
    expect(await kinds()).toEqual(["asked", "approved"]);
  });

  it("changes to another key and back to ours; the switch stops new choices, never the use", async () => {
    await choose();
    const s = await (await keys.crypto(service)).encryptField(A, "REGULATED", "v", WHERE);
    await choose(TWO);
    const c = await keys.crypto(service);
    expect((await c.encryptField(A, "REGULATED", "w", WHERE)).keyId).toBe(TWO);
    expect(await c.decryptFieldText(A, s, WHERE)).toBe("v");
    const back = await keys.ask(at("owner"), claims("owner"), { kind: "PLATFORM", why: "Back" });
    await keys.approve(at("check"), claims("check"), back.id);
    on = false;
    const d = await keys.crypto(service);
    expect((await d.encryptField(A, "REGULATED", "w", WHERE)).keyId).toBe(tenantFieldKeyId(kms, A));
    expect(await d.decryptFieldText(A, s, WHERE)).toBe("v");
    expect((await keys.list(at("owner"))).map((k) => k.state)).toEqual([
      "current",
      "earlier",
      "earlier",
    ]);
    // A key that this tenant never chose does not open anything.
    await expect(d.decryptField(A, { ...s, keyId: arn("3") }, WHERE)).rejects.toThrow(
      /another tenant key/,
    );
  });

  it("takes material that the tenant brings, in the wrapped form alone", async () => {
    const { key, wrapWith } = await keys.askImport(at("owner"), claims("owner"), { why: "Ours" });
    expect(key.kind).toBe("IMPORTED");
    // Without the material the key cannot be chosen.
    expect(await refusal(keys.approve(at("check"), claims("check"), key.id))).toBe(
      "key_unavailable",
    );
    const bring = (bytes: number) =>
      keys.bringMaterial(at("owner"), claims("owner"), key.id, {
        wrapped: wrapKeyMaterialForTest(randomBytes(bytes), wrapWith.publicKey),
        importToken: wrapWith.importToken,
      });
    expect(await refusal(bring(16))).toBe("material_refused");
    await bring(32);
    await keys.approve(at("check"), claims("check"), key.id);
    const c = await keys.crypto(service);
    const s = await c.encryptField(A, "REGULATED", "v", WHERE);
    expect(s.keyId).toBe(key.keyRef);
    expect(await c.decryptFieldText(A, s, WHERE)).toBe("v");
    expect(await kinds()).toEqual(["asked", "material_brought", "approved"]);
  });

  it("the database holds the rules for SQL that goes round the service", async () => {
    const k = await ask();
    const sql = (n: string, text: string, values: unknown[] = []) =>
      db.kernel.mutate(
        at(n),
        async (tx) => {
          const r = await tx.query(text, values);
          tx.markAudited();
          return r;
        },
        { action: "test.sql" },
      );
    const yes = "update tenancy.tenant_key set approved_by = $2, approved_at = now() where id = $1";
    await expect(sql("owner", yes, [k.id, ID["owner"]])).rejects.toThrow();
    await expect(sql("check", yes, [k.id, ID["maker"]])).rejects.toThrow(/another person/);
    await sql("check", yes, [k.id, ID["check"]]);
    await expect(
      sql("check", "update tenancy.tenant_key set withdrawn_at = now() where id = $1", [k.id]),
    ).rejects.toThrow(/never changes/);
    for (const t of ["tenant_key", "tenant_key_event"])
      await expect(sql("owner", `delete from tenancy.${t}`)).rejects.toThrow(/permission denied/);
    await expect(
      sql("owner", "update tenancy.tenant_key_event set kind = 'asked'"),
    ).rejects.toThrow(/permission denied/);
    expect(await keys.list(at("other"))).toEqual([]);
  });
});
