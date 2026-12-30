// The channel to another product, both ways, over real mutual TLS on this machine (LawDocs PR-LD-68
// (1); R1-D-771; Ecosystem Spec §3.1, §3.4 to §3.6).
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { PortError } from "@infrabyx/contracts/errors";
import { missedEventsPage, type EcosystemEnvelope } from "@infrabyx/contracts/events";
import type { SecretRef } from "@infrabyx/contracts/ports";
import {
  HttpSignatureKeyRing,
  LocalKms,
  MemoryReplayStore,
  RegulatedKeyRing,
  kmsHttpSigner,
  kmsHttpVerifyKey,
  localRegulatedSigner,
  readClientCertificate,
  signHttpRequest,
  signRegulatedMessage,
  signStandardWebhook,
  verifyRegulatedMessage,
} from "@infrabyx/crypto";
import { mtlsTestAuthority } from "@infrabyx/crypto/mtls-test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  HttpProductChannel,
  PartnerMtlsClient,
  ProductChannelReceiver,
  type HttpProductChannelOptions,
  type ProductChannelAsked,
  type ProductChannelReceived,
  type ProductChannelReceiverOptions,
} from "../index.js";

const HOST = "api.hub.test";
const INBOX = "/v1/events/inbox";
const PLAIN = "in.infrabyx.ops.UsageRecorded.v1";
const SIGNED = "in.infrabyx.ops.EntitlementChanged.v1";
const SECRET = `whsec_${Buffer.alloc(32, 1).toString("base64")}`;

const serverRoot = mtlsTestAuthority({ CN: "Test Server Root" });
const clientRoot = mtlsTestAuthority({ CN: "Test Client Root" });
const serverLeaf = serverRoot.issue({ CN: HOST }, { extendedKeyUsage: ["serverAuth"] });
const clientLeaf = clientRoot.issue({ CN: "finbyx" });
const pem = (s: string) => encodeURIComponent(s);
const thumb = (certPem: string) => {
  const r = readClientCertificate({ header: pem(certPem) });
  if (!r.ok) throw new Error(r.reason);
  return r.certificate.x5tS256;
};

const kms = new LocalKms();
const signer = await kmsHttpSigner(kms, "local:sign-ed25519:finbyx");
const other = await kmsHttpSigner(kms, "local:sign-ed25519:udofin");
const regulated = localRegulatedSigner("finbyx-1");

let n = 0;
const event = (over: Partial<EcosystemEnvelope> = {}): EcosystemEnvelope => ({
  specversion: "1.0",
  id: `01922a4f-9a3c-7b1e-8f00-${String(++n).padStart(12, "0")}`,
  source: "urn:infrabyx:finbyx:tnt_a",
  type: PLAIN,
  subject: "sub_1",
  time: "2026-12-30T10:00:00+05:30",
  datacontenttype: "application/json",
  dataschema: "https://registry.example.in/schemas/ops/UsageRecorded/1.0.0.json",
  tenantid: "tnt_a",
  reid: "re_a",
  productfamily: "NA",
  dataclass: "INTERNAL",
  schemaver: "1.0.0",
  seq: n,
  environment: "test",
  data: { units: 5 },
  ...over,
});

const receiver = async (over: Partial<ProductChannelReceiverOptions> = {}) =>
  new ProductChannelReceiver({
    product: "FINBYX",
    source: "urn:infrabyx:finbyx:",
    environment: "test",
    origin: `https://${HOST}`,
    certificates: [thumb(clientLeaf.certPem)],
    keys: new HttpSignatureKeyRing([
      await kmsHttpVerifyKey(kms, signer.kid, "FINBYX"),
      await kmsHttpVerifyKey(kms, other.kid, "UDOFIN"),
    ]),
    secrets: () => [SECRET],
    replay: new MemoryReplayStore(),
    ...over,
  });

let server: Server;
let theirs: ProductChannelReceiver;
let got: ProductChannelReceived[];
let asked: ProductChannelAsked[];
/** What the other product's log holds; the sources are its own in these tests. */
let log: EcosystemEnvelope[];
let redelivered: EcosystemEnvelope[];
let page: (body: unknown) => { status: number; body: string; headers?: Record<string, string> };

const client = () =>
  new PartnerMtlsClient({
    hosts: [HOST],
    clientCertificateRef: "secret://vault/products/hub/mtls#certificate",
    clientKeyRef: "secret://vault/products/hub/mtls#key",
    resolveSecret: async (r: SecretRef) =>
      r.key === "key" ? clientLeaf.keyPem : clientLeaf.certPem,
    serverCa: serverRoot.certPem,
    resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    testAllowLoopback: true,
    testConnectPort: (server.address() as AddressInfo).port,
  });
