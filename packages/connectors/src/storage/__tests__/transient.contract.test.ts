// The class `TRANSIENT` (Udofin PR-UDF-169; R1-D-717): the same cases against moto's S3 and against the
// fake, so that a product's tests meet what the bucket does.
import { CreateKeyCommand, KMSClient } from "@aws-sdk/client-kms";
import {
  CreateBucketCommand,
  HeadObjectCommand,
  PutBucketVersioningCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { transientDay, type BucketClass, type TransientOptions } from "@infrabyx/contracts/ports";
import { ulid } from "@infrabyx/crypto";
import { MemoryStorage, startService, type StartedService } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MinioStorage, S3Storage, type S3StorageOptions } from "../s3.js";

const RUN = ulid().slice(-10).toLowerCase();
const CREDS = { accessKeyId: "test", secretAccessKey: "test" };
const REGION = "ap-south-1";
const CLASSES = ["AUDIT", "REGULATED", "GENERAL", "TRANSIENT"] as const;
const bucket = (c: BucketClass) => `ipb-tr-${c.toLowerCase()}-${RUN}`;
const T = "tnt_a";
const REF = "lender:a";
const enc = (s: string) => new TextEncoder().encode(s);
const newKey = (t = T) => `tenant/${t}/transient/${ulid()}`;

let moto: StartedService;
let endpoint = "";
let classKey = "";
let lenderKey = "";
let now = new Date();
const later = (days: number) => (now = new Date(Date.now() + days * 86_400_000));
const held = new Set<string>();
let asked: string[] = [];
const transient: TransientOptions = {
  decision: "R1-D-900",
  held: async (key) => {
    asked.push(key);
    return held.has(key);
  },
};
const raw = () =>
  new S3Client({ region: REGION, endpoint, forcePathStyle: true, credentials: CREDS });

beforeAll(async () => {
  moto = await startService("moto", { ports: [5000], readyLog: /Running on/ });
  endpoint = `http://${moto.host}:${moto.ports[5000]}`;
  const kms = new KMSClient({ region: REGION, endpoint, credentials: CREDS });
  const make = async (d: string) =>
    (await kms.send(new CreateKeyCommand({ Description: d }))).KeyMetadata!.KeyId!;
  [classKey, lenderKey] = [await make("class"), await make("lender")];
  for (const c of CLASSES) {
    await raw().send(
      new CreateBucketCommand({
        Bucket: bucket(c),
        ObjectLockEnabledForBucket: c === "AUDIT" || c === "REGULATED",
        CreateBucketConfiguration: { LocationConstraint: REGION },
      }),
    );
    await raw().send(
      new PutBucketVersioningCommand({
        Bucket: bucket(c),
        VersioningConfiguration: { Status: "Enabled" },
      }),
    );
  }
});
afterAll(async () => moto?.stop());

const options = (over: Partial<S3StorageOptions> = {}): S3StorageOptions => ({
  region: REGION,
  buckets: Object.fromEntries(CLASSES.map((c) => [c, bucket(c)])),
  kmsKeyIds: Object.fromEntries(CLASSES.map((c) => [c, classKey])),
  tenantNamedKmsKeyIds: (t, w) => (t === T && !w.compartment ? { [REF]: lenderKey } : undefined),
  endpoint,
  credentials: CREDS,
  forcePathStyle: true,
  erasure: { replica: "none" },
  transient,
  now: () => now,
  ...over,
});
const fake = (on = true) =>
  new MemoryStorage(() => now, {
    erasure: true,
    keyRefs: (t) => (t === T ? [REF] : undefined),
    ...(on ? { transient } : {}),
  });

const stores = [
  ["s3", () => new S3Storage(options()), () => new S3Storage(omit(options(), "transient"))],
  ["fake", () => fake(), () => fake(false)],
] as const;
function omit<T extends object, K extends keyof T>(o: T, k: K): Omit<T, K> {
  const { [k]: _gone, ...rest } = o;
  return rest;
}

