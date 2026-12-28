// STORAGE_TARGET port: a tenant's own storage that archives are delivered to (Finbyx PR-FBX-904 for
// PR-FBX-903's export delivery; ADR-0020; Ecosystem Spec §12.2 `StorageTarget`; owner answers #258
// and #269, R1-D-422 and R1-D-441). One target per adapter instance: the tenant's SFTP directory or
// S3 bucket, named by the export's registered target, never by a caller at call time.
//
// What every adapter keeps, and the contract cases in @infrabyx/testing check:
//
//   * `put` names the SHA-256 of the bytes; a mismatch is refused `hash_mismatch` (IPB-STOR-005)
//     before anything is sent, and the object is read back by `head` after the write (an adapter that
//     cannot confirm the digest refuses the same way).
//   * The call's class is one the target is registered for (`describe().dataClasses`), never SECRET,
//     and is checked before anything is sent (`data_class`, IPB-PORT-003).
//   * `writeOnce` never overwrites: a put on an existing path is `exists` (IPB-STOR-003) and the
//     first object stays. A target whose `writeOnce` is `NONE` refuses a write-once put.
//   * `retainUntil` needs a target that locks objects in COMPLIANCE mode (`retention: true`);
//     otherwise `retention_unsupported` (IPB-STOR-004), before anything is sent.
//   * `verifyResidency` answers whether the target is in India: from the provider where it can say
//     (`basis: "provider"`, S3's bucket location), from the operator's attested allow-list where it
//     cannot (`basis: "declared"`, SFTP, as FILE_TRANSFER). `ok` is false when it is not `IN` or
//     cannot be checked; the caller then keeps the target unusable.
//   * `openRead` gives the bytes back and checks them at their end, and `putParts` writes a file that
//     is too large for `put`; both are optional (PR-UDF-166, R1-D-693).
//   * Paths are relative to the target's root, in FILE_TRANSFER's safe segments.
//   * Refusals carry a fixed label in `meta.reason` and never a host, an address, a bucket, a key or
//     a provider's message.
import { z } from "zod";
import { DATA_CLASSES, type DataClass } from "../data-class.js";
import { PortError, type IpbErrorCode } from "../errors.js";
import type { Port, PortCall } from "./common.js";
import { fileTransferPath } from "./file-transfer.js";

const PORT = "STORAGE_TARGET";

/** What a target is registered for; fixed at registration (owner answer #269 (5)). */
export const STORAGE_TARGET_PURPOSES = ["TENANT_ARCHIVE", "REGULATORY_SUBMISSION"] as const;
export type StorageTargetPurpose = (typeof STORAGE_TARGET_PURPOSES)[number];

/** How a target keeps an object from being replaced. */
export const STORAGE_TARGET_WRITE_ONCE = [
  /** The provider locks the object (S3 Object Lock, COMPLIANCE): neither replaced nor deleted. */
  "LOCK",
  /** The provider creates exclusively (SFTP `O_EXCL`, S3 `If-None-Match`): never replaced by a put. */
  "EXCLUSIVE_CREATE",
  "NONE",
] as const;
export type StorageTargetWriteOnce = (typeof STORAGE_TARGET_WRITE_ONCE)[number];

/** The fixed labels of a refusal (`meta.reason`); each names one code below. */
export const STORAGE_TARGET_REFUSALS = {
  adapter_disabled: "IPB-PORT-001",
  adapter_unconfigured: "IPB-PORT-001",
  /** The adapter has no such optional method. */
  unsupported: "IPB-PORT-001",
  client_key: "IPB-PORT-001",
  /** The call's class is SECRET or not one the target is registered for. */
  data_class: "IPB-PORT-003",
  /** The target is not in India, by the provider's answer or the allow-list. */
  residency: "IPB-PORT-003",
  invalid_path: "IPB-SEC-018",
  not_allowed: "IPB-SEC-018",
  address: "IPB-SEC-018",
  host_key_mismatch: "IPB-SEC-018",
  too_large: "IPB-SEC-013",
  not_found: "IPB-STOR-001",
  /** A put on a path that exists: nothing was written. */
  exists: "IPB-STOR-003",
  /** The bytes do not match the SHA-256 named, before or after the write. */
  hash_mismatch: "IPB-STOR-005",
  /** A retention date, or write-once, the target cannot honour. */
  retention_unsupported: "IPB-STOR-004",
  dns: "IPB-PORT-002",
  auth_failed: "IPB-PORT-002",
  timeout: "IPB-PORT-002",
  aborted: "IPB-PORT-002",
  unavailable: "IPB-PORT-002",
} as const satisfies Record<string, IpbErrorCode>;
export type StorageTargetRefusal = keyof typeof STORAGE_TARGET_REFUSALS;

