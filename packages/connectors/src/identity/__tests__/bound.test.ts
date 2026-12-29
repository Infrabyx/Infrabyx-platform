// A caller from outside with a bound token (PR-FBX-940, PR-FBX-94; R1-D-753), against the stand-in of
// the identity provider.
import type { BoundClient } from "@infrabyx/contracts/machine";
import {
  createDpopKey,
  createDpopProof,
  LocalKms,
  machinePublicJwk,
  MemoryReplayStore,
  type ClientCertificate,
  type PublicJwk,
} from "@infrabyx/crypto";
import { FakeMachineIssuer } from "@infrabyx/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { createEgress } from "../../core/http.js";
import { applyKeycloakBoundClient, BoundAsker, BoundGuard, type BoundRequest } from "../bound.js";
import { clientToken } from "../machine.js";

const [QUOTE, CURE] = ["collateral.quote:read", "collateral.margin_call:cure"];
const URL_ = "https://api.example/v1/collateral/eligibility-quotes";
const key = { kms: new LocalKms(), keyId: "local:sign:udofin-bound" };
const base = { product: "UDOFIN", tenantId: "tnt_lender", company: "ent_lender" };
const dpopClient: BoundClient = { ...base, clientId: "ud-ent-lender", rights: [QUOTE, CURE] };
const certClient: BoundClient = { ...base, clientId: "grc-ent-lender", rights: [QUOTE] };
const X5T = "A".repeat(43);
const certificate = (x5tS256: string) => ({ x5tS256 }) as ClientCertificate;

let clock: number;
let idp: FakeMachineIssuer;
let asker: BoundAsker;
let guard: BoundGuard;
const now = () => clock;
const egress = () =>
  createEgress({
    port: "IDENTITY",
    adapter: "bound",
    allow: ["machine-issuer.example"],
    fetchImpl: idp.fetch,
  });
const request = async (over: Partial<BoundRequest> = {}): Promise<BoundRequest> => ({
  ...(await asker.headers({ method: "POST", url: `${URL_}?x=1` })),
  method: "POST",
  url: URL_,
  ...over,
});
const reason = (p: Promise<unknown>) =>
  p.then(
    () => "went through",
    (e: { code?: string; meta?: { reason?: string; refusal?: string } }) =>
      `${e.code} ${e.meta?.reason ?? e.meta?.refusal}`,
  );

beforeEach(async () => {
  clock = Date.parse("2026-12-29T12:00:00Z");
  const keys = [(await machinePublicJwk(key)) as unknown as PublicJwk];
  idp = new FakeMachineIssuer({
    audience: "fx-api",
    clients: [],
    bound: [
      { ...dpopClient, keys },
      { ...certClient, keys, x5tS256: X5T },
    ],
    now,
  });
  asker = new BoundAsker({
    ...key,
    issuer: idp.issuer,
    tokenUrl: idp.tokenUrl,
    clientId: dpopClient.clientId,
    egress: egress(),
    now,
  });
  guard = new BoundGuard({
    issuer: idp.issuer,
    jwksUrl: idp.jwksUrl,
    egress: egress(),
    audience: "fx-api",
    replay: new MemoryReplayStore(() => new Date(clock)),
    now,
  });
});

