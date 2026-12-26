// Multi-Region keys of the `aws-kms` adapter (PR-FBX-110 (3)): a key made for a tenant gets a
// replica in the recovery region, and a deletion reaches every copy. A replica holds the same key
// material and rotates with its primary, but its policy, tags, alias and key state are its own, so
// each of these is set, or scheduled, region by region.
import { PortError } from "@infrabyx/contracts/errors";
import type { KeyMetadata, KMSClient } from "@aws-sdk/client-kms";

type K = typeof import("@aws-sdk/client-kms");
type Tag = { TagKey: string; TagValue: string };
type Described = KeyMetadata & { KeyId: string };

/** Why a tenant key and its replica cannot be made ready (in `meta.reason`). */
export type ReplicaRefusal =
  /** The alias names a single-Region key; AWS cannot turn it into a multi-Region key. */
  | "single_region_key"
  /** The key's primary, or the alias in the other region, is not the one this adapter would make. */
  | "replica_conflict"
  | "disabled"
  | "pending_deletion"
  /** The replica is still being made; run the same call again. */
  | "replica_creating";

const DETAIL: Record<ReplicaRefusal, string> = {
  single_region_key:
    "the key behind this alias is a single-Region key, which cannot get a replica; it was not changed",
  replica_conflict: "the alias or the key's primary in the other region belongs to another key",
  disabled: "the key or its replica is disabled",
  pending_deletion: "the key or its replica is scheduled for deletion",
  replica_creating: "the replica is still being created; make the key again to finish it",
};

const WINDOW_DAYS = 30;
const WINDOW_MS = WINDOW_DAYS * 86_400_000;
const nameOf = (e: unknown): string => (e as { name?: string } | undefined)?.name ?? "";
const isPending = (m: KeyMetadata): boolean =>
  m.KeyState === "PendingDeletion" || m.KeyState === "PendingReplicaDeletion";

/** AWS gives every multi-Region key id, and only those, the prefix `mrk-`. */
export const isMultiRegionKeyId = (keyId: string): boolean => /(?:^|:key\/)mrk-/.test(keyId);

export class AwsMultiRegionKeys {
  private readonly clients = new Map<string, KMSClient>();

  constructor(
    private readonly k: K,
    private readonly region: string,
    home: KMSClient,
    private readonly clientFor: (region: string) => KMSClient,
    private readonly waitMs = 20_000,
  ) {
    this.clients.set(region, home);
  }

  private client(region: string): KMSClient {
    let c = this.clients.get(region);
    if (!c) this.clients.set(region, (c = this.clientFor(region)));
    return c;
  }

  private refuse(reason: ReplicaRefusal): PortError {
    return new PortError(
      reason === "single_region_key" || reason === "replica_conflict"
        ? "IPB-PORT-001"
        : "IPB-KMS-001",
      "KMS",
      { adapter: "aws-kms", detail: DETAIL[reason], meta: { reason } },
    );
  }

  private answered(r: { KeyMetadata?: KeyMetadata | undefined }): Described {
    if (r.KeyMetadata?.KeyId) return { ...r.KeyMetadata, KeyId: r.KeyMetadata.KeyId };
    throw new PortError("IPB-KMS-001", "KMS", {
      adapter: "aws-kms",
      meta: { reason: "unavailable" },
    });
  }

  private async describe(region: string, keyId: string): Promise<Described | undefined> {
    try {
      return this.answered(
        await this.client(region).send(new this.k.DescribeKeyCommand({ KeyId: keyId })),
      );
    } catch (e) {
      if (nameOf(e) === "NotFoundException") return undefined;
      throw e;
    }
  }

  private usable(m: KeyMetadata): void {
    if (isPending(m)) throw this.refuse("pending_deletion");
    if (m.KeyState === "Disabled") throw this.refuse("disabled");
  }

