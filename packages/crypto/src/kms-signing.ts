// Signing regulated events and approvals with a KMS key (OWNER-KMS-SIGN-01, R1-D-426; C-22,
// Ecosystem Spec §3.6). Three helpers on the KMS port, so a product does not write them by hand:
//   * `kmsRegulatedSigner` gives `signRegulatedMessage` a `kid` and a DER signer: the `kid` is the
//     version-pinned key id (`KmsPort.pinSigningKey`, R1-D-426 (b)), so a verifier resolves the
//     exact public key after a rotation;
//   * `kmsVerifyKey` gives a `RegulatedKeyRing` that key's public key;
//   * `assertSigningKey` is the startup check (R1-D-426 (d)): the key resolves, is EC P-256 and a
//     fixed message signs and verifies. A product calls it at boot above staging and stays not-ready
//     until it passes; signing itself still fails closed without it.
// No new algorithm: ES256 (`ecdsa-p256-sha256`) is the C-22 profile (R1-D-426 (f)).
import { createPublicKey, verify as nodeVerify } from "node:crypto";
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { KmsPort } from "@infrabyx/contracts/ports";
import type { DerSigner } from "./detached-jws.js";
import type { RegulatedVerifyKey } from "./regulated-jws.js";

const ALG = "ecdsa-p256-sha256";

/** The version-pinned key id for `keyId`, or `keyId` itself when the adapter has no pinning. */
export async function pinnedSigningKeyId(kms: KmsPort, keyId: string): Promise<string> {
  return kms.pinSigningKey ? kms.pinSigningKey(keyId) : keyId;
}

/**
 * The `kid` and signer for `signRegulatedMessage`: `sign` is `kms.sign(kid, input, ES256)`, which
 * returns DER as the JWS helper expects.
 */
export async function kmsRegulatedSigner(
  kms: KmsPort,
  keyId: string,
): Promise<{ kid: string; sign: DerSigner }> {
  const kid = await pinnedSigningKeyId(kms, keyId);
  return { kid, sign: (input) => kms.sign(kid, input, ALG) };
}

/** A key-ring entry for `kid` (a pinned id) from the KMS public key, with its validity window. */
export async function kmsVerifyKey(
  kms: KmsPort,
  kid: string,
  window: { notBefore?: Date; notAfter?: Date } = {},
): Promise<RegulatedVerifyKey> {
  return {
    kid,
    key: await kms.getPublicKey(kid),
    ...(window.notBefore ? { notBefore: window.notBefore } : {}),
    ...(window.notAfter ? { notAfter: window.notAfter } : {}),
  };
}

/** Why `assertSigningKey` refused a key. */
export type SigningKeyProblem =
  "signing_key_missing" | "signing_key_not_p256" | "signing_key_round_trip_failed";

const refused = (reason: SigningKeyProblem, cause?: unknown): PortError =>
  new PortError("IPB-KMS-001", "KMS", {
    detail: `the signing key failed its startup check (${reason})`,
    meta: {
      reason,
      ...(cause instanceof IpbError ? { cause_code: cause.code } : {}),
      ...(cause instanceof IpbError && typeof cause.meta?.reason === "string"
        ? { cause_reason: cause.meta.reason }
        : {}),
    },
  });

const notP256 = (e: unknown): boolean =>
  e instanceof IpbError && e.meta?.reason === "not_a_signing_key";

/** The fixed message the startup check signs. */
const PROBE = new TextEncoder().encode("ipb-kms-signing-key-startup-check");

/**
 * The startup check for a signing key (R1-D-426 (d)). Resolves the pinned `kid`, checks that its
 * public key is EC P-256, and signs and verifies a fixed message. Throws IPB-KMS-001 with
 * `meta.reason` `signing_key_missing`, `signing_key_not_p256` or `signing_key_round_trip_failed`;
 * answers the pinned `kid` when the key passes.
 */
export async function assertSigningKey(kms: KmsPort, keyId: string): Promise<{ kid: string }> {
  let kid: string;
  let spki: Uint8Array;
  try {
    kid = await pinnedSigningKeyId(kms, keyId);
    spki = await kms.getPublicKey(kid);
  } catch (e) {
    throw refused(notP256(e) ? "signing_key_not_p256" : "signing_key_missing", e);
  }
  let pub: ReturnType<typeof createPublicKey>;
  try {
    pub = createPublicKey({ key: Buffer.from(spki), format: "der", type: "spki" });
  } catch (e) {
    throw refused("signing_key_not_p256", e);
  }
  if (pub.asymmetricKeyType !== "ec" || pub.asymmetricKeyDetails?.namedCurve !== "prime256v1")
    throw refused("signing_key_not_p256");
  let sig: Uint8Array;
  try {
    sig = await kms.sign(kid, PROBE, ALG);
  } catch (e) {
    throw refused(notP256(e) ? "signing_key_not_p256" : "signing_key_round_trip_failed", e);
  }
  let ok: boolean;
  try {
    ok = sig.byteLength > 0 && nodeVerify("sha256", PROBE, { key: pub, dsaEncoding: "der" }, sig);
  } catch {
    ok = false;
  }
  if (!ok) throw refused("signing_key_round_trip_failed");
  return { kid };
}