/** A refusal with its fixed label and its code; `meta` holds only fixed labels and numbers. */
export function storageTargetRefusal(
  adapter: string,
  reason: StorageTargetRefusal,
  detail: string,
  meta: Record<string, string | number | boolean> = {},
): PortError {
  return new PortError(STORAGE_TARGET_REFUSALS[reason], PORT, {
    adapter,
    detail,
    meta: { ...meta, reason },
  });
}

/** Whether `e` is a STORAGE_TARGET refusal with one of the fixed labels. */
export function storageTargetReason(e: unknown): StorageTargetRefusal | null {
  const r = (e as { meta?: { reason?: unknown } } | null)?.meta?.reason;
  return typeof r === "string" && r in STORAGE_TARGET_REFUSALS ? (r as StorageTargetRefusal) : null;
}

/** The most one `put` may carry (256 MiB, FILE_TRANSFER's cap); a larger file goes by `putParts`. */
export const STORAGE_TARGET_MAX_BYTES = 256 * 1024 * 1024;
/** The most `putParts` may carry (64 GiB). */
export const STORAGE_TARGET_MAX_PARTS_BYTES = 64 * 1024 * 1024 * 1024;
export const STORAGE_TARGET_LIST_DEFAULT = 1_000;
export const STORAGE_TARGET_LIST_MAX = 10_000;
/** Where `testWrite` puts its canary, under the target's root. */
export const STORAGE_TARGET_CANARY_PREFIX = "infrabyx-canary-";

const HEX64 = /^[0-9a-f]{64}$/;

export const StorageTargetDescription = z
  .object({
    provider: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    /** The provider's region (`ap-south-1`) or `IN` where only the country is known; null if unknown. */
    region: z.string().max(32).nullable(),
    /** The classes the target may receive, as registered; never SECRET. */
    dataClasses: z
      .array(z.enum(DATA_CLASSES))
      .min(1)
      .refine((c) => !c.includes("SECRET"), "SECRET is never delivered"),
    writeOnce: z.enum(STORAGE_TARGET_WRITE_ONCE),
    /** Whether `retainUntil` is honoured (COMPLIANCE-mode lock). */
    retention: z.boolean(),
    /** Whether the target lets the platform remove an object (the canary). */
    canDelete: z.boolean(),
    maxBytes: z.number().int().positive(),
    /** The most `putParts` takes; absent where the adapter has no `putParts`. */
    maxPartsBytes: z.number().int().positive().optional(),
  })
  .strict();
export type StorageTargetDescription = z.infer<typeof StorageTargetDescription>;

export interface StorageTargetResidency {
  ok: boolean;
  region: string | null;
  /** `provider`: the provider answered; `declared`: the operator's attested allow-list entry. */
  basis: "provider" | "declared";
  /** Why `ok` is false: outside India, or not checkable now. */
  reason?: "not_in" | "unverifiable";
}

export interface StorageTargetObject {
  path: string;
  size: number;
  /** Lower-case hex SHA-256 of the object, when the target can say without reading it all; else null. */
  sha256: string | null;
  /** The lock's end, when the object is locked (ISO 8601). */
  retainUntil?: string;
  modifiedAt?: string;
}

/** An object opened for reading (PR-UDF-166). */
export interface StorageTargetRead extends StorageTargetObject {
  /**
   * The bytes, once. Nothing is fetched before the first part is asked for. The last step refuses
   * `hash_mismatch` when they differ from `sha256` or `size`, so a caller that stops early, or acts
   * on a part, acts on bytes that nobody has checked. `sha256: null`: the target holds no digest.
   */
  body: AsyncIterable<Uint8Array>;
}

export interface StorageTargetCanary {
  ok: true;
  path: string;
  sha256: string;
  /** Whether the canary was removed afterwards (only where the target lets the platform delete). */
  removed: boolean;
}

export interface StorageTargetRetention {
  mode: "NONE" | "GOVERNANCE" | "COMPLIANCE";
  retainUntil?: string;
}

