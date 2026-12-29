// The sender of messages between products (PR-FBX-C01; R1-D-744) against a local server that asks
// for a client certificate and checks a delivery as the other product would, with the platform's
// own receiver and verifier.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { PortError } from "@infrabyx/contracts/errors";
import type { SecretRef } from "@infrabyx/contracts/ports";
import {
  HttpSignatureKeyRing,
  HttpSignatureVerifier,
  LocalKms,
  MemoryReplayStore,
  StandardWebhookReceiver,
  kmsHttpSigner,
  kmsHttpVerifyKey,
  ulid,
} from "@infrabyx/crypto";
import { mtlsTestAuthority } from "@infrabyx/crypto/mtls-test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PartnerMtlsClient } from "../partner-mtls.js";
import {
  ProductWebhookSender,
  WEBHOOK_ATTEMPT_OFFSETS,
  eventIdempotencyKey,
  nextAttemptAt,
} from "../product-webhooks.js";

const HOST = "api.hub.test";
const URL_ = `https://${HOST}/v1/events/inbox`;
const serverRoot = mtlsTestAuthority({ CN: "Test Server Root" });
const clientRoot = mtlsTestAuthority({ CN: "Test Client Root" });
const serverLeaf = serverRoot.issue({ CN: HOST }, { extendedKeyUsage: ["serverAuth"] });
const clientLeaf = clientRoot.issue({ CN: "finbyx" });
const SECRETS = [1, 2].map((n) => `whsec_${Buffer.alloc(32, n).toString("base64")}`);
const kms = new LocalKms();
const signer = await kmsHttpSigner(kms, "local:sign-ed25519:finbyx");

const event = (over: Record<string, unknown> = {}) => ({
  specversion: "1.0",
  id: ulid(),
  source: "urn:infrabyx:finbyx:tnt_a",
  type: "in.infrabyx.ops.TenantSelfServeCreated.v1",
  time: "2026-12-29T10:00:00Z",
  datacontenttype: "application/json",
  data: { tenantid: "tnt_a" },
  ...over,
});

let server: Server;
let sender: ProductWebhookSender;
let answer: (res: ServerResponse) => void;
let taken: { id: string; headers: IncomingMessage["headers"]; body: Buffer }[];
let checks: string[];

beforeAll(async () => {
  const webhooks = new StandardWebhookReceiver({
    name: "hub-inbox",
    secrets: () => [SECRETS[0]!],
    replay: new MemoryReplayStore(),
  });
  const signatures = new HttpSignatureVerifier({
    origin: `https://${HOST}`,
    keys: new HttpSignatureKeyRing([await kmsHttpVerifyKey(kms, signer.kid, "FINBYX")]),
    replay: new MemoryReplayStore(),
    require: ["webhook-id", "webhook-timestamp"],
  });
  server = createServer(
    {
      key: serverLeaf.keyPem,
      cert: serverLeaf.certPem,
      ca: clientRoot.certPem,
      requestCert: true,
      rejectUnauthorized: true,
    },
    (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        void (async () => {
          const body = Buffer.concat(chunks);
          const w = await webhooks.receive(body, req.headers);
          const s = await signatures.verify({
            method: String(req.method),
            path: String(req.url),
            headers: req.headers,
            body,
          });
          checks.push(`${w.ok ? "ok" : w.reason} ${s.ok ? s.product : s.reason}`);
          taken.push({ id: String(req.headers["webhook-id"]), headers: req.headers, body });
          answer(res);
        })();
      });
    },
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  sender = new ProductWebhookSender({
    client: new PartnerMtlsClient({
      hosts: [HOST],
      clientCertificateRef: "secret://vault/products/hub/mtls#certificate",
      clientKeyRef: "secret://vault/products/hub/mtls#key",
      resolveSecret: async (r: SecretRef) =>
        r.key === "key" ? clientLeaf.keyPem : clientLeaf.certPem,
      serverCa: serverRoot.certPem,
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
      testAllowLoopback: true,
      testConnectPort: (server.address() as AddressInfo).port,
    }),
    signer,
    environment: "test",
  });
});
afterAll(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
});
beforeEach(() => {
  taken = [];
  checks = [];
  answer = (res) => void res.writeHead(202).end();
});
const status =
  (code: number, headers: Record<string, string> = {}) =>
  (res: ServerResponse) =>
    void res.writeHead(code, headers).end("the body of an answer is not read");