const channel = (over: Partial<HttpProductChannelOptions> = {}) =>
  new HttpProductChannel({
    product: "OPERATIONS_HUB",
    source: "urn:infrabyx:finbyx:",
    environment: "test",
    client: client(),
    signer,
    inboxUrl: `https://${HOST}${INBOX}`,
    eventsUrl: `https://${HOST}/v1/events`,
    secrets: () => [SECRET],
    signRegulated: (e) =>
      signRegulatedMessage({ event: e, kid: regulated.kid, sign: regulated.sign }),
    ...over,
  });

beforeAll(async () => {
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
          const r = {
            method: String(req.method),
            path: String(req.url),
            headers: req.headers,
            certificate: { socket: req.socket as TLSSocket },
          };
          if (r.method === "GET") {
            const a = await theirs.asked(r);
            asked.push(a);
            if (!a.ok) return void res.writeHead(a.status).end();
            const from = log.findIndex((e) => e.id === a.query.after) + 1;
            const rows = log.slice(from).filter((e) => a.query.types.includes(e.type));
            const p = missedEventsPage(rows.slice(0, a.query.limit + 1), a.query.limit);
            redelivered.push(...p.redeliver);
            const out = page(p.page);
            return void res.writeHead(out.status, out.headers).end(out.body);
          }
          const g = await theirs.receive({ ...r, body: Buffer.concat(chunks) });
          got.push(g);
          res.writeHead(g.ok ? 202 : g.status).end();
        })();
      });
    },
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterAll(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
});
beforeEach(async () => {
  theirs = await receiver();
  got = [];
  asked = [];
  log = [];
  redelivered = [];
  page = (body) => ({ status: 200, body: JSON.stringify(body) });
});

describe("a message to another product (PR-LD-68)", () => {
  it("arrives, with its certificate and both signatures checked", async () => {
    const e = event();
    expect(await channel().send(e)).toEqual({ outcome: "delivered", status: 202 });
    expect(got).toEqual([{ ok: true, event: e }]);
  });

  it("a regulated one carries a new JWS on each attempt, which the inbox can verify", async () => {
    const e = event({ type: SIGNED });
    const out = channel();
    await out.send(e);
    await out.send(e);
    const [a, b] = got as Extract<ProductChannelReceived, { ok: true }>[];
    expect(a!.jws).toMatch(/^[\w-]+\.\.[\w-]+$/);
    expect(b!.jws).not.toBe(a!.jws);
    const keys = new RegulatedKeyRing([{ kid: regulated.kid, key: regulated.publicKey }]);
    const v = await verifyRegulatedMessage(a!.event, a!.jws!, {
      keys,
      replay: new MemoryReplayStore(),
    });
    expect(v.ok).toBe(true);
    expect(
      await new HttpProductChannel({
        product: "OPERATIONS_HUB",
        source: "urn:infrabyx:finbyx:",
        environment: "test",
        client: client(),
        signer,
        inboxUrl: `https://${HOST}${INBOX}`,
        eventsUrl: `https://${HOST}/v1/events`,
        secrets: () => [SECRET],
      }).send(e),
    ).toEqual({ outcome: "refused", reason: "jws_missing" });
  });

  it("nothing leaves for a wrong message, and a missing key is tried again", async () => {
    expect(await channel().send({ ...event(), id: "1" })).toMatchObject({ outcome: "refused" });
    expect(await channel().send(event({ environment: "live" }))).toEqual({
      outcome: "refused",
      reason: "environment",
    });
    const away = () => Promise.reject(new Error("away"));
    expect(await channel({ secrets: away }).send(event())).toEqual({
      outcome: "retry",
      reason: "key_unavailable",
    });
    expect(await channel({ signRegulated: away }).send(event({ type: SIGNED }))).toEqual({
      outcome: "retry",
      reason: "key_unavailable",
    });
    expect(got).toEqual([]);
    expect(() => channel({ source: "urn:infrabyx:" })).toThrow(/source/);
    expect(() => channel({ eventsUrl: `https://${HOST}/v1/events?a=b` })).toThrow(/query/);
  });
});

