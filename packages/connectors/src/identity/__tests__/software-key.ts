// A security key's own cryptography, played by the Keycloak tests; nothing here ships.
// eslint-disable-next-line ipb/no-direct-crypto
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { encodeCbor } from "@infrabyx/crypto/app-attest-test";

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");

export type Attestation = "maker" | "self" | "none";

export class SoftwareKey {
  private readonly pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  private readonly id = randomBytes(32);
  private count = 0;

  constructor(
    private readonly model: string,
    private readonly attestation: Attestation,
    private readonly origin: string,
    /** The maker's certificate and key, for `maker`. */
    private readonly maker?: { der: Buffer; key: KeyObject },
  ) {}

  private data(attested?: Buffer): Buffer {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(++this.count);
    // User present and verified; with the credential at enrolment.
    const flags = Buffer.from([attested ? 0x45 : 0x05]);
    return Buffer.concat([sha256("localhost"), flags, n, attested ?? Buffer.alloc(0)]);
  }

  private client(type: string, html: string): Buffer {
    const challenge = /challenge\s*:\s*"([^"]+)"/.exec(html)![1]!;
    return Buffer.from(
      JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }),
    );
  }

  register(html: string): Record<string, string> {
    const jwk = this.pair.publicKey.export({ format: "jwk" });
    // COSE EC2 key: kty 2, alg -7, crv 1, x, y.
    const cose = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(jwk.x!, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(jwk.y!, "base64url"),
    ]);
    const auth = this.data(
      Buffer.concat([
        Buffer.from(this.model.replaceAll("-", ""), "hex"),
        Buffer.from([0, this.id.length]),
        this.id,
        cose,
      ]),
    );
    const client = this.client("webauthn.create", html);
    const signed = Buffer.concat([auth, sha256(client)]);
    // -7 (ES256) is the CBOR byte 0x26, which the helper has no shape for: write it in place.
    const statement = (sig: Buffer, x5c?: Buffer) =>
      Buffer.concat([
        Buffer.from([x5c ? 0xa3 : 0xa2]),
        encodeCbor("alg"),
        Buffer.from([0x26]),
        encodeCbor("sig"),
        encodeCbor(sig),
        ...(x5c ? [encodeCbor("x5c"), encodeCbor([x5c])] : []),
      ]);
    const [fmt, stmt] =
      this.attestation === "none"
        ? ["none", Buffer.from([0xa0])]
        : this.attestation === "self"
          ? ["packed", statement(sign("sha256", signed, this.pair.privateKey))]
          : ["packed", statement(sign("sha256", signed, this.maker!.key), this.maker!.der)];
    const object = Buffer.concat([
      Buffer.from([0xa3]),
      encodeCbor("fmt"),
      encodeCbor(fmt as string),
      encodeCbor("attStmt"),
      stmt as Buffer,
      encodeCbor("authData"),
      encodeCbor(auth),
    ]);
    return {
      clientDataJSON: b64(client),
      attestationObject: b64(object),
      publicKeyCredentialId: b64(this.id),
      authenticatorLabel: "test key",
      transports: "usb",
      authenticatorAttachment: "cross-platform",
    };
  }

  use(html: string, userHandle = ""): Record<string, string> {
    const auth = this.data();
    const client = this.client("webauthn.get", html);
    return {
      clientDataJSON: b64(client),
      authenticatorData: b64(auth),
      signature: b64(sign("sha256", Buffer.concat([auth, sha256(client)]), this.pair.privateKey)),
      credentialId: b64(this.id),
      userHandle,
    };
  }
}