export interface StorageTargetCallOptions extends PortCall {
  signal?: AbortSignal;
}

export interface StorageTargetPutOptions extends StorageTargetCallOptions {
  /** Never replace an existing object (`exists` instead). */
  writeOnce: boolean;
  /** Lock the object until then (COMPLIANCE); only where `describe().retention`. */
  retainUntil?: Date;
  /** Required: the class of what is delivered, one the target is registered for. */
  dataClass: DataClass;
}

export interface StorageTargetListOptions extends StorageTargetCallOptions {
  limit?: number;
}

export interface StorageTargetPort extends Port {
  describe(o?: StorageTargetCallOptions): Promise<StorageTargetDescription>;
  verifyResidency(o?: StorageTargetCallOptions): Promise<StorageTargetResidency>;
  /** A canary object written, read back by `head`, and removed where the target allows. */
  testWrite(o?: StorageTargetCallOptions): Promise<StorageTargetCanary>;
  put(
    path: string,
    bytes: Uint8Array,
    sha256: string,
    o: StorageTargetPutOptions,
  ): Promise<StorageTargetObject>;
  head(path: string, o?: StorageTargetCallOptions): Promise<StorageTargetObject | null>;
  /** Objects directly under a directory (`.` is the root), sorted by path, at most `limit`. */
  list(dir: string, o?: StorageTargetListOptions): Promise<StorageTargetObject[]>;
  retentionInfo(path?: string, o?: StorageTargetCallOptions): Promise<StorageTargetRetention>;
  /**
   * Open an object to read it back, for example for a restore test; null when there is none
   * (PR-UDF-166). Optional: an adapter of a product may not have it. `readStorageTarget` collects it.
   */
  openRead?(path: string, o?: StorageTargetCallOptions): Promise<StorageTargetRead | null>;
  /**
   * Write a file larger than `maxBytes` from its parts, whatever their sizes (PR-UDF-166). The size
   * and the SHA-256 of the whole are named first and checked against what was sent: until they agree
   * no object is at the path. The rules of `put` hold. Only where `describe().maxPartsBytes`.
   */
  putParts?(
    path: string,
    parts: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    whole: { size: number; sha256: string },
    o: StorageTargetPutOptions,
  ): Promise<StorageTargetObject>;
}

/**
 * Read an object back into memory, checked; null when there is none. Refused `too_large` over
 * `maxBytes` (default 256 MiB), and `unsupported` when the adapter cannot read back.
 */
export async function readStorageTarget(
  port: StorageTargetPort,
  path: string,
  o: StorageTargetCallOptions & { maxBytes?: number } = {},
): Promise<(StorageTargetObject & { bytes: Uint8Array }) | null> {
  const adapter = port.descriptor.adapter;
  if (!port.openRead)
    throw storageTargetRefusal(adapter, "unsupported", "the adapter cannot read an object back");
  const { maxBytes = STORAGE_TARGET_MAX_BYTES, ...call } = o;
  const r = await port.openRead(path, call);
  if (!r) return null;
  const tooLarge = () =>
    storageTargetRefusal(adapter, "too_large", `at most ${maxBytes} bytes`, { maxBytes });
  if (r.size > maxBytes) throw tooLarge();
  const { body, ...object } = r;
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const p of body) {
    size += p.byteLength;
    if (size > maxBytes) throw tooLarge();
    parts.push(p);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.byteLength;
  }
  return { ...object, bytes };
}

/** The path, or `invalid_path` before anything is sent. */
export function assertStorageTargetPath(
  adapter: string,
  p: unknown,
  o: { allowRoot?: boolean } = {},
): string {
  const ok = fileTransferPath(p, { allowHome: o.allowRoot === true });
  if (ok === null)
    throw storageTargetRefusal(
      adapter,
      "invalid_path",
      "a path relative to the target's root, in segments of A-Z a-z 0-9 . _ -",
    );
  return ok;
}

/** The resolved list limit of a call. */
export function storageTargetListLimit(o?: StorageTargetListOptions): number {
  const n = o?.limit ?? STORAGE_TARGET_LIST_DEFAULT;
  return Number.isInteger(n) && n > 0
    ? Math.min(n, STORAGE_TARGET_LIST_MAX)
    : STORAGE_TARGET_LIST_DEFAULT;
}

