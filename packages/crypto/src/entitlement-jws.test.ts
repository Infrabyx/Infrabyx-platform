import { describe, expect, it } from "vitest";
import {
  type EntitlementClaims,
  RegulatedKeyRing,
  localRegulatedSigner,
  signDetachedJws,
  signEntitlement,
  verifyEntitlementJws,
} from "./index.js";

const hub = localRegulatedSigner("hub-1");
const keys = new RegulatedKeyRing([{ kid: hub.kid, key: hub.publicKey }]);
const entitlement: EntitlementClaims = {
  entitlement_id: "ent_1",
  version: 1,
  sku: "DOCS_CORE",
  modules: ["doc.core"],
  limits: { STORAGE_GB_MONTH: 10 },
  start: "2027-01-01T00:00:00+05:30",
  end: null,
  contract_ref: "ord_1",
};
const sign = (o: Partial<Parameters<typeof signEntitlement>[0]> = {}) =>
  signEntitlement({ tenantId: "tnt_a", entitlement, kid: hub.kid, sign: hub.sign, ...o });

describe("the Hub's signature on a licence (PR-LD-69, R1-D-772)", () => {
  it("verifies for this tenant and exactly these fields", async () => {
    const jws = await sign();
    expect(jws).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    const check = (tenantId: string, e: EntitlementClaims) =>
      verifyEntitlementJws(jws, { tenantId, entitlement: e, keys });
    expect(check("tnt_a", entitlement)).toEqual({ ok: true, kid: hub.kid });
    // The order of the names is not part of it; an extra field of the message is not read.
    expect(
      check("tnt_a", { ...entitlement, entitlement_jws: jws } as unknown as EntitlementClaims).ok,
    ).toBe(true);
    for (const [t, e] of [
      ["tnt_b", entitlement],
      ["tnt_a", { ...entitlement, limits: { STORAGE_GB_MONTH: 11 } }],
      ["tnt_a", { ...entitlement, end: "2028-01-01T00:00:00+05:30" }],
      ["tnt_a", { ...entitlement, modules: ["doc.core", "doc.more"] }],
    ] as const)
      expect(check(t, e)).toEqual({ ok: false, reason: "other_content" });
  });

  it("refuses another key, a key out of its time, another kind of JWS and a changed signature", async () => {
    const jws = await sign();
    const o = { tenantId: "tnt_a", entitlement, keys };
    const other = localRegulatedSigner("hub-1");
    expect(verifyEntitlementJws(await sign({ sign: other.sign }), o)).toMatchObject({
      reason: "signature",
    });
    expect(verifyEntitlementJws(await sign({ kid: "x" }), o)).toMatchObject({
      reason: "unknown_key",
    });
    const old = new RegulatedKeyRing([
      { kid: hub.kid, key: hub.publicKey, notAfter: new Date("2026-01-01T00:00:00Z") },
    ]);
    expect(verifyEntitlementJws(jws, { ...o, keys: old })).toMatchObject({ reason: "unknown_key" });
    expect(
      verifyEntitlementJws(jws, { ...o, keys: old, at: new Date("2025-12-31T00:00:00Z") }).ok,
    ).toBe(true);
    const detached = await signDetachedJws({
      payload: new Uint8Array([1]),
      kid: hub.kid,
      sign: hub.sign,
    });
    expect(verifyEntitlementJws(detached, o)).toMatchObject({ reason: "malformed" });
    expect(verifyEntitlementJws(detached.replace("..", ".AQ."), o)).toMatchObject({
      reason: "wrong_typ",
    });
    expect(verifyEntitlementJws("!.a.b", o)).toMatchObject({ reason: "malformed" });
  });
});