describe("messages to another product (PR-FBX-C01)", () => {
  it("arrive with both signatures, and the same event keeps its keys on every try", async () => {
    const e = event();
    const to = { url: URL_, secrets: SECRETS };
    expect(await sender.deliver(to, e)).toEqual({ outcome: "delivered", status: 202 });
    expect(checks).toEqual(["ok FINBYX"]);
    expect(JSON.parse(taken[0]!.body.toString())).toEqual(e);
    expect(taken[0]!.headers).toMatchObject({
      "content-type": "application/cloudevents+json; charset=utf-8",
      "webhook-id": e.id,
      "webhook-environment": "test",
      "idempotency-key": eventIdempotencyKey(e.id),
    });
    expect(taken[0]!.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{14}7/);
    expect(taken[0]!.headers["x-infrabyx-jws"]).toBeUndefined();
    // Two secrets during a change: two signatures.
    expect(String(taken[0]!.headers["webhook-signature"]).split(" ")).toHaveLength(2);
  });

  it("a regulated message goes only with its JWS, any other only without one", async () => {
    const signed = event({ type: "in.infrabyx.ops.TenantProvisioned.v1" });
    const to = { url: URL_, secrets: [SECRETS[0]!] };
    expect(await sender.deliver(to, signed)).toEqual({ outcome: "refused", reason: "jws_missing" });
    expect(await sender.deliver(to, event(), { jws: "a..b" })).toEqual({
      outcome: "refused",
      reason: "jws_not_expected",
    });
    expect(taken).toHaveLength(0);
    expect((await sender.deliver(to, signed, { jws: "aaaa..bbbb" })).outcome).toBe("delivered");
    expect(taken[0]!.headers["x-infrabyx-jws"]).toBe("aaaa..bbbb");
  });

  it("says what to do after each answer", async () => {
    const to = { url: URL_, secrets: [SECRETS[0]!] };
    const ask = async (a: typeof answer) => {
      answer = a;
      return sender.deliver(to, event());
    };
    expect(await ask(status(410))).toEqual({ outcome: "gone", status: 410 });
    expect(await ask(status(500))).toEqual({ outcome: "retry", reason: "status", status: 500 });
    expect(await ask(status(401, { "retry-after": "9" }))).toEqual({
      outcome: "retry",
      reason: "status",
      status: 401,
    });
    expect(await ask(status(429, { "retry-after": "90000" }))).toMatchObject({
      retryAfterSeconds: 3600,
    });
    expect(await ask(status(302, { location: "https://elsewhere.test/" }))).toEqual({
      outcome: "refused",
      reason: "redirect",
    });
    expect(await ask((res) => void res.destroy())).toMatchObject({ outcome: "retry" });
  });

  it("sends nothing on a wrong address, secret, event or key", async () => {
    const good = { url: URL_, secrets: [SECRETS[0]!] };
    const refused = async (to: Partial<typeof good>, e = event()) =>
      sender.deliver({ ...good, ...to }, e);
    expect(await refused({ url: "https://elsewhere.test/x" })).toMatchObject({
      outcome: "refused",
      reason: "not_allowed",
    });
    expect(await refused({ url: `http://${HOST}/x` })).toMatchObject({ outcome: "refused" });
    for (const secrets of [[], ["plain"], [SECRETS[0]!, SECRETS[1]!, SECRETS[0]!]])
      expect(await refused({ secrets })).toMatchObject({ reason: "cannot_be_signed" });
    expect(await refused({}, event({ id: "17" }))).toMatchObject({ outcome: "refused" });
    expect(await refused({}, event({ specversion: "0.3" }))).toMatchObject({
      reason: "not_an_event",
    });
    const away = (code: "IPB-KMS-001" | "IPB-PORT-001") =>
      new ProductWebhookSender({
        client: { request: () => Promise.reject(new Error("must not be called")) },
        signer: { kid: "k", sign: () => Promise.reject(new PortError(code, "KMS")) },
        environment: "test",
      }).deliver(good, event());
    expect(await away("IPB-KMS-001")).toEqual({ outcome: "retry", reason: "kms" });
    expect(await away("IPB-PORT-001")).toMatchObject({ outcome: "refused" });
    expect(taken).toHaveLength(0);
  });

  it("tries for three days, then stops", () => {
    const now = new Date("2026-12-29T10:00:00Z");
    const wait = (attempt: number, more = {}) =>
      (nextAttemptAt({ attempt, now, random: () => 0.5, ...more })!.getTime() - now.getTime()) /
      1000;
    expect([1, 2, 3, 9, 10].map((a) => wait(a))).toEqual([5, 25, 90, 14_400, 28_800]);
    expect(WEBHOOK_ATTEMPT_OFFSETS.at(-1)).toBe(72 * 3600);
    expect(wait(1, { retryAfterSeconds: 60 })).toBe(60);
    expect(wait(10, { random: () => 0 })).toBeCloseTo(23_040);
    expect(nextAttemptAt({ attempt: WEBHOOK_ATTEMPT_OFFSETS.length, now })).toBeNull();
    expect(() => nextAttemptAt({ attempt: 0, now })).toThrow(/number 1/);
  });
});