/** `aborted` when the call's signal has fired. */
export function assertStorageTargetNotAborted(adapter: string, signal?: AbortSignal): void {
  if (signal?.aborted) throw storageTargetRefusal(adapter, "aborted", "the call was aborted");
}

/**
 * The checks of a `put` before anything is sent, in this order: the path, the bytes and their size,
 * the SHA-256 named and the bytes' own, the class against the target's, and write-once and retention
 * against what the target can honour. `digest` is the adapter's SHA-256 (`@infrabyx/crypto`
 * `sha256Hex`; `contracts` does no cryptography). Returns the path.
 */
export function prepareStorageTargetPut(
  adapter: string,
  d: Pick<StorageTargetDescription, "dataClasses" | "writeOnce" | "retention" | "maxBytes">,
  path: unknown,
  bytes: unknown,
  sha256: unknown,
  o: StorageTargetPutOptions | undefined,
  digest: (b: Uint8Array) => string,
): string {
  const p = assertStorageTargetPath(adapter, path);
  assertStorageTargetNotAborted(adapter, o?.signal);
  if (!(bytes instanceof Uint8Array))
    throw storageTargetRefusal(adapter, "invalid_path", "the bytes must be a Uint8Array");
  const max = Math.min(d.maxBytes, STORAGE_TARGET_MAX_BYTES);
  if (bytes.byteLength > max)
    throw storageTargetRefusal(adapter, "too_large", `at most ${max} bytes`, { maxBytes: max });
  assertDigest(adapter, sha256);
  if (digest(bytes) !== sha256)
    throw storageTargetRefusal(
      adapter,
      "hash_mismatch",
      "the bytes do not match the SHA-256 named",
    );
  assertPutOptions(adapter, d, o);
  return p;
}

function assertDigest(adapter: string, sha256: unknown): void {
  if (typeof sha256 !== "string" || !HEX64.test(sha256))
    throw storageTargetRefusal(adapter, "hash_mismatch", "a lower-case hex SHA-256 is required");
}

/** The checks of a `putParts` before anything is sent, as `prepareStorageTargetPut` has them. */
export function prepareStorageTargetPutParts(
  adapter: string,
  d: Pick<StorageTargetDescription, "dataClasses" | "writeOnce" | "retention" | "maxPartsBytes">,
  path: unknown,
  whole: { size: number; sha256: string },
  o: StorageTargetPutOptions | undefined,
): string {
  const p = assertStorageTargetPath(adapter, path);
  assertStorageTargetNotAborted(adapter, o?.signal);
  if (!Number.isSafeInteger(whole?.size) || whole.size < 1)
    throw storageTargetRefusal(adapter, "hash_mismatch", "the size of the whole file is required");
  const max = Math.min(d.maxPartsBytes ?? 0, STORAGE_TARGET_MAX_PARTS_BYTES);
  if (whole.size > max)
    throw storageTargetRefusal(adapter, "too_large", `at most ${max} bytes`, { maxBytes: max });
  assertDigest(adapter, whole.sha256);
  assertPutOptions(adapter, d, o);
  return p;
}

/** The class against the target's, and write-once and retention against what it can honour. */
function assertPutOptions(
  adapter: string,
  d: Pick<StorageTargetDescription, "dataClasses" | "writeOnce" | "retention">,
  o: StorageTargetPutOptions | undefined,
): void {
  const cls = o?.dataClass;
  if (!cls || cls === "SECRET" || !d.dataClasses.includes(cls))
    throw storageTargetRefusal(
      adapter,
      "data_class",
      "the class is not one the target is registered for",
    );
  if (typeof o?.writeOnce !== "boolean")
    throw storageTargetRefusal(adapter, "invalid_path", "put needs { writeOnce: boolean }");
  if (o.writeOnce && d.writeOnce === "NONE")
    throw storageTargetRefusal(
      adapter,
      "retention_unsupported",
      "the target cannot refuse an overwrite",
    );
  if (o.retainUntil !== undefined) {
    if (!(o.retainUntil instanceof Date) || Number.isNaN(o.retainUntil.getTime()))
      throw storageTargetRefusal(adapter, "invalid_path", "retainUntil must be a Date");
    if (!d.retention)
      throw storageTargetRefusal(
        adapter,
        "retention_unsupported",
        "the target cannot lock an object until a date",
      );
  }
}
