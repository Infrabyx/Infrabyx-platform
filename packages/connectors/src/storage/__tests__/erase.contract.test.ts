// `eraseObject` (PR-EQ-060, PR-LD-24; R1-D-658) against moto's S3: every version, both regions,
// nothing under a lock, and nothing at all until it is switched on.
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  CreateBucketCommand,
  ListObjectVersionsCommand,
  PutBucketReplicationCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  PutObjectLegalHoldCommand,
  PutObjectRetentionCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { BucketClass } from "@infrabyx/contracts/ports";
import { ulid } from "@infrabyx/crypto";
import { MemoryStorage, startService, type StartedService } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { S3Storage, type S3StorageOptions } from "../s3.js";

const RUN = ulid().slice(-10).toLowerCase();
const CREDS = { accessKeyId: "test", secretAccessKey: "test" };
const CLASSES = ["AUDIT", "REGULATED", "CONFIDENTIAL", "GENERAL"] as const;
/** GENERAL has no Object Lock, as in the OpenTofu modules. */
const bucket = (c: BucketClass, where = "own") => `ipb-er-${where}-${c.toLowerCase()}-${RUN}`;
const PLACES = [
  ["own", "ap-south-1"],
  ["dr", "ap-south-2"],
] as const;

let moto: StartedService;
let endpoint = "";
let relay: Server;
/** The relay asks moto for pages of this size of a list of versions. */
let pageSize: number | undefined;
let pages = 0;
/** The relay says that each version is still being copied. */
let copying = false;
/**
 * moto 5.2.4 answers `GetObjectRetention` with the file itself. This relay answers it as S3 does,
 * from the lock headers of moto's own HEAD, and passes everything else on.
 */
async function relayTo(origin: string): Promise<Server> {
  const server = createServer((req, res) => {
    const ask = req.method === "GET" && /[?&]retention\b/.test(req.url!);
    if (pageSize && /[?&]versions\b/.test(req.url!)) {
      req.url += `&max-keys=${pageSize}`;
      pages += 1;
    }
    const out = request(
      new URL(ask ? req.url!.replace(/([?&])retention=?&?/, "$1") : req.url!, origin),
      { method: ask ? "HEAD" : req.method!, headers: req.headers },
      (r) => {
        if (!ask) {
          if (copying && req.method === "HEAD") r.headers["x-amz-replication-status"] = "PENDING";
          res.writeHead(r.statusCode!, r.headers);
          return void r.pipe(res);
        }
        r.resume();
        const until = r.headers["x-amz-object-lock-retain-until-date"];
        res.writeHead(until ? 200 : 404, { "content-type": "application/xml" });
        res.end(
          until
            ? `<Retention><Mode>${r.headers["x-amz-object-lock-mode"]}</Mode><RetainUntilDate>${until}</RetainUntilDate></Retention>`
            : "<Error><Code>NoSuchObjectLockConfiguration</Code><Message>none</Message></Error>",
        );
      },
    );
    out.on("error", () => res.destroy());
    req.pipe(out);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return server;
}
const raw = (region = "ap-south-1") =>
  new S3Client({ region, endpoint, forcePathStyle: true, credentials: CREDS });

beforeAll(async () => {
  moto = await startService("moto", { ports: [5000], readyLog: /Running on/ });
  relay = await relayTo(`http://${moto.host}:${moto.ports[5000]}`);
  endpoint = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
  for (const [where, region] of PLACES)
    for (const c of CLASSES) {
      const Bucket = bucket(c, where);
      await raw(region).send(
        new CreateBucketCommand({
          Bucket,
          ObjectLockEnabledForBucket: c !== "GENERAL",
          CreateBucketConfiguration: { LocationConstraint: region },
        }),
      );
      await raw(region).send(
        new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: "Enabled" } }),
      );
    }
});
afterAll(async () => {
  relay?.close();
  relay?.closeAllConnections();
  await moto?.stop();
});

const store = (o: Partial<S3StorageOptions> = {}, where = "own", region = "ap-south-1") =>
  new S3Storage({
    region,
    buckets: Object.fromEntries(CLASSES.map((c) => [c, bucket(c, where)])),
    kmsKeyIds: Object.fromEntries(CLASSES.map((c) => [c, "alias/aws/s3"])),
    endpoint,
    credentials: CREDS,
    forcePathStyle: true,
    ...o,
  });
const replica = () => store({}, "dr", "ap-south-2");
const alone = () => store({ erasure: { replica: "none" } });
const newKey = () => `tenant/tnt_erase/files/${ulid()}`;
const enc = (s: string) => new TextEncoder().encode(s);
const all = async (Bucket: string, key: string, region = "ap-south-1") => {
  const r = await raw(region).send(new ListObjectVersionsCommand({ Bucket, Prefix: key }));
  return [...(r.Versions ?? []), ...(r.DeleteMarkers ?? [])].filter((v) => v.Key === key);
};
const refused = (reason: string) => ({ code: "IPB-STOR-003", meta: { reason } });
const inAMonth = () => new Date(Date.now() + 30 * 86_400_000);

