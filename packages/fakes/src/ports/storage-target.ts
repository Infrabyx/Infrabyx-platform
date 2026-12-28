// STORAGE_TARGET fake (Finbyx PR-FBX-904, R1-D-442, ADR-0020): an in-memory tenant target, the
// CI-green alternative to `target-sftp` and `target-s3`. It keeps the port's rules as every adapter
// must: the path rule, the SHA-256 named against the bytes, the class against the classes the target
// is registered for (never SECRET), write-once (`exists`, nothing changed), retention only when the
// target locks (`retention_unsupported` otherwise), a lock that keeps an object from being removed,
// the list cap, an `enabled` switch and the call's abort signal. Its region and write-once mode are
// options, so a caller's tests can play a target outside India or one that cannot lock.
import {
  STORAGE_TARGET_CANARY_PREFIX,
  STORAGE_TARGET_MAX_BYTES,
  STORAGE_TARGET_MAX_PARTS_BYTES,
  assertStorageTargetNotAborted,
  assertStorageTargetPath,
  prepareStorageTargetPut,
  prepareStorageTargetPutParts,
  storageTargetListLimit,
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
  type StorageTargetRead,
  type StorageTargetResidency,
  type StorageTargetRetention,
  type StorageTargetWriteOnce,
} from "@infrabyx/contracts/ports";
import type { DataClass } from "@infrabyx/contracts/data-class";
import { sha256Hex, ulid } from "@infrabyx/crypto";

const ADAPTER = "fake-storage-target";

/** Inputs a STORAGE_TARGET adapter's contract run needs. */
export interface StorageTargetFixtures<P extends StorageTargetPort = StorageTargetPort> {
  /** A directory under the target's root that exists and may be written (`.` for the root). */
  writableDir(p: P): Promise<string> | string;
  /** The same target refused at residency (outside India, or not checkable), or null to skip. */
  outsideIndia?(): P | null;
  /** Read an object's bytes back outside the port (to prove what was or was not written). */
  read(p: P, path: string): Promise<Uint8Array | null>;
}

export interface FakeStorageTargetOptions {
  enabled?: () => boolean;
  now?: () => Date;
  /** The provider's region; anything but `ap-south-1`, `ap-south-2` or `IN` fails residency. */
  region?: string | null;
  dataClasses?: readonly DataClass[];
  writeOnce?: StorageTargetWriteOnce;
}

interface Stored {
  bytes: Uint8Array;
  sha256: string;
  modifiedAt: string;
  retainUntil?: string;
}

const INDIA = new Set(["ap-south-1", "ap-south-2", "IN"]);
const sortByPath = (a: StorageTargetObject, b: StorageTargetObject): number =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