describe("what comes in is checked the same way", () => {
  const refusedAs = async (r: ProductChannelReceiver) => {
    theirs = r;
    const sent = await channel().send(event());
    expect(sent).toMatchObject({ outcome: "retry", reason: "status" });
    const g = got.at(-1)!;
    return g.ok ? null : [g.status, g.code, g.reason];
  };

  it("another certificate, product, secret or key is refused with 401", async () => {
    const wrongKeys = new HttpSignatureKeyRing([await kmsHttpVerifyKey(kms, signer.kid, "UDOFIN")]);
    expect(await refusedAs(await receiver({ certificates: [] }))).toEqual([
      401,
      "signature-invalid",
      "certificate_not_registered",
    ]);
    expect(await refusedAs(await receiver({ keys: wrongKeys }))).toEqual([
      401,
      "signature-invalid",
      "product",
    ]);
    expect(await refusedAs(await receiver({ keys: new HttpSignatureKeyRing() }))).toEqual([
      401,
      "signature-invalid",
      "http_key",
    ]);
    const secrets = () => [`whsec_${Buffer.alloc(32, 9).toString("base64")}`];
    expect(await refusedAs(await receiver({ secrets }))).toEqual([
      401,
      "signature-invalid",
      "signature_invalid",
    ]);
    expect(await refusedAs(await receiver({ maxBodyBytes: 10 }))).toEqual([
      413,
      "schema-validation-failed",
      "body_too_large",
    ]);
  });

  it("a well signed message of another source, environment or form is refused with 422", async () => {
    expect(await refusedAs(await receiver({ source: "urn:infrabyx:udofin:" }))).toEqual([
      422,
      "schema-validation-failed",
      "source",
    ]);
    expect(await refusedAs(await receiver({ environment: "live" }))).toEqual([
      422,
      "schema-validation-failed",
      "environment",
    ]);
  });

  /** One request made by hand, so that single parts can be wrong. */
  const raw = async (
    over: { id?: string; body?: string; jws?: string; type?: string; cert?: string } = {},
  ) => {
    const e = event({ type: over.type ?? PLAIN });
    const body = new TextEncoder().encode(over.body ?? JSON.stringify(e));
    const url = `https://${HOST}${INBOX}`;
    const headers: Record<string, string> = {
      ...signStandardWebhook([SECRET], over.id ?? e.id, body, new Date()),
      "content-type": "application/cloudevents+json",
      "idempotency-key": e.id,
    };
    const signed = await signHttpRequest(
      { method: "POST", url, headers, body, cover: ["webhook-id", "webhook-timestamp"] },
      signer,
    );
    const request = {
      method: "POST",
      path: INBOX,
      headers: {
        ...headers,
        ...signed,
        ...(over.jws ? { "x-infrabyx-jws": over.jws } : {}),
      },
      body,
      certificate: { header: over.cert ?? pem(clientLeaf.certPem) },
    };
    return { request, answer: () => theirs.receive(request) };
  };

  it("a message is taken once, and names itself as its header does", async () => {
    const one = await raw();
    expect(await one.answer()).toMatchObject({ ok: true });
    expect(await one.answer()).toMatchObject({ ok: false, status: 401, reason: "replayed" });
    expect(await (await raw({ id: "another" })).answer()).toMatchObject({ reason: "webhook_id" });
    expect(await (await raw({ body: "{" })).answer()).toMatchObject({
      status: 422,
      reason: "json",
    });
    expect(await (await raw({ body: "{}" })).answer()).toMatchObject({ reason: "schema" });
  });

  it("a regulated message without one good JWS header is refused; on another it is ignored", async () => {
    expect(await (await raw({ type: SIGNED })).answer()).toMatchObject({
      status: 401,
      reason: "jws_missing",
    });
    expect(await (await raw({ type: SIGNED, jws: "a.b.c" })).answer()).toMatchObject({
      status: 401,
      reason: "jws_malformed",
    });
    const plain = await (await raw({ jws: "aaaa..bbbb" })).answer();
    expect(plain).toMatchObject({ ok: true });
    expect(plain).not.toHaveProperty("jws");
  });

  it("reads the certificate from the header of an edge too, and needs one", async () => {
    expect(await (await raw({ cert: "" })).answer()).toMatchObject({
      status: 401,
      reason: "certificate_no_certificate",
    });
    const stranger = clientRoot.issue({ CN: "somebody-else" });
    expect(await (await raw({ cert: pem(stranger.certPem) })).answer()).toMatchObject({
      reason: "certificate_not_registered",
    });
    theirs = await receiver({ certificates: async () => [thumb(stranger.certPem)] });
    expect(await (await raw({ cert: pem(stranger.certPem) })).answer()).toMatchObject({ ok: true });
  });
});

