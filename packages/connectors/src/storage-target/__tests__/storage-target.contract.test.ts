// STORAGE_TARGET contract legs (Finbyx PR-FBX-904, R1-D-442, ADR-0020). Hermetic: `target-sftp`
// against the pinned OpenSSH SFTP container (`TEST_IMAGES.sftp`), `target-s3` against moto 5.2.4 (a
// bucket with Object Lock in ap-south-1, one without, and one in another region), and the fake (the
// CI-green alternative). Then what only the adapters promise: the SFTP target's residency comes from
// its own allow-list (`declared`) and fails without an `IN` entry; S3 asks the provider and fails for
// a bucket outside India; a bucket without Object Lock refuses a retention date; the S3 canary is
// removed and the SFTP canary stays; S3 refuses a body whose checksum differs, at the server.
import {
  CreateBucketCommand,
  GetObjectCommand,
  ListMultipartUploadsCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readStorageTarget } from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import {
  FakeStorageTarget,
  MemorySecrets,
  defineContractSuite,
  expectStorageTargetRefusal,
  startService,
  startSftpServer,
  storageTargetBytes,
  storageTargetContractCases,
  storageTargetFakeFixtures,
  storageTargetName,
  type SftpTestServer,
  type StartedService,
  type StorageTargetFixtures,
} from "@infrabyx/testing";
import { SftpFileTransfer } from "../../file-transfer/sftp.js";
import { S3StorageTarget, type S3StorageTargetOptions } from "../s3.js";
import { SftpStorageTarget, type SftpStorageTargetOptions } from "../sftp.js";

const HOST = "archive.contract.example.in";
const KEY_PATH = "secrets/test/storage_target/sftp/contract";
const REGION = "ap-south-1";
const CREDS = { accessKeyId: "test", secretAccessKey: "test" };
const RUN = ulid().slice(-10).toLowerCase();
const LOCKED = `ipb-target-lock-${RUN}`;
const PLAIN = `ipb-target-plain-${RUN}`;
const ABROAD = `ipb-target-eu-${RUN}`;

let server: SftpTestServer;
let moto: StartedService;
let endpoint = "";
const secrets = new MemorySecrets();
const raw = (region: string = REGION) =>
  new S3Client({ region, endpoint, forcePathStyle: true, credentials: CREDS });

beforeAll(async () => {
  server = await startSftpServer();
  await secrets.put(KEY_PATH, server.clientPrivateKey);
  moto = await startService("moto", { ports: [5000], readyLog: /Running on/ });
  endpoint = `http://${moto.host}:${moto.ports[5000]}`;
  for (const [Bucket, lock, region] of [
    [LOCKED, true, REGION],
    [PLAIN, false, REGION],
    [ABROAD, true, "eu-west-1"],
  ] as const) {
    // A bucket is created through a client of its own region: S3 (and moto) refuse a location
    // constraint that differs from the endpoint's region.
    const s3 = raw(region);
    await s3.send(
      new CreateBucketCommand({
        Bucket,
        ...(lock ? { ObjectLockEnabledForBucket: true } : {}),
        CreateBucketConfiguration: { LocationConstraint: region },
      }),
    );
    if (lock)
      await s3.send(
        new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: "Enabled" } }),
      );
  }
}, 300_000);
afterAll(async () => {
  await server?.stop();
  await moto?.stop();
});

const allow = (residency = "IN") => [{ host: HOST, residency, attestation: "contract-test" }];
function sftpTarget(over: Partial<SftpStorageTargetOptions> = {}): SftpStorageTarget {
  return new SftpStorageTarget({
    enabled: () => true,
    allowHosts: () => allow(),
    target: () => ({
      host: HOST,
      port: server.port,
      username: server.username,
      hostKeySha256: [server.hostKeyFingerprint],
      clientKeySecret: KEY_PATH,
    }),
    root: server.writableDir,
    secrets,
    testOnlyResolve: async () => [{ address: server.address, family: 4 }],
    testOnlyAllowLoopback: true,
    ...over,
  });
}
const sftpReader = () =>
  new SftpFileTransfer({
    enabled: () => true,
    allowHosts: () => allow(),
    target: () => ({
      host: HOST,
      port: server.port,
      username: server.username,
      hostKeySha256: [server.hostKeyFingerprint],
      clientKeySecret: KEY_PATH,
    }),
    secrets,
    testOnlyResolve: async () => [{ address: server.address, family: 4 }],
    testOnlyAllowLoopback: true,
  });

