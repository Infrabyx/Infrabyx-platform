// How a product shows another product who it is (owner answer #391; R1-D-738): a compact JWS that it
// signs with its own KMS key. ES256 (C-22's key and curve), 60 seconds, used once. Two uses:
//   * at the token endpoint, as `private_key_jwt` (RFC 7523 §2.2, Ecosystem Spec §3.6);
//   * with each call, so that the company, the address and the body are the ones that the product
//     meant, and a token that leaked is of no use alone.
// The other side holds public keys only. Nothing here is new cryptography: `kms.sign` and `verifyJwt`.
import { IpbError } from "@infrabyx/contracts/errors";
import type { KmsPort } from "@infrabyx/contracts/ports";
import { derToJose, spkiToEs256Jwk, type Es256PublicJwk } from "./detached-jws.js";
import { toBase64Url } from "./encoding.js";
import { sha256 } from "./hash.js";
import { verifyJwt, type PublicJwk } from "./jwt.js";
import { kmsRegulatedSigner } from "./kms-signing.js";
import { randomBytes } from "./random.js";
import type { ReplayStore } from "./regulated-jws.js";

export const MACHINE_ASSERTION_SECONDS = 60;
/** `typ` of the proof of a call; the assertion for a token has `JWT`, so neither passes as the other. */
export const MACHINE_CALL_TYP = "ipb-machine-call+jws";
/** How far the clocks of two products may differ. */
const SKEW_SECONDS = 30;

export interface MachineKey {
  kms: KmsPort;
  /** The product's signing key (EC P-256), not one that signs its events. */
  keyId: string;
  now?: () => number;
}

const bytes = (s: string) => new TextEncoder().encode(s);
const segment = (v: object) => toBase64Url(bytes(JSON.stringify(v)));
const digest = (b: string | Uint8Array) => toBase64Url(sha256(b));

async function sign(k: MachineKey, typ: string, claims: object): Promise<string> {
  const { kid, sign: der } = await kmsRegulatedSigner(k.kms, k.keyId);
  const iat = Math.floor((k.now?.() ?? Date.now()) / 1000);
  const input = `${segment({ alg: "ES256", typ, kid })}.${segment({
    ...claims,
    iat,
    exp: iat + MACHINE_ASSERTION_SECONDS,
    jti: toBase64Url(randomBytes(24)),
  })}`;
  return `${input}.${toBase64Url(derToJose(await der(bytes(input))))}`;
}

/** The public half, to hand to the product that is asked. */
export async function machinePublicJwk(k: MachineKey): Promise<Es256PublicJwk> {
  const { kid } = await kmsRegulatedSigner(k.kms, k.keyId);
  return spkiToEs256Jwk(await k.kms.getPublicKey(kid), kid);
}

/** `client_assertion` for the token endpoint. `audience` is the issuer of the product that is asked. */
export function signMachineAssertion(
  k: MachineKey,
  o: { clientId: string; audience: string },
): Promise<string> {
  return sign(k, "JWT", { iss: o.clientId, sub: o.clientId, aud: o.audience });
}

/** What the proof of a call is bound to. */
export interface MachineCallClaims {
  clientId: string;
  audience: string;
  right: string;
  company: string;
  method: string;
  /** Path and query, as they are sent. */
  path: string;
  body?: Uint8Array;
  accessToken: string;
}

const bound = (c: MachineCallClaims) => ({
  aud: c.audience,
  right: c.right,
  company: c.company,
  htm: c.method.toUpperCase(),
  path: c.path,
  body: digest(c.body ?? new Uint8Array()),
  ath: digest(c.accessToken),
});

export function signMachineCall(k: MachineKey, c: MachineCallClaims): Promise<string> {
  return sign(k, MACHINE_CALL_TYP, { iss: c.clientId, ...bound(c) });
}

/**
 * The proof of one call: signed by a key of this client, for exactly this call, at most 60 seconds
 * old, and never seen before. The company comes out of the proof. Throws IPB-IDN-001 with
 * `meta.reason`.
 */
export async function verifyMachineCall(
  proof: string,
  c: Omit<MachineCallClaims, "company">,
  o: {
    /** The pinned public keys of this client. */
    keys: readonly PublicJwk[];
    replay: ReplayStore;
    now?: () => number;
  },
): Promise<{ company: string; callId: string }> {
  const now = o.now?.() ?? Date.now();
  const { header, claims } = await verifyJwt(
    proof,
    {
      issuer: c.clientId,
      audience: c.audience,
      algorithms: ["ES256"],
      resolveKey: async (kid) => o.keys.find((k) => k.kid === kid),
      clockSkewSeconds: SKEW_SECONDS,
    },
    now,
  );
  if (header.typ !== MACHINE_CALL_TYP) throw refused("typ");
  const { iat, exp, jti, company } = claims;
  if (typeof iat !== "number" || exp - iat > MACHINE_ASSERTION_SECONDS || exp <= iat)
    throw refused("lifetime");
  if (typeof company !== "string") throw refused("company");
  for (const [k, v] of Object.entries(bound({ ...c, company })))
    if (claims[k] !== v) throw refused(k);
  if (typeof jti !== "string" || !/^[A-Za-z0-9_-]{22,64}$/.test(jti)) throw refused("jti");
  // Last, so that a forged proof uses nothing up.
  if (!(await o.replay.claim(`${c.clientId}:${jti}`, new Date((exp + SKEW_SECONDS + 1) * 1000))))
    throw refused("replay");
  return { company, callId: jti };
}

const refused = (reason: string) =>
  new IpbError("IPB-IDN-001", { detail: "the proof of the call is refused", meta: { reason } });
