// STORAGE reference `s3` and alternative `minio` (PL2 plan §6.7): one S3-API code base. One bucket
// per bucket class (`int.storage.bucket.<class>`), each with versioning and Object Lock. Retained
// objects are written in COMPLIANCE mode (PL1-D-06). S3 itself would accept a new version or a
// delete marker over a locked object, so the adapter refuses `put` and `delete` while a retention
// date is in the future (IPB-STOR-003) and `putWithRetention` is write-once (If-None-Match).
// Encryption (C-17): SSE-KMS with the class key (or the tenant's own CMK, C-15) and S3 Bucket
// Keys on `s3`; `minio` relies on the bucket's SSE-S3 auto-encryption. Presigned URLs (IPB-02-15) are SigV4, 1–300 s, bound to the
// method and, for uploads, to the content type. Writes fail fast with IPB-STOR-002; the router
// sends reads to the DR replica (`read_only_failover`). Keys outside the caller's tenant are
// refused (IPB-PORT-003). Compartments (PR-LDC-60, R1-D-158): an object in a compartment of a
// class lives in that compartment's own bucket under its own key; a shared or missing bucket or
// key is refused at start or at write, never replaced by the class's. Named tenant keys (PR-UDF-058,
// R1-D-227): a write may name one of its tenant's keys by reference (`keyRef`, or a prefix map); the
// adapter resolves it, keeps it separate from every other key, records the reference on the object
// and reports a disabled or revoked key as IPB-KMS-001; `minio` refuses it (`unsupported`). The
// classes are `NAMED_KEY_CLASSES`, QUARANTINE included (PR-UDF-066, R1-D-240): the AV adapter's
// workload then needs `kms:Decrypt` on each such key, and a promotion (`promotedObjectMeta`) keeps
// the reference, so the clean copy is under its key or refused, never under the class key.
// No-cache downloads (PR-UDF-060, R1-D-230): a presigned GET from a REGULATED or CONFIDENTIAL
// bucket signs `response-cache-control=no-store, private` and a past `response-expires`.
// Key reference status (PR-UDF-068, R1-D-239): `keyRefStatus` answers whether a write naming a
// reference would resolve, by the write's own checks, and with `describeKey` the key's state from a
// read-only KMS `DescribeKey`; fixed labels only, never a key id. `minio` declares it unsupported.
// PR-UDF-076 (R1-D-261): `keyRefStatuses` answers several classes in one call with one
// `DescribeKey` per distinct key, and labels a key the role may not describe
// `storage_key_not_described`. Integrity (PR-UDF-080, R1-D-269): a read whose bytes do not match
// the SHA-256 recorded at write, or whose checksum as S3 returns it disagrees with them (the SDK's
// response validation), is `IPB-STOR-005` (`hash_mismatch`), never `IPB-PORT-002`; no bytes leave.
// Files that live for days (PR-UDF-169, R1-D-717): `TRANSIENT` is off without the `transient` option,
// takes a file only with its purpose and last day and under a key of the tenant's own, and asks for a
// legal hold before every removal.
import {
  CreateBucketCommand,
  GetBucketReplicationCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutBucketVersioningCommand,
  PutObjectCommand,
  PutObjectRetentionCommand,
  DeleteObjectCommand,
  S3Client,
  type HeadObjectCommandOutput,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import {
  BUCKET_CLASSES,
  COMPARTMENT_CLASSES,
  PRESIGN_NO_CACHE,
  STORAGE_COMPARTMENTS,
  STORAGE_HASH_MISMATCH,
  STORAGE_INTEGRITY_ERROR,
  STORAGE_KEY_REF_META,
  STORAGE_KEY_STATES,
  STORAGE_KEY_NOT_DESCRIBED,
  STORAGE_KEY_UNAVAILABLE,
  TRANSIENT_LAST_DAY_META,
  TRANSIENT_PURPOSE_META,
  compartmentAllowed,
  keyRefStatusClasses,
  isValidStorageKey,
  presignNoCache,
  presignAttachment,
  promotedObjectMeta,
  PRESIGN_ATTACHMENT_DISPOSITION,
  resolveStorageKeyRef,
  storageKeyRefStatusRefusal,
  transientOver,
  transientRefusal,
  transientSeconds,
  type AdapterDescriptor,
  type BucketClass,
  type CompartmentClass,
  type ObjectErasure,
  type ObjectErasureOptions,
  type ObjectMeta,
  type ObjectRetention,
  type PortHealth,
  type PresignOptions,
  type StoragePort,
  type StorageCompartment,
  type StorageKeyRefRefusal,
  type StorageKeyRefStatus,
  type StorageKeyRefStatusOptions,
  type StorageKeyRefStatuses,
  type StorageKeyRefStatusesOptions,
  type StorageKeyState,
  type StoredObject,
  type TransientOptions,
} from "@infrabyx/contracts/ports";
import { sha256Hex, toBase64Url } from "@infrabyx/crypto";
import { createEgress } from "../core/http.js";
import {
  copiedTo,
  copyStates,
  endUpload,
  idsFixed,
  keysAfter,
  openUploads,
  type OpenUpload,
  heldVersions,
  lockedBy,
  removeVersions,
  type Held,
} from "./erase.js";

/** Longest presigned URL (IPB-02-15). */
export const MAX_PRESIGN_TTL_SECONDS = 300;
const S3_REGIONS = ["ap-south-1", "ap-south-2"] as const;

/**
 * A named tenant key (PR-UDF-058; R1-D-229): a KMS key id, with S3 Bucket Keys on, or
 * `{ keyId, bucketKey }`, where `bucketKey: false` turns them off for that key's objects.
 */
export type NamedKmsKey = string | { readonly keyId: string; readonly bucketKey?: boolean };

/** A named key in its one form, or undefined when there is none. */
const namedKmsKey = (
  k: NamedKmsKey | undefined,
): { keyId: string; bucketKey: boolean } | undefined =>
  k === undefined
    ? undefined
    : typeof k === "string"
      ? k
        ? { keyId: k, bucketKey: true }
        : undefined
      : k.keyId
        ? { keyId: k.keyId, bucketKey: k.bucketKey !== false }
        : undefined;

export interface S3StorageOptions {
  /** Bucket per class (`int.storage.bucket.<class>`); classes without a bucket are refused. */
  buckets: Partial<Record<BucketClass, string>>;
  region: string;
  /** KMS key per class for SSE-KMS (`STORAGE_KMS_KEY_REF`); `s3` requires one for every bucket. */
  kmsKeyIds?: Partial<Record<BucketClass, string>>;
  /**
   * PR-LDC-60 (R1-D-158): a bucket per compartment and class
   * (`int.storage.bucket.<class>.<compartment>`), distinct from every other bucket. Writing to a
   * compartment without one is refused.
   */
  compartmentBuckets?: Partial<
    Record<StorageCompartment, Partial<Record<CompartmentClass, string>>>
  >;
  /**
   * SSE-KMS key per compartment and class, distinct from every class key and every other
   * compartment's key; `s3` requires one for every compartment bucket.
   */
  compartmentKmsKeyIds?: Partial<
    Record<StorageCompartment, Partial<Record<CompartmentClass, string>>>
  >;
  /**
   * C-17 (PL2-C-04): a tenant with its own CMK (C-15) gets that key per object. Called with the
   * object's location; for a compartment it must return the tenant's key for that compartment,
   * distinct from its other keys, or the write is refused (PR-LDC-60).
   */
  tenantKmsKeyId?: (
    tenantId: string,
    where?: { bucketClass: BucketClass; compartment?: StorageCompartment },
  ) => string | undefined;
  /**
   * PR-UDF-058 (R1-D-227): the tenant's named keys for a location, as `{ [keyRef]: keyId }` (for
   * example one per lender). A write naming a reference with no key here is refused; a named key
   * must differ from every class and compartment key, from the tenant's other references' keys,
   * and in a compartment from the same reference's keys elsewhere. Refused for a tenant with its own
   * CMK (C-17: its objects stay under that key).
   *
   * A value is a key id (S3 Bucket Keys on, the default) or `{ keyId, bucketKey }` (R1-D-229,
   * #165 (3)): `bucketKey: false` writes that reference's objects with
   * `x-amz-server-side-encryption-bucket-key-enabled: false`, so a revocation of the lender's key
   * takes effect at once and CloudTrail logs a KMS call per object, at one KMS request per object
   * operation (a recurring cost, decided per lender with its key policy).
   */
  tenantNamedKmsKeyIds?: (
    tenantId: string,
    where: { bucketClass: BucketClass; compartment?: StorageCompartment },
  ) => Readonly<Record<string, NamedKmsKey>> | undefined;
  /**
   * PR-UDF-058: `{ [prefix]: keyRef }` for a tenant (each prefix under `tenant/<tenantId>/`); a
   * write that names no reference takes the longest matching prefix's, and one that names another
   * is refused.
   */
  tenantKeyRefPrefixes?: (tenantId: string) => Readonly<Record<string, string>> | undefined;
  /** Tenant of the current call (tenancy context); keys of other tenants are refused. */
  currentTenant?: () => string | undefined;
  /**
   * Turns `eraseObject` on (PR-EQ-060, R1-D-658). `replica` is the adapter of the recovery region,
   * or `"none"` when no bucket is copied anywhere; a bucket with a rule to another one is refused.
   * The product guide lists the rights that its role needs. Leave it out where nothing is to be
   * erased.
   */
  erasure?: { replica: S3Storage | "none" };
  /**
   * Turns the class `TRANSIENT` on (PR-UDF-169, R1-D-717): files that live for 1 to 30 days. Leave it
   * out without the owner's yes for your product. `held` is `transientHeld` of
   * `@infrabyx/connectors/transient`.
   */
  transient?: TransientOptions;
  /** `int.storage.presign_ttl_seconds` (≤ 300). */
  presignTtlSeconds?: number;
  /** Tests and MinIO only: endpoint, static credentials, path-style addressing. */
  endpoint?: string;
  credentials?: { accessKeyId: string; secretAccessKey: string };
  forcePathStyle?: boolean;
  now?: () => Date;
}

type S3Error = Error & { name: string; $metadata?: { httpStatusCode?: number } };
const statusOf = (e: unknown) => (e as S3Error).$metadata?.httpStatusCode;
const isNotFound = (e: unknown) =>
  ["NoSuchKey", "NotFound", "NoSuchVersion"].includes((e as S3Error).name) || statusOf(e) === 404;
/**
 * PR-UDF-080: the SDK's response checksum validation (on by default for `GetObject`) failed: the
 * bytes S3 returned do not match the checksum it returned with them. The SDK throws a plain
 * `Error` whose message starts with this text (`@aws-sdk/checksums`, `@smithy/core`).
 */
const isChecksumMismatch = (e: unknown) =>
  e instanceof Error && !(e instanceof IpbError) && /^Checksum mismatch\b/.test(e.message);
const tenantOf = (key: string) => /^tenant\/([^/]+)\//.exec(key)?.[1];
/** IPB-PORT-001 (configuration) or IPB-PORT-003 (the call) for each named-key refusal. */
const KEY_REF_CONFIG: ReadonlySet<StorageKeyRefRefusal> = new Set([
  "key_ref_unknown",
  "key_ref_prefix_invalid",
  "key_ref_shared",
]);
/** S3's names for KMS errors that say the key itself is unusable (not a transient failure). */
const KMS_KEY_STATE: ReadonlySet<string> = new Set([
  "KMS.DisabledException",
  "KMS.KMSInvalidStateException",
  "KMS.NotFoundException",
  "KMS.AccessDeniedException",
  "KMS.InvalidGrantTokenException",
]);
/**
 * PR-UDF-068: KMS `DescribeKey` errors that say the key cannot be used by this role (it does not
 * exist, is not shared, or the role may not describe it), answered `storage_key_unavailable`
 * rather than thrown. Anything else (throttling, a network or 5xx failure) is IPB-PORT-002.
 */
const DESCRIBE_UNAVAILABLE: ReadonlySet<string> = new Set([
  "NotFoundException",
  "AccessDeniedException",
  "KMSInvalidStateException",
  "DisabledException",
  "InvalidArnException",
]);
/**
 * PR-UDF-076 (R1-D-261): the `DescribeKey` error of a key the role may not describe. `keyRefStatuses`
 * answers it `storage_key_not_described`; `keyRefStatus` keeps `storage_key_unavailable` (#171 (1)).
 */
const NOT_DESCRIBED = "AccessDeniedException";
/** What `keyRefStatus` reads of a `DescribeKey` answer: the key's state, nothing else. */
type DescribedKey = { KeyMetadata?: { KeyState?: string | undefined } | undefined };
type DescribeKeySend = (keyId: string) => Promise<DescribedKey>;

/** Where an object lives: a bucket class, and optionally a compartment of it (PR-LDC-60). */
interface Slot {
  cls: BucketClass;
  compartment?: StorageCompartment;
}
/** The classes whose buckets always run with a lock, compartments included (IPB-01 §01.4.7, PR-085). */
const locks = (s: Slot) => s.cls === "AUDIT" || s.cls === "REGULATED";
/** S3's answer to a retention date for a bucket that has no Object Lock. */
const isWithoutLock = (e: unknown) =>
  (e as S3Error).name === "InvalidRequest" && /object ?lock/i.test((e as S3Error).message);
const slotName = (s: Slot) => (s.compartment ? `${s.cls}.${s.compartment}` : s.cls);
const sameSlot = (a: Slot, b: Slot) => a.cls === b.cls && a.compartment === b.compartment;
const slotOf = (m: { bucketClass: BucketClass; compartment?: StorageCompartment }): Slot =>
  m.compartment ? { cls: m.bucketClass, compartment: m.compartment } : { cls: m.bucketClass };
/**
 * PR-UDF-060 (R1-D-230): the signed response overrides of a download from a REGULATED or
 * CONFIDENTIAL slot (compartments included): `response-cache-control=no-store, private` and a
 * past `response-expires` (the SDK writes the Date as an HTTP-date). S3 has no `Pragma` override.
 * Taken from the slot the URL reads from, never from the caller, so it cannot be weakened.
 */
const noCacheOverrides = (s: Slot): { ResponseCacheControl?: string; ResponseExpires?: Date } =>
  presignNoCache(s.cls)
    ? {
        ResponseCacheControl: PRESIGN_NO_CACHE.cacheControl,
        ResponseExpires: new Date(Date.parse(PRESIGN_NO_CACHE.expires)),
      }
    : {};

interface Erasable {
  own: Held[];
  copies: Held[];
  uploads: OpenUpload[];
  replica: S3Storage | null;
}
const erasureOf = ({ own, copies, uploads, replica }: Erasable): ObjectErasure => {
  const count = (hs: Held[]) => {
    const all = hs.flatMap((h) => h.versions);
    const markers = all.filter((v) => v.marker).length;
    return { versions: all.length - markers, markers };
  };
  return {
    ...count(own),
    replica: replica && count(copies),
    uploads: uploads.length,
    found: [...own, ...copies].flatMap((h) =>
      h.versions.filter((v) => !v.marker).map((v) => `${h.bucket}/${v.versionId}`),
    ),
  };
};
/** How long a look reuses what a bucket's own settings say. A removal always asks again. */
const LOOK_MS = 60_000;

export class S3Storage implements StoragePort {
  readonly descriptor: AdapterDescriptor;
  protected readonly client: S3Client;
  private readonly copied = new Map<string, { until: number; buckets: string[] }>();
  private readonly now: () => Date;
  /** key → location, learnt from writes and lookups. */
  private readonly located = new Map<string, Slot>();
  /** PR-UDF-068: `DescribeKey`, bound to a KMS client on first use. */
  private describeSend?: DescribeKeySend;

  protected readonly o: S3StorageOptions;

  constructor(options: S3StorageOptions, adapter: "s3" | "minio" = "s3") {
    // PR-UDF-169: an app that names a bucket for each of BUCKET_CLASSES names one that nobody made.
    // Without the option the class is not there: not looked in, not asked for its health.
    const { TRANSIENT: _off, ...others } = options.buckets;
    const o: S3StorageOptions = options.transient ? options : { ...options, buckets: others };
    this.o = o;
    if (adapter === "s3" && !(S3_REGIONS as readonly string[]).includes(o.region))
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter,
        detail: `region ${o.region} is outside India (ap-south-1, ap-south-2)`,
      });
    if (adapter === "s3")
      for (const c of Object.keys(o.buckets) as BucketClass[])
        if (!o.kmsKeyIds?.[c])
          throw new PortError("IPB-PORT-001", "STORAGE", {
            adapter,
            detail: `bucket class ${c} has no KMS key (C-17)`,
          });
    this.checkCompartments(o, adapter);
    if ((o.presignTtlSeconds ?? MAX_PRESIGN_TTL_SECONDS) > MAX_PRESIGN_TTL_SECONDS)
      throw new RangeError("presigned URL TTL must be at most 300 s (IPB-02-15)");
    this.descriptor = {
      port: "STORAGE",
      adapter,
      residency: "IN",
      maxDataClass: "SECRET",
      // PR-UDF-058: MinIO encrypts with the bucket's SSE-S3 key; no per-object KMS key.
      ...(adapter === "minio"
        ? {
            capabilities: {
              "put.keyRef": "unsupported" as const,
              // PR-UDF-068: no named key can resolve on minio, so its status is never "resolves".
              keyRefStatus: "unsupported" as const,
              keyRefStatuses: "unsupported" as const,
              keepTransient: "unsupported" as const,
            },
          }
        : o.transient && o.buckets.TRANSIENT
          ? {}
          : { capabilities: { keepTransient: "unsupported" as const } }),
    };
    const cfg: S3ClientConfig = {
      region: o.region,
      ...(o.endpoint ? { endpoint: o.endpoint } : {}),
      ...(o.credentials ? { credentials: o.credentials } : {}),
      forcePathStyle: o.forcePathStyle ?? adapter === "minio",
      // Checksums on every write; SHA-256 is also kept in object metadata for replication proofs.
      requestChecksumCalculation: "WHEN_SUPPORTED",
    };
    this.client = new S3Client(cfg);
    this.now = o.now ?? (() => new Date());
  }

  private get adapter(): string {
    return this.descriptor.adapter;
  }

  // ---- helpers -----------------------------------------------------------------------------------

  private refuseConfig(adapter: string, detail: string): never {
    throw new PortError("IPB-PORT-001", "STORAGE", { adapter, detail });
  }

  private refuseKeyRef(reason: StorageKeyRefRefusal, detail: string): never {
    throw new PortError(KEY_REF_CONFIG.has(reason) ? "IPB-PORT-001" : "IPB-PORT-003", "STORAGE", {
      adapter: this.adapter,
      detail,
      meta: { reason },
    });
  }

  /**
   * PR-UDF-058: the named key reference of a write (named, or from the tenant's prefix map), or
   * undefined. `minio` refuses one as `unsupported`.
   */
  private keyRefOf(
    key: string,
    where: { bucketClass: BucketClass; keyRef?: string | undefined },
  ): string | undefined {
    const tenant = tenantOf(key);
    const prefixes = tenant ? this.o.tenantKeyRefPrefixes?.(tenant) : undefined;
    const r = resolveStorageKeyRef(key, where, prefixes);
    if (r.refusal) this.refuseKeyRef(r.refusal, `named key refused (${r.refusal})`);
    if (r.keyRef !== undefined && this.adapter === "minio")
      throw new PortError("IPB-PORT-001", "STORAGE", {
        adapter: this.adapter,
        detail: "minio encrypts with the bucket's key; a named key per object is not supported",
        meta: { reason: "unsupported" },
      });
    return r.keyRef;
  }

  /** PR-UDF-058: an overwrite keeps the object's named key reference (or its absence). */
  private refuseKeyRefChange(head: HeadObjectCommandOutput, keyRef: string | undefined): void {
    if ((head.Metadata?.[STORAGE_KEY_REF_META] || undefined) !== keyRef)
      this.refuseKeyRef("key_ref_changed", "the object exists under another key reference");
  }

  /**
   * PR-UDF-058: on an object under a named key (often the lender's own), a disabled, deleted or
   * revoked key surfaces as IPB-KMS-001 with a fixed reason, never as a generic failure: a KMS
   * key-state error, or `AccessDenied` (a read's HEAD succeeded, so the decrypt was refused).
   * Transient KMS errors stay IPB-PORT-002, and objects under platform keys keep their failures
   * (and the router's read failover) as before.
   */
  private keyUnavailable(e: unknown, keyRef: string | undefined): void {
    const name = (e as S3Error | undefined)?.name ?? "";
    if (keyRef && (KMS_KEY_STATE.has(name) || name === "AccessDenied"))
      throw new PortError("IPB-KMS-001", "STORAGE", {
        adapter: this.adapter,
        detail: "the object's named key is disabled, deleted or no longer granted",
        meta: { reason: "storage_key_unavailable", keyRef, name },
        // No cause: a KMS error's message can carry the key's ARN (R1-D-276).
      });
  }

  /**
   * PR-LDC-60: every compartment bucket is allowed for its class and distinct from every other
   * bucket; on `s3` each has a KMS key; every compartment key is distinct from every class key and
   * every other compartment's key.
   */
  private checkCompartments(o: S3StorageOptions, adapter: string): void {
    const buckets = new Map<string, string>();
    for (const c of BUCKET_CLASSES) {
      const b = o.buckets[c];
      if (b) buckets.set(b, c);
    }
    const classKeys = new Set(Object.values(o.kmsKeyIds ?? {}).filter(Boolean));
    const compartmentKeys = new Map<string, string>();
    for (const comp of STORAGE_COMPARTMENTS)
      for (const [cls, b] of Object.entries(o.compartmentBuckets?.[comp] ?? {})) {
        const where = `${cls}.${comp}`;
        if (!b) continue;
        if (!compartmentAllowed(cls as BucketClass, comp))
          this.refuseConfig(adapter, `compartment ${comp} is not allowed in class ${cls}`);
        if (buckets.has(b))
          this.refuseConfig(adapter, `bucket of ${where} is also used by ${buckets.get(b)}`);
        buckets.set(b, where);
        const k = o.compartmentKmsKeyIds?.[comp]?.[cls as CompartmentClass];
        if (!k) {
          if (adapter === "s3") this.refuseConfig(adapter, `${where} has no KMS key (C-17)`);
          continue;
        }
        if (classKeys.has(k) || compartmentKeys.has(k))
          this.refuseConfig(
            adapter,
            `KMS key of ${where} is shared with ${compartmentKeys.get(k) ?? "a bucket class"}`,
          );
        compartmentKeys.set(k, where);
      }
  }

  private checkKey(key: string): void {
    if (!isValidStorageKey(key))
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "key does not follow tenant/<tenant>/<module>/<ulid> (IPB-01-27)",
      });
    const tenant = this.o.currentTenant?.();
    if (tenant !== undefined && !key.startsWith(`tenant/${tenant}/`))
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "key belongs to another tenant",
      });
  }

  protected bucket(c: BucketClass | Slot): string {
    const slot: Slot = typeof c === "string" ? { cls: c } : c;
    if (!compartmentAllowed(slot.cls, slot.compartment))
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: `compartment ${slot.compartment} is not allowed in class ${slot.cls}`,
      });
    const b = slot.compartment
      ? this.o.compartmentBuckets?.[slot.compartment]?.[slot.cls as CompartmentClass]
      : this.o.buckets[slot.cls];
    if (!b)
      throw new PortError("IPB-PORT-001", "STORAGE", {
        adapter: this.adapter,
        detail: `no bucket configured for ${slotName(slot)}`,
      });
    return b;
  }

  protected classes(): BucketClass[] {
    return BUCKET_CLASSES.filter((c) => this.o.buckets[c]);
  }

  /** Every configured location: the class buckets, then the compartment buckets. */
  protected slots(): Slot[] {
    const out: Slot[] = this.classes().map((cls) => ({ cls }));
    for (const compartment of STORAGE_COMPARTMENTS)
      for (const cls of BUCKET_CLASSES)
        if (this.o.compartmentBuckets?.[compartment]?.[cls as CompartmentClass])
          out.push({ cls, compartment });
    return out;
  }

  private notFound(key: string): never {
    throw new IpbError("IPB-STOR-001", { detail: "object not found", meta: { key } });
  }

  /**
   * PR-UDF-080 (R1-D-269): the read's bytes fail their integrity check. A fixed detail and label
   * only: no key, bucket, hash or the SDK's message (which quotes both checksums), and no cause.
   */
  private integrity(): never {
    throw new PortError(STORAGE_INTEGRITY_ERROR, "STORAGE", {
      adapter: this.adapter,
      detail: "object body does not match its stored SHA-256",
      meta: { reason: STORAGE_HASH_MISMATCH },
    });
  }

  private unavailable(op: "read" | "write", e: unknown): never {
    if (e instanceof IpbError) throw e;
    throw new PortError(op === "write" ? "IPB-STOR-002" : "IPB-PORT-002", "STORAGE", {
      adapter: this.adapter,
      detail: `${this.adapter} ${op} failed`,
      meta: { status: statusOf(e), name: (e as S3Error).name },
      // No cause: an SDK error's message can carry a key ARN, a bucket or an object key; the fixed
      // name and status are enough to diagnose (R1-D-276).
    });
  }

  /** The location holding `key` (current version, not deleted), or undefined. */
  private async locate(
    key: string,
    op: "read" | "write" = "read",
  ): Promise<{ cls: Slot; head: HeadObjectCommandOutput } | undefined> {
    const known = this.located.get(key);
    const order = known
      ? [known, ...this.slots().filter((c) => !sameSlot(c, known))]
      : this.slots();
    for (const cls of order) {
      try {
        const head = await this.client.send(
          new HeadObjectCommand({ Bucket: this.bucket(cls), Key: key }),
        );
        this.located.set(key, cls);
        return { cls, head };
      } catch (e) {
        if (!isNotFound(e)) this.unavailable(op, e);
      }
    }
    this.located.delete(key);
    return undefined;
  }

  private retained(head: HeadObjectCommandOutput): Date | undefined {
    const until = head.ObjectLockRetainUntilDate;
    return until && until > this.now() ? until : undefined;
  }

  private refuseRetained(head: HeadObjectCommandOutput, what: string): void {
    if (this.retained(head))
      throw new IpbError("IPB-STOR-003", { detail: `object is under retention; ${what} refused` });
  }

  private sse(slot: Slot, key: string, keyRef?: string) {
    const named = keyRef ? this.namedKeyFor(slot, key, keyRef) : undefined;
    const kms = named ? named.keyId : this.keyFor(slot, key);
    return kms
      ? {
          ServerSideEncryption: "aws:kms" as const,
          SSEKMSKeyId: kms,
          // R1-D-229: S3 Bucket Keys stay on unless a named key turns them off.
          BucketKeyEnabled: named?.bucketKey ?? true,
        }
      : {};
  }

  /**
   * The KMS key for a write. A class: the tenant's CMK, else the class key. A compartment
   * (PR-LDC-60): the tenant's key for that compartment when the tenant has its own CMK, else the
   * compartment key; a tenant compartment key that is missing or equal to any of the tenant's
   * other keys (or to a platform key) is refused, never replaced.
   */
  private keyFor(slot: Slot, key: string): string | undefined {
    const tenant = /^tenant\/([^/]+)\//.exec(key)?.[1];
    const tenantKey = (where: Slot) =>
      tenant
        ? this.o.tenantKmsKeyId?.(tenant, {
            bucketClass: where.cls,
            ...(where.compartment ? { compartment: where.compartment } : {}),
          })
        : undefined;
    if (!slot.compartment) return tenantKey(slot) || this.o.kmsKeyIds?.[slot.cls];
    const own = tenantKey(slot);
    const tenantHasCmk = BUCKET_CLASSES.some((c) => tenantKey({ cls: c }));
    if (!own) {
      if (tenantHasCmk)
        this.refuseConfig(
          this.adapter,
          `the tenant's own key has no key for ${slotName(slot)} (PR-LDC-60)`,
        );
      return this.o.compartmentKmsKeyIds?.[slot.compartment]?.[slot.cls as CompartmentClass];
    }
    const others = new Set<string | undefined>([
      ...BUCKET_CLASSES.map((c) => tenantKey({ cls: c })),
      ...BUCKET_CLASSES.map((c) => this.o.kmsKeyIds?.[c]),
      ...STORAGE_COMPARTMENTS.filter((c) => c !== slot.compartment).flatMap((c) =>
        BUCKET_CLASSES.map((cls) => tenantKey({ cls, compartment: c })),
      ),
      ...STORAGE_COMPARTMENTS.flatMap((c) => Object.values(this.o.compartmentKmsKeyIds?.[c] ?? {})),
    ]);
    if (others.has(own))
      this.refuseConfig(
        this.adapter,
        `the tenant's key for ${slotName(slot)} is shared with another of its keys (PR-LDC-60)`,
      );
    return own;
  }

  /**
   * PR-UDF-058: the tenant's named key for `keyRef` at this location. Fail closed: a tenant with its
   * own CMK, an unknown reference, or a key shared with a platform key, another reference or (in a
   * compartment) another location is refused, never replaced by the class key.
   */
  private namedKeyFor(
    slot: Slot,
    key: string,
    keyRef: string,
  ): { keyId: string; bucketKey: boolean } {
    const tenant = tenantOf(key)!;
    const where = (s: Slot) => ({
      bucketClass: s.cls,
      ...(s.compartment ? { compartment: s.compartment } : {}),
    });
    if (BUCKET_CLASSES.some((cls) => this.o.tenantKmsKeyId?.(tenant, { bucketClass: cls })))
      this.refuseKeyRef(
        "key_ref_tenant_cmk",
        "the tenant has its own CMK, which C-17 keeps on all its objects",
      );
    const named = namedKmsKey(this.o.tenantNamedKmsKeyIds?.(tenant, where(slot))?.[keyRef]);
    if (!named)
      this.refuseKeyRef("key_ref_unknown", `no named key ${keyRef} for ${slotName(slot)}`);
    const id = named.keyId;
    const platform = new Set([
      ...Object.values(this.o.kmsKeyIds ?? {}),
      ...STORAGE_COMPARTMENTS.flatMap((c) => Object.values(this.o.compartmentKmsKeyIds?.[c] ?? {})),
    ]);
    if (platform.has(id)) this.refuseKeyRef("key_ref_shared", `${keyRef} uses a platform key`);
    const locations: Slot[] = [
      ...BUCKET_CLASSES.map((cls) => ({ cls })),
      ...STORAGE_COMPARTMENTS.flatMap((compartment) =>
        COMPARTMENT_CLASSES.map((cls) => ({ cls, compartment })),
      ),
    ];
    for (const s of locations)
      for (const [ref, other] of Object.entries(
        this.o.tenantNamedKmsKeyIds?.(tenant, where(s)) ?? {},
      ))
        if (
          namedKmsKey(other)?.keyId === id &&
          (ref !== keyRef || (!sameSlot(s, slot) && (s.compartment || slot.compartment)))
        )
          this.refuseKeyRef(
            "key_ref_shared",
            `the key of ${keyRef} in ${slotName(slot)} is also ${ref} in ${slotName(s)}`,
          );
    return named;
  }

  private metadata(body: Uint8Array, meta: ObjectMeta, keyRef?: string): Record<string, string> {
    // The reference and the life are the adapter's to record: a caller's tags of those names are dropped.
    const {
      [STORAGE_KEY_REF_META]: _ref,
      [TRANSIENT_LAST_DAY_META]: _day,
      [TRANSIENT_PURPOSE_META]: _purpose,
      ...tags
    } = meta.tags ?? {};
    return {
      sha256: meta.sha256 ?? sha256Hex(body),
      ...tags,
      ...(keyRef ? { [STORAGE_KEY_REF_META]: keyRef } : {}),
      ...(meta.transient
        ? {
            [TRANSIENT_LAST_DAY_META]: meta.transient.lastDay,
            [TRANSIENT_PURPOSE_META]: meta.transient.purpose,
          }
        : {}),
    };
  }

  // ---- files that live for days (PR-UDF-169) -------------------------------------------------------

  private transient(): TransientOptions {
    const t = this.o.transient;
    if (!t?.decision?.trim() || typeof t.held !== "function")
      this.refuseConfig(this.adapter, "the class TRANSIENT is switched off (`transient`)");
    return t;
  }

  /** A life where there must be one and nowhere else, and a key of the tenant's own. */
  private checkLife(slot: Slot, key: string, meta: ObjectMeta, keyRef: string | undefined): void {
    const why = transientRefusal(meta, this.now());
    if (slot.cls === "TRANSIENT") this.transient();
    if (why)
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail:
          why === "life_class"
            ? "only a file in TRANSIENT has a last day"
            : "a file in TRANSIENT needs its purpose and a last day 1 to 30 days from now",
        meta: { reason: why },
      });
    if (
      slot.cls === "TRANSIENT" &&
      !keyRef &&
      !this.o.tenantKmsKeyId?.(tenantOf(key)!, { bucketClass: "TRANSIENT" })
    )
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "a file in TRANSIENT is under a key of its tenant's own",
        meta: { reason: "key_missing" },
      });
    if (slot.cls === "TRANSIENT") {
      // A legal hold may come: a file that could not be copied to REGULATED is not taken in at all.
      const copy = `tenant/${tenantOf(key)}/transient_held/x`;
      const to: Slot = { cls: "REGULATED" };
      this.bucket(to);
      this.sse(to, copy, this.keyRefOf(copy, { bucketClass: "REGULATED", keyRef }));
    }
  }

  /** Its last day is over: nobody reads it any more, also when it is still there. */
  private refuseOver(found: { cls: Slot; head: HeadObjectCommandOutput }, key: string): void {
    if (
      found.cls.cls === "TRANSIENT" &&
      transientOver(found.head.Metadata?.[TRANSIENT_LAST_DAY_META], this.now())
    )
      this.notFound(key);
  }

  private writtenOnce(): never {
    throw new PortError("IPB-STOR-003", "STORAGE", {
      adapter: this.adapter,
      detail: "a file in TRANSIENT is written once",
      meta: { reason: "life_once" },
    });
  }

  /** The bucket's own rule cannot ask whether a file must stay, so every removal here does. */
  private async refuseHeld(key: string): Promise<void> {
    if ((await this.transient().held(key)) !== false) this.refuseErasure("legal_hold");
  }

  // ---- port --------------------------------------------------------------------------------------

  async put(key: string, body: Uint8Array, meta: ObjectMeta): Promise<void> {
    this.checkKey(key);
    const slot = slotOf(meta);
    const keyRef = this.keyRefOf(key, meta);
    this.checkLife(slot, key, meta, keyRef);
    // Where the object already lives is checked first, so a move out of a compartment (or into
    // one) is always refused as a move, whether or not the target location is configured.
    const found = await this.locate(key, "write");
    if (found) {
      // The bucket ends an older version within days and asks nobody, so there is never one.
      if (found.cls.cls === "TRANSIENT") this.writtenOnce();
      this.refuseRetained(found.head, "overwrite");
      if (!sameSlot(found.cls, slot))
        throw new PortError("IPB-PORT-003", "STORAGE", {
          adapter: this.adapter,
          detail: "the object exists in another bucket class or compartment",
        });
      this.refuseKeyRefChange(found.head, keyRef);
    }
    const Bucket = this.bucket(slot);
    const sse = this.sse(slot, key, keyRef);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body: body,
          ...(meta.contentType ? { ContentType: meta.contentType } : {}),
          Metadata: this.metadata(body, meta, keyRef),
          ChecksumAlgorithm: "SHA256",
          ...sse,
        }),
      );
      this.located.set(key, slot);
    } catch (e) {
      this.keyUnavailable(e, keyRef);
      this.unavailable("write", e);
    }
  }

  async putWithRetention(
    key: string,
    body: Uint8Array,
    retainUntil: Date,
    meta: ObjectMeta,
  ): Promise<void> {
    this.checkKey(key);
    if (!(retainUntil > this.now())) throw new RangeError("retainUntil must be in the future");
    const slot = slotOf(meta);
    if (slot.cls === "TRANSIENT" || meta.transient)
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "a file that lives for days has no lock",
        meta: { reason: "life_lock" },
      });
    const keyRef = this.keyRefOf(key, meta);
    const Bucket = this.bucket(slot);
    const sse = this.sse(slot, key, keyRef);
    if (await this.locate(key, "write"))
      throw new IpbError("IPB-STOR-003", { detail: "write-once object exists" });
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body: body,
          IfNoneMatch: "*",
          ...(meta.contentType ? { ContentType: meta.contentType } : {}),
          Metadata: this.metadata(body, meta, keyRef),
          ChecksumAlgorithm: "SHA256",
          ObjectLockMode: "COMPLIANCE",
          ObjectLockRetainUntilDate: retainUntil,
          ...sse,
        }),
      );
      this.located.set(key, slot);
    } catch (e) {
      if (statusOf(e) === 412)
        throw new IpbError("IPB-STOR-003", { detail: "write-once object exists" });
      if (isWithoutLock(e))
        throw new PortError("IPB-STOR-004", "STORAGE", {
          adapter: this.adapter,
          detail: `the bucket of ${slotName(slot)} has no lock; a file that must be kept goes to REGULATED`,
          meta: { reason: "retention_unsupported", bucket_class: slotName(slot) },
        });
      this.keyUnavailable(e, keyRef);
      this.unavailable("write", e);
    }
  }

  async get(key: string): Promise<StoredObject> {
    this.checkKey(key);
    const found = await this.locate(key);
    if (!found) this.notFound(key);
    this.refuseOver(found!, key);
    return this.contentOf(found!, key);
  }

  private async contentOf(
    found: { cls: Slot; head: HeadObjectCommandOutput },
    key: string,
  ): Promise<StoredObject> {
    try {
      const r = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket(found.cls), Key: key }),
      );
      const body = new Uint8Array(await r.Body!.transformToByteArray());
      const {
        sha256,
        [STORAGE_KEY_REF_META]: keyRef,
        [TRANSIENT_LAST_DAY_META]: lastDay,
        [TRANSIENT_PURPOSE_META]: purpose,
        ...tags
      } = r.Metadata ?? {};
      if (sha256 && sha256 !== sha256Hex(body)) this.integrity();
      const until = r.ObjectLockRetainUntilDate;
      return {
        key,
        body,
        meta: {
          bucketClass: found.cls.cls,
          ...(found.cls.compartment ? { compartment: found.cls.compartment } : {}),
          ...(keyRef ? { keyRef } : {}),
          ...(lastDay && purpose ? { transient: { purpose, lastDay } } : {}),
          ...(r.ContentType ? { contentType: r.ContentType } : {}),
          sha256: sha256Hex(body),
          ...(Object.keys(tags).length ? { tags } : {}),
        },
        ...(until ? { retainUntil: until.toISOString() } : {}),
      };
    } catch (e) {
      if (isNotFound(e)) this.notFound(key);
      if (isChecksumMismatch(e)) this.integrity();
      this.keyUnavailable(e, found.head.Metadata?.[STORAGE_KEY_REF_META]);
      this.unavailable("read", e);
    }
  }

  async keepTransient(key: string, to: string, retainUntil: Date): Promise<{ sha256: string }> {
    this.checkKey(key);
    this.checkKey(to);
    this.transient();
    if (tenantOf(key) !== tenantOf(to))
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "a copy stays with its tenant",
      });
    const found = await this.locate(key);
    if (found?.cls.cls !== "TRANSIENT") this.notFound(key);
    const o = await this.contentOf(found!, key);
    const sha256 = o.meta.sha256!;
    let copy = await this.locate(to);
    if (!copy) {
      await this.putWithRetention(
        to,
        o.body,
        retainUntil,
        promotedObjectMeta(o.meta, { bucketClass: "REGULATED" }),
      );
      copy = await this.locate(to);
    }
    // By its attributes, not by reading it: the role may only write under the tenant's key there.
    if (copy?.cls.cls !== "REGULATED" || copy.head.Metadata?.sha256 !== sha256) this.integrity();
    await this.assertImmutable(to);
    return { sha256 };
  }

  async presign(
    key: string,
    op: "get" | "put",
    ttlSeconds: number,
    opts: PresignOptions = {},
  ): Promise<string> {
    this.checkKey(key);
    const max = this.o.presignTtlSeconds ?? MAX_PRESIGN_TTL_SECONDS;
    if (!(Number.isInteger(ttlSeconds) && ttlSeconds > 0 && ttlSeconds <= max))
      throw new RangeError(`presigned URL TTL must be 1–${max} s (IPB-02-15)`);
    if (op === "put") {
      if (!opts.bucketClass || !opts.contentType)
        throw new RangeError("an upload URL needs its bucket class and content type");
      if (opts.bucketClass === "TRANSIENT")
        throw new PortError("IPB-PORT-003", "STORAGE", {
          adapter: this.adapter,
          detail: "a file comes into TRANSIENT through your server, which notes its last day first",
          meta: { reason: "life_missing" },
        });
      const slot = slotOf({
        bucketClass: opts.bucketClass,
        ...(opts.compartment ? { compartment: opts.compartment } : {}),
      });
      const keyRef = this.keyRefOf(key, { bucketClass: opts.bucketClass, keyRef: opts.keyRef });
      const found = await this.locate(key);
      if (found) {
        this.refuseRetained(found.head, "upload");
        if (!sameSlot(found.cls, slot))
          throw new PortError("IPB-PORT-003", "STORAGE", {
            adapter: this.adapter,
            detail: "the object exists in another bucket class or compartment",
          });
        this.refuseKeyRefChange(found.head, keyRef);
      }
      const Bucket = this.bucket(slot);
      const sse = this.sse(slot, key, keyRef);
      return getSignedUrl(
        this.client,
        new PutObjectCommand({
          Bucket,
          Key: key,
          ContentType: opts.contentType,
          // PR-UDF-058: the reference is signed into the URL, so the upload records it.
          ...(keyRef ? { Metadata: { [STORAGE_KEY_REF_META]: keyRef } } : {}),
          ...sse,
        }),
        { expiresIn: ttlSeconds, signableHeaders: new Set(["content-type"]) },
      );
    }
    // The caller's word for the place is not enough where a last day counts.
    const there =
      this.o.buckets.TRANSIENT && (!opts.bucketClass || opts.bucketClass === "TRANSIENT")
        ? await this.locate(key)
        : undefined;
    if (there) this.refuseOver(there, key);
    if (opts.bucketClass === "TRANSIENT" && !there) this.notFound(key);
    // A link ends with the file's last day at the latest.
    const expiresIn =
      there?.cls.cls === "TRANSIENT"
        ? transientSeconds(there.head.Metadata?.[TRANSIENT_LAST_DAY_META], ttlSeconds, this.now())
        : ttlSeconds;
    if (expiresIn < 1) this.notFound(key);
    const cls: Slot | undefined = opts.bucketClass
      ? slotOf({
          bucketClass: opts.bucketClass,
          ...(opts.compartment ? { compartment: opts.compartment } : {}),
        })
      : (await this.locate(key))?.cls;
    if (!cls) this.notFound(key);
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket(cls!),
        Key: key,
        ...noCacheOverrides(cls!),
        // PR-FBX-56 (d): a served download is an attachment (IPB-02-44).
        ...(presignAttachment(cls!.cls)
          ? { ResponseContentDisposition: PRESIGN_ATTACHMENT_DISPOSITION }
          : {}),
      }),
      { expiresIn },
    );
  }

  /** Soft delete: a delete marker over the versioned object; refused while retention applies. */
  async delete(key: string): Promise<void> {
    this.checkKey(key);
    const found = await this.locate(key, "write");
    if (!found) this.notFound(key);
    this.refuseRetained(found!.head, "delete");
    // Its older versions go a day later by the bucket's rule: a soft delete is an end here too.
    if (found!.cls.cls === "TRANSIENT") await this.refuseHeld(key);
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket(found!.cls), Key: key }),
      );
      this.located.delete(key);
    } catch (e) {
      if (statusOf(e) === 403)
        throw new IpbError("IPB-STOR-003", { detail: "the store refused the delete" });
      this.unavailable("write", e);
    }
  }

  /**
   * Every version and marker of `key`, here and in the replica, for good (PR-EQ-060, R1-D-658). All
   * places are read and checked before the first removal. The replica goes first: while anything
   * is left there, the original still shows it.
   */
  async eraseObject(key: string, o: ObjectErasureOptions = {}): Promise<ObjectErasure> {
    let removed = 0;
    try {
      const all = await this.erasable(key, o, true);
      const { own, copies, uploads, replica } = all;
      for (const u of uploads) {
        await endUpload(u);
        removed++;
      }
      for (const h of [...copies, ...own]) await removeVersions(h, () => removed++);
      this.located.delete(key);
      replica?.located.delete(key);
      const left = [...(await this.held(key)), ...((await replica?.held(key)) ?? [])];
      if (left.length || (await this.uploads(key, replica)).length)
        this.notErased("not_erased", "a version of the file is still there; erase it again");
      return erasureOf(all);
    } catch (e) {
      if (statusOf(e) === 403) this.refuseErasure("refused_by_store", removed > 0);
      this.unavailable("read", e);
    }
  }

  /** PR-LD-24: the same questions as `eraseObject`, and no removal. */
  async previewErasure(key: string, o: ObjectErasureOptions = {}): Promise<ObjectErasure> {
    try {
      return erasureOf(await this.erasable(key, o, false));
    } catch (e) {
      if (statusOf(e) === 403) this.refuseErasure("refused_by_store");
      this.unavailable("read", e);
    }
  }

  /** What is under the key in every place, or why it may not be erased now. */
  private async erasable(key: string, o: ObjectErasureOptions, fresh: boolean): Promise<Erasable> {
    this.checkKey(key);
    if (!this.o.erasure)
      this.refuseConfig(this.adapter, "erasing files is switched off (`erasure`)");
    const replica = this.o.erasure.replica === "none" ? null : this.o.erasure.replica;
    replica?.checkKey(key);
    // Every bucket, whether it holds the file or not: a copy can outlive its original.
    await this.refuseUnknownCopies(replica, fresh);
    await replica?.refuseUnknownCopies(this, fresh);
    if (o.only) {
      const looked = new Set([...this.buckets(), ...(replica?.buckets() ?? [])]);
      if (o.only.some((f) => !looked.has(f.slice(0, f.indexOf("/")))))
        this.refuseConfig(this.adapter, "the file was in a bucket that is not looked at any more");
    }
    const own = await this.held(key);
    await this.refuseMoving(own, replica !== null);
    // Only now: before, a copy could have arrived after this listing.
    const copies = (await replica?.held(key)) ?? [];
    await this.refuseMoving(copies, true);
    const known = o.only && new Set(o.only);
    for (const h of [...copies, ...own]) {
      for (const v of h.versions) {
        if (v.marker) continue;
        // S3 gives whole seconds, so the content may be up to one second younger than it says.
        if (o.notAfter && !(v.at + 999 <= +o.notAfter)) this.refuseErasure("newer");
        if (known && !known.has(`${h.bucket}/${v.versionId}`)) this.refuseErasure("newer");
      }
      const why = await lockedBy(h, this.now());
      if (why) this.refuseErasure(why);
    }
    const uploads = await this.uploads(key, replica);
    // The last question before the removal.
    if (own.some((h) => h.bucket === this.o.buckets.TRANSIENT)) await this.refuseHeld(key);
    return { own, copies, uploads, replica };
  }

  /** PR-LD-20: every key of a tenant with anything to erase, bucket by bucket, in both regions. */
  async erasableKeys(
    tenantId: string,
    o: { cursor?: string; limit?: number } = {},
  ): Promise<{ keys: string[]; cursor?: string }> {
    const limit = o.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError("limit is an integer from 1 to 1000");
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(tenantId)) throw new RangeError("not the id of a tenant");
    const mine = this.o.currentTenant?.();
    if (mine !== undefined && mine !== tenantId)
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "not the caller's tenant",
      });
    if (!this.o.erasure)
      this.refuseConfig(this.adapter, "erasing files is switched off (`erasure`)");
    const replica = this.o.erasure.replica === "none" ? null : this.o.erasure.replica;
    const places = [this, ...(replica ? [replica] : [])].flatMap((s) =>
      s
        .buckets()
        .flatMap((bucket) =>
          (["versions", "uploads"] as const).map((what) => ({ client: s.client, bucket, what })),
        ),
    );
    let [i, after]: [number, string | undefined] = o.cursor
      ? (JSON.parse(Buffer.from(o.cursor, "base64url").toString("utf8")) as [number, string])
      : [0, undefined];
    try {
      if (!o.cursor) {
        await this.refuseUnknownCopies(replica, true);
        await replica?.refuseUnknownCopies(this, true);
        // What `eraseObject` would say of the first file.
        const any = [{ versionId: "null", marker: false, at: 0 }];
        for (const p of places.filter((x) => x.what === "versions"))
          this.refuseFixed(await idsFixed({ ...p, key: "", versions: any }));
      }
      for (; i < places.length; i++, after = undefined) {
        const p = places[i]!;
        const r = await keysAfter(p.client, p.bucket, `tenant/${tenantId}/`, p.what, after, limit);
        if (!r.keys.length) continue;
        const next = r.more ? [i, r.keys.at(-1)] : i + 1 < places.length ? [i + 1] : null;
        return {
          keys: r.keys,
          ...(next ? { cursor: toBase64Url(new TextEncoder().encode(JSON.stringify(next))) } : {}),
        };
      }
      return { keys: [] };
    } catch (e) {
      if (statusOf(e) === 403) this.refuseErasure("refused_by_store");
      this.unavailable("read", e);
    }
  }

  private refuseFixed(fixed: Awaited<ReturnType<typeof idsFixed>>): void {
    if (fixed)
      this.refuseConfig(
        this.adapter,
        fixed === "mfa_delete"
          ? "the bucket has MFA delete on: only the account's root user removes a version there"
          : "files are erased only from a bucket with versioning on",
      );
  }

  private buckets(): string[] {
    return this.slots()
      .filter((s) => s.cls !== "AUDIT")
      .map((s) => this.bucket(s));
  }

  private async uploads(key: string, replica: S3Storage | null): Promise<OpenUpload[]> {
    const out: OpenUpload[] = [];
    for (const b of this.buckets()) out.push(...(await openUploads(this.client, b, key)));
    return replica ? [...out, ...(await replica.uploads(key, null))] : out;
  }

  /** A bucket for files that is copied to one that `other` does not have. */
  private async refuseUnknownCopies(other: S3Storage | null, fresh: boolean): Promise<void> {
    const known = new Set(other?.slots().map((s) => other.bucket(s)));
    // The audit bucket is never erased, so its copies do not matter.
    for (const bucket of this.buckets()) {
      let to = fresh ? undefined : this.copied.get(bucket);
      if (!to || to.until <= Date.now()) {
        to = { until: Date.now() + LOOK_MS, buckets: await copiedTo(this.client, bucket) };
        this.copied.set(bucket, to);
      }
      if (to.buckets.some((b) => !known.has(b)))
        this.refuseConfig(this.adapter, "a bucket is copied to one that `erasure` does not name");
    }
  }

  private async refuseMoving(found: Held[], replica: boolean): Promise<void> {
    for (const h of found) {
      this.refuseFixed(await idsFixed(h));
      const states = await copyStates(h);
      if (states.length && !replica)
        this.refuseConfig(this.adapter, "the file was copied, and `erasure` names no replica");
      if (states.includes("PENDING"))
        this.notErased("copy_pending", "the file is still being copied; erase it later");
    }
  }

  private notErased(reason: "copy_pending" | "not_erased", detail: string): never {
    throw new PortError("IPB-PORT-002", "STORAGE", {
      adapter: this.adapter,
      detail,
      meta: { reason },
    });
  }

  private refuseErasure(
    reason: "retention" | "legal_hold" | "audit" | "newer" | "refused_by_store",
    partial = false,
  ): never {
    throw new IpbError("IPB-STOR-003", {
      detail: partial
        ? "the store refused a removal after others were done"
        : "the file may not be erased now",
      meta: { reason, ...(partial ? { partial } : {}) },
    });
  }

  /** The buckets that hold anything under `key`; the audit bucket's files are never erased. */
  private async held(key: string): Promise<Held[]> {
    const out: Held[] = [];
    for (const slot of this.slots()) {
      const h = await heldVersions(this.client, this.bucket(slot), key);
      if (!h.versions.length) continue;
      if (slot.cls === "AUDIT") this.refuseErasure("audit");
      out.push(h);
    }
    return out;
  }

  /** Keys under `prefix` across every bucket class; the cursor carries the class and token. */
  async list(prefix: string, cursor?: string): Promise<{ keys: string[]; cursor?: string }> {
    const tenant = this.o.currentTenant?.();
    if (
      tenant !== undefined &&
      prefix !== `tenant/${tenant}` &&
      !prefix.startsWith(`tenant/${tenant}/`)
    )
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "prefix outside the caller's tenant",
      });
    const classes = this.slots();
    let [ci, token] = cursor
      ? (JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as [
          number,
          string | undefined,
        ])
      : [0, undefined];
    while (ci < classes.length) {
      try {
        const r = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket(classes[ci]!),
            Prefix: prefix,
            MaxKeys: 1000,
            ...(token ? { ContinuationToken: token } : {}),
          }),
        );
        const keys = (r.Contents ?? []).map((c) => c.Key!).filter(Boolean);
        const next: [number, string | undefined] = r.IsTruncated
          ? [ci, r.NextContinuationToken]
          : [ci + 1, undefined];
        const more = next[0] < classes.length;
        if (keys.length || !more)
          return {
            keys: keys.sort(),
            ...(more
              ? { cursor: toBase64Url(new TextEncoder().encode(JSON.stringify(next))) }
              : {}),
          };
        [ci, token] = next;
      } catch (e) {
        this.unavailable("read", e);
      }
    }
    return { keys: [] };
  }

  /**
   * Proof of immutability: the current version is in COMPLIANCE mode with a future date, and its
   * stored SHA-256 checksum equals the hash recorded at write. A HEAD with checksum mode reads
   * attributes only, so an encrypt-only key suffices (PR-FBX-27).
   */
  async assertImmutable(key: string): Promise<void> {
    this.checkKey(key);
    const found = await this.locate(key);
    if (!found) this.notFound(key);
    if (found!.head.ObjectLockMode !== "COMPLIANCE" || !this.retained(found!.head))
      throw new IpbError("IPB-STOR-003", {
        detail: "object is not under compliance-mode retention",
      });
    let head: HeadObjectCommandOutput;
    try {
      head = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket(found!.cls),
          Key: key,
          ChecksumMode: "ENABLED",
        }),
      );
    } catch (e) {
      this.unavailable("read", e);
    }
    const recorded = head!.Metadata?.sha256;
    const stored = head!.ChecksumSHA256;
    if (!recorded || !stored || Buffer.from(stored, "base64").toString("hex") !== recorded)
      throw new IpbError("IPB-STOR-003", {
        detail: "object checksum is missing or does not match the hash recorded at write",
      });
  }

  /** Extend COMPLIANCE retention; only ever to a later date (PR-FBX-27, R1-D-42). */
  async extendRetention(key: string, retainUntil: Date): Promise<ObjectRetention> {
    this.checkKey(key);
    const found = await this.locate(key, "write");
    if (!found) this.notFound(key);
    const current = this.retained(found!.head);
    if (found!.head.ObjectLockMode !== "COMPLIANCE" || !current)
      throw new IpbError("IPB-STOR-003", {
        detail: "object is not under compliance-mode retention",
      });
    if (!(retainUntil > current))
      throw new IpbError("IPB-STOR-003", { detail: "retention can only be extended" });
    try {
      await this.client.send(
        new PutObjectRetentionCommand({
          Bucket: this.bucket(found!.cls),
          Key: key,
          Retention: { Mode: "COMPLIANCE", RetainUntilDate: retainUntil },
        }),
      );
    } catch (e) {
      this.unavailable("write", e);
    }
    return { mode: "COMPLIANCE", retainUntil: retainUntil.toISOString() };
  }

  /** From the current version's HEAD, which carries the lock mode and date. */
  async retentionOf(key: string): Promise<ObjectRetention> {
    this.checkKey(key);
    const found = await this.locate(key);
    if (!found) this.notFound(key);
    const until = found!.head.ObjectLockRetainUntilDate;
    return found!.head.ObjectLockMode === "COMPLIANCE" && until
      ? { mode: "COMPLIANCE", retainUntil: new Date(until).toISOString() }
      : { mode: null, retainUntil: null };
  }

  /**
   * PR-UDF-068 (R1-D-239): whether a write in `tenantId` naming `keyRef` at this location would
   * resolve, by the same checks as the write (format, class, the tenant's prefix map, then the
   * tenant CMK, unknown and shared-key rules of `namedKeyFor`), answered with the write's fixed
   * label. With `describeKey`, a read-only KMS `DescribeKey` of the resolved key: `Enabled`
   * resolves with that state, any other state (or a key the role cannot describe) answers
   * `storage_key_unavailable`. The key id never leaves this method: not in the answer, an error or
   * its cause. Nothing is written and nothing is ledgered (a read of configuration).
   */
  async keyRefStatus(
    tenantId: string,
    keyRef: string,
    opts: StorageKeyRefStatusOptions,
  ): Promise<StorageKeyRefStatus> {
    this.checkStatusTenant(tenantId);
    if (!(BUCKET_CLASSES as readonly string[]).includes(opts.bucketClass)) this.malformedStatus();
    const r = this.statusKeyOf(tenantId, keyRef, slotOf(opts));
    if ("refusal" in r) return { status: "refused", reason: r.refusal };
    if (!opts.describeKey) return { status: "resolves" };
    const d = await this.describedState(r.keyId);
    // PR-UDF-076: `keyRefStatus` keeps R1-D-239's answer for a key it may not describe.
    if ("notDescribed" in d) return { status: "refused", reason: STORAGE_KEY_UNAVAILABLE };
    return d.answer;
  }

  /**
   * PR-UDF-076 (R1-D-261): `keyRefStatus` for several classes in one call, each by the same
   * checks. With `describeKey`, one `DescribeKey` per distinct key id the classes resolve to (one
   * reference often uses one key across `REGULATED` and `QUARANTINE`), and a key the role may not
   * describe (`AccessDeniedException`) answers `storage_key_not_described`. All or nothing: a
   * malformed list, tenant or location, or a failed key read, refuses or throws for the whole call.
   */
  async keyRefStatuses(
    tenantId: string,
    keyRef: string,
    opts: StorageKeyRefStatusesOptions,
  ): Promise<StorageKeyRefStatuses> {
    this.checkStatusTenant(tenantId);
    const classes = keyRefStatusClasses(opts);
    if (!classes) this.malformedStatus();
    const resolved = classes.map((cls) => ({
      cls,
      r: this.statusKeyOf(tenantId, keyRef, slotOf({ ...opts, bucketClass: cls })),
    }));
    const states = new Map<string, Awaited<ReturnType<S3Storage["describedState"]>>>();
    if (opts.describeKey)
      for (const { r } of resolved)
        if ("keyId" in r && !states.has(r.keyId))
          states.set(r.keyId, await this.describedState(r.keyId));
    const out: StorageKeyRefStatuses = {};
    for (const { cls, r } of resolved) {
      if ("refusal" in r) out[cls] = { status: "refused", reason: r.refusal };
      else if (!opts.describeKey) out[cls] = { status: "resolves" };
      else {
        const d = states.get(r.keyId)!;
        out[cls] =
          "notDescribed" in d ? { status: "refused", reason: STORAGE_KEY_NOT_DESCRIBED } : d.answer;
      }
    }
    return out;
  }

  /** A status check runs in the caller's tenant only, as a write does. */
  private checkStatusTenant(tenantId: string): void {
    const current = this.o.currentTenant?.();
    if (current !== undefined && tenantId !== current)
      throw new PortError("IPB-PORT-003", "STORAGE", {
        adapter: this.adapter,
        detail: "tenant is not the caller's",
      });
  }

  private malformedStatus(): never {
    throw new PortError("IPB-PORT-003", "STORAGE", {
      adapter: this.adapter,
      detail: "the tenant id or bucket class is malformed",
    });
  }

  /**
   * The key id a write in `tenantId` naming `keyRef` at `slot` would use, or the write's refusal
   * label. A malformed tenant id is refused (IPB-PORT-003); `minio` refuses a reference that
   * passed the format checks as `unsupported`; a location without a bucket throws as a write does.
   */
  private statusKeyOf(
    tenantId: string,
    keyRef: string,
    slot: Slot,
  ): { refusal: StorageKeyRefRefusal } | { keyId: string } {
    const tenantKeys = storageKeyRefStatusRefusal(
      tenantId,
      keyRef,
      slot.cls,
      this.o.tenantKeyRefPrefixes?.(tenantId),
    );
    if (!tenantKeys) this.malformedStatus();
    // Off: as before the class was there.
    if (slot.cls === "TRANSIENT" && !this.o.transient) return { refusal: "key_ref_class" };
    if (tenantKeys.refusal) return { refusal: tenantKeys.refusal };
    if (this.adapter === "minio")
      throw new PortError("IPB-PORT-001", "STORAGE", {
        adapter: this.adapter,
        detail: "minio encrypts with the bucket's key; a named key per object is not supported",
        meta: { reason: "unsupported" },
      });
    // A write to a location without a bucket (or a compartment outside its classes) fails the
    // same way here: a call or configuration error, not a key answer.
    this.bucket(slot);
    try {
      return { keyId: this.namedKeyFor(slot, `tenant/${tenantId}/`, keyRef).keyId };
    } catch (e) {
      const reason = (e as PortError).meta?.reason as StorageKeyRefRefusal | undefined;
      if (e instanceof PortError && reason) return { refusal: reason };
      throw e;
    }
  }

  /**
   * One read-only `DescribeKey`: the answer for the key's state, or `notDescribed` when the role
   * may not describe it (`AccessDeniedException`). A key that does not exist, is not shared or is
   * in an unusable state answers `storage_key_unavailable`; any other failure throws IPB-PORT-002
   * without a cause (a KMS error message can carry the key's ARN).
   */
  private async describedState(
    keyId: string,
  ): Promise<{ answer: StorageKeyRefStatus } | { notDescribed: true }> {
    let state: string | undefined;
    try {
      state = (await this.describeKey(keyId)).KeyMetadata?.KeyState;
    } catch (e) {
      const name = (e as S3Error | undefined)?.name ?? "";
      if (name === NOT_DESCRIBED) return { notDescribed: true };
      if (DESCRIBE_UNAVAILABLE.has(name))
        return { answer: { status: "refused", reason: STORAGE_KEY_UNAVAILABLE } };
      throw new PortError("IPB-PORT-002", "STORAGE", {
        adapter: this.adapter,
        detail: "the key's state could not be read",
        meta: { name, status: statusOf(e) },
      });
    }
    if (state === "Enabled") return { answer: { status: "resolves", keyState: "Enabled" } };
    const keyState: StorageKeyState = (STORAGE_KEY_STATES as readonly string[]).includes(
      state ?? "",
    )
      ? (state as StorageKeyState)
      : "Unavailable";
    return { answer: { status: "refused", reason: STORAGE_KEY_UNAVAILABLE, keyState } };
  }

  /** A KMS client, created on first use only (most deployments never describe a key). */
  protected async describeKey(keyId: string): Promise<DescribedKey> {
    if (!this.describeSend) {
      const k = await import("@aws-sdk/client-kms");
      const client = new k.KMSClient({
        region: this.o.region,
        maxAttempts: 3,
        ...(this.o.endpoint ? { endpoint: this.o.endpoint } : {}),
        ...(this.o.credentials ? { credentials: this.o.credentials } : {}),
      });
      this.describeSend = (KeyId) => client.send(new k.DescribeKeyCommand({ KeyId }));
    }
    return this.describeSend!(keyId);
  }

  /**
   * Copy every object under `prefix` to `target`, keeping retention, then read each copy back
   * and compare SHA-256 (the manifest). `verified` counts copies whose hash matched.
   */
  async replicateTo(
    target: StoragePort,
    prefix: string,
  ): Promise<{ copied: number; verified: number }> {
    let copied = 0;
    let verified = 0;
    let cursor: string | undefined;
    do {
      const page = await this.list(prefix, cursor);
      for (const key of page.keys) {
        // PR-UDF-169: a file that lives for days has no copy.
        if (this.o.buckets.TRANSIENT && (await this.locate(key))?.cls.cls === "TRANSIENT") continue;
        const o = await this.get(key);
        const sha = sha256Hex(o.body);
        const meta: ObjectMeta = { ...o.meta, sha256: sha };
        if (o.retainUntil && new Date(o.retainUntil) > this.now())
          await target.putWithRetention(key, o.body, new Date(o.retainUntil), meta);
        else await target.put(key, o.body, meta);
        copied++;
        if (sha256Hex((await target.get(key)).body) === sha) verified++;
      }
      cursor = page.cursor;
    } while (cursor);
    return { copied, verified };
  }

  /**
   * Every bucket exists and is versioned, and those of AUDIT and REGULATED have Object Lock
   * enabled (PR-085; another bucket may have it from before); `down` otherwise. The replication target (`int.storage.replication.target`) is reported, not created (PL6).
   */
  async health(): Promise<PortHealth> {
    const t0 = Date.now();
    let status: PortHealth["status"] = "up";
    try {
      for (const c of this.slots()) {
        const Bucket = this.bucket(c);
        await this.client.send(new HeadBucketCommand({ Bucket }));
        const [v, lock] = await Promise.all([
          this.client.send(new GetBucketVersioningCommand({ Bucket })),
          locks(c)
            ? this.client.send(new GetObjectLockConfigurationCommand({ Bucket }))
            : undefined,
        ]);
        if (
          v.Status !== "Enabled" ||
          (lock && lock.ObjectLockConfiguration?.ObjectLockEnabled !== "Enabled")
        )
          status = "down";
      }
    } catch {
      status = "down";
    }
    return { status, latency_ms: Date.now() - t0, checked_at: new Date().toISOString() };
  }

  /** Replication rules per bucket, read only (PL2 plan §6.7: checked, not created). */
  async replicationStatus(): Promise<
    Partial<Record<BucketClass | `${CompartmentClass}.${StorageCompartment}`, string[]>>
  > {
    const out: Partial<Record<string, string[]>> = {};
    for (const c of this.slots()) {
      try {
        const r = await this.client.send(
          new GetBucketReplicationCommand({ Bucket: this.bucket(c) }),
        );
        out[slotName(c)] = (r.ReplicationConfiguration?.Rules ?? [])
          .filter((x) => x.Status === "Enabled")
          .map((x) => x.Destination?.Bucket ?? "")
          .filter(Boolean);
      } catch (e) {
        if ((e as S3Error).name === "ReplicationConfigurationNotFoundError") out[slotName(c)] = [];
        else this.unavailable("read", e);
      }
    }
    return out;
  }
}

