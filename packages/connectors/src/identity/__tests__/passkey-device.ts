// A person's passkey and authenticator app, played by the tests of customers' second factors: what the
// browser hands over as `credential.toJSON()`. Nothing here ships. `with` makes the wrong answers.
// eslint-disable-next-line ipb/no-direct-crypto
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { encodeCbor } from "@infrabyx/crypto/app-attest-test";

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");

export interface Wrong {
  origin?: string;
  rpId?: string;
  challenge?: string;
  /** Without user verification: only a touch. */
  unverified?: boolean;
  /** A counter that did not move, as a copied passkey shows. */
  count?: number;
  /** Signed by another key. */
  stranger?: boolean;
  userHandle?: string;
  crossOrigin?: boolean;
}

export class PasskeyDevice {
  private readonly pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  readonly rawId = randomBytes(32);
  readonly id = b64(this.rawId);
  count = 0;
  private userHandle = "";

  constructor(private readonly origin: string) {}

  private auth(rpId: string, w: Wrong, attested?: Buffer): Buffer {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(w.count ?? ++this.count);
    const flags = 0x01 | (w.unverified ? 0 : 0x04) | (attested ? 0x40 : 0);
    return Buffer.concat([
      sha256(w.rpId ?? rpId),
      Buffer.from([flags]),
      n,
      attested ?? Buffer.alloc(0),
    ]);
  }

  private client(type: string, challenge: string, w: Wrong): Buffer {
    return Buffer.from(
      JSON.stringify({
        type,
        challenge: w.challenge ?? challenge,
        origin: w.origin ?? this.origin,
        crossOrigin: w.crossOrigin ?? false,
      }),
    );
  }

  create(o: { challenge: string; rp: { id: string }; user: { id: string } }, w: Wrong = {}) {
    this.userHandle = o.user.id;
    const jwk = this.pair.publicKey.export({ format: "jwk" });
    // COSE EC2 key: kty 2, alg -7, crv 1, x, y.
    const cose = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(jwk.x!, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(jwk.y!, "base64url"),
    ]);
    const auth = this.auth(
      o.rp.id,
      w,
      Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.rawId.length]), this.rawId, cose]),
    );
    const object = Buffer.concat([
      Buffer.from([0xa3]),
      encodeCbor("fmt"),
      encodeCbor("none"),
      encodeCbor("attStmt"),
      Buffer.from([0xa0]),
      encodeCbor("authData"),
      encodeCbor(auth),
    ]);
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: b64(this.client("webauthn.create", o.challenge, w)),
        attestationObject: b64(object),
        transports: ["internal", "hybrid"],
      },
    };
  }

  get(o: { challenge: string; rpId: string }, w: Wrong = {}) {
    const auth = this.auth(o.rpId, w);
    const client = this.client("webauthn.get", o.challenge, w);
    const key = w.stranger
      ? generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey
      : this.pair.privateKey;
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: b64(client),
        authenticatorData: b64(auth),
        signature: b64(sign("sha256", Buffer.concat([auth, sha256(client)]), key)),
        userHandle: w.userHandle ?? this.userHandle,
      },
    };
  }
}

/** The secret as an authenticator app reads it from the QR code (RFC 4648 Base32). */
export function base32Decode(s: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s.replace(/=+$/, "")) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (b) => parseInt(b, 2));
}
