// `aws-kms` and a request signed between products (PR-OH-50; R1-D-744): what it asks of AWS KMS, by
// the API reference (`ED25519_SHA_512` takes the raw message of at most 4096 bytes), against a small
// server that holds real keys. Not proven against AWS itself: LocalStack 4.12.0 has no such key.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { KmsSignAlgorithm } from "@infrabyx/contracts/ports";
import { LocalKms } from "@infrabyx/crypto";
import { kmsSigningContractCases } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AwsKms } from "../aws-kms.js";

const ARN = "arn:aws:kms:ap-south-1:000000000000:key/";
const local = new LocalKms();
const held: Record<string, { spec: string; key: string; alg: KmsSignAlgorithm; aws: string }> = {
  http: {
    spec: "ECC_NIST_EDWARDS25519",
    key: "local:sign-ed25519:stub",
    alg: "http-signature-ed25519",
    aws: "ED25519_SHA_512",
  },
  p256: {
    spec: "ECC_NIST_P256",
    key: "local:sign:stub",
    alg: "ecdsa-p256-sha256",
    aws: "ECDSA_SHA_256",
  },
};
const asked: { op: string; body: Record<string, string> }[] = [];
let server: Server;

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

async function answer(op: string, b: Record<string, string>): Promise<unknown> {
  const id = String(b.KeyId).replace(ARN, "");
  const k = held[id];
  if (!k) throw new Error("NotFoundException");
  if (op === "DescribeKey")
    return {
      KeyMetadata: {
        KeyId: id,
        Arn: ARN + id,
        KeyUsage: "SIGN_VERIFY",
        KeySpec: k.spec,
        KeyState: "Enabled",
      },
    };
  if (op === "GetPublicKey")
    return { KeyId: ARN + id, PublicKey: b64(await local.getPublicKey(k.key)) };
  const raw = Buffer.from(String(b.Message), "base64");
  if (b.SigningAlgorithm !== k.aws || (id === "http" && b.MessageType !== "RAW"))
    throw new Error("InvalidKeyUsageException");
  if (op === "Sign") return { Signature: b64(await local.sign(k.key, raw, k.alg)) };
  if (!(await local.verify(k.key, raw, Buffer.from(String(b.Signature), "base64"), k.alg)))
    throw new Error("KMSInvalidSignatureException");
  return { SignatureValid: true };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += String(c)));
    req.on("end", () => {
      const op = String(req.headers["x-amz-target"]).replace("TrentService.", "");
      const body = JSON.parse(raw) as Record<string, string>;
      asked.push({ op, body });
      res.setHeader("content-type", "application/x-amz-json-1.1");
      answer(op, body).then(
        (a) => res.end(JSON.stringify(a)),
        (e: Error) => {
          res.statusCode = 400;
          res.end(JSON.stringify({ __type: e.message, message: "stub" }));
        },
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
});

describe("aws-kms signs a request between products", () => {
  const cases = kmsSigningContractCases(() => ({
    http: "http",
    signing: "p256",
    symmetric: "no-such-key",
  })).filter((c) => c.name.startsWith("C-40"));
  it.each(cases)("$name", async (c) => {
    const kms = await AwsKms.create({
      region: "ap-south-1",
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    });
    await c.run(kms);
    expect(await kms.pinSigningKey("http", "http-signature-ed25519")).toBe(`${ARN}http`);
    expect(asked.find((a) => a.op === "Sign")!.body).toMatchObject({
      KeyId: `${ARN}http`,
      MessageType: "RAW",
      SigningAlgorithm: "ED25519_SHA_512",
    });
  });
  it("runs one case", () => {
    expect(cases).toHaveLength(1);
  });
});
