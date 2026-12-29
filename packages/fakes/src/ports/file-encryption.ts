// FILE_ENCRYPTION fake (Finbyx PR-FBX-114 (2); ADR-0023; R1-D-757). It encrypts nothing: what it writes
// says so and holds the hash of the file, never its content. The state of a recipient's key is told
// to it, so that a product can test what it does with an ended or a withdrawn one.
import {
  EncryptFileRequest,
  FILE_ENCRYPTION_MAX_BYTES,
  fileEncryptionRefusal,
  isValidStorageKey,
  type AdapterDescriptor,
  type EncryptedFile,
  type FileEncryptionPort,
  type FileEncryptionRefusal,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";

const ADAPTER = "fake-file-encryption";

export interface FakeRecipient {
  fingerprint: string;
  /** What the adapter would refuse the key for. */
  problem?: FileEncryptionRefusal;
}

export class FakeFileEncryption implements FileEncryptionPort {
  readonly descriptor: AdapterDescriptor = {
    port: "FILE_ENCRYPTION",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
  };

  constructor(
    private readonly o: {
      storage: StoragePort;
      recipients: Record<string, FakeRecipient>;
      signerFingerprint?: string;
    },
  ) {}

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  async encryptFile(raw: unknown): Promise<EncryptedFile> {
    const req = EncryptFileRequest.parse(raw);
    const refuse = (r: FileEncryptionRefusal) => fileEncryptionRefusal(ADAPTER, r, `fake: ${r}`);
    const to = this.o.recipients[req.recipient];
    if (!to) throw refuse("recipient_unknown");
    if (to.problem) throw refuse(to.problem);
    const signer = this.o.signerFingerprint ?? null;
    if (req.sign && !signer) throw refuse("sender_key");
    const { body } = await this.o.storage.get(req.file.storageKey);
    if (body.byteLength > FILE_ENCRYPTION_MAX_BYTES) throw refuse("too_large");
    if (sha256Hex(body) !== req.file.sha256) throw refuse("file_changed");
    const storageKey = `${req.outputPrefix.replace(/\/$/, "")}/${ulid()}.pgp`;
    if (!isValidStorageKey(storageKey)) throw refuse("output_prefix");
    const out = new TextEncoder().encode(
      `NOT ENCRYPTED: a stand-in for the file ${req.file.sha256} to ${to.fingerprint}\n`,
    );
    const sha256 = sha256Hex(out);
    await this.o.storage.put(storageKey, out, {
      contentType: "application/pgp-encrypted",
      bucketClass: "CONFIDENTIAL",
      sha256,
    });
    return {
      file: { storageKey, sha256 },
      bytes: out.byteLength,
      sourceSha256: req.file.sha256,
      sourceBytes: body.byteLength,
      recipient: req.recipient,
      recipientFingerprint: to.fingerprint,
      signerFingerprint: req.sign ? signer : null,
      adapter: ADAPTER,
    };
  }
}