export class FakeStorageTarget implements StorageTargetPort {
  readonly descriptor: AdapterDescriptor = {
    port: "STORAGE_TARGET",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  private readonly objects = new Map<string, Stored>();
  /** Every successful put, in order (a caller's tests read what was delivered). */
  readonly puts: Array<{ path: string; sha256: string; dataClass: DataClass; writeOnce: boolean }> =
    [];

  constructor(private readonly o: FakeStorageTargetOptions = {}) {}

  /** The objects held, by path (copies). */
  get stored(): ReadonlyMap<string, Uint8Array> {
    return new Map([...this.objects].map(([k, v]) => [k, new Uint8Array(v.bytes)]));
  }

  async health(): Promise<PortHealth> {
    return {
      status: this.on() ? "up" : "down",
      latency_ms: 0,
      checked_at: this.now().toISOString(),
    };
  }

  async describe(o?: StorageTargetCallOptions): Promise<StorageTargetDescription> {
    this.check(o);
    const writeOnce = this.o.writeOnce ?? "LOCK";
    return {
      provider: "fake",
      region: this.o.region === undefined ? "ap-south-1" : this.o.region,
      dataClasses: [...(this.o.dataClasses ?? ["INTERNAL", "CONFIDENTIAL", "REGULATED"])],
      writeOnce,
      retention: writeOnce === "LOCK",
      canDelete: true,
      maxBytes: STORAGE_TARGET_MAX_BYTES,
      maxPartsBytes: STORAGE_TARGET_MAX_PARTS_BYTES,
    };
  }

  async verifyResidency(o?: StorageTargetCallOptions): Promise<StorageTargetResidency> {
    const d = await this.describe(o);
    if (d.region === null)
      return { ok: false, region: null, basis: "provider", reason: "unverifiable" };
    return INDIA.has(d.region)
      ? { ok: true, region: d.region, basis: "provider" }
      : { ok: false, region: d.region, basis: "provider", reason: "not_in" };
  }

  async testWrite(o?: StorageTargetCallOptions): Promise<StorageTargetCanary> {
    const d = await this.describe(o);
    const bytes = new TextEncoder().encode(`infrabyx canary ${this.now().toISOString()}\n`);
    const path = `${STORAGE_TARGET_CANARY_PREFIX}${ulid()}.txt`;
    const sha256 = sha256Hex(bytes);
    await this.put(path, bytes, sha256, { writeOnce: true, dataClass: d.dataClasses[0]! });
    const h = await this.head(path);
    if (h?.sha256 !== sha256)
      throw storageTargetRefusal(ADAPTER, "hash_mismatch", "the canary did not read back");
    this.objects.delete(path);
    return { ok: true, path, sha256, removed: true };
  }

  async put(
    path: string,
    bytes: Uint8Array,
    sha256: string,
    o: StorageTargetPutOptions,
  ): Promise<StorageTargetObject> {
    const d = await this.describe(o);
    return this.keep(
      prepareStorageTargetPut(ADAPTER, d, path, bytes, sha256, o, sha256Hex),
      bytes,
      sha256,
      o,
    );
  }

  async putParts(
    path: string,
    parts: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    whole: { size: number; sha256: string },
    o: StorageTargetPutOptions,
  ): Promise<StorageTargetObject> {
    const d = await this.describe(o);
    const p = prepareStorageTargetPutParts(ADAPTER, d, path, whole, o);
    const got: Uint8Array[] = [];
    let size = 0;
    for await (const part of parts) {
      assertStorageTargetNotAborted(ADAPTER, o.signal);
      size += part.byteLength;
      if (size > whole.size) break;
      got.push(new Uint8Array(part));
    }
    const bytes = new Uint8Array(Buffer.concat(got));
    if (size !== whole.size || sha256Hex(bytes) !== whole.sha256)
      throw storageTargetRefusal(
        ADAPTER,
        "hash_mismatch",
        "the parts do not make the file that was named",
      );
    return this.keep(p, bytes, whole.sha256, o);
  }

  async openRead(path: string, o?: StorageTargetCallOptions): Promise<StorageTargetRead | null> {
    const h = await this.head(path, o);
    const s = h && this.objects.get(h.path);
    if (!h || !s) return null;
    return {
      ...h,
      body: (async function* () {
        const bytes = new Uint8Array(s.bytes);
        yield bytes;
        if (sha256Hex(bytes) !== h.sha256)
          throw storageTargetRefusal(ADAPTER, "hash_mismatch", "the object did not read back");
      })(),
    };
  }

  private keep(
    p: string,
    bytes: Uint8Array,
    sha256: string,
    o: StorageTargetPutOptions,
  ): StorageTargetObject {
    const prior = this.objects.get(p);
    if (prior && (o.writeOnce || this.locked(prior)))
      throw storageTargetRefusal(ADAPTER, "exists", "the path exists; nothing was written");
    const s: Stored = {
      bytes: new Uint8Array(bytes),
      sha256,
      modifiedAt: this.now().toISOString(),
      ...(o.retainUntil ? { retainUntil: o.retainUntil.toISOString() } : {}),
    };
    this.objects.set(p, s);
    this.puts.push({ path: p, sha256, dataClass: o.dataClass, writeOnce: o.writeOnce });
    return this.objectOf(p, s);
  }

  async head(path: string, o?: StorageTargetCallOptions): Promise<StorageTargetObject | null> {
    this.check(o);
    const p = assertStorageTargetPath(ADAPTER, path);
    const s = this.objects.get(p);
    return s ? this.objectOf(p, s) : null;
  }

  async list(dir: string, o?: StorageTargetListOptions): Promise<StorageTargetObject[]> {
    this.check(o);
    const d = assertStorageTargetPath(ADAPTER, dir, { allowRoot: true });
    const prefix = d === "." ? "" : `${d}/`;
    const out = [...this.objects]
      .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/"))
      .map(([k, v]) => this.objectOf(k, v))
      .sort(sortByPath);
    return out.slice(0, storageTargetListLimit(o));
  }

  async retentionInfo(
    path?: string,
    o?: StorageTargetCallOptions,
  ): Promise<StorageTargetRetention> {
    const d = await this.describe(o);
    if (path === undefined) return { mode: d.retention ? "COMPLIANCE" : "NONE" };
    const h = await this.head(path, o);
    if (!h) throw storageTargetRefusal(ADAPTER, "not_found", "no object at the path");
    return h.retainUntil && Date.parse(h.retainUntil) > this.now().getTime()
      ? { mode: "COMPLIANCE", retainUntil: h.retainUntil }
      : { mode: "NONE" };
  }

  /** Remove an object as the tenant would; refused while it is locked. */
  remove(path: string): void {
    const s = this.objects.get(path);
    if (s && this.locked(s))
      throw storageTargetRefusal(ADAPTER, "exists", "the object is locked until its date");
    this.objects.delete(path);
  }

  private locked(s: Stored): boolean {
    return !!s.retainUntil && Date.parse(s.retainUntil) > this.now().getTime();
  }

  private objectOf(path: string, s: Stored): StorageTargetObject {
    return {
      path,
      size: s.bytes.byteLength,
      sha256: s.sha256,
      modifiedAt: s.modifiedAt,
      ...(s.retainUntil ? { retainUntil: s.retainUntil } : {}),
    };
  }

  private check(o?: StorageTargetCallOptions): void {
    if (!this.on())
      throw storageTargetRefusal(ADAPTER, "adapter_disabled", "the fake target is off");
    assertStorageTargetNotAborted(ADAPTER, o?.signal);
  }

  private on(): boolean {
    return this.o.enabled?.() ?? true;
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }
}

/** The fake's fixtures: its root is writable; the same fake in `us-east-1` fails residency. */
export const storageTargetFakeFixtures: StorageTargetFixtures<FakeStorageTarget> = {
  writableDir: () => ".",
  outsideIndia: () => new FakeStorageTarget({ region: "us-east-1" }),
  read: async (p, path) => p.stored.get(path) ?? null,
};
