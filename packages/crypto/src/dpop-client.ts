// DPoP proofs (RFC 9449) made on a server, for a web BFF that calls the customer identity provider for a
// signed-in person (Equator PR-EQ-011; owner, 2 Dec 2026; R1-D-563). The profile is the one
// `verifyDpopProof` checks: ES256 over P-256. One key per customer session. Several replicas share a
// session, so its key can be kept in their session store, but only sealed (AES-256-GCM, C-04) for one
// session: no function here gives the private key out in the clear.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from "node:crypto";
import { aesGcmDecrypt, aesGcmEncrypt } from "./aead.js";
import { DPOP_TYP, accessTokenHash, jwkThumbprint, normaliseHtu, type DpopJwk } from "./dpop.js";
import { toBase64Url } from "./encoding.js";
import { deriveSubKey } from "./hmac.js";
import { keyMaterial, type SecretKey } from "./keys.js";
import { randomBytes } from "./random.js";

const PRIVATE = new WeakMap<DpopKey, KeyObject>();
const HTM = /^[A-Z]{3,10}$/;
const TOKEN = /^[\x21-\x7e]+$/;
const enc = new TextEncoder();
const b64json = (o: unknown) => toBase64Url(enc.encode(JSON.stringify(o)));

/** A session's signing key. It shows its public half only, in a log and in JSON too. */
export class DpopKey {
  /** The public key a proof carries. */
  readonly jwk: Readonly<DpopJwk>;
  /** Its RFC 7638 thumbprint: the access token's `cnf.jkt`. */
  readonly jkt: string;

  /** @internal Use `createDpopKey` or `openDpopKey`. */
  constructor(key: KeyObject) {
    const j = createPublicKey(key).export({ format: "jwk" });
    if (j.kty !== "EC" || j.crv !== "P-256" || !j.x || !j.y)
      throw new TypeError("a DPoP key is an EC P-256 key");
    this.jwk = Object.freeze({ kty: "EC", crv: "P-256", x: j.x, y: j.y });
    this.jkt = jwkThumbprint(this.jwk);
    PRIVATE.set(this, key);
    Object.freeze(this);
  }
}

function privateKey(k: DpopKey): KeyObject {
  const p = PRIVATE.get(k);
  if (!p) throw new TypeError("not a DPoP key of this module");
  return p;
}

/** A new key, for one customer session. */
export function createDpopKey(): DpopKey {
  return new DpopKey(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey);
}

export interface DpopProofRequest {
  key: DpopKey;
  /** The request's method, upper case. */
  htm: string;
  /** The request's URL; its query and fragment are dropped. */
  htu: string;
  /** The access token the request carries, which adds `ath`. */
  accessToken?: string;
  /** The server's `DPoP-Nonce`, when it asked for one. */
  nonce?: string;
  /** Milliseconds since the epoch; default the clock. */
  now?: number;
}

/** A compact proof for one request, with a fresh `jti`. Never send one twice. */
export function createDpopProof(p: DpopProofRequest): string {
  if (!HTM.test(p.htm)) throw new TypeError("htm: an upper-case HTTP method");
  for (const [name, v] of [
    ["accessToken", p.accessToken],
    ["nonce", p.nonce],
  ] as const)
    if (v !== undefined && !TOKEN.test(v)) throw new TypeError(`${name}: not a token`);
  const h = b64json({ typ: DPOP_TYP, alg: "ES256", jwk: p.key.jwk });
  const body = b64json({
    jti: toBase64Url(randomBytes(16)),
    htm: p.htm,
    htu: normaliseHtu(p.htu),
    iat: Math.floor((p.now ?? Date.now()) / 1000),
    ...(p.accessToken !== undefined ? { ath: accessTokenHash(p.accessToken) } : {}),
    ...(p.nonce !== undefined ? { nonce: p.nonce } : {}),
  });
  const sig = sign("sha256", enc.encode(`${h}.${body}`), {
    key: privateKey(p.key),
    dsaEncoding: "ieee-p1363",
  });
  return `${h}.${body}.${toBase64Url(new Uint8Array(sig))}`;
}

// A key of its own (HKDF, as `deriveSubKey` makes every other sub-key), so the caller's key has one use.
const sealingKey = (k: SecretKey) => keyMaterial(deriveSubKey(k, "ipb/dpop-key/v1"));
const aad = (sessionId: string) => {
  if (!sessionId) throw new TypeError("a session id is needed");
  return enc.encode(`ipb/dpop-key/v1/${sessionId}`);
};

/** The key sealed under `sealWith` for one session, for the replicas' shared session store. */
export function sealDpopKey(key: DpopKey, sealWith: SecretKey, sessionId: string): Uint8Array {
  const der = new Uint8Array(privateKey(key).export({ format: "der", type: "pkcs8" }));
  try {
    return aesGcmEncrypt(sealingKey(sealWith), der, aad(sessionId));
  } finally {
    der.fill(0);
  }
}

/** Opens what `sealDpopKey` made; another session's, or another key's, is refused. */
export function openDpopKey(sealed: Uint8Array, sealWith: SecretKey, sessionId: string): DpopKey {
  const der = aesGcmDecrypt(sealingKey(sealWith), sealed, aad(sessionId));
  try {
    return new DpopKey(createPrivateKey({ key: Buffer.from(der), format: "der", type: "pkcs8" }));
  } finally {
    der.fill(0);
  }
}
