// FILE_ENCRYPTION port (Finbyx PR-FBX-114 (2); ADR-0023; R1-D-757; owner answer #371): one file of the
// tenant, encrypted so that only one counterparty can open it, for example a credit bureau that takes
// files only under its own OpenPGP key (Ecosystem Spec §12.2).
//
// The caller names the recipient and never brings a key: the keys stand in the tenant's setting
// `org.file_encryption.recipients`, which two people change, because whoever swaps a key reads the
// files. The port does not decrypt and does not send (FILE_TRANSFER does).
import { z } from "zod";
import { PortError, type IpbErrorCode } from "../errors.js";
import type { Port, PortCall } from "./common.js";
import { DocFileRef, OutputPrefix } from "./doc-file.js";
import { classed } from "./payload-class.js";

const PORT = "FILE_ENCRYPTION";

/** The largest file, as for FILE_TRANSFER. */
export const FILE_ENCRYPTION_MAX_BYTES = 256 * 1024 * 1024;

/** The fixed labels of a refusal (`meta.reason`); none ever comes with a key or a file name. */
export const FILE_ENCRYPTION_REFUSALS = {
  adapter_disabled: "IPB-PORT-001",
  /** The library is not installed, or in another version than the one that was approved. */
  adapter_unconfigured: "IPB-PORT-001",
  recipient_unknown: "IPB-PORT-001",
  /** What the setting holds is not one public key. */
  key_invalid: "IPB-PORT-001",
  fingerprint_mismatch: "IPB-PORT-001",
  key_expired: "IPB-PORT-001",
  key_revoked: "IPB-PORT-001",
  /** An algorithm or a size outside the approved list. */
  key_weak: "IPB-PORT-001",
  /** The key can sign and not be encrypted to. */
  key_cannot_encrypt: "IPB-PORT-001",
  /** A signature was asked for, and there is no usable key of the sender. */
  sender_key: "IPB-PORT-001",
  too_large: "IPB-SEC-013",
  /** The stored file is not the one that was named. */
  file_changed: "IPB-STOR-001",
  output_prefix: "IPB-PORT-001",
} as const satisfies Record<string, IpbErrorCode>;
export type FileEncryptionRefusal = keyof typeof FILE_ENCRYPTION_REFUSALS;

export function fileEncryptionRefusal(
  adapter: string,
  reason: FileEncryptionRefusal,
  detail: string,
): PortError {
  return new PortError(FILE_ENCRYPTION_REFUSALS[reason], PORT, {
    adapter,
    detail,
    meta: { reason },
  });
}

const RecipientName = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);

/** The value of `org.file_encryption.recipients`: the counterparties by the tenant's own name. */
export const FileEncryptionRecipients = z.record(
  RecipientName,
  z
    .object({
      /** One OpenPGP public key, as the counterparty publishes it (`-----BEGIN PGP PUBLIC KEY…`). */
      public_key: z.string().min(1).max(32_768),
      /** All of its fingerprint, got on another way than the key itself. */
      fingerprint: z
        .string()
        .transform((s) => s.replace(/\s/g, "").toUpperCase())
        .pipe(z.string().regex(/^([0-9A-F]{40}|[0-9A-F]{64})$/)),
    })
    .strict(),
);
export type FileEncryptionRecipients = z.infer<typeof FileEncryptionRecipients>;

export const EncryptFileRequest = z
  .object({
    file: DocFileRef,
    recipient: classed(RecipientName, "INTERNAL"),
    /** Whether the sender's own key signs the file too; default no. */
    sign: classed(z.boolean().default(false), "INTERNAL"),
    outputPrefix: classed(OutputPrefix, "INTERNAL"),
  })
  .strict();

export interface EncryptedFile {
  /** The encrypted file in STORAGE, with the SHA-256 of its bytes. */
  file: DocFileRef;
  bytes: number;
  /** What went in. */
  sourceSha256: string;
  sourceBytes: number;
  recipient: string;
  /** The key that opens it. */
  recipientFingerprint: string;
  /** The key that signed it, or null. */
  signerFingerprint: string | null;
  adapter: string;
}

export interface FileEncryptionPort extends Port {
  encryptFile(req: z.input<typeof EncryptFileRequest>, call?: PortCall): Promise<EncryptedFile>;
}

/**
 * The ledger entry of an encryption, for the caller's own transaction: both hashes, the keys and the
 * sizes, and never the content.
 */
export function fileEncryptedEntry(e: EncryptedFile) {
  return {
    action: "file.encrypted",
    resourceType: "encrypted_file",
    resourceId: e.file.sha256,
    after: {
      source_sha256: e.sourceSha256,
      source_bytes: e.sourceBytes,
      sha256: e.file.sha256,
      bytes: e.bytes,
      recipient: e.recipient,
      recipient_fingerprint: e.recipientFingerprint,
      signer_fingerprint: e.signerFingerprint,
      adapter: e.adapter,
    },
  };
}