describe.each(stores)("TRANSIENT on %s", (_name, on, off) => {
  const meta = (days = 7) => ({
    bucketClass: "TRANSIENT" as const,
    keyRef: REF,
    contentType: "application/pdf",
    transient: { purpose: "scan", lastDay: transientDay(now, days) },
  });

  it("is off until it is given a decision", async () => {
    later(0);
    await expect(off().put(newKey(), enc("x"), meta())).rejects.toMatchObject({
      code: "IPB-PORT-001",
    });
    expect(off().descriptor.capabilities?.["keepTransient"]).toBe("unsupported");
    expect(on().descriptor.capabilities?.["keepTransient"]).toBeUndefined();
  });

  it("takes a file with its purpose, its last day and the tenant's named key, and gives them back", async () => {
    later(0);
    const p = on();
    const k = newKey();
    await p.put(k, enc("x"), {
      ...meta(),
      tags: { note: "n", "ipb-last-day": "2999-01-01", "ipb-purpose": "other" },
    });
    const o = await p.get(k);
    expect(new TextDecoder().decode(o.body)).toBe("x");
    expect(o.meta).toMatchObject({ bucketClass: "TRANSIENT", keyRef: REF });
    expect(o.meta.transient).toEqual(meta().transient);
    expect(o.retainUntil).toBeUndefined();
  });

  it.each([
    ["no last day", { transient: undefined }, "life_missing"],
    ["31 days", { transient: { purpose: "scan", lastDay: "31" } }, "life_days"],
    ["no key of the tenant's own", { keyRef: undefined }, "key_missing"],
    ["a last day in another class", { bucketClass: "REGULATED" }, "life_class"],
  ])("refuses a file with %s", async (_n, over, reason) => {
    later(0);
    const m = { ...meta(), ...over } as never as ReturnType<typeof meta>;
    if (m.transient?.lastDay === "31") m.transient.lastDay = transientDay(now, 31);
    const k = newKey();
    await expect(on().put(k, enc("x"), m)).rejects.toMatchObject({
      code: "IPB-PORT-003",
      meta: { reason },
    });
    await expect(on().get(k)).rejects.toMatchObject({ code: "IPB-STOR-001" });
  });

  it("takes no lock and no upload by a link", async () => {
    later(0);
    await expect(
      on().putWithRetention(newKey(), enc("x"), new Date(+now + 86_400_000), meta()),
    ).rejects.toMatchObject({ code: "IPB-PORT-003", meta: { reason: "life_lock" } });
    await expect(
      on().presign(newKey(), "put", 60, {
        bucketClass: "TRANSIENT",
        keyRef: REF,
        contentType: "application/pdf",
      }),
    ).rejects.toMatchObject({ code: "IPB-PORT-003" });
  });

  it("is read on its last day, and by nobody from the next day on", async () => {
    later(0);
    const p = on();
    const k = newKey();
    await p.put(k, enc("x"), meta(1));
    later(1);
    expect((await p.get(k)).key).toBe(k);
    expect(await p.presign(k, "get", 60)).toContain("response-cache-control");
    later(2);
    await expect(p.get(k)).rejects.toMatchObject({ code: "IPB-STOR-001" });
    for (const o of [undefined, { bucketClass: "TRANSIENT" as const }])
      await expect(p.presign(k, "get", 60, o)).rejects.toMatchObject({ code: "IPB-STOR-001" });
  });

  it("goes with every version, once it was asked for a legal hold", async () => {
    later(0);
    const p = on();
    const k = newKey();
    await p.put(k, enc("one"), meta());
    asked = [];
    expect((await p.eraseObject(k)).versions).toBe(1);
    expect(asked).toEqual([k]);
    await expect(p.get(k)).rejects.toMatchObject({ code: "IPB-STOR-001" });
    expect((await p.eraseObject(k)).versions).toBe(0);
  });

  it("is written once: the bucket would end an older version, and asks nobody", async () => {
    later(0);
    const p = on();
    const k = newKey();
    await p.put(k, enc("one"), meta(1));
    await expect(p.put(k, enc("two"), meta(30))).rejects.toMatchObject({
      code: "IPB-STOR-003",
      meta: { reason: "life_once" },
    });
    const o = await p.get(k);
    expect(new TextDecoder().decode(o.body)).toBe("one");
    expect(o.meta.transient).toEqual(meta(1).transient);
  });

  it("a link ends with the last day", async () => {
    later(0);
    const p = on();
    const k = newKey();
    await p.put(k, enc("x"), meta(1));
    now = new Date(`${meta(1).transient.lastDay}T23:59:15Z`);
    const seconds = async () =>
      Number(/(?:X-Amz-Expires|exp)=(\d+)/.exec(await p.presign(k, "get", 300))![1]) -
      (_name === "fake" ? Math.floor(+now / 1000) : 0);
    expect(await seconds()).toBe(45);
    now = new Date(+now + 44_500);
    await expect(p.presign(k, "get", 300)).rejects.toMatchObject({ code: "IPB-STOR-001" });
  });

  it("stays while it is held, and while nobody can say", async () => {
    later(0);
    const p = on();
    const k = newKey();
    await p.put(k, enc("x"), meta());
    held.add(k);
    const stays = { code: "IPB-STOR-003", meta: { reason: "legal_hold" } };
    await expect(p.eraseObject(k)).rejects.toMatchObject(stays);
    await expect(p.previewErasure(k)).rejects.toMatchObject(stays);
    await expect(p.delete(k)).rejects.toMatchObject(stays);
    held.delete(k);
    const ask = transient.held;
    transient.held = async () => {
      throw new Error("the register is down");
    };
    await expect(p.eraseObject(k)).rejects.toThrow();
    await expect(p.delete(k)).rejects.toThrow();
    transient.held = async () => undefined as never;
    await expect(p.eraseObject(k)).rejects.toMatchObject(stays);
    transient.held = ask;
    expect((await p.get(k)).key).toBe(k);
  });

  it("is copied into REGULATED under its key and a lock, also after its last day", async () => {
    later(0);
    const p = on();
    const k = newKey();
    const to = `tenant/${T}/transient_held/${ulid()}`;
    await p.put(k, enc("held"), meta(1));
    later(3);
    const until = new Date(+now + 365 * 86_400_000);
    const first = await p.keepTransient(k, to, until);
    // Again after a failure: the same copy.
    expect(await p.keepTransient(k, to, until)).toEqual(first);
    const copy = await p.get(to);
    expect(new TextDecoder().decode(copy.body)).toBe("held");
    expect(copy.meta).toMatchObject({
      bucketClass: "REGULATED",
      keyRef: REF,
      sha256: first.sha256,
    });
    expect(copy.meta.transient).toBeUndefined();
    await p.assertImmutable(to);
    expect((await p.retentionOf(to)).mode).toBe("COMPLIANCE");
    expect((await p.eraseObject(k)).versions).toBe(1);
  });

  it("never copies over another file, into another tenant, or a file of another class", async () => {
    later(0);
    const p = on();
    const [k, other] = [newKey(), `tenant/${T}/transient_held/${ulid()}`];
    const until = new Date(+now + 86_400_000);
    await p.put(k, enc("mine"), meta());
    await p.putWithRetention(other, enc("not mine"), until, {
      bucketClass: "REGULATED",
      keyRef: REF,
    });
    await expect(p.keepTransient(k, other, until)).rejects.toMatchObject({ code: "IPB-STOR-005" });
    await expect(p.keepTransient(k, newKey("tnt_b"), until)).rejects.toMatchObject({
      code: "IPB-PORT-003",
    });
    await expect(p.keepTransient(other, newKey(), until)).rejects.toMatchObject({
      code: "IPB-STOR-001",
    });
  });

  it("is left out when a store is copied", async () => {
    later(0);
    const p = on();
    const k = `tenant/tnt_copy/x/${ulid()}`;
    const target = fake();
    await p.put(k, enc("g"), { bucketClass: "GENERAL" });
    const t = newKey();
    await p.put(t, enc("t"), meta());
    await p.replicateTo(target, "tenant/tnt_copy/");
    await p.replicateTo(target, t);
    expect([...target.objects.keys()]).toEqual([k]);
  });
});