  /**
   * The multi-Region key behind `alias` with its copy, and the same alias, in `other`. Every step
   * looks first, so a run that stopped after the alias was made is finished by the next one: the
   * alias comes before the replica, and the key is found by it. A key that got no alias is not used
   * by anybody and is scheduled for deletion.
   *
   * Two runs in one region end with one key. Two runs in both regions at the same moment can still
   * make a key each: AWS has no lock across regions. Every later call then answers
   * `replica_conflict`, so only one region may make tenant keys at a time.
   */
  async ensure(
    alias: string,
    other: string,
    description: string,
    tags: Tag[],
  ): Promise<{ keyId: string }> {
    const home = this.client(this.region);
    let m = await this.describe(this.region, alias);
    if (!m) {
      const taken = async () => {
        if (await this.describe(other, alias)) throw this.refuse("replica_conflict");
      };
      await taken();
      const c = await home.send(
        new this.k.CreateKeyCommand({
          KeySpec: "SYMMETRIC_DEFAULT",
          KeyUsage: "ENCRYPT_DECRYPT",
          MultiRegion: true,
          Description: description,
          Tags: tags,
        }),
      );
      m = this.answered(c);
      const made = m.KeyId;
      try {
        await home.send(new this.k.EnableKeyRotationCommand({ KeyId: made }));
        await taken();
      } catch (e) {
        await this.discard(made);
        throw e;
      }
      try {
        await home.send(new this.k.CreateAliasCommand({ AliasName: alias, TargetKeyId: made }));
      } catch (e) {
        // After any other answer the alias may have been made, so the key is left alone.
        if (nameOf(e) !== "AlreadyExistsException") throw e;
        const first = await this.describe(this.region, alias);
        if (!first) throw e;
        if (first.KeyId !== made) await this.discard(made);
        m = first;
      }
    }
    if (m.MultiRegion !== true) throw this.refuse("single_region_key");
    this.usable(m);
    const keyId = m.KeyId;
    const copies = m.MultiRegionConfiguration;
    if (copies?.MultiRegionKeyType === "REPLICA") {
      if (copies.PrimaryKey?.Region !== other) throw this.refuse("replica_conflict");
      // This region has its copy and its alias. The primary is only looked at, so that a tenant's key
      // is still found while the primary's region is lost.
      const primary = await this.describe(other, keyId).catch(() => undefined);
      if (primary) this.usable(primary);
      await this.untilUsable(keyId, this.region);
      return { keyId };
    } else if (!copies?.ReplicaKeys?.some((r) => r.Region === other))
      await this.replicate(keyId, other, description, tags);
    await this.untilUsable(keyId, other);
    await this.sameAlias(alias, keyId, other);
    return { keyId };
  }

  /** A key made a moment ago that nothing names: AWS's shortest wait. It may fail; it costs little. */
  private async discard(keyId: string): Promise<void> {
    await this.client(this.region)
      .send(new this.k.ScheduleKeyDeletionCommand({ KeyId: keyId, PendingWindowInDays: 7 }))
      .catch(() => undefined);
  }

  /** Without a policy AWS would give the replica the default one, not its primary's. */
  private async replicate(
    keyId: string,
    other: string,
    description: string,
    tags: Tag[],
  ): Promise<void> {
    const home = this.client(this.region);
    const { Policy } = await home.send(
      new this.k.GetKeyPolicyCommand({ KeyId: keyId, PolicyName: "default" }),
    );
    try {
      await home.send(
        new this.k.ReplicateKeyCommand({
          KeyId: keyId,
          ReplicaRegion: other,
          Description: description,
          Tags: tags,
          ...(Policy ? { Policy } : {}),
        }),
      );
    } catch (e) {
      if (nameOf(e) !== "AlreadyExistsException") throw e; // made by a run at the same time
    }
  }