const sftpFixtures: StorageTargetFixtures<SftpStorageTarget> = {
  writableDir: () => ".",
  outsideIndia: () => sftpTarget({ allowHosts: () => allow("SG") }),
  read: async (_p, path) => {
    try {
      return (await sftpReader().get(`${server.writableDir}/${path}`)).bytes;
    } catch {
      return null;
    }
  },
};

function s3Target(bucket: string, over: Partial<S3StorageTargetOptions> = {}): S3StorageTarget {
  return new S3StorageTarget({
    enabled: () => true,
    bucket,
    region: REGION,
    prefix: "archives",
    credentials: CREDS,
    endpoint,
    forcePathStyle: true,
    ...over,
  });
}
const s3Fixtures = (bucket: string): StorageTargetFixtures<S3StorageTarget> => ({
  writableDir: () => "daily",
  outsideIndia: () => s3Target(ABROAD),
  read: async (_p, path) => {
    try {
      const r = await raw().send(new GetObjectCommand({ Bucket: bucket, Key: `archives/${path}` }));
      return new Uint8Array(await r.Body!.transformToByteArray());
    } catch {
      return null;
    }
  },
});

defineContractSuite(
  "STORAGE_TARGET",
  () => sftpTarget(),
  storageTargetContractCases(sftpFixtures),
  {
    leg: "hermetic",
  },
);
defineContractSuite(
  "STORAGE_TARGET",
  () => s3Target(LOCKED),
  storageTargetContractCases(s3Fixtures(LOCKED)),
  { leg: "hermetic" },
);
defineContractSuite(
  "STORAGE_TARGET",
  () => s3Target(PLAIN),
  storageTargetContractCases(s3Fixtures(PLAIN)),
  { leg: "hermetic" },
);
defineContractSuite(
  "STORAGE_TARGET",
  () => new FakeStorageTarget(),
  storageTargetContractCases(storageTargetFakeFixtures),
);

