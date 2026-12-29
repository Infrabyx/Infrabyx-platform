// Shared KMS helpers (PL2 plan §6.2, C-14). The port's AAD bytes become the AWS encryption context:
// a JCS-encoded flat string map (`kmsContext({ tenant_id, purpose })`) is passed as that map, and any
// other AAD under the single key `ipb:aad` (base64url), so AAD always binds the ciphertext.
import { PortError } from "@infrabyx/contracts/errors";
import {
  KMS_MAC_MAX_BYTES,
  KMS_HTTP_SIGNATURE_ALG,
  KMS_HTTP_SIGNATURE_MAX_BYTES,
  KMS_SIGN_MAX_BYTES,
  type KmsMacRefusal,
  PLATFORM_KMS_TENANT,
  type KmsEncryptionContext,
} from "@infrabyx/contracts/ports";
import { assertKmsContext, canonicalize, encodeKmsContext, toBase64Url } from "@infrabyx/crypto";

/** AAD for KMS calls: the C-14 encryption context `{ tenant_id, purpose }` (PL2-D-50). */
export function kmsContext(ctx: KmsEncryptionContext): Uint8Array {
  return encodeKmsContext(ctx);
}

/** Context of the encrypt/decrypt health canary. */
export const HEALTH_CONTEXT = (): Uint8Array =>
  encodeKmsContext({ tenant_id: PLATFORM_KMS_TENANT, purpose: "health" });

/** generateDataKey refuses a data key without a valid C-14 context (PL2-D-50). */
export function requireDataKeyContext(adapter: string, aad?: Uint8Array): void {
  try {
    assertKmsContext(aad);
  } catch (e) {
    throw new PortError("IPB-PORT-003", "KMS", {
      adapter,
      detail: (e as Error).message.replace(/^IPB-PORT-003: [^—]*— /, ""),
    });
  }
}

/** AAD bytes → AWS EncryptionContext. */
export function toEncryptionContext(aad?: Uint8Array): Record<string, string> | undefined {
  if (!aad || aad.byteLength === 0) return undefined;
  try {
    const v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(aad)) as unknown;
    if (
      typeof v === "object" &&
      v !== null &&
      !Array.isArray(v) &&
      Object.keys(v).length > 0 &&
      Object.keys(v).length <= 16 &&
      Object.values(v).every((x) => typeof x === "string") &&
      canonicalize(v) === new TextDecoder().decode(aad)
    )
      return v as Record<string, string>;
  } catch {
    // not a context map; fall through
  }
  return { "ipb:aad": toBase64Url(aad) };
}

export const SIGN_ALG = "ecdsa-p256-sha256";
export const KMS_ALGORITHMS = [
  "aes-256-gcm",
  SIGN_ALG,
  "hmac-sha-256",
  KMS_HTTP_SIGNATURE_ALG,
] as const;

export function checkSignAlg(adapter: string, alg: string): void {
  if (alg !== SIGN_ALG && alg !== KMS_HTTP_SIGNATURE_ALG)
    throw new PortError("IPB-PORT-001", "KMS", {
      adapter,
      detail: `signing algorithm ${alg} is not approved (C-14)`,
      meta: { reason: "unsupported" },
    });
}

/** `sign` refuses a message over `KMS_SIGN_MAX_BYTES` instead of truncating it (R1-D-426 (a)). */
export function checkSignLength(adapter: string, message: Uint8Array, alg = SIGN_ALG): void {
  const max = alg === KMS_HTTP_SIGNATURE_ALG ? KMS_HTTP_SIGNATURE_MAX_BYTES : KMS_SIGN_MAX_BYTES;
  if (message.byteLength > max)
    throw new PortError("IPB-PORT-003", "KMS", {
      adapter,
      detail: `a message to sign is at most ${max} bytes`,
      meta: { reason: "message_too_large" },
    });
}

/** `mac` refuses an empty message or one over `KMS_MAC_MAX_BYTES` (PR-FBX-90, R1-D-436). */
export function checkMacLength(adapter: string, message: Uint8Array): void {
  if (message.byteLength === 0 || message.byteLength > KMS_MAC_MAX_BYTES)
    throw new PortError("IPB-PORT-003", "KMS", {
      adapter,
      detail: `a message to MAC is 1 to ${KMS_MAC_MAX_BYTES} bytes`,
      meta: { reason: message.byteLength === 0 ? "message_empty" : "message_too_large" },
    });
}

/** Why a key cannot MAC: every adapter fails closed with one of these (PR-FBX-90). */
export const macKeyRefused = (adapter: string, reason: KmsMacRefusal, detail?: string) =>
  new PortError("IPB-PORT-001", "KMS", {
    adapter,
    ...(detail ? { detail } : {}),
    meta: { reason },
  });

/** Why a signing key cannot sign (OWNER-KMS-SIGN-01): every adapter fails closed with one of these. */
export type SigningKeyRefusal = "key_unknown" | "not_a_signing_key" | "key_version_unknown";

export const signingKeyRefused = (adapter: string, reason: SigningKeyRefusal, detail?: string) =>
  new PortError("IPB-PORT-001", "KMS", {
    adapter,
    ...(detail ? { detail } : {}),
    meta: { reason },
  });

/** Deletion is scheduled, never immediate, and only with 30 days (C-15, IPB-02-20). */
export function checkDeletionDays(adapter: string, days: number): void {
  if (days !== 30)
    throw new PortError("IPB-PORT-003", "KMS", {
      adapter,
      detail: "key deletion must be scheduled exactly 30 days ahead (C-15)",
    });
}

/** Decrypt refused: the key is unavailable, or the ciphertext or AAD does not verify (IPB-KMS-001). */
export const decryptRefused = (
  adapter: string,
  reason: "unavailable" | "integrity" | "pending_deletion",
) => new PortError("IPB-KMS-001", "KMS", { adapter, meta: { reason } });

export function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "").replace(/\s+/g, "");
  return new Uint8Array(Buffer.from(b64, "base64"));
}
