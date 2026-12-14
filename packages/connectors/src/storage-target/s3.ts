// STORAGE_TARGET alternative adapter `target-s3` (Finbyx PR-FBX-904, R1-D-442, ADR-0020; owner answer
// #258: object storage the alternative). A tenant's own S3 bucket (or a prefix in it), reached with
// the tenant's credentials from SECRETS, never the platform's STORAGE buckets or roles.
//
//   * Residency is asked of the provider (`basis: "provider"`): `GetBucketLocation` must answer an
//     Indian region (`ap-south-1`, `ap-south-2`); the configured region must be one as well.
//   * Write-once: `If-None-Match: *` on every write-once put (`EXCLUSIVE_CREATE`); a bucket with
//     Object Lock enabled is `LOCK`, and `retainUntil` writes the object in COMPLIANCE mode (neither
//     the tenant's own account nor the platform can shorten or remove it). A put that is not
//     write-once still never replaces an object locked until a later date (`exists`).
//   * Integrity: the SHA-256 named is sent as `x-amz-checksum-sha256`, so S3 refuses the body if it
//     differs (`hash_mismatch`), and is kept in the object's metadata; `head` answers it and refuses
//     an object whose checksum as S3 returns it disagrees with the metadata.
//   * The canary is removed after it is read back (`removed: true`).
//   * Errors carry fixed labels only; never the bucket, a key, an account id or S3's message.
import {
  DeleteObjectCommand,
  GetBucketLocationCommand,
  GetObjectLockConfigurationCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import {
  STORAGE_TARGET_CANARY_PREFIX,
  STORAGE_TARGET_MAX_BYTES,
  assertStorageTargetNotAborted,
  assertStorageTargetPath,
  prepareStorageTargetPut,
  storageTargetListLimit,
  storageTargetReason,
  storageTargetRefusal,
  type AdapterDescriptor,
  type PortHealth,
  type StorageTargetCallOptions,
  type StorageTargetCanary,
  type StorageTargetDescription,
  type StorageTargetListOptions,
  type StorageTargetObject,
  type StorageTargetPort,
  type StorageTargetPutOptions,
  type StorageTargetResidency,
  type StorageTargetRetention,
} from "@infrabyx/contracts/ports";
import type { DataClass } from "@infrabyx/contracts/data-class";
import { fromHex, sha256Hex, toHex, ulid } from "@infrabyx/crypto";

const ADAPTER = "target-s3";
/** The regions a tenant's bucket may be in. */
export const STORAGE_TARGET_S3_REGIONS = ["ap-south-1", "ap-south-2"] as const;
/** How long the bucket's Object Lock answer is kept before it is asked again. */
const LOCK_TTL_MS = 300_000;

export interface S3StorageTargetOptions {
  /** `int.storage_target.s3.enabled`, read on every call; off by default. */
  enabled: () => Promise<boolean> | boolean;
  /** The tenant's bucket and its region (the registered target's settings). */
  bucket: string;
  region: string;
  /** A folder in the bucket that every path is put under (safe segments), or none. */
  prefix?: string;
  /** The classes the target is registered for (default CONFIDENTIAL and REGULATED). */
  dataClasses?: readonly DataClass[];
  /** The tenant's access key, read from SECRETS by the caller (a provider is called per request). */
  credentials:
    | { accessKeyId: string; secretAccessKey: string; sessionToken?: string }
    | (() => Promise<{ accessKeyId: string; secretAccessKey: string; sessionToken?: string }>);
  /** Tests only: an S3-compatible endpoint and path-style addressing. */
  endpoint?: string;
  forcePathStyle?: boolean;
  now?: () => Date;
}

type S3Error = Error & { name: string; Code?: string; $metadata?: { httpStatusCode?: number } };

const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

export class S3StorageTarget implements StorageTargetPort {
  readonly descriptor: AdapterDescriptor = {
    port: "STORAGE_TARGET",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  private readonly client: S3Client;
  private readonly prefix: string;
  private lock: {
    enabled: boolean;
    mode: "NONE" | "GOVERNANCE" | "COMPLIANCE";
    at: number;
  } | null = null;

  constructor(private readonly o: S3StorageTargetOptions) {
    if (!(STORAGE_TARGET_S3_REGIONS as readonly string[]).includes(o.region))
      throw storageTargetRefusal(ADAPTER, "residency", "the region is outside India");
    if (!BUCKET.test(o.bucket))
      throw storageTargetRefusal(ADAPTER, "adapter_unconfigured", "the bucket name is not valid");
    this.prefix =
      o.prefix === undefined || o.prefix === ""
        ? ""
        : `${assertStorageTargetPath(ADAPTER, o.prefix)}/`;
    const classes = o.dataClasses ?? ["CONFIDENTIAL", "REGULATED"];
    if (classes.length === 0 || classes.includes("SECRET"))
      throw storageTargetRefusal(ADAPTER, "data_class", "a target never receives SECRET data");
    const cfg: S3ClientConfig = {
      region: o.region,
      credentials: o.credentials,
      ...(o.endpoint ? { endpoint: o.endpoint } : {}),
      forcePathStyle: o.forcePathStyle ?? false,
      requestChecksumCalculation: "WHEN_SUPPORTED",
      responseChecksumValidation: "WHEN_SUPPORTED",
    };
    this.client = new S3Client(cfg);
  }

  async health(): Promise<PortHealth> {
    const t = Date.now();
    const at = () => this.now().toISOString();
    try {
      await this.on();
      await this.client.send(new HeadBucketCommand({ Bucket: this.o.bucket }));
      return { status: "up", latency_ms: Date.now() - t, checked_at: at() };
    } catch (e) {
      return {
        status: "down",
        latency_ms: Date.now() - t,
        checked_at: at(),
        detail: { reason: storageTargetReason(this.mapped(e)) ?? "unavailable" },
      };
    }
  }

  async describe(o?: StorageTargetCallOptions): Promise<StorageTargetDescription> {
    await this.on(o);
    const lock = await this.lockOf(o);
    return {
      provider: "s3",
      region: this.o.region,
      dataClasses: [...(this.o.dataClasses ?? ["CONFIDENTIAL", "REGULATED"])],
      writeOnce: lock.enabled ? "LOCK" : "EXCLUSIVE_CREATE",
      retention: lock.enabled,
      canDelete: true,
      maxBytes: STORAGE_TARGET_MAX_BYTES,
    };
  }

  async verifyResidency(o?: StorageTargetCallOptions): Promise<StorageTargetResidency> {
    await this.on(o);
    let loc: string;
    try {
      const r = await this.client.send(
        new GetBucketLocationCommand({ Bucket: this.o.bucket }),
        this.abort(o),
      );
      // S3 answers no constraint for us-east-1.
      loc = (r.LocationConstraint as string | undefined) || "us-east-1";
    } catch {
      return { ok: false, region: null, basis: "provider", reason: "unverifiable" };
    }
    const region = loc.slice(0, 32);
    return (STORAGE_TARGET_S3_REGIONS as readonly string[]).includes(loc) && loc === this.o.region
      ? { ok: true, region, basis: "provider" }
      : { ok: false, region, basis: "provider", reason: "not_in" };
  }

  async testWrite(o?: StorageTargetCallOptions): Promise<StorageTargetCanary> {
    const d = await this.describe(o);
    const bytes = new TextEncoder().encode(`infrabyx canary ${this.now().toISOString()}\n`);
    const path = `${STORAGE_TARGET_CANARY_PREFIX}${ulid()}.txt`;
    const sha256 = sha256Hex(bytes);
    await this.put(path, bytes, sha256, {
      writeOnce: true,
      dataClass: d.dataClasses[0]!,
      ...(o?.signal ? { signal: o.signal } : {}),
    });
    let removed = true;
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.o.bucket, Key: this.key(path) }),
        this.abort(o),
      );
    } catch {
      removed = false;
    }
    return { ok: true, path, sha256, removed };
  }

  async put(
    path: string,
    bytes: Uint8Array,
    sha256: string,
    o: StorageTargetPutOptions,
  ): Promise<StorageTargetObject> {
    const d = await this.describe(o);
    const p = prepareStorageTargetPut(ADAPTER, d, path, bytes, sha256, o, sha256Hex);
    if (!o.writeOnce) {
      const prior = await this.head(p, o);
      if (prior?.retainUntil && Date.parse(prior.retainUntil) > this.now().getTime())
        throw storageTargetRefusal(ADAPTER, "exists", "the object is locked; nothing was written");
    }
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.o.bucket,
          Key: this.key(p),
          Body: bytes,
          ContentLength: bytes.byteLength,
          ContentType: "application/octet-stream",
          // The algorithm header too: S3 requires it (or Content-MD5) on an Object Lock upload.
          ChecksumAlgorithm: "SHA256",
          ChecksumSHA256: Buffer.from(fromHex(sha256)).toString("base64"),
          Metadata: { sha256, "data-class": o.dataClass },
          ...(o.writeOnce ? { IfNoneMatch: "*" } : {}),
          ...(o.retainUntil
            ? { ObjectLockMode: "COMPLIANCE", ObjectLockRetainUntilDate: o.retainUntil }
            : {}),
        }),
        this.abort(o),
      );
    } catch (e) {
      throw this.mapped(e);
    }
    const h = await this.head(p, o);
    if (h?.sha256 !== sha256)
      throw storageTargetRefusal(ADAPTER, "hash_mismatch", "the object did not read back", {
        written: true,
      });
    return h;
  }

  async head(path: string, o?: StorageTargetCallOptions): Promise<StorageTargetObject | null> {
    await this.on(o);
    const p = assertStorageTargetPath(ADAPTER, path);
    let r;
    try {
      r = await this.client.send(
        new HeadObjectCommand({ Bucket: this.o.bucket, Key: this.key(p), ChecksumMode: "ENABLED" }),
        this.abort(o),
      );
    } catch (e) {
      const m = this.mapped(e);
      if (storageTargetReason(m) === "not_found") return null;
      throw m;
    }
    const meta = r.Metadata?.["sha256"];
    const sha = typeof meta === "string" && /^[0-9a-f]{64}$/.test(meta) ? meta : null;
    // A whole-object SHA-256 checksum that disagrees with the recorded digest is a possible tamper.
    if (
      sha &&
      r.ChecksumSHA256 &&
      !r.ChecksumSHA256.includes("-") &&
      toHex(Buffer.from(r.ChecksumSHA256, "base64")) !== sha
    )
      throw storageTargetRefusal(ADAPTER, "hash_mismatch", "the object's checksum disagrees");
    return {
      path: p,
      size: r.ContentLength ?? 0,
      sha256: sha,
      ...(r.ObjectLockRetainUntilDate
        ? { retainUntil: r.ObjectLockRetainUntilDate.toISOString() }
        : {}),
      ...(r.LastModified ? { modifiedAt: r.LastModified.toISOString() } : {}),
    };
  }

  async list(dir: string, o?: StorageTargetListOptions): Promise<StorageTargetObject[]> {
    await this.on(o);
    const d = assertStorageTargetPath(ADAPTER, dir, { allowRoot: true });
    const rel = d === "." ? "" : `${d}/`;
    let r;
    try {
      r = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.o.bucket,
          Prefix: `${this.prefix}${rel}`,
          Delimiter: "/",
          MaxKeys: storageTargetListLimit(o),
        }),
        this.abort(o),
      );
    } catch (e) {
      throw this.mapped(e);
    }
    return (r.Contents ?? [])
      .map((c) => ({
        path: (c.Key ?? "").slice(this.prefix.length),
        size: c.Size ?? 0,
        sha256: null,
        ...(c.LastModified ? { modifiedAt: c.LastModified.toISOString() } : {}),
      }))
      .filter((x) => assertSafe(x.path))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  async retentionInfo(
    path?: string,
    o?: StorageTargetCallOptions,
  ): Promise<StorageTargetRetention> {
    await this.on(o);
    if (path === undefined) {
      const l = await this.lockOf(o, true);
      return { mode: l.enabled ? l.mode : "NONE" };
    }
    const h = await this.head(path, o);
    if (!h) throw storageTargetRefusal(ADAPTER, "not_found", "no object at the path");
    return h.retainUntil && Date.parse(h.retainUntil) > this.now().getTime()
      ? { mode: "COMPLIANCE", retainUntil: h.retainUntil }
      : { mode: "NONE" };
  }

  private async lockOf(
    o?: StorageTargetCallOptions,
    fresh = false,
  ): Promise<{ enabled: boolean; mode: "NONE" | "GOVERNANCE" | "COMPLIANCE" }> {
    if (!fresh && this.lock && Date.now() - this.lock.at < LOCK_TTL_MS) return this.lock;
    let enabled = false;
    let mode: "NONE" | "GOVERNANCE" | "COMPLIANCE" = "NONE";
    try {
      const r = await this.client.send(
        new GetObjectLockConfigurationCommand({ Bucket: this.o.bucket }),
        this.abort(o),
      );
      enabled = r.ObjectLockConfiguration?.ObjectLockEnabled === "Enabled";
      const m = r.ObjectLockConfiguration?.Rule?.DefaultRetention?.Mode;
      mode = m === "COMPLIANCE" || m === "GOVERNANCE" ? m : enabled ? "COMPLIANCE" : "NONE";
    } catch (e) {
      const m = this.mapped(e);
      // A bucket without Object Lock answers "not found" for its configuration.
      if (storageTargetReason(m) !== "not_found") throw m;
    }
    this.lock = { enabled, mode, at: Date.now() };
    return this.lock;
  }

  private key(p: string): string {
    return `${this.prefix}${p}`;
  }

  private abort(o?: StorageTargetCallOptions): { abortSignal?: AbortSignal } {
    return o?.signal ? { abortSignal: o.signal } : {};
  }

  private mapped(e: unknown): Error {
    if (storageTargetReason(e)) return e as Error;
    const s = e as S3Error;
    const status = s?.$metadata?.httpStatusCode;
    const name = s?.name ?? "";
    const reason =
      name === "AbortError"
        ? "aborted"
        : status === 404 ||
            name === "NotFound" ||
            name === "NoSuchKey" ||
            name === "ObjectLockConfigurationNotFoundError"
          ? "not_found"
          : status === 412 || name === "PreconditionFailed"
            ? "exists"
            : name === "BadDigest" ||
                name === "InvalidDigest" ||
                name === "XAmzContentSHA256Mismatch"
              ? "hash_mismatch"
              : status === 403 || name === "AccessDenied" || name === "InvalidAccessKeyId"
                ? "auth_failed"
                : name === "TimeoutError" || name === "RequestTimeout"
                  ? "timeout"
                  : "unavailable";
    return storageTargetRefusal(ADAPTER, reason, `the S3 call was refused (${reason})`);
  }

  private async on(o?: StorageTargetCallOptions): Promise<void> {
    if (!(await this.o.enabled()))
      throw storageTargetRefusal(
        ADAPTER,
        "adapter_disabled",
        "int.storage_target.s3.enabled is off",
      );
    assertStorageTargetNotAborted(ADAPTER, o?.signal);
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }
}

function assertSafe(path: string): boolean {
  try {
    assertStorageTargetPath(ADAPTER, path);
    return true;
  } catch {
    return false;
  }
}