/** MinIO: the same S3 code with path-style addressing and SSE-S3 bucket encryption (C-17). */
export class MinioStorage extends S3Storage {
  private readonly egress: ReturnType<typeof createEgress>;

  constructor(o: S3StorageOptions & { endpoint: string; allowLoopbackHttp?: boolean }) {
    super({ ...o, forcePathStyle: true }, "minio");
    this.egress = createEgress({
      port: "STORAGE",
      adapter: "minio",
      allow: [new URL(o.endpoint).hostname],
      retries: 0,
      timeoutMs: 5000,
      ...(o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
  }

  /**
   * Local stacks only (`pnpm dev:up`): create every class bucket that is missing, versioned,
   * and with Object Lock where `health` requires it. Deployed buckets come from the OpenTofu modules.
   */
  async ensureBuckets(): Promise<{ created: string[] }> {
    const created: string[] = [];
    for (const c of this.slots()) {
      const Bucket = this.bucket(c);
      try {
        await this.client.send(new HeadBucketCommand({ Bucket }));
        continue;
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
      await this.client.send(
        new CreateBucketCommand({ Bucket, ObjectLockEnabledForBucket: locks(c) }),
      );
      await this.client.send(
        new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: "Enabled" } }),
      );
      created.push(Bucket);
    }
    return { created };
  }

  /** MinIO's own liveness probe, then the bucket checks. */
  override async health(): Promise<PortHealth> {
    const t0 = Date.now();
    try {
      const r = await this.egress(`${this.o.endpoint!.replace(/\/$/, "")}/minio/health/live`);
      if (r.status !== 200) throw new Error(String(r.status));
    } catch {
      return { status: "down", latency_ms: Date.now() - t0, checked_at: new Date().toISOString() };
    }
    return super.health();
  }
}