  private async untilUsable(keyId: string, region: string): Promise<void> {
    const end = Date.now() + this.waitMs;
    for (let pause = 250; ; pause = Math.min(pause * 2, 2000)) {
      const m = await this.describe(region, keyId);
      if (m) this.usable(m);
      if (m?.KeyState === "Enabled") return;
      if (Date.now() + pause > end) throw this.refuse("replica_creating");
      await new Promise((r) => setTimeout(r, pause));
    }
  }

  /** An alias that names another key is refused, never moved. */
  private async sameAlias(alias: string, keyId: string, region: string): Promise<void> {
    let there = await this.describe(region, alias);
    if (!there) {
      try {
        await this.client(region).send(
          new this.k.CreateAliasCommand({ AliasName: alias, TargetKeyId: keyId }),
        );
        return;
      } catch (e) {
        if (nameOf(e) !== "AlreadyExistsException") throw e;
        there = await this.describe(region, alias);
      }
    }
    if (there?.KeyId !== keyId) throw this.refuse("replica_conflict");
  }

  /**
   * Schedules the deletion of a multi-Region key in every region that holds a copy, whatever this
   * adapter's own replica region is. AWS schedules only the copy it is asked for, and a replica
   * left alone would still decrypt. Every copy is tried before a failure is reported, and a copy
   * already scheduled is no failure, so the call can be made again until it succeeds, also when the
   * copy it names is gone: the other region of `regions` is asked then.
   *
   * Answers the day the last copy is gone: AWS starts the primary's 30 days when its last replica
   * is deleted. No copy can be used from the moment it is scheduled.
   */
  async scheduleDeletion(keyId: string, regions: Iterable<string>): Promise<Date> {
    let failed = 0;
    let first: unknown;
    const attempt = async (region: string, id: string): Promise<Date | undefined> => {
      try {
        return await this.scheduleOne(region, id);
      } catch (e) {
        first ??= e;
        failed += 1;
        return undefined;
      }
    };
    // The copy that was named first: its use stops even when the others cannot be listed.
    let asked = this.region;
    let dates = [await attempt(asked, keyId)];
    let m = await this.describe(asked, keyId).catch(() => undefined);
    if (!m && nameOf(first) === "NotFoundException")
      for (const region of regions) {
        if (region === this.region) continue;
        const id = keyId.replace(/^(arn:aws:kms:)[^:]+/, `$1${region}`);
        m = await this.describe(region, id).catch(() => undefined);
        if (!m) continue;
        failed = 0;
        asked = region;
        dates = [await attempt(region, id)];
        break;
      }
    const c = m?.MultiRegionConfiguration;
    if (!c?.PrimaryKey) failed += 1;
    for (const copy of [c?.PrimaryKey, ...(c?.ReplicaKeys ?? [])])
      if (copy?.Arn && copy.Region && copy.Region !== asked)
        dates.push(await attempt(copy.Region, copy.Arn));
    // Nothing was found or scheduled anywhere: what AWS said about the key that was named.
    if (first !== undefined && !m) throw first;
    if (failed > 0)
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "aws-kms",
        detail:
          "a copy of this multi-Region key in another region is not scheduled for deletion and can still be used; schedule the deletion again",
        meta: { reason: "replica_not_scheduled" },
      });
    const last = Math.max(0, ...dates.map((d) => d?.getTime() ?? 0)) || Date.now() + WINDOW_MS;
    return new Date(c?.ReplicaKeys?.length ? last + WINDOW_MS : last);
  }

  private async scheduleOne(region: string, keyId: string): Promise<Date | undefined> {
    try {
      const r = await this.client(region).send(
        new this.k.ScheduleKeyDeletionCommand({ KeyId: keyId, PendingWindowInDays: WINDOW_DAYS }),
      );
      return r.DeletionDate;
    } catch (e) {
      if (nameOf(e) !== "KMSInvalidStateException") throw e;
      const m = await this.describe(region, keyId);
      if (!m || !isPending(m)) throw e;
      return m.DeletionDate;
    }
  }
}
