// STORAGE_TARGET reference adapter `target-sftp` (Finbyx PR-FBX-904, R1-D-442, ADR-0020; owner answer
// #258: SFTP the reference). A tenant's SFTP directory, reached through the FILE_TRANSFER `sftp`
// client (ADR-0014), so every transport rule is that client's: the host on an India-hosted allow-list
// (`int.storage_target.sftp.allow_hosts`, its own list, not FILE_TRANSFER's), every resolved address
// public, the host key pinned by SHA-256 fingerprint, an Ed25519 client key from SECRETS, fixed
// algorithms, one connection per call, refusals with fixed labels only.
//
// What this adapter adds:
//   * a root directory under the account's home (it must exist; nothing is created), under which
//     every path is put;
//   * write-once is SFTP's exclusive create (`EXCLUSIVE_CREATE`): a put never replaces a file, so a
//     put on an existing path is `exists` whether or not the call asked for write-once. SFTP cannot
//     lock a file until a date, so `retainUntil` is refused `retention_unsupported`, and the platform
//     cannot delete (FILE_TRANSFER has no delete), so the canary stays (`removed: false`);
//   * the SHA-256 is checked before the put and the file read back after it (`head` reads the file,
//     up to the port's 256 MiB cap, and hashes it);
//   * residency is declared, not asked (`basis: "declared"`): an SFTP server cannot name its country,
//     so `verifyResidency` is `ok` only when the allow-list entry for the host declares `IN` (the
//     operator's record of the tenant's signed attestation, Ecosystem Spec §12.2) and a connection to
//     the pinned host succeeds.
import { PortError } from "@infrabyx/contracts/errors";
import {
  STORAGE_TARGET_CANARY_PREFIX,
  STORAGE_TARGET_MAX_BYTES,
  STORAGE_TARGET_REFUSALS,
  assertStorageTargetNotAborted,
  assertStorageTargetPath,
  prepareStorageTargetPut,
  storageTargetListLimit,
  storageTargetRefusal,
  type AdapterDescriptor,
  type FileTransferCallOptions,
  type PortHealth,
  type SecretsPort,
  type StorageTargetCallOptions,
  type StorageTargetCanary,
  type StorageTargetDescription,
  type StorageTargetListOptions,
  type StorageTargetObject,
  type StorageTargetPort,
  type StorageTargetPutOptions,
  type StorageTargetRead,
  type StorageTargetRefusal,
  type StorageTargetResidency,
  type StorageTargetRetention,
} from "@infrabyx/contracts/ports";
import type { DataClass } from "@infrabyx/contracts/data-class";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import {
  SftpAllowList,
  SftpFileTransfer,
  SftpTarget,
  type SftpFileTransferOptions,
} from "../file-transfer/sftp.js";

const ADAPTER = "target-sftp";

export interface SftpStorageTargetOptions {
  /** `int.storage_target.sftp.enabled`, read on every call; off by default. */
  enabled: () => Promise<boolean> | boolean;
  /** `int.storage_target.sftp.allow_hosts`, read on every call; empty refuses every connection. */
  allowHosts: () => Promise<unknown> | unknown;
  /** The tenant's server (the registered target's settings), read on every call. */
  target: () => Promise<unknown> | unknown;
  /** The directory under the account's home that archives are put in (`.` for the home). */
  root: string;
  /** The classes the target is registered for (default CONFIDENTIAL and REGULATED). */
  dataClasses?: readonly DataClass[];
  secrets: Pick<SecretsPort, "get">;
  connectTimeoutMs?: number;
  timeoutMs?: number;
  /** Tests only, passed to the SFTP client (the pinned container on the runner). */
  testOnlyResolve?: SftpFileTransferOptions["testOnlyResolve"];
  testOnlyAllowLoopback?: boolean;
}

// FILE_TRANSFER's labels that are not STORAGE_TARGET's become `unavailable`; every other keeps its name.
function mapped(e: unknown): unknown {
  if (!(e instanceof PortError)) return e;
  const r = e.meta?.reason;
  const reason: StorageTargetRefusal =
    typeof r === "string" && r in STORAGE_TARGET_REFUSALS
      ? (r as StorageTargetRefusal)
      : r === "not_a_file"
        ? "not_found"
        : "unavailable";
  return storageTargetRefusal(ADAPTER, reason, e.detail ?? "the SFTP call was refused");
}

