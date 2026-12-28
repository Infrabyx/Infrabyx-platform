// STORAGE_TARGET adapters without a server (PR-FBX-904, R1-D-442): what each refuses at construction
// and before anything is sent. The servers' answers are the contract legs'
// (storage-target.contract.test.ts, port-contract workflow).
import { describe, expect, it } from "vitest";
import { sha256Hex } from "@infrabyx/crypto";
import { MemorySecrets, expectStorageTargetRefusal } from "@infrabyx/testing";
import { S3StorageTarget } from "../s3.js";
import { SftpStorageTarget } from "../sftp.js";

// Nothing listens on port 1: any call that reached the network would be `unavailable`, not the
// refusal each case expects.
const s3 = (over: Partial<ConstructorParameters<typeof S3StorageTarget>[0]> = {}) =>
  new S3StorageTarget({
    enabled: () => true,
    bucket: "ipb-target-unit",
    region: "ap-south-1",
    credentials: { accessKeyId: "x", secretAccessKey: "y" },
    endpoint: "http://127.0.0.1:1",
    forcePathStyle: true,
    ...over,
  });
const sftp = (over: Partial<ConstructorParameters<typeof SftpStorageTarget>[0]> = {}) =>
  new SftpStorageTarget({
    enabled: () => true,
    allowHosts: () => [{ host: "archive.example.in", residency: "IN" }],
    target: () => ({
      host: "archive.example.in",
      port: 1,
      username: "ipb",
      hostKeySha256: ["SHA256:" + "A".repeat(43)],
      clientKeySecret: "secrets/test/x",
    }),
    root: "upload",
    secrets: new MemorySecrets(),
    testOnlyResolve: async () => [{ address: "127.0.0.1", family: 4 }],
    testOnlyAllowLoopback: true,
    ...over,
  });

describe("target-s3 without a server", () => {
  it("refuses a region outside India, a bad bucket name, a bad prefix and SECRET at construction", () => {
    expect(() => s3({ region: "us-east-1" })).toThrow(
      expect.objectContaining({ code: "IPB-PORT-003" }),
    );
    expect(() => s3({ bucket: "Bad_Bucket" })).toThrow(
      expect.objectContaining({ code: "IPB-PORT-001" }),
    );
    expect(() => s3({ prefix: "../up" })).toThrow(expect.objectContaining({ code: "IPB-SEC-018" }));
    expect(() => s3({ dataClasses: ["SECRET"] })).toThrow(
      expect.objectContaining({ code: "IPB-PORT-003" }),
    );
  });
  it("is off when its switch is; health is down without a server", async () => {
    await expectStorageTargetRefusal(
      () => s3({ enabled: () => false }).head("a.zip"),
      "IPB-PORT-001",
      "adapter_disabled",
    );
    expect((await s3().health()).status).toBe("down");
    expect(await s3().verifyResidency()).toMatchObject({ ok: false, reason: "unverifiable" });
  });
  it("asks again for credentials that end, as a role's do, and once for those that do not (PR-UDF-166)", async () => {
    let asked = 0;
    const t = (ends: boolean) =>
      s3({
        credentials: async () => {
          asked += 1;
          return {
            accessKeyId: "x",
            secretAccessKey: "y",
            sessionToken: "z",
            ...(ends ? { expiration: new Date(Date.now() + 1_000) } : {}),
          };
        },
      });
    for (const [ends, times] of [
      [true, 2],
      [false, 1],
    ] as const) {
      asked = 0;
      const target = t(ends);
      await target.health();
      await target.health();
      expect(asked).toBeGreaterThanOrEqual(times);
      if (!ends) expect(asked).toBe(1);
    }
  });
  it("refuses a bad path before anything is sent", async () => {
    await expectStorageTargetRefusal(() => s3().head("../x"), "IPB-SEC-018", "invalid_path");
    await expectStorageTargetRefusal(() => s3().list("/abs"), "IPB-SEC-018", "invalid_path");
  });
});

describe("target-sftp without a server", () => {
  it("refuses a bad root and SECRET at construction; is off when its switch is", async () => {
    expect(() => sftp({ root: "../x" })).toThrow(expect.objectContaining({ code: "IPB-SEC-018" }));
    expect(() => sftp({ dataClasses: ["REGULATED", "SECRET"] })).toThrow(
      expect.objectContaining({ code: "IPB-PORT-003" }),
    );
    await expectStorageTargetRefusal(
      () => sftp({ enabled: () => false }).describe(),
      "IPB-PORT-001",
      "adapter_disabled",
    );
  });
  it("describes exclusive create without retention, and refuses retention before connecting", async () => {
    const t = sftp();
    expect(await t.describe()).toMatchObject({
      provider: "sftp",
      region: "IN",
      writeOnce: "EXCLUSIVE_CREATE",
      retention: false,
      canDelete: false,
    });
    const b = new Uint8Array([1, 2]);
    await expectStorageTargetRefusal(
      () =>
        t.put("a.zip", b, sha256Hex(b), {
          writeOnce: true,
          retainUntil: new Date(Date.now() + 1000),
          dataClass: "CONFIDENTIAL",
        }),
      "IPB-STOR-004",
      "retention_unsupported",
    );
    await expectStorageTargetRefusal(
      () => t.put("a.zip", b, sha256Hex(b), { writeOnce: true, dataClass: "INTERNAL" }),
      "IPB-PORT-003",
      "data_class",
    );
  });
  it("answers residency from the allow-list: no IN entry is not_in, an unreachable server unverifiable", async () => {
    expect(
      await sftp({
        allowHosts: () => [{ host: "archive.example.in", residency: "SG" }],
      }).verifyResidency(),
    ).toMatchObject({ ok: false, region: "SG", basis: "declared", reason: "not_in" });
    expect(await sftp({ allowHosts: () => [] }).verifyResidency()).toMatchObject({
      ok: false,
      reason: "not_in",
    });
    expect(await sftp().verifyResidency()).toMatchObject({ ok: false, reason: "unverifiable" });
  });
  it("maps the SFTP client's refusals onto the port's labels", async () => {
    // No pinned host key can match on a closed port; the client is unavailable.
    await expectStorageTargetRefusal(() => sftp().head("a.zip"), "IPB-PORT-002", "unavailable");
  });
});
