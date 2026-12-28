// A lender's role in place of an access key (PR-UDF-166 (2), R1-D-699), against a server that speaks
// as STS and S3 do on the wire: what is sent, when it is asked again, and what a refusal says.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { storageTargetReason } from "@infrabyx/contracts/ports";
import { newStorageTargetExternalId, type S3TargetRole } from "../role.js";
import { S3StorageTarget, type S3StorageTargetOptions } from "../s3.js";

const ACCOUNT = "123456789012";
const ARN = `arn:aws:iam::${ACCOUNT}:role/infrabyx/archive-writer`;
const EXTERNAL_ID = newStorageTargetExternalId();

let server: Server;
let base = "";
/** The STS calls, and the access keys the S3 calls were signed with. */
let asked: URLSearchParams[] = [];
let signedWith: string[] = [];
let minutes = 60;
let needsExternalId = true;
let down = false;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const key = /Credential=([^/]+)\//.exec(req.headers.authorization ?? "")?.[1] ?? "";
      if (req.url === "/" && req.method === "POST") {
        const q = new URLSearchParams(body);
        asked.push(q);
        if (down) return void res.writeHead(500).end();
        const given = q.get("ExternalId");
        if (needsExternalId && given !== EXTERNAL_ID)
          return void res
            .writeHead(403, { "content-type": "text/xml" })
            .end(
              `<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type>` +
                `<Code>AccessDenied</Code><Message>User is not authorized to perform: sts:AssumeRole on ` +
                `resource: ${ARN}</Message></Error><RequestId>r</RequestId></ErrorResponse>`,
            );
        const ends = new Date(Date.now() + minutes * 60_000).toISOString();
        return void res
          .writeHead(200, { "content-type": "text/xml" })
          .end(
            `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleResult>` +
              `<Credentials><AccessKeyId>LENDER${asked.length}</AccessKeyId><SecretAccessKey>s</SecretAccessKey>` +
              `<SessionToken>t</SessionToken><Expiration>${ends}</Expiration></Credentials>` +
              `</AssumeRoleResult></AssumeRoleResponse>`,
          );
      }
      signedWith.push(key);
      res.writeHead(200).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  [asked, signedWith, minutes, needsExternalId, down] = [[], [], 60, true, false];
});

const target = (role: Partial<S3TargetRole> = {}, over: Partial<S3StorageTargetOptions> = {}) =>
  new S3StorageTarget({
    enabled: () => true,
    bucket: "ipb-target-unit",
    region: "ap-south-1",
    role: {
      arn: ARN,
      externalId: EXTERNAL_ID,
      sessionName: "udofin-target-01",
      stsEndpoint: base,
      platformCredentials: { accessKeyId: "PLATFORM", secretAccessKey: "p" },
      ...role,
    },
    endpoint: base,
    forcePathStyle: true,
    ...over,
  });
const why = (make: () => unknown) => {
  try {
    make();
  } catch (e) {
    return storageTargetReason(e);
  }
  return "nothing";
};

describe("target-s3 with a role of the lender", () => {
  it("asks with the external id for one hour, and signs with what it was given", async () => {
    const t = target();
    expect((await t.health()).status).toBe("up");
    expect((await t.health()).status).toBe("up");
    expect(asked).toHaveLength(1);
    expect(Object.fromEntries(asked[0]!)).toMatchObject({
      Action: "AssumeRole",
      RoleArn: ARN,
      RoleSessionName: "udofin-target-01",
      ExternalId: EXTERNAL_ID,
      DurationSeconds: "3600",
    });
    expect(signedWith).toEqual(["LENDER1", "LENDER1"]);
  });

  it("asks again before the credentials end", async () => {
    minutes = 4;
    const t = target();
    await t.health();
    minutes = 60;
    await t.health();
    await t.health();
    expect(asked.length).toBeGreaterThanOrEqual(2);
    expect(signedWith.at(-1)).not.toBe(signedWith[0]);
    expect(signedWith.at(-1)).toBe(`LENDER${asked.length}`);
  });

  it("a refusal says auth_failed, and names no account, role or external id", async () => {
    const e = await target({ externalId: newStorageTargetExternalId() })
      .head("a.zip")
      .catch((x: unknown) => x);
    expect(storageTargetReason(e)).toBe("auth_failed");
    const said = JSON.stringify(e) + String(e) + (e as Error).stack;
    for (const word of [ACCOUNT, "archive-writer", "AssumeRole on", "ipb-"])
      expect(said).not.toContain(word);
    expect((e as Error).cause).toBeUndefined();
    down = true;
    const f = await target()
      .head("a.zip")
      .catch((x: unknown) => x);
    expect(storageTargetReason(f)).toBe("unavailable");
  });

  it("does not use a role that opens without the external id: the test write is refused", async () => {
    needsExternalId = false;
    const e = await target()
      .testWrite()
      .catch((x: unknown) => x);
    expect(storageTargetReason(e)).toBe("adapter_unconfigured");
    expect(asked.at(-1)!.has("ExternalId")).toBe(false);
    // A sound role gets past that check.
    needsExternalId = true;
    const f = await target()
      .testWrite()
      .catch((x: unknown) => x);
    expect(storageTargetReason(f)).not.toBe("adapter_unconfigured");
  });

  it("refuses at construction: what is no role, a weak external id, both ways or none", () => {
    for (const arn of [
      `arn:aws:iam::${ACCOUNT}:user/someone`,
      `arn:aws:iam::${ACCOUNT}:root`,
      `arn:aws:iam::${ACCOUNT}:role/aws-service-role/x`,
      `arn:aws-cn:iam::${ACCOUNT}:role/x`,
      "",
    ])
      expect(
        why(() => target({ arn })),
        arn,
      ).toBe("adapter_unconfigured");
    expect(why(() => target({ externalId: "lender-1" }))).toBe("adapter_unconfigured");
    expect(why(() => target({ sessionName: "a b" }))).toBe("adapter_unconfigured");
    const credentials = { accessKeyId: "x", secretAccessKey: "y" };
    expect(why(() => target({}, { credentials }))).toBe("adapter_unconfigured");
    // Without either the SDK would use the platform's own role.
    expect(why(() => new S3StorageTarget(plain))).toBe("adapter_unconfigured");
  });

  it("asks STS in India only, over HTTPS", () => {
    for (const role of [
      { stsRegion: "us-east-1" },
      { stsEndpoint: "https://sts.amazonaws.com" },
      { stsEndpoint: "https://sts.us-east-1.amazonaws.com" },
      { stsEndpoint: "http://sts.ap-south-1.amazonaws.com" },
      { stsEndpoint: "https://sts.ap-south-1.amazonaws.com.example.com" },
      // The other Indian region has to be named as such.
      { stsEndpoint: "https://sts.ap-south-2.amazonaws.com" },
    ])
      expect(
        why(() => target(role)),
        JSON.stringify(role),
      ).toBe("residency");
    for (const role of [
      { stsEndpoint: undefined as never },
      { stsEndpoint: "https://sts.ap-south-2.amazonaws.com", stsRegion: "ap-south-2" },
      { stsEndpoint: "https://vpce-0a1b-2c3d.sts.ap-south-1.vpce.amazonaws.com" },
    ])
      expect(why(() => target(role))).toBe("nothing");
  });

  it("makes an external id of 256 random bits, another one each time", () => {
    const ids = Array.from({ length: 50 }, newStorageTargetExternalId);
    expect(new Set(ids).size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^ipb-[0-9a-f]{64}$/);
  });
});

const plain = { enabled: () => true, bucket: "ipb-target-unit", region: "ap-south-1" };
