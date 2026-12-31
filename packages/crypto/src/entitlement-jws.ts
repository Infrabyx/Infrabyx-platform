// The Operations Hub's signature on a licence (Ecosystem Specification §6.27, `EntitlementChanged`:
// "JWS by the pinned Hub key"; LawDocs PR-LD-69; R1-D-772). It is the C-22 profile (ES256 with a KMS
// key, `kid` in the header), but in the compact form with the payload in its place, because §6.27
// carries it in a field of its own: a product keeps the licence and can check it again without the
// message. The payload is the JCS form of the licence's fields and its tenant. No new algorithm.
import { signDetachedJws, verifyDetachedJws, type DerSigner } from "./detached-jws.js";
import { fromBase64Url, toBase64Url } from "./encoding.js";
import { canonicalize } from "./jcs.js";
import type { RegulatedKeyRing } from "./regulated-jws.js";

export const ENTITLEMENT_JWS_TYP = "ipb-entitlement+jws";

/** What the Hub signs: the fields of `EntitlementChangedData` without `entitlement_jws`. */
export interface EntitlementClaims {
  entitlement_id: string;
  version: number;
  sku: string;
  modules: readonly string[];
  limits: Readonly<Record<string, number>>;
  start: string;
  end: string | null;
  /** Signed only where it is given, so a licence without it is signed as before (PR-OH-57). */
  state?: "OVER" | undefined;
  contract_ref: string;
}

const payloadOf = (tenantId: string, c: EntitlementClaims): Uint8Array => {
  if (!tenantId) throw new Error("a licence is signed for a tenant");
  return new TextEncoder().encode(
    canonicalize({
      tenantid: tenantId,
      entitlement_id: c.entitlement_id,
      version: c.version,
      sku: c.sku,
      modules: [...c.modules],
      limits: { ...c.limits },
      start: c.start,
      end: c.end,
      ...(c.state === undefined ? {} : { state: c.state }),
      contract_ref: c.contract_ref,
    }),
  );
};

/** Signs a licence for a tenant; the answer is `EntitlementChangedData.entitlement_jws`. */
export async function signEntitlement(o: {
  tenantId: string;
  entitlement: EntitlementClaims;
  kid: string;
  sign: DerSigner;
}): Promise<string> {
  const payload = payloadOf(o.tenantId, o.entitlement);
  const jws = await signDetachedJws({
    payload,
    kid: o.kid,
    sign: o.sign,
    typ: ENTITLEMENT_JWS_TYP,
  });
  return jws.replace("..", `.${toBase64Url(payload)}.`);
}

export type EntitlementJwsResult =
  | { ok: true; kid: string }
  | {
      ok: false;
      reason: "malformed" | "wrong_typ" | "unknown_key" | "other_content" | "signature";
    };

/**
 * Checks a licence's signature: of the pinned Hub key, for this tenant, and over exactly these
 * fields. `at` is the instant the key must be valid at (default: now).
 */
export function verifyEntitlementJws(
  jws: string,
  o: { tenantId: string; entitlement: EntitlementClaims; keys: RegulatedKeyRing; at?: Date },
): EntitlementJwsResult {
  const parts = jws.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return { ok: false, reason: "malformed" };
  const [h, p, s] = parts as [string, string, string];
  let header: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(fromBase64Url(h))) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (header.typ !== ENTITLEMENT_JWS_TYP) return { ok: false, reason: "wrong_typ" };
  const pub = typeof header.kid === "string" && o.keys.get(header.kid, o.at ?? new Date());
  if (!pub) return { ok: false, reason: "unknown_key" };
  const payload = payloadOf(o.tenantId, o.entitlement);
  if (p !== toBase64Url(payload)) return { ok: false, reason: "other_content" };
  const spki = new Uint8Array(pub.export({ format: "der", type: "spki" }));
  return verifyDetachedJws(`${h}..${s}`, payload, spki).ok
    ? { ok: true, kid: header.kid as string }
    : { ok: false, reason: "signature" };
}
