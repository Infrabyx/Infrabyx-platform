// FILE_ENCRYPTION `openpgp` (Finbyx PR-FBX-114 (2); ADR-0023; R1-D-757; docs/phases/R1-openpgp-plan.md,
// approved by the owner in #371): one file under one counterparty's OpenPGP public key, by OpenPGP.js.
//
// The library is an optional package that a product installs itself, because its licence is LGPL-3.0
// and it is large: exactly 6.3.2, the version that was read and approved. Another one is refused. It is
// loaded at the first use, never bundled and never sent to a browser.
//
// What may be used is written here and not left to the library's defaults or to the preferences in a
// counterparty's key:
//   * the file: AES-256 with the integrity check of the format (RFC 9580 §5.13.1), which GnuPG reads;
//     no compression, and neither the file's name nor a version line in it;
//   * the recipient's key and its main key: Curve25519, NIST P-256, P-384 or P-521, or RSA with 3072
//     bits or more. RSA 2048 waits for the owner's yes for the one bureau that needs it;
//   * no signature on SHA-1 inside a key, except the one that withdraws it.
// The key's whole fingerprint is compared at each use. The file goes through in pieces, and other
// requests get their turn between them; still, this belongs into a worker and not into an API.
import { setImmediate as turn } from "node:timers/promises";
import { PortError } from "@infrabyx/contracts/errors";
import {
  EncryptFileRequest,
  FILE_ENCRYPTION_MAX_BYTES,
  FileEncryptionRecipients,
  fileEncryptionRefusal,
  isValidStorageKey,
  type AdapterDescriptor,
  type BucketClass,
  type EncryptedFile,
  type FileEncryptionPort,
  type FileEncryptionRefusal,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { randomBytes, sha256Hex, ulid } from "@infrabyx/crypto";
import type * as OpenPgp from "openpgp";

const ADAPTER = "openpgp";
/** The one version that was approved (#371). */
export const OPENPGP_VERSION = "6.3.2";
const PIECE = 1024 * 1024;
const CURVES = new Set(["curve25519Legacy", "ed25519Legacy", "nistP256", "nistP384", "nistP521"]);
const RSA_BITS = 3072;

export interface OpenPgpFileEncryptionOptions {
  /** `int.file_encryption.openpgp.enabled` (off by default). */
  enabled: () => Promise<boolean> | boolean;
  storage: StoragePort;
  /** The tenant's `org.file_encryption.recipients`, as the setting holds it. */
  recipients: (tenantId: string) => Promise<unknown>;
  /** The sender's own key from SECRETS, for a counterparty that asks for signed files. */
  signingKey?: (tenantId: string) => Promise<{ privateKey: string; passphrase?: string }>;
  /** STORAGE bucket class of the encrypted files (default `CONFIDENTIAL`). */
  bucketClass?: BucketClass;
  /** Default and most: 256 MiB. */
  maxBytes?: number;
  now?: () => Date;
}

type Lib = typeof OpenPgp;
type AnyKey = OpenPgp.Key;

const refuse = (reason: FileEncryptionRefusal, detail: string) =>
  fileEncryptionRefusal(ADAPTER, reason, detail);

/** Whether a key's algorithm and size are on the list above. */
function strong(a: { algorithm: string; curve?: string; bits?: number }): boolean {
  if (a.algorithm.startsWith("rsa")) return (a.bits ?? 0) >= RSA_BITS;
  if (a.algorithm === "x25519" || a.algorithm === "ed25519") return true;
  return ["ecdh", "ecdsa", "eddsaLegacy"].includes(a.algorithm) && CURVES.has(a.curve ?? "");
}

const attempt = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

export class OpenPgpFileEncryption implements FileEncryptionPort {
  readonly descriptor: AdapterDescriptor = {
    port: "FILE_ENCRYPTION",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  private lib: Promise<Lib> | undefined;
  private readonly max: number;

  constructor(private readonly o: OpenPgpFileEncryptionOptions) {
    this.max = Math.min(o.maxBytes ?? FILE_ENCRYPTION_MAX_BYTES, FILE_ENCRYPTION_MAX_BYTES);
  }

  async health(): Promise<PortHealth> {
    const started = Date.now();
    const there = await attempt(this.load());
    return {
      status: there ? "up" : "down",
      latency_ms: Date.now() - started,
      checked_at: new Date().toISOString(),
    };
  }

  private load(): Promise<Lib> {
    this.lib ??= import("openpgp").then(
      (m) => {
        if (m.config.versionString !== `OpenPGP.js ${OPENPGP_VERSION}`)
          throw refuse("adapter_unconfigured", `openpgp must be exactly ${OPENPGP_VERSION}`);
        return m;
      },
      () => {
        throw refuse("adapter_unconfigured", `openpgp ${OPENPGP_VERSION} is not installed`);
      },
    );
    return this.lib;
  }

  /** Our rules for one call; the library's own settings stay as they are. */
  private rules(pgp: Lib): Partial<OpenPgp.Config> {
    const { md5, ripemd, sha1 } = pgp.enums.hash;
    return {
      minRSABits: RSA_BITS,
      rejectHashAlgorithms: new Set([md5, ripemd, sha1]),
      rejectMessageHashAlgorithms: new Set([md5, ripemd, sha1]),
      aeadProtect: false,
      preferredCompressionAlgorithm: pgp.enums.compression.uncompressed,
      showVersion: false,
      showComment: false,
    };
  }

  /** The recipient's key when it may be used now; a refusal that says why otherwise. */
  private async recipientKey(pgp: Lib, armored: string, fingerprint: string): Promise<AnyKey> {
    const keys = await attempt(pgp.readKeys({ armoredKeys: armored }));
    const key = keys?.[0];
    if (!key || keys.length !== 1 || key.isPrivate())
      throw refuse("key_invalid", "the setting must hold exactly one public key");
    if (key.getFingerprint().toUpperCase() !== fingerprint)
      throw refuse("fingerprint_mismatch", "the key has another fingerprint than the setting says");
    const now = this.o.now?.() ?? new Date();
    if (await key.isRevoked(undefined, undefined, now))
      throw refuse("key_revoked", "the key was withdrawn by its owner");
    const ends = await key.getExpirationTime();
    if (ends !== null && ends <= now) throw refuse("key_expired", "the key has ended");
    const weak = () =>
      refuse("key_weak", "the key's algorithm or size is not on the approved list");
    if (!strong(key.getAlgorithmInfo())) throw weak();
    // Once by looser rules, to say what is wrong, and once by ours.
    const loose = {
      ...pgp.config,
      minRSABits: 1024,
      rejectHashAlgorithms: new Set<never>(),
      rejectMessageHashAlgorithms: new Set<never>(),
    };
    const any = await attempt(key.getEncryptionKey(undefined, now, undefined, loose));
    if (!any) {
      const once = await attempt(key.getEncryptionKey(undefined, null, undefined, loose));
      throw once
        ? refuse("key_expired", "the part of the key for encrypting has ended")
        : refuse("key_cannot_encrypt", "the key is not one to encrypt to");
    }
    const ours = await attempt(
      key.getEncryptionKey(undefined, now, undefined, { ...pgp.config, ...this.rules(pgp) }),
    );
    if (!ours || !strong(ours.getAlgorithmInfo())) throw weak();
    return key;
  }

  private async senderKey(pgp: Lib, tenantId: string): Promise<OpenPgp.PrivateKey> {
    const unusable = () => refuse("sender_key", "there is no usable signing key of the sender");
    const s = await this.o.signingKey?.(tenantId);
    if (!s) throw unusable();
    let key = await attempt(pgp.readPrivateKey({ armoredKey: s.privateKey }));
    if (key && s.passphrase !== undefined)
      key = await attempt(pgp.decryptKey({ privateKey: key, passphrase: s.passphrase }));
    if (!key?.isDecrypted()) throw unusable();
    const sub = await attempt(
      key.getSigningKey(undefined, this.o.now?.(), undefined, {
        ...pgp.config,
        ...this.rules(pgp),
      }),
    );
    if (!sub || !strong(sub.getAlgorithmInfo()) || !strong(key.getAlgorithmInfo()))
      throw unusable();
    return key;
  }

  async encryptFile(raw: unknown): Promise<EncryptedFile> {
    const req = EncryptFileRequest.parse(raw);
    if (!(await this.o.enabled()))
      throw refuse("adapter_disabled", "int.file_encryption.openpgp.enabled is off");
    const storageKey = `${req.outputPrefix.replace(/\/$/, "")}/${ulid()}.pgp`;
    const tenantId = /^tenant\/([^/]+)\//.exec(storageKey)?.[1];
    // A caller for one tenant never reads another one's file or uses its keys.
    if (!isValidStorageKey(storageKey) || !req.file.storageKey.startsWith(`tenant/${tenantId}/`))
      throw refuse("output_prefix", "file and output must stand under the same tenant's prefix");
    const all = FileEncryptionRecipients.safeParse((await this.o.recipients(tenantId!)) ?? {});
    if (!all.success) throw refuse("key_invalid", "org.file_encryption.recipients is not valid");
    const to = Object.hasOwn(all.data, req.recipient) ? all.data[req.recipient] : undefined;
    if (!to) throw refuse("recipient_unknown", "no key is set for this recipient");
    const pgp = await this.load();
    const key = await this.recipientKey(pgp, to.public_key, to.fingerprint);
    const signer = req.sign ? await this.senderKey(pgp, tenantId!) : null;

    const { body } = await this.o.storage.get(req.file.storageKey);
    if (body.byteLength > this.max) throw refuse("too_large", `at most ${this.max} bytes`);
    if (sha256Hex(body) !== req.file.sha256)
      throw refuse("file_changed", "the stored file is not the one that was named");
    const out = await this.encrypt(pgp, body, key, signer);
    const sha256 = sha256Hex(out);
    await this.o.storage.put(storageKey, out, {
      contentType: "application/pgp-encrypted",
      bucketClass: this.o.bucketClass ?? "CONFIDENTIAL",
      sha256,
    });
    return {
      file: { storageKey, sha256 },
      bytes: out.byteLength,
      sourceSha256: req.file.sha256,
      sourceBytes: body.byteLength,
      recipient: req.recipient,
      recipientFingerprint: to.fingerprint,
      signerFingerprint: signer?.getFingerprint().toUpperCase() ?? null,
      adapter: ADAPTER,
    };
  }

  private async encrypt(
    pgp: Lib,
    body: Uint8Array,
    key: AnyKey,
    signer: OpenPgp.PrivateKey | null,
  ): Promise<Uint8Array> {
    let at = 0;
    const pieces = new ReadableStream<Uint8Array>({
      async pull(c) {
        await turn();
        if (at >= body.byteLength) return c.close();
        c.enqueue(body.slice(at, (at += PIECE)));
      },
    });
    const date = this.o.now?.();
    try {
      const stream = (await pgp.encrypt({
        message: await pgp.createMessage({ binary: pieces, ...(date && { date }) }),
        encryptionKeys: key,
        // Ours, because the library would take a weaker one that the recipient's key prefers.
        sessionKey: { data: randomBytes(32), algorithm: "aes256" },
        ...(signer && { signingKeys: signer }),
        ...(date && { date }),
        format: "binary",
        config: this.rules(pgp),
      })) as ReadableStream<Uint8Array>;
      const parts: Uint8Array[] = [];
      const r = stream.getReader();
      for (let p = await r.read(); !p.done; p = await r.read()) parts.push(p.value);
      return new Uint8Array(Buffer.concat(parts));
    } catch {
      // The library's own message may name the key's owner.
      throw new PortError("IPB-PORT-002", "FILE_ENCRYPTION", {
        adapter: ADAPTER,
        detail: "the file could not be encrypted",
        meta: { reason: "failed" },
      });
    }
  }
}
