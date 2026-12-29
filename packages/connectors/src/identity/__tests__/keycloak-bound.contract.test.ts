// A caller from outside on a real Keycloak (PR-FBX-940, PR-FBX-94; R1-D-753): its token is bound to the
// key of its DPoP proof, or to the certificate that the proxy in front of Keycloak hands over.
import type { BoundClient } from "@infrabyx/contracts/machine";
import {
  generateSeedPassword,
  LocalKms,
  machinePublicJwk,
  MemoryReplayStore,
  readClientCertificate,
  type PublicJwk,
} from "@infrabyx/crypto";
import { edgeHeaderValueForTest, mtlsTestAuthority } from "@infrabyx/crypto/mtls-test";
import { startService, type StartedService } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyKeycloakBoundClient, BoundAsker, BoundGuard, type TokenBinding } from "../bound.js";
import { KeycloakIdentity, keycloakEgress } from "../keycloak.js";
import { clientToken } from "../machine.js";

const [REALM, AUDIENCE] = ["ipb-bound", "fx-api"];
const RIGHT = "collateral.quote:read";
const URL_ = "https://api.example/v1/collateral/eligibility-quotes";
const key = { kms: new LocalKms(), keyId: "local:sign:bound-one" };
const party = { tenantId: "tnt_lender", company: "ent_lender", rights: [RIGHT] };
const byKey: BoundClient = { ...party, clientId: "ud-ent-lender", product: "UDOFIN" };
const byCert: BoundClient = { ...party, clientId: "grc-ent-lender", product: "OTHER_GRC" };
const masterAdmin = { username: "ipb-bootstrap", password: generateSeedPassword() };
const ca = mtlsTestAuthority();
const [mine, another] = [ca.issue({ CN: "grc one" }), ca.issue({ CN: "grc two" })];
const certificate = (pem: string) => {
  const r = readClientCertificate({ header: edgeHeaderValueForTest(pem) });
  if (!r.ok) throw new Error(r.reason);
  return r.certificate;
};

let kc: StartedService;
let base = "";
const issuer = () => `${base}/realms/${REALM}`;
const tokenUrl = () => `${issuer()}/protocol/openid-connect/token`;
const egress = () => keycloakEgress(base, true);
const signer = (clientId: string) => ({
  ...key,
  issuer: issuer(),
  tokenUrl: tokenUrl(),
  clientId,
  egress: egress(),
});
const set = async (client: BoundClient, binding: TokenBinding, enabled = true) =>
  applyKeycloakBoundClient({
    baseUrl: base,
    realm: REALM,
    masterAdmin,
    audience: AUDIENCE,
    client,
    binding,
    keys: [(await machinePublicJwk(key)) as unknown as PublicJwk],
    enabled,
    allowLoopbackHttp: true,
  });
const guard = () =>
  new BoundGuard({
    issuer: issuer(),
    jwksUrl: `${issuer()}/protocol/openid-connect/certs`,
    egress: egress(),
    audience: AUDIENCE,
    replay: new MemoryReplayStore(),
  });

beforeAll(async () => {
  kc = await startService("keycloak", {
    ports: [8080],
    env: {
      KC_BOOTSTRAP_ADMIN_USERNAME: masterAdmin.username,
      KC_BOOTSTRAP_ADMIN_PASSWORD: masterAdmin.password,
    },
    // As behind a proxy that ends TLS and hands over the certificate of the caller.
    command: [
      "start-dev",
      "--spi-x509cert-lookup--provider=haproxy",
      "--spi-x509cert-lookup--haproxy--ssl-client-cert=x-client-cert",
    ],
    readyLog: /Listening on/,
  });
  base = `http://${kc.host}:${kc.ports[8080]}`;
  await KeycloakIdentity.applyRealm({
    baseUrl: base,
    masterAdmin,
    allowLoopbackHttp: true,
    spec: {
      realm: REALM,
      profile: "tenant",
      apiClient: { clientId: AUDIENCE, redirectUris: ["http://127.0.0.1/callback"] },
      adminClientId: "ipb-admin",
      audience: AUDIENCE,
      passkeys: true,
    },
  });
  await set(byKey, "dpop");
  await set(byCert, "certificate");
});
afterAll(() => kc?.stop());

describe("a caller with a bound token on Keycloak", () => {
  it("bound to its key: the token names tenant, company and rights, and holds with the proof alone", async () => {
    const h = await new BoundAsker(signer(byKey.clientId)).headers({ method: "POST", url: URL_ });
    const r = { ...h, method: "POST", url: URL_ };
    const g = guard();
    expect(await g.verify(r, RIGHT)).toMatchObject({
      clientId: byKey.clientId,
      product: "UDOFIN",
      tenantId: party.tenantId,
      company: party.company,
      binding: "dpop",
    });
    await expect(g.verify(r, RIGHT)).rejects.toMatchObject({ meta: { reason: "replay" } });
    const plain = { ...r, authorization: h.authorization.replace("DPoP", "Bearer") };
    await expect(g.verify(plain, RIGHT)).rejects.toMatchObject({ meta: { reason: "unbound" } });
  });

  it("without a proof this client gets no token, and none when it is switched off", async () => {
    await expect(clientToken(signer(byKey.clientId))).rejects.toMatchObject({
      meta: { reason: "refused" },
    });
    await set(byKey, "dpop", false);
    await expect(
      new BoundAsker(signer(byKey.clientId)).headers({ method: "POST", url: URL_ }),
    ).rejects.toMatchObject({ meta: { reason: "refused" } });
  });

  it("bound to its certificate: another certificate, or none, does not open it", async () => {
    // HAProxy's `ssl_c_der,base64`: the DER in base64, on one line.
    const der = mine.der.toString("base64");
    const t = await clientToken(signer(byCert.clientId), { "x-client-cert": der });
    const r = { authorization: `Bearer ${t.access_token}`, method: "GET", url: URL_ };
    const g = guard();
    expect(await g.verify({ ...r, certificate: certificate(mine.certPem) }, RIGHT)).toMatchObject({
      clientId: byCert.clientId,
      binding: "certificate",
    });
    await expect(
      g.verify({ ...r, certificate: certificate(another.certPem) }, RIGHT),
    ).rejects.toMatchObject({ meta: { reason: "x5t" } });
    await expect(g.verify(r, RIGHT)).rejects.toMatchObject({ meta: { reason: "unbound" } });
    await expect(clientToken(signer(byCert.clientId))).rejects.toMatchObject({
      meta: { reason: "refused" },
    });
  });
});
