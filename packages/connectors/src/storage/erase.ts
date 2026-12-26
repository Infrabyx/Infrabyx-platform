// Every version of one object, for `S3Storage.eraseObject` (PR-EQ-060, PR-LD-24; R1-D-658; plan
// `docs/phases/R1-deletion-plan.md`): what a bucket holds under a key, what locks it, and its removal.
import {
  DeleteObjectCommand,
  GetBucketReplicationCommand,
  GetBucketVersioningCommand,
  GetObjectLegalHoldCommand,
  GetObjectLockConfigurationCommand,
  GetObjectRetentionCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  type ListObjectVersionsCommandOutput,
  type S3Client,
} from "@aws-sdk/client-s3";

export interface HeldVersion {
  versionId: string;
  marker: boolean;
  /** When it was written, in milliseconds; 0 when the store does not say. */
  at: number;
}
/** What one bucket holds under one key, the oldest first and delete markers last. */
export interface Held {
  client: S3Client;
  bucket: string;
  key: string;
  versions: HeldVersion[];
}

const nameOf = (e: unknown) => (e as { name?: string } | null)?.name ?? "";

/** Every version and delete marker of exactly `key`. */
export async function heldVersions(client: S3Client, bucket: string, key: string): Promise<Held> {
  const found: HeldVersion[] = [];
  let next: { KeyMarker?: string; VersionIdMarker?: string } | undefined = {};
  while (next) {
    const r: ListObjectVersionsCommandOutput = await client.send(
      new ListObjectVersionsCommand({ Bucket: bucket, Prefix: key, ...next }),
    );
    for (const [list, marker] of [
      [r.Versions, false],
      [r.DeleteMarkers, true],
    ] as const)
      for (const v of list ?? [])
        // The prefix also finds `<key>.pdf`.
        if (v.Key === key)
          found.push({ versionId: v.VersionId ?? "null", marker, at: +(v.LastModified ?? 0) });
    // A listing is in the order of the keys, so another key after this one ends it.
    const past = r.NextKeyMarker !== undefined && r.NextKeyMarker > key;
    next =
      r.IsTruncated && !past
        ? {
            ...(r.NextKeyMarker ? { KeyMarker: r.NextKeyMarker } : {}),
            ...(r.NextVersionIdMarker ? { VersionIdMarker: r.NextVersionIdMarker } : {}),
          }
        : undefined;
  }
  // S3 lists the newest first, also within one second: the oldest goes first, so that no older
  // content becomes readable while the newer goes, and a marker goes when nothing is behind it.
  found.reverse();
  found.sort((a, b) => Number(a.marker) - Number(b.marker) || a.at - b.at);
  return { client, bucket, key, versions: found };
}

/**
 * Why a version may not be removed: Object Lock in either mode, or the store's own legal hold. Asked
 * for by name, not read from a HEAD, which leaves the lock out without a word when the role may not
 * read it.
 */
export async function lockedBy(h: Held, now: Date): Promise<"retention" | "legal_hold" | null> {
  const contents = h.versions.filter((v) => !v.marker);
  if (!contents.length) return null;
  try {
    const c = await h.client.send(new GetObjectLockConfigurationCommand({ Bucket: h.bucket }));
    if (c.ObjectLockConfiguration?.ObjectLockEnabled !== "Enabled") return null;
  } catch (e) {
    if (nameOf(e) === "ObjectLockConfigurationNotFoundError") return null;
    throw e;
  }
  /** `undefined` when the version never had one. */
  const asked = async <T>(p: Promise<T>): Promise<T | undefined> => {
    try {
      return await p;
    } catch (e) {
      if (nameOf(e) === "NoSuchObjectLockConfiguration") return undefined;
      throw e;
    }
  };
  for (const { versionId } of contents) {
    const at = { Bucket: h.bucket, Key: h.key, VersionId: versionId };
    const hold = await asked(h.client.send(new GetObjectLegalHoldCommand(at)));
    if (hold?.LegalHold?.Status === "ON") return "legal_hold";
    const lock = await asked(h.client.send(new GetObjectRetentionCommand(at)));
    const until = lock?.Retention?.RetainUntilDate;
    if (until && until > now) return "retention";
  }
  return null;
}

/** The buckets that a bucket is copied to, by a rule that is switched off now too: it may have copied. */
export async function copiedTo(client: S3Client, bucket: string): Promise<string[]> {
  try {
    const r = await client.send(new GetBucketReplicationCommand({ Bucket: bucket }));
    return (r.ReplicationConfiguration?.Rules ?? []).map((x) =>
      (x.Destination?.Bucket ?? "").replace(/^arn:[^:]*:s3:::/, ""),
    );
  } catch (e) {
    if (nameOf(e) === "ReplicationConfigurationNotFoundError") return [];
    throw e;
  }
}

/**
 * What S3 says about the copying of each version, where it says anything: `PENDING` could still
 * arrive after the erasure, and any answer means that the version was copied or is a copy.
 */
export async function copyStates(h: Held): Promise<string[]> {
  const out: string[] = [];
  for (const { versionId } of h.versions.filter((v) => !v.marker)) {
    const r = await h.client.send(
      new HeadObjectCommand({ Bucket: h.bucket, Key: h.key, VersionId: versionId }),
    );
    if (r.ReplicationStatus) out.push(r.ReplicationStatus);
  }
  return out;
}

/**
 * Would a removal by id take content that was written after the listing? In a bucket without
 * versioning every content has the id `null`.
 */
export async function idsMove(h: Held): Promise<boolean> {
  if (!h.versions.some((v) => v.versionId === "null")) return false;
  const r = await h.client.send(new GetBucketVersioningCommand({ Bucket: h.bucket }));
  return r.Status !== "Enabled";
}

/** Removes each version by its id. S3 itself refuses one that was locked in the meantime. */
export async function removeVersions(h: Held, removed: () => void): Promise<void> {
  for (const { versionId } of h.versions) {
    await h.client.send(
      new DeleteObjectCommand({ Bucket: h.bucket, Key: h.key, VersionId: versionId }),
    );
    removed();
  }
}
