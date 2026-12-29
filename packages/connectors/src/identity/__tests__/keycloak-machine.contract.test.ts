// The client of a product that asks, on a real Keycloak (owner answer #391; R1-D-738): only an
// assertion signed with its KMS key gets a token, once, for one right; the token is no person's.
import { MACHINE_CALL_HEADER, type MachineRight } from "@infrabyx/contracts/machine";
import {
  generateSeedPassword,
  LocalKms,
  machinePublicJwk,
  MemoryReplayStore,
  signMachineAssertion,
  type PublicJwk,
} from "@infrabyx/crypto";
import { startService, type StartedService } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryRevocationStore } from "../common.js";
import { KeycloakIdentity, keycloakEgress } from "../keycloak.js";
import { applyKeycloakMachineClient, MachineAsker, MachineGuard } from "../machine.js";

const RIGHT: MachineRight = "directory.professional:read";
const [REALM, AUDIENCE, API] = ["ipb-machine", "hub-api", "hub-api"];
const kms = new LocalKms();
const [KEY, NEXT] = ["local:sign:machine-one", "local:sign:machine-two"];
const client = { clientId: "fx-directory", product: "FINBYX", right: RIGHT };
const masterAdmin = { username: "ipb-bootstrap", password: generateSeedPassword() };
const call = { company: "tnt_acme", method: "GET", path: "/v1/directory/professionals" };

let kc: StartedService;
let base = "";
let secrets: { clientSecret: string; adminClientSecret: string };
const issuer = () => `${base}/realms/${REALM}`;
const tokenUrl = () => `${issuer()}/protocol/openid-connect/token`;
const egress = () => keycloakEgress(base, true);
const jwk = async (keyId: string) =>
  (await machinePublicJwk({ kms, keyId })) as unknown as PublicJwk;
const set = async (keyIds: string[], enabled = true) =>
  applyKeycloakMachineClient({
    baseUrl: base,
    realm: REALM,
    masterAdmin,
    audience: AUDIENCE,
    client,
    keys: await Promise.all(keyIds.map(jwk)),
    enabled,
    allowLoopbackHttp: true,
  });
const asker = (keyId = KEY) =>
  new MachineAsker({
    kms,
    keyId,
    issuer: issuer(),
    tokenUrl: tokenUrl(),
    audience: AUDIENCE,
    clientId: client.clientId,
    right: RIGHT,
    egress: egress(),
  });
const guard = async (keyIds: string[]) =>
  new MachineGuard({
    issuer: issuer(),
    jwksUrl: `${issuer()}/protocol/openid-connect/certs`,
    egress: egress(),
    audience: AUDIENCE,
    clients: [{ ...client, keys: await Promise.all(keyIds.map(jwk)) }],
    replay: new MemoryReplayStore(),
  });
const post = async (assertion: string) =>
  (
    await egress()(tokenUrl(), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: client.clientId,
        client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        client_assertion: assertion,
      }).toString(),
    })
  ).status;

beforeAll(async () => {
  kc = await startService("keycloak", {
    ports: [8080],
    env: {
      KC_BOOTSTRAP_ADMIN_USERNAME: masterAdmin.username,
      KC_BOOTSTRAP_ADMIN_PASSWORD: masterAdmin.password,
    },
    command: ["start-dev"],
    readyLog: /Listening on/,
  });
  base = `http://${kc.host}:${kc.ports[8080]}`;
  secrets = await KeycloakIdentity.applyRealm({
    baseUrl: base,
    masterAdmin,
    allowLoopbackHttp: true,
    spec: {
      realm: REALM,
      profile: "tenant",
      apiClient: { clientId: API, redirectUris: ["http://127.0.0.1/callback"] },
      adminClientId: "ipb-admin",
      audience: AUDIENCE,
      passkeys: true,
    },
  });
  await set([KEY]);
});
afterAll(() => kc?.stop());

describe("a product signs in at another on Keycloak", () => {
  it("gets in with its own key, for its right and company, and its token is no person's", async () => {
    const h = await asker().headers(call);
    const g = await guard([KEY]);
    const r = { ...call, authorization: h.authorization, call: h[MACHINE_CALL_HEADER] };
    expect(await g.verify(r, RIGHT)).toMatchObject({ ...client, company: "tnt_acme" });
    await expect(g.verify(r, RIGHT)).rejects.toMatchObject({ meta: { reason: "replay" } });

    const people = new KeycloakIdentity({
      baseUrl: base,
      realm: REALM,
      clientId: API,
      clientSecret: secrets.clientSecret,
      adminClientId: "ipb-admin",
      adminClientSecret: secrets.adminClientSecret,
      audience: AUDIENCE,
      revocations: new MemoryRevocationStore(),
      allowLoopbackHttp: true,
    });
    await expect(people.verifyToken(h.authorization!.slice(7))).rejects.toMatchObject({
      code: "IPB-IDN-001",
      meta: { reason: "aud" },
    });
    // The service of the product itself is no machine of another one.
    const own = await people.issueToken({ subject: API, audience: AUDIENCE }, 300);
    await expect(
      g.verify({ ...r, authorization: `Bearer ${own.accessToken}` }, RIGHT),
    ).rejects.toMatchObject({ meta: { reason: "aud" } });
  });

  it("an assertion is used once, for this issuer, by a known key", async () => {
    const o = { clientId: client.clientId, audience: issuer() };
    const a = await signMachineAssertion({ kms, keyId: KEY }, o);
    expect(await post(a)).toBe(200);
    expect(await post(a)).toBeGreaterThanOrEqual(400);
    expect(await post(await signMachineAssertion({ kms, keyId: NEXT }, o))).toBeGreaterThanOrEqual(
      400,
    );
    const elsewhere = { ...o, audience: "https://else.example" };
    expect(
      await post(await signMachineAssertion({ kms, keyId: KEY }, elsewhere)),
    ).toBeGreaterThanOrEqual(400);
    const late = { kms, keyId: KEY, now: () => Date.now() - 120_000 };
    expect(await post(await signMachineAssertion(late, o))).toBeGreaterThanOrEqual(400);
  });

  it("the key changes without a gap, and a client that is switched off gets nothing", async () => {
    await set([KEY, NEXT]);
    const g = await guard([KEY, NEXT]);
    for (const k of [KEY, NEXT]) {
      const h = await asker(k).headers(call);
      const r = { ...call, authorization: h.authorization, call: h[MACHINE_CALL_HEADER] };
      expect((await g.verify(r, RIGHT)).company).toBe("tnt_acme");
    }
    await set([NEXT], false);
    await expect(asker(NEXT).headers(call)).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "refused" },
    });
  });

  it("never takes over a client of another kind", async () => {
    await expect(
      applyKeycloakMachineClient({
        baseUrl: base,
        realm: REALM,
        masterAdmin,
        audience: AUDIENCE,
        client: { ...client, clientId: API },
        keys: [await jwk(KEY)],
        enabled: true,
        allowLoopbackHttp: true,
      }),
    ).rejects.toThrow(/another kind/);
  });
});