describe("TRANSIENT on S3 itself", () => {
  it("is under the tenant's key, or the key of a tenant with a CMK", async () => {
    later(0);
    const life = { purpose: "scan", lastDay: transientDay(now, 7) };
    const k = newKey();
    await new S3Storage(options()).put(k, enc("x"), {
      bucketClass: "TRANSIENT",
      keyRef: REF,
      transient: life,
    });
    const head = await raw().send(new HeadObjectCommand({ Bucket: bucket("TRANSIENT"), Key: k }));
    expect(head.SSEKMSKeyId).toContain(lenderKey);
    expect(head.ObjectLockMode).toBeUndefined();
    const own = newKey();
    await new S3Storage(
      options({ tenantKmsKeyId: () => lenderKey, tenantNamedKmsKeyIds: () => undefined }),
    ).put(own, enc("x"), { bucketClass: "TRANSIENT", transient: life });
    expect(
      (await raw().send(new HeadObjectCommand({ Bucket: bucket("TRANSIENT"), Key: own })))
        .SSEKMSKeyId,
    ).toContain(lenderKey);
  });

  it("takes no file that could not be copied to REGULATED under its key", async () => {
    later(0);
    const life = { purpose: "scan", lastDay: transientDay(now, 7) };
    const put = (o: Partial<S3StorageOptions>, keyRef?: string) => {
      const k = newKey();
      return new S3Storage(options(o)).put(k, enc("x"), {
        bucketClass: "TRANSIENT",
        ...(keyRef ? { keyRef } : {}),
        transient: life,
      });
    };
    const { REGULATED: _none, ...buckets } = options().buckets;
    await expect(put({ buckets }, REF)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    await expect(
      put(
        {
          tenantNamedKmsKeyIds: (_t, w) =>
            w.bucketClass === "TRANSIENT" && !w.compartment ? { [REF]: lenderKey } : undefined,
        },
        REF,
      ),
    ).rejects.toMatchObject({ meta: { reason: "key_ref_unknown" } });
  });

  it("answers for its named key as before while the class is off", async () => {
    const p = new S3Storage(omit(options(), "transient"));
    const all = await p.keyRefStatuses(T, REF, { bucketClasses: ["REGULATED", "TRANSIENT"] });
    expect(all).toEqual({
      REGULATED: { status: "resolves" },
      TRANSIENT: { status: "refused", reason: "key_ref_class" },
    });
    expect(await fake(false).keyRefStatuses(T, REF, { bucketClasses: ["TRANSIENT"] })).toEqual({
      TRANSIENT: { status: "refused", reason: "key_ref_class" },
    });
  });

  it("a bucket that is named and not there stops nothing while the class is off", async () => {
    const buckets = { ...options().buckets, TRANSIENT: `nobody-made-${RUN}` };
    const p = new S3Storage({ ...omit(options(), "transient"), buckets });
    expect((await p.health()).status).toBe("up");
    const k = `tenant/${T}/x/${ulid()}`;
    await expect(p.get(k)).rejects.toMatchObject({ code: "IPB-STOR-001" });
    await p.put(k, enc("x"), { bucketClass: "GENERAL" });
    expect((await p.get(k)).key).toBe(k);
  });

  it("is refused on MinIO, which has no key for each tenant", async () => {
    later(0);
    const p = new MinioStorage({ ...options(), endpoint });
    for (const keyRef of [REF, undefined])
      await expect(
        p.put(newKey(), enc("x"), {
          bucketClass: "TRANSIENT",
          ...(keyRef ? { keyRef } : {}),
          transient: { purpose: "scan", lastDay: transientDay(now, 7) },
        }),
      ).rejects.toMatchObject({ code: keyRef ? "IPB-PORT-001" : "IPB-PORT-003" });
  });
});
