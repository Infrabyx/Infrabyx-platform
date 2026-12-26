// `eraseObject` when something moves, fails or is hidden (PR-EQ-060; R1-D-658): no copy survives
// unseen, and an answer never says that nothing was removed when something was.
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectVersionsCommand,
  PutBucketReplicationCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  PutObjectLegalHoldCommand,
  PutObjectRetentionCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import type { StoragePort } from "@infrabyx/contracts/ports";
import { ulid } from "@infrabyx/crypto";
import { MemoryStorage, startService, type StartedService } from "@infrabyx/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CircuitBreaker } from "../../core/breaker.js";
import { tripsBreaker } from "../../core/router.js";
import { S3Storage, type S3StorageOptions } from "../s3.js";

const RUN = ulid().slice(-10).toLowerCase();
const CREDS = { accessKeyId: "test", secretAccessKey: "test" };
let moto: StartedService;
let relay: Server;
let endpoint = "";
let origin = "";
/** Runs before a request is passed on; a number answers with that status instead. */
let hook: ((method: string, url: string) => Promise<number | void>) | undefined;
let status: string | undefined;
/** The bucket answers as one with "MFA delete", which moto does not know. */
let mfa = false;

beforeAll(async () => {
  moto = await startService("moto", { ports: [5000], readyLog: /Running on/ });
  origin = `http://${moto.host}:${moto.ports[5000]}`;
  relay = createServer((req, res) => {
    void (async () => {
      const refuse = await hook?.(req.method!, req.url!);
      if (refuse) {
        res.writeHead(refuse, { "content-type": "application/xml" });
        const code = refuse === 403 ? "AccessDenied" : "InternalError";
        return void res.end(
          req.method === "HEAD" ? "" : `<Error><Code>${code}</Code><Message>x</Message></Error>`,
        );
      }
      if (mfa && req.method === "GET" && /[?&]versioning\b/.test(req.url!)) {
        res.writeHead(200, { "content-type": "application/xml" });
        return void res.end(
          "<VersioningConfiguration><Status>Enabled</Status><MfaDelete>Enabled</MfaDelete></VersioningConfiguration>",
        );
      }
      const ask = req.method === "GET" && /[?&]retention\b/.test(req.url!);
      const out = request(
        new URL(ask ? req.url!.replace(/([?&])retention=?&?/, "$1") : req.url!, origin),
        { method: ask ? "HEAD" : req.method!, headers: req.headers },
        (r) => {
          if (!ask) {
            if (status && req.method === "HEAD") r.headers["x-amz-replication-status"] = status;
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
    })();
  });
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
  endpoint = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
});
afterEach(() => {
  hook = undefined;
  status = undefined;
  mfa = false;
});
afterAll(async () => {
  relay?.close();
  relay?.closeAllConnections();
  await moto?.stop();
});

const REGION = { own: "ap-south-1", dr: "ap-south-2" } as const;
type Where = keyof typeof REGION;
/** Straight to moto, past the relay. */
const raw = (w: Where = "own") =>
  new S3Client({ region: REGION[w], endpoint: origin, forcePathStyle: true, credentials: CREDS });
let n = 0;
async function pair(lock = true, versioning: "Enabled" | "Suspended" | null = "Enabled") {
  const id = `ipb-eg-${++n}-${RUN}`;
  const names = { own: `${id}-own`, dr: `${id}-dr` };
  for (const w of ["own", "dr"] as const) {
    await raw(w).send(
      new CreateBucketCommand({
        Bucket: names[w],
        ObjectLockEnabledForBucket: lock,
        CreateBucketConfiguration: { LocationConstraint: REGION[w] },
      }),
    );
    if (versioning)
      await raw(w).send(
        new PutBucketVersioningCommand({
          Bucket: names[w],
          VersioningConfiguration: { Status: versioning },
        }),
      );
  }
  const make = (w: Where, o: Partial<S3StorageOptions> = {}) =>
    new S3Storage({
      region: REGION[w],
      buckets: { CONFIDENTIAL: names[w] },
      kmsKeyIds: { CONFIDENTIAL: "alias/aws/s3" },
      endpoint,
      credentials: CREDS,
      forcePathStyle: true,
      ...o,
    });
  const count = async (w: Where, key: string) => {
    const r = await raw(w).send(new ListObjectVersionsCommand({ Bucket: names[w], Prefix: key }));
    return [...(r.Versions ?? []), ...(r.DeleteMarkers ?? [])].filter((v) => v.Key === key).length;
  };
  const put = (w: Where, Key: string, Body = "a") =>
    raw(w).send(new PutObjectCommand({ Bucket: names[w], Key, Body }));
  const copyRule = (Status: "Enabled" | "Disabled") =>
    raw().send(
      new PutBucketReplicationCommand({
        Bucket: names.own,
        ReplicationConfiguration: {
          Role: "arn:aws:iam::123456789012:role/r",
          Rules: [
            {
              ID: "to-dr",
              Status,
              Priority: 1,
              Filter: { Prefix: "" },
              DeleteMarkerReplication: { Status: "Disabled" },
              Destination: { Bucket: `arn:aws:s3:::${names.dr}` },
            },
          ],
        },
      }),
    );
  return {
    names,
    make,
    count,
    put,
    copyRule,
    alone: () => make("own", { erasure: { replica: "none" } }),
    both: () => make("own", { erasure: { replica: make("dr") } }),
  };
}
const newKey = () => `tenant/tnt_erase/files/${ulid()}`;
const outcome = (p: Promise<unknown>) =>
  p.then(
    (r) => ({ ok: r }),
    (e: { code: string; meta?: { reason?: string; partial?: boolean } }) => ({
      code: e.code,
      ...e.meta,
    }),
  );

describe("a copy that survives", () => {
  it("bucket copied, option says none, the original is already gone", async () => {
    const b = await pair();
    const key = newKey();
    await b.copyRule("Enabled");
    await b.put("dr", key);
    const r = await outcome(b.alone().eraseObject(key));
    expect(await b.count("dr", key)).toBe(1);
    expect(r).toMatchObject({ code: "IPB-PORT-001" });
  });
  it("the rule is switched off now, the version says that it was copied", async () => {
    const b = await pair();
    const key = newKey();
    await b.copyRule("Disabled");
    await b.put("own", key);
    await b.put("dr", key);
    status = "COMPLETED";
    const r = await outcome(b.alone().eraseObject(key));
    expect(await b.count("dr", key)).toBe(1);
    expect(r).not.toHaveProperty("ok");
  });
  it("the replica bucket itself is copied on, to a bucket nobody named", async () => {
    const b = await pair();
    const far = await pair();
    const key = newKey();
    await raw("dr").send(
      new PutBucketReplicationCommand({
        Bucket: b.names.dr,
        ReplicationConfiguration: {
          Role: "arn:aws:iam::123456789012:role/r",
          Rules: [
            {
              ID: "on",
              Status: "Enabled",
              Priority: 1,
              Filter: { Prefix: "" },
              DeleteMarkerReplication: { Status: "Disabled" },
              Destination: { Bucket: `arn:aws:s3:::${far.names.own}` },
            },
          ],
        },
      }),
    );
    await b.put("dr", key);
    await far.put("own", key);
    const r = await outcome(b.both().eraseObject(key));
    expect(await far.count("own", key)).toBe(1);
    expect(r).toMatchObject({ code: "IPB-PORT-001" });
  });
});

describe("STOR-003 means that nothing was removed", () => {
  it("a hold set on the original after the check", async () => {
    const b = await pair();
    const key = newKey();
    const v = (await b.put("own", key)).VersionId!;
    await b.put("dr", key);
    let done = false;
    hook = async (m) => {
      if (m !== "DELETE" || done) return;
      done = true;
      await raw().send(
        new PutObjectLegalHoldCommand({
          Bucket: b.names.own,
          Key: key,
          VersionId: v,
          LegalHold: { Status: "ON" },
        }),
      );
    };
    const r = await outcome(b.both().eraseObject(key));
    expect(await b.count("own", key)).toBe(1); // the store kept the held one
    expect(await b.count("dr", key)).toBe(0);
    expect(r).toEqual({ code: "IPB-STOR-003", reason: "refused_by_store", partial: true });
  });
  it("the role may delete in the recovery region only", async () => {
    const b = await pair();
    const key = newKey();
    await b.put("own", key);
    await b.put("dr", key);
    hook = async (m, u) => (m === "DELETE" && u.includes(b.names.own) ? 403 : undefined);
    const r = await outcome(b.both().eraseObject(key));
    expect(await b.count("dr", key)).toBe(0);
    expect(r).toEqual({ code: "IPB-STOR-003", reason: "refused_by_store", partial: true });
  });
});

describe("the replica is read before the copy is known to be done", () => {
  it("a held copy arrives between the listing and the HEAD; the original must stay", async () => {
    const b = await pair();
    const key = newKey();
    await b.copyRule("Enabled");
    await b.put("own", key);
    status = "COMPLETED";
    let done = false;
    hook = async (m) => {
      if (m !== "HEAD" || done) return;
      done = true;
      const v = (await b.put("dr", key)).VersionId!;
      await raw("dr").send(
        new PutObjectLegalHoldCommand({
          Bucket: b.names.dr,
          Key: key,
          VersionId: v,
          LegalHold: { Status: "ON" },
        }),
      );
    };
    const r = await outcome(b.both().eraseObject(key));
    hook = undefined;
    const again = await outcome(b.both().eraseObject(key));
    const got = JSON.stringify({
      r,
      again,
      own: await b.count("own", key),
      dr: await b.count("dr", key),
    });
    expect(got).toContain('"own":1');
  });
});

describe("null versions", () => {
  for (const v of ["Suspended", null] as const)
    it(`refuses a bucket whose ids do not hold still (${v ?? "unversioned"}), and removes nothing`, async () => {
      const b = await pair(false, v);
      const key = newKey();
      await b.put("own", key);
      expect(await outcome(b.alone().eraseObject(key))).toMatchObject({ code: "IPB-PORT-001" });
      expect(await b.count("own", key)).toBe(1);
    });
  it("a null version below real ones", async () => {
    const b = await pair(false, null);
    const key = newKey();
    await b.put("own", key, "null one");
    await raw().send(
      new PutBucketVersioningCommand({
        Bucket: b.names.own,
        VersioningConfiguration: { Status: "Enabled" },
      }),
    );
    await b.put("own", key, "real");
    await raw().send(new DeleteObjectCommand({ Bucket: b.names.own, Key: key }));
    expect(await outcome(b.alone().eraseObject(key))).toMatchObject({
      ok: { versions: 2, markers: 1 },
    });
    expect(await b.count("own", key)).toBe(0);
  });
});

describe("things that hold", () => {
  it("every read that is refused stops it before the first removal, and no error names the key", async () => {
    const b = await pair();
    for (const [m, q] of [
      ["GET", /[?&]versions\b/],
      ["GET", /[?&]object-lock\b/],
      ["GET", /[?&]legal-hold\b/],
      ["GET", /[?&]retention\b/],
      ["GET", /[?&]replication\b/],
    ] as const)
      for (const w of ["own", "dr"] as const) {
        const key = newKey();
        await b.put("own", key);
        await b.put("dr", key);
        let deletes = 0;
        hook = async (method, u) => {
          if (method === "DELETE") deletes++;
          return method === m && q.test(u) && u.includes(b.names[w]) ? 403 : undefined;
        };
        const e = await b
          .both()
          .eraseObject(key)
          .then(
            () => null,
            (x: unknown) => x as Error & { code: string },
          );
        expect((e as { meta?: object } | null)?.meta).toEqual({ reason: "refused_by_store" });
        expect([String(q), w, e?.code]).toEqual([String(q), w, "IPB-STOR-003"]);
        expect(deletes).toBe(0);
        expect(JSON.stringify(e) + e!.message + e!.stack + String(e!.cause)).not.toContain(key);
      }
  });
  it("a store that fails at any removal: refused, then finished by the next call", async () => {
    const b = await pair();
    for (let at = 1; at <= 5; at++) {
      const key = newKey();
      for (const w of ["own", "dr"] as const) for (const x of ["1", "2"]) await b.put(w, key, x);
      await raw().send(new DeleteObjectCommand({ Bucket: b.names.own, Key: key }));
      const seen = new Set<string>();
      hook = async (m, u) => {
        if (m !== "DELETE") return;
        seen.add(u);
        return seen.size >= at ? 500 : undefined;
      };
      expect(await outcome(b.both().eraseObject(key))).toMatchObject({ code: "IPB-PORT-002" });
      hook = undefined;
      expect(await outcome(b.both().eraseObject(key))).toHaveProperty("ok");
      expect(await b.count("own", key)).toBe(0);
      expect(await b.count("dr", key)).toBe(0);
    }
  }, 60_000);
  it("a version written during the erasure is reported", async () => {
    const b = await pair();
    const key = newKey();
    await b.put("own", key);
    let done = false;
    hook = async (m) => {
      if (m !== "DELETE" || done) return;
      done = true;
      await b.put("own", key, "new");
    };
    expect(await outcome(b.alone().eraseObject(key))).toEqual({
      code: "IPB-PORT-002",
      reason: "not_erased",
    });
    expect(await b.count("own", key)).toBe(1);
  });
  it("a removal that answers 200 and removes nothing is reported", async () => {
    const b = await pair();
    const key = newKey();
    await b.put("own", key);
    hook = async (m) => (m === "DELETE" ? 200 : undefined);
    expect(await outcome(b.alone().eraseObject(key))).toMatchObject({ code: "IPB-PORT-002" });
    expect(await b.count("own", key)).toBe(1);
  });
  it("COMPLIANCE and GOVERNANCE set after the check: the store refuses", async () => {
    for (const Mode of ["COMPLIANCE", "GOVERNANCE"] as const) {
      const b = await pair();
      const key = newKey();
      const v = (await b.put("own", key)).VersionId!;
      hook = async (m) => {
        if (m === "DELETE")
          await raw().send(
            new PutObjectRetentionCommand({
              Bucket: b.names.own,
              Key: key,
              VersionId: v,
              Retention: { Mode, RetainUntilDate: new Date(Date.now() + 86_400_000) },
            }),
          );
      };
      await outcome(b.alone().eraseObject(key));
      expect([Mode, await b.count("own", key)]).toEqual([Mode, 1]);
    }
  });
});

describe("the router", () => {
  it("five files that are still being copied do not close STORAGE for everybody", async () => {
    const b = await pair();
    await b.copyRule("Enabled");
    status = "PENDING";
    const breaker = new CircuitBreaker({});
    for (let i = 0; i < 5; i++) {
      const key = newKey();
      await b.put("own", key);
      const e = await b
        .both()
        .eraseObject(key)
        .catch((x: unknown) => x);
      expect(e).toMatchObject({ meta: { reason: "copy_pending" } });
      if (tripsBreaker(e)) breaker.onFailure();
      else breaker.onSuccess();
    }
    expect(breaker.state).toBe("closed");
  });
});

describe("the fake", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  it("an overwrite of a held file keeps the held version, as in S3", async () => {
    const b = await pair();
    const real = b.alone();
    const fake = new MemoryStorage(undefined, { erasure: true });
    const key = newKey();
    const run = async (s: StoragePort, hold: () => Promise<unknown>) => {
      await s.put(key, enc("one"), { bucketClass: "CONFIDENTIAL" });
      await hold();
      await s.put(key, enc("two"), { bucketClass: "CONFIDENTIAL" });
      return outcome(s.eraseObject!(key));
    };
    const r = await run(real, () =>
      raw().send(
        new PutObjectLegalHoldCommand({
          Bucket: b.names.own,
          Key: key,
          LegalHold: { Status: "ON" },
        }),
      ),
    );
    expect(r).toEqual({ code: "IPB-STOR-003", reason: "legal_hold" });
    expect(await run(fake, async () => void (fake.objects.get(key)!.legalHold = true))).toEqual(r);
  });
  it("the counts of a file written twice", async () => {
    const b = await pair();
    const key = newKey();
    const run = async (s: StoragePort) => {
      await s.put(key, enc("one"), { bucketClass: "CONFIDENTIAL" });
      await s.put(key, enc("two"), { bucketClass: "CONFIDENTIAL" });
      const { found, ...counts } = await s.eraseObject!(key);
      return { ...counts, found: found.length };
    };
    expect(await run(new MemoryStorage(undefined, { erasure: true }))).toEqual(
      await run(b.alone()),
    );
  });
});

describe("only what was looked at (PR-LD-24)", () => {
  it("content that was written since refuses all of it, and a copy that arrived since", async () => {
    const [b, key] = [await pair(), newKey()];
    await b.put("own", key);
    const { found: only } = await b.both().previewErasure(key);
    expect(only).toHaveLength(1);
    await b.put("own", key, "nobody saw this");
    expect(await outcome(b.both().eraseObject(key, { only }))).toMatchObject({ reason: "newer" });
    expect(await b.count("own", key)).toBe(2);
    const [k2, d] = [newKey(), await pair()];
    await d.put("own", k2);
    const seen = await d.both().previewErasure(k2);
    await d.put("dr", k2);
    expect(await outcome(d.both().eraseObject(k2, { only: seen.found }))).toMatchObject({
      reason: "newer",
    });
    expect([await d.count("own", k2), await d.count("dr", k2)]).toEqual([1, 1]);
  });

  it("a bucket that the settings do not name any more is no proof that the file is gone", async () => {
    const [b, other, key] = [await pair(), await pair(), newKey()];
    await b.put("own", key);
    const { found: only } = await b.alone().previewErasure(key);
    const moved = other.alone();
    expect(await outcome(moved.previewErasure(key, { only }))).toMatchObject({
      code: "IPB-PORT-001",
    });
    expect(await outcome(moved.eraseObject(key, { only }))).toMatchObject({ code: "IPB-PORT-001" });
    expect(await b.count("own", key)).toBe(1);
  });

  it("an upload in parts that nobody ended goes too, and no other", async () => {
    const [b, key] = [await pair(), newKey()];
    const begin = async (Key: string) => {
      const at = { Bucket: b.names.own, Key };
      const { UploadId } = await raw().send(new CreateMultipartUploadCommand(at));
      const p = await raw().send(
        new UploadPartCommand({ ...at, UploadId, PartNumber: 1, Body: "a customer's bytes" }),
      );
      return () =>
        raw().send(
          new CompleteMultipartUploadCommand({
            ...at,
            UploadId,
            MultipartUpload: { Parts: [{ PartNumber: 1, ETag: p.ETag }] },
          }),
        );
    };
    await b.put("own", key);
    const end = await begin(key);
    await begin(`${key}.pdf`);
    expect(await b.alone().previewErasure(key)).toMatchObject({ versions: 1, uploads: 1 });
    expect(await b.alone().eraseObject(key)).toMatchObject({ versions: 1, uploads: 1 });
    const open = await raw().send(new ListMultipartUploadsCommand({ Bucket: b.names.own }));
    expect((open.Uploads ?? []).map((u) => u.Key)).toEqual([`${key}.pdf`]);
    await expect(end()).rejects.toThrow();
    expect(await b.count("own", key)).toBe(0);
  });

  it("an upload that went before the store refused is said", async () => {
    const b = await pair();
    const key = newKey();
    await b.put("own", key);
    await raw().send(new CreateMultipartUploadCommand({ Bucket: b.names.own, Key: key }));
    hook = async (m, u) => (m === "DELETE" && u.includes("versionId") ? 403 : undefined);
    const r = await outcome(b.alone().eraseObject(key));
    expect(await b.count("own", key)).toBe(1);
    expect(r).toEqual({ code: "IPB-STOR-003", reason: "refused_by_store", partial: true });
  });
  it("an id of a version may hold a slash", async () => {
    const b = await pair();
    const only = [`${b.names.own}/3/L4kqtJlcpXroDTDmJ`];
    await expect(b.alone().previewErasure!(newKey(), { only })).resolves.toMatchObject({
      versions: 0,
    });
  });
  it("MFA delete is said beforehand", async () => {
    const [b, key] = [await pair(), newKey()];
    await b.put("own", key);
    mfa = true;
    expect(await outcome(b.alone().previewErasure(key))).toMatchObject({ code: "IPB-PORT-001" });
    expect(await b.count("own", key)).toBe(1);
  });

  it("content of the same second as the limit is not taken for older", async () => {
    const [b, key] = [await pair(), newKey()];
    await b.put("own", key);
    const at = new Date();
    expect(await outcome(b.alone().eraseObject(key, { notAfter: at }))).toMatchObject({
      reason: "newer",
    });
    expect(await b.count("own", key)).toBe(1);
  });
});

describe("the files of a whole workspace (PR-LD-20)", () => {
  const all = async (s: S3Storage, tenant: string, limit?: number) => {
    const keys: string[] = [];
    let pages = 0;
    for (let cursor: string | undefined, more = true; more; more = cursor !== undefined) {
      const p = await s.erasableKeys(tenant, {
        ...(limit ? { limit } : {}),
        ...(cursor ? { cursor } : {}),
      });
      if (limit) expect(p.keys.length).toBeLessThanOrEqual(limit);
      keys.push(...p.keys);
      cursor = p.cursor;
      pages++;
    }
    return { keys: [...new Set(keys)].sort(), pages };
  };

  it("finds what only a version, a marker, an open upload or the replica holds", async () => {
    const { make, names, put } = await pair();
    const tenant = `tnt_${ulid()}`;
    const key = () => `tenant/${tenant}/docs/${ulid()}`;
    const [twice, marker, upload, copy] = [key(), key(), key(), key()];
    await put("own", twice);
    await put("own", twice, "b");
    await raw().send(new DeleteObjectCommand({ Bucket: names.own, Key: twice }));
    const { VersionId } = await put("own", marker);
    await raw().send(new DeleteObjectCommand({ Bucket: names.own, Key: marker }));
    await raw().send(new DeleteObjectCommand({ Bucket: names.own, Key: marker, VersionId }));
    await raw().send(new CreateMultipartUploadCommand({ Bucket: names.own, Key: upload }));
    await put("dr", copy);
    // The id of the other workspace begins with this one.
    await put("own", `tenant/${tenant}x/docs/${ulid()}`);
    const s = make("own", { erasure: { replica: make("dr", { erasure: { replica: "none" } }) } });
    const want = [twice, marker, upload, copy].sort();
    expect((await all(s, tenant)).keys).toEqual(want);
    expect((await all(s, tenant, 1)).keys).toEqual(want);
    for (const k of want) await s.eraseObject(k);
    expect((await all(s, tenant)).keys).toEqual([]);
    expect((await s.erasableKeys(`${tenant}x`)).keys).toHaveLength(1);
  });

  // The emulator leaves out one file after a page that is gone, which S3 does not: the handler goes
  // through all of it until a pass finds nothing.
  it("goes on after a page whose files are gone", async () => {
    const { make, put } = await pair();
    const tenant = `tnt_${ulid()}`;
    const keys = Array.from({ length: 7 }, () => `tenant/${tenant}/docs/${ulid()}`).sort();
    for (const k of keys) await put("own", k);
    const s = make("own", { erasure: { replica: "none" } });
    const seen: string[] = [];
    while (seen.length < keys.length)
      for (let cursor: string | undefined, more = true; more; more = cursor !== undefined) {
        const p = await s.erasableKeys(tenant, { limit: 3, ...(cursor ? { cursor } : {}) });
        for (const k of p.keys) {
          seen.push(k);
          await s.eraseObject(k);
        }
        cursor = p.cursor;
      }
    expect(seen.sort()).toEqual(keys);
    expect((await all(s, tenant)).keys).toEqual([]);
  });

  it("refuses when it is off, for somebody else's workspace, and where files cannot be erased", async () => {
    const { make } = await pair();
    const tenant = `tnt_${ulid()}`;
    await expect(make("own").erasableKeys(tenant)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    const other = make("own", { erasure: { replica: "none" }, currentTenant: () => "tnt_other" });
    await expect(other.erasableKeys(tenant)).rejects.toMatchObject({ code: "IPB-PORT-003" });
    const plain = await pair(false, null);
    await expect(
      plain.make("own", { erasure: { replica: "none" } }).erasableKeys(tenant),
    ).rejects.toMatchObject({ code: "IPB-PORT-001" });
    mfa = true;
    await expect(
      make("own", { erasure: { replica: "none" } }).erasableKeys(tenant),
    ).rejects.toMatchObject({ code: "IPB-PORT-001" });
  });
});
