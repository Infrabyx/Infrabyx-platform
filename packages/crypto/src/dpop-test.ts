// Tests only (`@infrabyx/crypto/dpop-test`; Finbyx PR-FBX-906; R1-D-454): a customer device for
// tests. It holds a throwaway ES256 (P-256) key pair and makes the DPoP proofs (RFC 9449) a mobile
// app makes with it, so a product can test its sign-in, refresh and API calls against
// `verifyDpopProof` without a device. In production a browser signs with `dpop-browser` and a server
// with `createDpopProof`; this key never leaves the process. Products import it through `@infrabyx/testing`
// (`dpopTestDevice`), since `ipb/no-direct-crypto` (IPB-12-05) keeps `node:crypto` in this package.
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { accessTokenHash, jwkThumbprint, type DpopJwk } from "./dpop.js";
import { toBase64Url } from "./encoding.js";

/** What one proof is for: the request's method and URL, and the access token it is sent with. */
export interface DpopProofInput {
  htm: string;
  htu: string;
  /** Adds `ath`, the access token's hash; give `ath` instead to set the hash directly. */
  accessToken?: string;
  ath?: string;
  /** Seconds since the epoch; default now. */
  iat?: number;
  /** Default 16 random bytes, base64url; give one to test replay. */
  jti?: string;
}

export interface DpopTestDevice {
  /** The public key a proof carries. */
  readonly jwk: DpopJwk;
  /** Its RFC 7638 thumbprint, as `jkt` and an access token's `cnf.jkt` name it. */
  readonly thumbprint: string;
  /** A compact DPoP proof JWT for one request. */
  proof(p: DpopProofInput): string;
}

const b64json = (o: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(o)));

/** A fresh device with its own P-256 key pair. */
export function dpopTestDevice(): DpopTestDevice {
  const k = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const jwk: DpopJwk = { kty: "EC", crv: "P-256", x: j.x, y: j.y };
  return {
    jwk,
    thumbprint: jwkThumbprint(jwk),
    proof(p) {
      if (p.accessToken !== undefined && p.ath !== undefined)
        throw new TypeError("give accessToken or ath, not both");
      const h = b64json({ typ: "dpop+jwt", alg: "ES256", jwk });
      const ath = p.accessToken !== undefined ? accessTokenHash(p.accessToken) : p.ath;
      const body = b64json({
        jti: p.jti ?? toBase64Url(new Uint8Array(randomBytes(16))),
        htm: p.htm,
        htu: p.htu,
        iat: p.iat ?? Math.floor(Date.now() / 1000),
        ...(ath !== undefined ? { ath } : {}),
      });
      const sig = sign("sha256", Buffer.from(`${h}.${body}`), {
        key: k.privateKey,
        dsaEncoding: "ieee-p1363",
      });
      return `${h}.${body}.${toBase64Url(new Uint8Array(sig))}`;
    },
  };
}