describe("@IPB-01-15 STORAGE_TARGET hermetic leg (target-sftp, OpenSSH; target-s3, moto)", () => {
  it("target-sftp: residency is declared, and fails without an IN entry or a reachable server", async () => {
    expect(await sftpTarget().verifyResidency()).toEqual({
      ok: true,
      region: "IN",
      basis: "declared",
    });
    expect(await sftpTarget({ allowHosts: () => [] }).verifyResidency()).toMatchObject({
      ok: false,
      reason: "not_in",
    });
    const closed = sftpTarget({
      target: () => ({
        host: HOST,
        port: 1,
        username: server.username,
        hostKeySha256: [server.hostKeyFingerprint],
        clientKeySecret: KEY_PATH,
      }),
    });
    expect(await closed.verifyResidency()).toMatchObject({ ok: false, reason: "unverifiable" });
  });

  it("target-sftp: never replaces a file, even when write-once is not asked; the canary stays", async () => {
    const t = sftpTarget();
    const name = storageTargetName();
    const a = storageTargetBytes(100);
    await t.put(name, a, sha256Hex(a), { writeOnce: false, dataClass: "CONFIDENTIAL" });
    const b = storageTargetBytes(101);
    await expectStorageTargetRefusal(
      () => t.put(name, b, sha256Hex(b), { writeOnce: false, dataClass: "CONFIDENTIAL" }),
      "IPB-STOR-003",
      "exists",
    );
    const c = await t.testWrite();
    expect(c.removed).toBe(false);
    expect((await t.head(c.path))?.sha256).toBe(c.sha256);
  });

  it("target-s3: residency is the provider's answer; a bucket outside India fails it", async () => {
    expect(await s3Target(LOCKED).verifyResidency()).toEqual({
      ok: true,
      region: REGION,
      basis: "provider",
    });
    expect(await s3Target(ABROAD).verifyResidency()).toMatchObject({
      ok: false,
      region: "eu-west-1",
      reason: "not_in",
    });
    expect(await s3Target(`ipb-target-none-${RUN}`).verifyResidency()).toMatchObject({
      ok: false,
      reason: "unverifiable",
    });
  });

  it("target-s3: a locked bucket is LOCK, a plain one EXCLUSIVE_CREATE; the canary is removed", async () => {
    expect((await s3Target(LOCKED).describe()).writeOnce).toBe("LOCK");
    expect(await s3Target(PLAIN).describe()).toMatchObject({
      writeOnce: "EXCLUSIVE_CREATE",
      retention: false,
    });
    const c = await s3Target(PLAIN).testWrite();
    expect(c.removed).toBe(true);
    expect(await s3Target(PLAIN).head(c.path)).toBeNull();
  });

  it("target-s3: a locked object is never replaced, even by a put that is not write-once", async () => {
    const t = s3Target(LOCKED);
    const path = `daily/${storageTargetName()}`;
    const a = storageTargetBytes(300);
    await t.put(path, a, sha256Hex(a), {
      writeOnce: true,
      retainUntil: new Date(Date.now() + 86_400_000),
      dataClass: "REGULATED",
    });
    const b = storageTargetBytes(301);
    await expectStorageTargetRefusal(
      () => t.put(path, b, sha256Hex(b), { writeOnce: false, dataClass: "REGULATED" }),
      "IPB-STOR-003",
      "exists",
    );
    expect((await t.head(path))?.sha256).toBe(sha256Hex(a));
  });

  it("target-s3: a file from parts is locked until its date, and what fails leaves no parts behind", async () => {
    const t = s3Target(LOCKED);
    const b = storageTargetBytes(1_000);
    const whole = { size: 1_000, sha256: sha256Hex(b) };
    const path = `daily/${storageTargetName()}`;
    const o = {
      writeOnce: false,
      retainUntil: new Date(Date.now() + 86_400_000),
      dataClass: "REGULATED" as const,
    };
    expect((await t.putParts(path, [b], whole, o)).retainUntil).toBeDefined();
    await expectStorageTargetRefusal(
      () => t.putParts(path, [b], whole, o),
      "IPB-STOR-003",
      "exists",
    );
    const failing = async function* () {
      yield b;
      throw new Error("the source broke");
    };
    await expectStorageTargetRefusal(
      () => t.putParts(`daily/${storageTargetName()}`, failing(), whole, o),
      "IPB-PORT-002",
      "unavailable",
    );
    const ac = new AbortController();
    const aborting = async function* () {
      yield b.subarray(0, 500);
      ac.abort();
      yield b.subarray(500);
    };
    await expectStorageTargetRefusal(
      () =>
        t.putParts(`daily/${storageTargetName()}`, aborting(), whole, { ...o, signal: ac.signal }),
      "IPB-PORT-002",
      "aborted",
    );
    const left = await raw().send(new ListMultipartUploadsCommand({ Bucket: LOCKED }));
    expect(left.Uploads ?? []).toEqual([]);
  });

  it("target-s3: an object that was changed at the target is not read back as if it were whole", async () => {
    const path = `daily/${storageTargetName()}`;
    const b = storageTargetBytes(400);
    await raw().send(
      new PutObjectCommand({
        Bucket: PLAIN,
        Key: `archives/${path}`,
        Body: storageTargetBytes(401).subarray(1),
        Metadata: { sha256: sha256Hex(b) },
      }),
    );
    await expectStorageTargetRefusal(
      () => readStorageTarget(s3Target(PLAIN), path),
      "IPB-STOR-005",
      "hash_mismatch",
    );
  });

  it("target-s3: off, and unreachable, are refused with fixed labels", async () => {
    await expectStorageTargetRefusal(
      () => s3Target(LOCKED, { enabled: () => false }).describe(),
      "IPB-PORT-001",
      "adapter_disabled",
    );
    const h = await s3Target(LOCKED, { endpoint: "http://127.0.0.1:1" }).health();
    expect(h.status).toBe("down");
  });
});
