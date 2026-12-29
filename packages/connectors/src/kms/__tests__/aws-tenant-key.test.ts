// `aws-kms` and a key in the tenant's own account (PR-FBX-917; R1-D-754): what it asks and how it reads
// the refusals of the AWS KMS API reference, against a small server that holds the grants. LocalStack
// checks no grant, so this is not proven against AWS itself.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { TENANT_OWNED_KEY } from "@infrabyx/contracts/ports";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AwsKms } from "../aws-kms.js";

const KEY = "arn:aws:kms:ap-south-1:111111111111:key/00000001-0000-4000-8000-000000000000";
type Body = { KeyId?: string; EncryptionContext?: Record<string, string> };
const asked: { op: string; body: Body }[] = [];
let answer: (op: string, b: Body) => string | object;
let server: Server;
let kms: AwsKms;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += String(c)));
    req.on("end", () => {
      const op = String(req.headers["x-amz-target"]).replace("TrentService.", "");
      const body = JSON.parse(raw) as Body;
      asked.push({ op, body });
      const a = answer(op, body);
      res.setHeader("content-type", "application/x-amz-json-1.1");
      if (typeof a === "string") {
        res.statusCode = a === "KMSInternalException" ? 500 : 400;
        res.end(JSON.stringify({ __type: a, message: "stub" }));
      } else res.end(JSON.stringify(a));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  kms = await AwsKms.create({
    region: "ap-south-1",
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });
});
afterAll(() => new Promise((r) => server.close(r)));

const b64 = Buffer.from("x").toString("base64");
const ok = { CiphertextBlob: b64, Plaintext: b64, KeyId: KEY };
const grantedTo = (tenant: string) => (_op: string, b: Body) =>
  b.EncryptionContext?.["tenant_id"] === tenant ? ok : "AccessDeniedException";
beforeEach(() => {
  asked.length = 0;
  answer = grantedTo("tnt_a");
});

describe("a key in the tenant's own account", () => {
  it("is usable and bound when the grant names the tenant", async () => {
    expect(await kms.tenantKeyStatus(KEY, "tnt_a")).toEqual({
      status: "usable",
      boundToTenant: true,
    });
    // Made and opened for the tenant; then only tried for somebody else.
    expect(asked.map((a) => [a.op, a.body.EncryptionContext?.["tenant_id"]])).toEqual([
      ["GenerateDataKey", "tnt_a"],
      ["Decrypt", "tnt_a"],
      ["GenerateDataKey", "platform"],
    ]);
    expect(asked.every((a) => a.body.KeyId === KEY)).toBe(true);
  });

  it("is not bound when the grant opens it for everybody, or nobody can say", async () => {
    answer = () => ok;
    expect((await kms.tenantKeyStatus(KEY, "tnt_a")).boundToTenant).toBe(false);
    const own = grantedTo("tnt_a");
    answer = (op, b) => (own(op, b) === ok ? ok : "KMSInternalException");
    expect((await kms.tenantKeyStatus(KEY, "tnt_a")).boundToTenant).toBeNull();
  });

  it("a grant that lets a value be sealed and not opened is no use", async () => {
    answer = (op) => (op === "Decrypt" ? "AccessDeniedException" : ok);
    expect((await kms.tenantKeyStatus(KEY, "tnt_a")).status).toBe("refused");
  });

  it.each([
    ["AccessDeniedException", "refused"],
    ["DisabledException", "disabled"],
    ["KMSInvalidStateException", "disabled"],
    ["NotFoundException", "unknown"],
    ["KMSInternalException", "away"],
  ])("%s reads as %s", async (name, status) => {
    answer = () => name;
    expect(await kms.tenantKeyStatus(KEY, "tnt_a")).toEqual({ status, boundToTenant: null });
  });

  it("only the address of a key in an India region is one", () => {
    expect(TENANT_OWNED_KEY.test(KEY)).toBe(true);
    for (const bad of [
      KEY.replace("ap-south-1", "eu-west-1"),
      "alias/ipb/tenant/tnt_a",
      KEY.replace(":key/", ":alias/"),
      `${KEY} `,
    ])
      expect(TENANT_OWNED_KEY.test(bad)).toBe(false);
  });
});