describe("eraseObject", () => {
  it("is off until it is switched on", async () => {
    const key = newKey();
    await store().put(key, enc("a"), { bucketClass: "CONFIDENTIAL" });
    await expect(store().eraseObject(key)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    expect(await all(bucket("CONFIDENTIAL"), key)).toHaveLength(1);
  });

  it("removes every version and marker, which delete leaves behind, and no other file", async () => {
    for (const cls of ["CONFIDENTIAL", "GENERAL"] as const) {
      const [s, key] = [alone(), newKey()];
      const neighbour = `${key}.pdf`;
      await s.put(neighbour, enc("other"), { bucketClass: cls });
      await s.put(key, enc("one"), { bucketClass: cls });
      await s.put(key, enc("two"), { bucketClass: cls });
      await s.delete(key);
      expect(await all(bucket(cls), key)).toHaveLength(3);
      expect(await s.eraseObject(key)).toMatchObject({ versions: 2, markers: 1, replica: null });
      expect(await all(bucket(cls), key)).toEqual([]);
      expect((await s.get(neighbour)).body).toEqual(enc("other"));
      // Again, as a job does after a failure.
      expect(await s.eraseObject(key)).toMatchObject({ versions: 0, markers: 0, replica: null });
    }
  });

  it("follows a list of more than one page, and stops at the next key", async () => {
    const [s, key] = [alone(), newKey()];
    for (let i = 0; i < 5; i++) await s.put(key, enc(`${i}`), { bucketClass: "GENERAL" });
    for (let i = 0; i < 5; i++) await s.put(`${key}.pdf`, enc(`${i}`), { bucketClass: "GENERAL" });
    await s.delete(key);
    pageSize = 2;
    pages = 0;
    try {
      expect(await s.eraseObject(key)).toMatchObject({ versions: 5, markers: 1 });
    } finally {
      pageSize = undefined;
    }
    expect(pages).toBeGreaterThan(3);
    expect(await all(bucket("GENERAL"), key)).toEqual([]);
    expect(await all(bucket("GENERAL"), `${key}.pdf`)).toHaveLength(5);
  });

  it("removes nothing while any version is locked: retention, either mode, or a legal hold", async () => {
    const s = alone();
    const kept = newKey();
    await s.putWithRetention(kept, enc("a"), inAMonth(), { bucketClass: "REGULATED" });
    await expect(s.eraseObject(kept)).rejects.toMatchObject(refused("retention"));

    const Bucket = bucket("CONFIDENTIAL");
    for (const [reason, lock] of [
      [
        "retention",
        (Key: string, VersionId: string) =>
          new PutObjectRetentionCommand({
            Bucket,
            Key,
            VersionId,
            Retention: { Mode: "GOVERNANCE", RetainUntilDate: inAMonth() },
          }),
      ],
      [
        "legal_hold",
        (Key: string, VersionId: string) =>
          new PutObjectLegalHoldCommand({ Bucket, Key, VersionId, LegalHold: { Status: "ON" } }),
      ],
    ] as const) {
      const key = newKey();
      await s.put(key, enc("old"), { bucketClass: "CONFIDENTIAL" });
      const old = (await all(Bucket, key))[0]!.VersionId!;
      await raw().send(lock(key, old) as PutObjectLegalHoldCommand);
      await raw().send(new PutObjectCommand({ Bucket, Key: key, Body: "new" }));
      await expect(s.eraseObject(key)).rejects.toMatchObject(refused(reason));
      expect(await all(Bucket, key)).toHaveLength(2);
    }
  });

  it("PR-LD-24 tells beforehand what it would remove, and leaves a file with newer content alone", async () => {
    const [s, key, kept] = [alone(), newKey(), newKey()];
    await s.put(key, enc("one"), { bucketClass: "GENERAL" });
    await s.put(key, enc("two"), { bucketClass: "GENERAL" });
    await s.delete(key);
    const found = expect.objectContaining({ versions: 2, markers: 1, replica: null, uploads: 0 });
    const { found: ids } = await s.previewErasure(key);
    expect(new Set(ids).size).toBe(2);
    expect(await s.previewErasure(key)).toEqual(found);
    expect(await all(bucket("GENERAL"), key)).toHaveLength(3);
    const before = { notAfter: new Date(Date.now() - 60_000) };
    await expect(s.previewErasure(key, before)).rejects.toMatchObject(refused("newer"));
    await expect(s.eraseObject(key, before)).rejects.toMatchObject(refused("newer"));
    expect(await all(bucket("GENERAL"), key)).toHaveLength(3);
    await s.putWithRetention(kept, enc("a"), inAMonth(), { bucketClass: "REGULATED" });
    await expect(s.previewErasure(kept)).rejects.toMatchObject(refused("retention"));
    await expect(store().previewErasure(key)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    const after = { notAfter: new Date(Date.now() + 60_000) };
    expect(await s.eraseObject(key, after)).toEqual(found);
    expect(await s.previewErasure(key)).toEqual({
      versions: 0,
      markers: 0,
      replica: null,
      uploads: 0,
      found: [],
    });
  });

  it("goes on once the retention is over", async () => {
    const key = newKey();
    await alone().putWithRetention(key, enc("a"), new Date(Date.now() + 1500), {
      bucketClass: "REGULATED",
    });
    await expect(alone().eraseObject(key)).rejects.toMatchObject(refused("retention"));
    await new Promise((r) => setTimeout(r, 2000));
    expect(await alone().eraseObject(key)).toMatchObject({ versions: 1 });
  });

  it("never erases from the audit bucket", async () => {
    const key = newKey();
    await alone().put(key, enc("a"), { bucketClass: "AUDIT" });
    await expect(alone().eraseObject(key)).rejects.toMatchObject(refused("audit"));
    expect(await all(bucket("AUDIT"), key)).toHaveLength(1);
  });

  it("erases the replica too, and nothing anywhere while the replica's copy is locked", async () => {
    const s = store({ erasure: { replica: replica() } });
    const [key, held] = [newKey(), newKey()];
    for (const k of [key, held]) {
      await s.put(k, enc("a"), { bucketClass: "CONFIDENTIAL" });
      await replica().put(k, enc("a"), { bucketClass: "CONFIDENTIAL" });
    }
    const [there] = await all(bucket("CONFIDENTIAL", "dr"), held, "ap-south-2");
    await raw("ap-south-2").send(
      new PutObjectLegalHoldCommand({
        Bucket: bucket("CONFIDENTIAL", "dr"),
        Key: held,
        VersionId: there!.VersionId!,
        LegalHold: { Status: "ON" },
      }),
    );
    expect(await s.eraseObject(key)).toMatchObject({
      versions: 1,
      markers: 0,
      replica: { versions: 1, markers: 0 },
    });
    expect(await all(bucket("CONFIDENTIAL", "dr"), key, "ap-south-2")).toEqual([]);
    await expect(s.eraseObject(held)).rejects.toMatchObject(refused("legal_hold"));
    expect(await all(bucket("CONFIDENTIAL"), held)).toHaveLength(1);
    // A file that is left in the replica only is found there.
    const orphan = newKey();
    await replica().put(orphan, enc("a"), { bucketClass: "REGULATED" });
    expect(await s.eraseObject(orphan)).toMatchObject({ versions: 0, replica: { versions: 1 } });
  });

  it("refuses a bucket that is copied to one it was not told of", async () => {
    const key = newKey();
    await raw().send(
      new PutBucketReplicationCommand({
        Bucket: bucket("REGULATED"),
        ReplicationConfiguration: {
          Role: "arn:aws:iam::123456789012:role/r",
          Rules: [
            {
              ID: "to-dr",
              Status: "Enabled",
              Priority: 1,
              Filter: { Prefix: "" },
              DeleteMarkerReplication: { Status: "Disabled" },
              Destination: { Bucket: `arn:aws:s3:::${bucket("REGULATED", "dr")}` },
            },
          ],
        },
      }),
    );
    await alone().put(key, enc("a"), { bucketClass: "REGULATED" });
    await expect(alone().eraseObject(key)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    expect(await all(bucket("REGULATED"), key)).not.toHaveLength(0);
    copying = true;
    try {
      await expect(
        store({ erasure: { replica: replica() } }).eraseObject(key),
      ).rejects.toMatchObject({ code: "IPB-PORT-002", meta: { reason: "copy_pending" } });
    } finally {
      copying = false;
    }
    expect(await store({ erasure: { replica: replica() } }).eraseObject(key)).toMatchObject({
      versions: 1,
    });
  });

  it("refuses a key of another tenant", async () => {
    const s = store({ erasure: { replica: "none" }, currentTenant: () => "tnt_other" });
    await expect(s.eraseObject(newKey())).rejects.toMatchObject({ code: "IPB-PORT-003" });
  });

  it("the fake answers alike", async () => {
    const key = newKey();
    const off = new MemoryStorage();
    await off.put(key, enc("a"), { bucketClass: "CONFIDENTIAL" });
    await expect(off.eraseObject(key)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    const s = new MemoryStorage(undefined, { erasure: true });
    await s.put(key, enc("a"), { bucketClass: "CONFIDENTIAL" });
    s.objects.get(key)!.legalHold = true;
    await expect(s.eraseObject(key)).rejects.toMatchObject(refused("legal_hold"));
    s.objects.get(key)!.legalHold = false;
    await s.delete(key);
    const { found } = await s.previewErasure(key);
    await expect(s.eraseObject(key, { only: [] })).rejects.toMatchObject(refused("newer"));
    expect(await s.eraseObject(key, { only: found })).toMatchObject({ versions: 1, markers: 1 });
    expect(await s.eraseObject(key, { only: found })).toMatchObject({ versions: 0, found: [] });
    const [audit, kept] = [newKey(), newKey()];
    await s.put(audit, enc("a"), { bucketClass: "AUDIT" });
    await expect(s.eraseObject(audit)).rejects.toMatchObject(refused("audit"));
    await s.putWithRetention(kept, enc("a"), inAMonth(), { bucketClass: "REGULATED" });
    await expect(s.eraseObject(kept)).rejects.toMatchObject(refused("retention"));
  });
});