export class SftpStorageTarget implements StorageTargetPort {
  readonly descriptor: AdapterDescriptor = {
    port: "STORAGE_TARGET",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  private readonly client: SftpFileTransfer;
  private readonly root: string;

  constructor(private readonly o: SftpStorageTargetOptions) {
    this.root = assertStorageTargetPath(ADAPTER, o.root, { allowRoot: true });
    const classes = o.dataClasses ?? ["CONFIDENTIAL", "REGULATED"];
    if (classes.length === 0 || classes.includes("SECRET"))
      throw storageTargetRefusal(ADAPTER, "data_class", "a target never receives SECRET data");
    this.client = new SftpFileTransfer({
      enabled: o.enabled,
      allowHosts: o.allowHosts,
      target: o.target,
      secrets: o.secrets,
      healthProbe: true,
      ...(o.connectTimeoutMs !== undefined ? { connectTimeoutMs: o.connectTimeoutMs } : {}),
      ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
      ...(o.testOnlyResolve ? { testOnlyResolve: o.testOnlyResolve } : {}),
      ...(o.testOnlyAllowLoopback ? { testOnlyAllowLoopback: true } : {}),
    });
  }

  async health(): Promise<PortHealth> {
    return this.client.health();
  }

  async describe(o?: StorageTargetCallOptions): Promise<StorageTargetDescription> {
    await this.on(o);
    return {
      provider: "sftp",
      region: "IN",
      dataClasses: [...(this.o.dataClasses ?? ["CONFIDENTIAL", "REGULATED"])],
      writeOnce: "EXCLUSIVE_CREATE",
      retention: false,
      canDelete: false,
      maxBytes: STORAGE_TARGET_MAX_BYTES,
    };
  }

  async verifyResidency(o?: StorageTargetCallOptions): Promise<StorageTargetResidency> {
    await this.on(o);
    const allow = SftpAllowList.safeParse(await this.o.allowHosts());
    const target = SftpTarget.safeParse(await this.o.target());
    if (!allow.success || !target.success)
      return { ok: false, region: null, basis: "declared", reason: "unverifiable" };
    const entry = allow.data.find((a) => a.host === target.data.host);
    if (!entry || entry.residency !== "IN")
      return {
        ok: false,
        region: entry ? entry.residency.slice(0, 16) : null,
        basis: "declared",
        reason: "not_in",
      };
    try {
      await this.client.list(this.root, { ...this.inner(o), maxEntries: 1 });
    } catch {
      return { ok: false, region: "IN", basis: "declared", reason: "unverifiable" };
    }
    return { ok: true, region: "IN", basis: "declared" };
  }

  async testWrite(o?: StorageTargetCallOptions): Promise<StorageTargetCanary> {
    const d = await this.describe(o);
    const bytes = new TextEncoder().encode(`infrabyx canary ${new Date().toISOString()}\n`);
    const path = `${STORAGE_TARGET_CANARY_PREFIX}${ulid()}.txt`;
    const sha256 = sha256Hex(bytes);
    await this.put(path, bytes, sha256, {
      writeOnce: true,
      dataClass: d.dataClasses[0]!,
      ...(o?.signal ? { signal: o.signal } : {}),
    });
    return { ok: true, path, sha256, removed: false };
  }

  async put(
    path: string,
    bytes: Uint8Array,
    sha256: string,
    o: StorageTargetPutOptions,
  ): Promise<StorageTargetObject> {
    const d = await this.describe(o);
    const p = prepareStorageTargetPut(ADAPTER, d, path, bytes, sha256, o, sha256Hex);
    const full = this.full(p);
    try {
      await this.client.put(full, bytes, { ...this.inner(o), ifAbsent: true });
    } catch (e) {
      throw mapped(e);
    }
    const h = await this.head(p, o);
    if (h?.sha256 !== sha256)
      throw storageTargetRefusal(ADAPTER, "hash_mismatch", "the file did not read back", {
        written: true,
      });
    return h;
  }

  async head(path: string, o?: StorageTargetCallOptions): Promise<StorageTargetObject | null> {
    await this.on(o);
    const p = assertStorageTargetPath(ADAPTER, path);
    try {
      const f = await this.client.get(this.full(p), {
        ...this.inner(o),
        maxBytes: STORAGE_TARGET_MAX_BYTES,
      });
      return { path: p, size: f.size, sha256: f.sha256 };
    } catch (e) {
      const m = mapped(e);
      if ((m as PortError).meta?.reason === "not_found") return null;
      throw m;
    }
  }

  /** The SFTP client reads a file whole, so this one is in memory, at most 256 MiB. */
  async openRead(path: string, o?: StorageTargetCallOptions): Promise<StorageTargetRead | null> {
    const h = await this.head(path, o);
    if (!h) return null;
    const read = async () => {
      try {
        return await this.client.get(this.full(h.path), {
          ...this.inner(o),
          maxBytes: STORAGE_TARGET_MAX_BYTES,
        });
      } catch (e) {
        throw mapped(e);
      }
    };
    return {
      ...h,
      body: (async function* () {
        const f = await read();
        if (f.sha256 !== h.sha256)
          throw storageTargetRefusal(
            ADAPTER,
            "hash_mismatch",
            "the file changed while it was read",
          );
        yield f.bytes;
      })(),
    };
  }

  async list(dir: string, o?: StorageTargetListOptions): Promise<StorageTargetObject[]> {
    await this.on(o);
    const d = assertStorageTargetPath(ADAPTER, dir, { allowRoot: true });
    const limit = storageTargetListLimit(o);
    try {
      const l = await this.client.list(this.full(d), { ...this.inner(o), maxEntries: limit });
      const pre = d === "." ? "" : `${d}/`;
      return l.entries
        .filter((e) => e.type === "file")
        .map((e) => ({
          path: `${pre}${e.name}`,
          size: e.size,
          sha256: null,
          modifiedAt: e.modifiedAt,
        }));
    } catch (e) {
      throw mapped(e);
    }
  }

  async retentionInfo(
    path?: string,
    o?: StorageTargetCallOptions,
  ): Promise<StorageTargetRetention> {
    if (path !== undefined && (await this.head(path, o)) === null)
      throw storageTargetRefusal(ADAPTER, "not_found", "no file at the path");
    await this.on(o);
    return { mode: "NONE" };
  }

  private full(p: string): string {
    if (this.root === ".") return p;
    return p === "." ? this.root : `${this.root}/${p}`;
  }

  // The SFTP client's own class check needs at least REGULATED; the target's class was checked above.
  private inner(o?: StorageTargetCallOptions): FileTransferCallOptions {
    return { dataClass: "REGULATED", ...(o?.signal ? { signal: o.signal } : {}) };
  }

  private async on(o?: StorageTargetCallOptions): Promise<void> {
    if (!(await this.o.enabled()))
      throw storageTargetRefusal(
        ADAPTER,
        "adapter_disabled",
        "int.storage_target.sftp.enabled is off",
      );
    assertStorageTargetNotAborted(ADAPTER, o?.signal);
  }
}