describe("a caller with a token bound to its key", () => {
  it("gets in for its tenant, its company and its right, and only once with one proof", async () => {
    const r = await request();
    expect(await guard.verify(r, QUOTE)).toEqual({
      clientId: dpopClient.clientId,
      product: "UDOFIN",
      right: QUOTE,
      company: "ent_lender",
      tenantId: "tnt_lender",
      binding: "dpop",
      callId: expect.any(String),
    });
    expect(await reason(guard.verify(r, QUOTE))).toBe("IPB-IDN-001 replay");
    expect(await reason(guard.verify(await request(), "collateral.pledge:write"))).toBe(
      "IPB-SEC-005 machine_right",
    );
  });

  it("a stolen token is worth nothing: no proof, the proof of another key, of another call", async () => {
    const r = await request();
    const token = r.authorization!.slice(5);
    expect(await reason(guard.verify({ ...r, dpop: undefined }, QUOTE))).toBe(
      "IPB-IDN-001 unbound",
    );
    expect(await reason(guard.verify({ ...r, authorization: `Bearer ${token}` }, QUOTE))).toBe(
      "IPB-IDN-001 unbound",
    );
    const other = createDpopProof({
      key: createDpopKey(),
      htm: "POST",
      htu: URL_,
      accessToken: token,
      now: clock,
    });
    expect(await reason(guard.verify({ ...r, dpop: other }, QUOTE))).toBe("IPB-IDN-001 jkt");
    expect(await reason(guard.verify({ ...r, url: "https://api.example/v1/other" }, QUOTE))).toBe(
      "IPB-IDN-001 htu",
    );
    expect(await reason(guard.verify({ ...r, method: "GET" }, QUOTE))).toBe("IPB-IDN-001 htm");
    clock += 120_000;
    expect(await reason(guard.verify(r, QUOTE))).toBe("IPB-IDN-001 stale");
  });

  it("refuses a token of a product, one that lives too long, and one that is bound to nothing", async () => {
    idp.lifetime = 601;
    expect(await reason(guard.verify(await request(), QUOTE))).toBe("IPB-IDN-001 machine_sign_in");
    const keys = [(await machinePublicJwk(key)) as unknown as PublicJwk];
    const right = "directory.professional:read" as const;
    idp = new FakeMachineIssuer({
      audience: "fx-api",
      clients: [{ clientId: "fx-directory", product: "FINBYX", right, keys }],
      now,
    });
    const o = { ...key, issuer: idp.issuer, tokenUrl: idp.tokenUrl, egress: egress(), now };
    const t = await clientToken({ ...o, clientId: "fx-directory" });
    const plain = { authorization: `Bearer ${t.access_token}`, method: "GET", url: URL_ };
    expect(await reason(guard.verify(plain, right))).toMatch(/^IPB-IDN-001/);
  });
});

describe("a caller with a token bound to its certificate", () => {
  it("gets in with that certificate alone", async () => {
    const o = { ...key, issuer: idp.issuer, tokenUrl: idp.tokenUrl, egress: egress(), now };
    const t = await clientToken({ ...o, clientId: certClient.clientId });
    const r = { authorization: `Bearer ${t.access_token}`, method: "GET", url: URL_ };
    expect(await guard.verify({ ...r, certificate: certificate(X5T) }, QUOTE)).toMatchObject({
      clientId: certClient.clientId,
      binding: "certificate",
    });
    expect(await reason(guard.verify(r, QUOTE))).toBe("IPB-IDN-001 unbound");
    expect(
      await reason(guard.verify({ ...r, certificate: certificate("B".repeat(43)) }, QUOTE)),
    ).toBe("IPB-IDN-001 x5t");
    // The word DPoP does not open what a certificate has to open.
    const asDpop = { ...r, authorization: `DPoP ${t.access_token}`, dpop: "x" };
    expect(await reason(guard.verify(asDpop, QUOTE))).toBe("IPB-IDN-001 unbound");
  });
});

describe("the registration", () => {
  it("refuses a client without a right, with a wrong one, and with a name for an id", async () => {
    const o = {
      baseUrl: "https://id.example",
      realm: "r",
      masterAdmin: { username: "a", password: "b" },
      audience: "fx-api",
      keys: [],
      enabled: true,
      binding: "dpop" as const,
    };
    for (const over of [{ rights: [] }, { rights: ["all"] }, { company: "A Lender Ltd" }])
      await expect(
        applyKeycloakBoundClient({ ...o, client: { ...dpopClient, ...over } }),
      ).rejects.toThrow(RangeError);
  });
});
