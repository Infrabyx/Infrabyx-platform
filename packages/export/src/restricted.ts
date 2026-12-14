// Restricted export folders (PR-FBX-903; owner #257 and #269 decisions 1 to 3, R1-D-441). A
// restricted folder is a separate inner ZIP, its own `manifest.json` first among its files, sealed
// under AES-256-GCM (PL1-C-04: 96-bit nonce, 128-bit tag; nonce ‖ ciphertext ‖ tag) with a fresh
// 256-bit data key from `KmsPort.generateDataKey(tenant key, { tenant_id, purpose: "export" })`.
// The outer archive holds only the ciphertext; the wrapped key stays in the platform
// (`export.restricted_folder`) until a second person approves its release, and then it is given
// once to the requester and never stored unwrapped. The AAD binds the ciphertext to its archive,
// folder and class, so it cannot be moved to another archive or folder and still open.
import type { RestrictedFolderClass } from "@infrabyx/contracts/export";
import { aesGcmDecrypt, aesGcmEncrypt, sha256Hex } from "@infrabyx/crypto";

/** A restricted folder's data key, plaintext in memory only (IPB-02 §02.4.3.2). */
export interface RestrictedFolderKey {
  /** 32 bytes. */
  key: Uint8Array;
}

/** The AAD of a restricted folder's ciphertext: `archive_id ‖ 0x0A ‖ folder ‖ 0x0A ‖ class`. */
export function restrictedAad(
  archiveId: string,
  folder: string,
  cls: RestrictedFolderClass,
): Uint8Array {
  return new TextEncoder().encode(`${archiveId}\n${folder}\n${cls}`);
}

/** SHA-256 of a data key, its fingerprint in the manifest and the ledger. */
export function keyFingerprint(key: Uint8Array): string {
  return sha256Hex(key);
}

/** Seal an inner archive under its data key: nonce ‖ ciphertext ‖ tag, with a random nonce. */
export function sealRestricted(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Buffer {
  return Buffer.from(aesGcmEncrypt(key, plaintext, aad));
}

/**
 * What a normalised (golden) archive holds instead of a ciphertext (IPB-09-35): the ciphertext is a
 * run-time value, like the ids and hashes the golden normalisers replace, so the fixture keeps the
 * inner archive's plaintext SHA-256 only, which the manifest also carries.
 */
export function normalisedCiphertext(plaintextSha256: string): Buffer {
  return Buffer.from(`NORMALISED A256GCM ${plaintextSha256}\n`, "utf8");
}

/** Open a sealed inner archive; throws when the key, AAD or bytes are wrong. */
export function openRestricted(key: Uint8Array, sealed: Uint8Array, aad: Uint8Array): Buffer {
  return Buffer.from(aesGcmDecrypt(key, sealed, aad));
}

/**
 * The tenant function that carries the `export.restricted.<class>` permission (PR-FBX-903 decision
 * 2; R1-D-443): `FN:EXPORT_RESTRICTED_<CLASS>`, assigned to a person by the tenant under
 * maker-checker (`TenantFunctions`, PR-FBX-20). A requester holds it to ask for the class, and a
 * checker holds it (or is ORG_OWNER) to approve.
 */
export function restrictedRole(cls: RestrictedFolderClass): string {
  return `FN:EXPORT_RESTRICTED_${cls.toUpperCase()}`;
}

/** The permission name the role stands for, as the plan and the guide name it. */
export function restrictedPermission(cls: RestrictedFolderClass): string {
  return `export.restricted.${cls}`;
}