describe("messages that were missed (Spec §3.1)", () => {
  const types = [PLAIN, SIGNED];

  it("come page by page; the regulated ones are sent again on their own", async () => {
    log = [event(), event(), event({ type: SIGNED }), event(), event()];
    const c = channel();
    const first = await c.missed({ after: log[0]!.id, types, limit: 2 });
    expect(first).toEqual({ outcome: "page", events: [log[1]], after: log[2]!.id, more: true });
    expect(redelivered).toEqual([log[2]]);
    expect(await c.missed({ after: log[2]!.id, types, limit: 2 })).toEqual({
      outcome: "page",
      events: [log[3], log[4]],
      after: log[4]!.id,
      more: false,
    });
    expect(await c.missed({ after: log[4]!.id, types })).toEqual({
      outcome: "page",
      events: [],
      after: log[4]!.id,
      more: false,
    });
    expect(asked.every((a) => a.ok)).toBe(true);
  });

  it("a page with a message that does not belong there is refused as a whole", async () => {
    const answer = async (data: unknown[], more: object = {}) => {
      page = () => ({
        status: 200,
        body: JSON.stringify({ data, next_cursor: null, has_more: false, through: null, ...more }),
      });
      return channel().missed({ after: "a", types });
    };
    const refused = (reason: string) => ({ outcome: "refused", reason });
    expect(await answer([event(), event({ source: "urn:infrabyx:udofin:tnt_a" })])).toEqual(
      refused("source"),
    );
    expect(await answer([event({ environment: "live" })])).toEqual(refused("environment"));
    expect(await answer([event({ type: SIGNED })])).toEqual(refused("unsigned"));
    expect(await answer([event({ type: "in.infrabyx.ops.JobRun.v1" })])).toEqual(
      refused("type_not_asked_for"),
    );
    expect(await answer([{}])).toEqual(refused("schema"));
    expect(await answer([event()], { has_more: true })).toEqual(refused("cursor"));
    expect(await answer([event()], { has_more: true, next_cursor: "a" })).toEqual(
      refused("cursor"),
    );
    page = () => ({ status: 200, body: "<html>" });
    expect(await channel().missed({ after: "a", types })).toEqual(refused("schema"));
  });

  it("says whether to ask again", async () => {
    const ask = async (status: number, headers?: Record<string, string>) => {
      page = () => ({ status, body: "", ...(headers ? { headers } : {}) });
      return channel().missed({ after: "a", types });
    };
    expect(await ask(503, { "retry-after": "7" })).toEqual({
      outcome: "retry",
      reason: "status",
      status: 503,
      retryAfterSeconds: 7,
    });
    expect(await ask(403)).toEqual({ outcome: "refused", reason: "status_403" });
    const kmsAway = {
      kid: "k",
      sign: () => Promise.reject(new PortError("IPB-KMS-001", "KMS")),
    };
    expect(await channel({ signer: kmsAway }).missed({ after: "a", types })).toEqual({
      outcome: "retry",
      reason: "kms",
    });
    expect(
      await channel({ eventsUrl: "https://elsewhere.test/v1/events" }).missed({
        after: "a",
        types,
      }),
    ).toEqual({ outcome: "refused", reason: "not_allowed" });
  });

  it("only this product may ask, and only this question", async () => {
    const get = async (
      query: string,
      over: Partial<{ by: typeof signer; method: string }> = {},
    ) => {
      const method = over.method ?? "GET";
      const path = `/v1/events${query}`;
      const headers = await signHttpRequest(
        { method, url: `https://${HOST}${path}` },
        over.by ?? signer,
      );
      return theirs.asked({
        method,
        path,
        headers: { ...headers },
        certificate: { header: pem(clientLeaf.certPem) },
      });
    };
    const good = `?after=a&types=${PLAIN}`;
    expect(await get(good)).toEqual({
      ok: true,
      query: { after: "a", types: [PLAIN], limit: 50 },
    });
    expect(await get(good, { by: other })).toMatchObject({ status: 401, reason: "product" });
    expect(await get("?after=a&types=*")).toMatchObject({ status: 400, reason: "query" });
    expect(await get(good, { method: "HEAD" })).toMatchObject({ status: 400, reason: "method" });
    theirs = await receiver({ certificates: [] });
    expect(await get(good)).toMatchObject({ status: 401 });
  });
});
