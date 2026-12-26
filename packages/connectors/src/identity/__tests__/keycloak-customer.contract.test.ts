// IDENTITY hermetic leg, customer sign-in on Keycloak 26.8.1 with the `ipb-customer-otp` extension
// (R1-D-19): the image is built from infra/keycloak/customer-otp (the pinned Keycloak plus the
// extension compiled against its own jars), the customer realm is applied with
// `applyCustomerRealm`, and the shared customer cases run against it. Then the realm read-back,
// the extension's own refusals, the image's breached-password list (PR-LDC-04, R1-D-83), and the
// refusal of a realm without the extension.
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CustomerIdentityPort } from "@infrabyx/contracts/ports";
import { generateSeedPassword, MemoryReplayStore } from "@infrabyx/crypto";
import { defineContractSuite, startService, type StartedService } from "@infrabyx/testing";
import { testBrowser } from "../../__tests__/chromium.js";
import { MemoryRevocationStore } from "../common.js";
import { customerIdentitySettings, MemoryCustomerAuthStore } from "../customer.js";
import {
  KEYCLOAK_PASSWORD_BLACKLIST,
  KeycloakIdentity,
  keycloakPasswordPolicy,
} from "../keycloak.js";
import {
  KeycloakCustomerIdentity,
  keycloakCustomerRealmSettings,
  keycloakCustomerUsername,
} from "../keycloak-customer.js";
import { testHasher } from "./hash-mode.js";
import { capturingSender, testDevice } from "./dpop-device.js";
import { customerCases } from "./customer.cases.js";
import { customerFactorsLive } from "./keycloak-factors.live.js";

const REALM = "ipb-customers";
const ROLES = ["IPB_CUSTOMER"] as const;
const admin = { username: "ipb-bootstrap", password: generateSeedPassword() };
const context = fileURLToPath(
  new URL("../../../../../infra/keycloak/customer-otp", import.meta.url),
);

let kc: StartedService;
let base = "";
let secrets = { clientSecret: "", adminClientSecret: "" };
const store = new MemoryCustomerAuthStore();
const replay = new MemoryReplayStore();
const revocations = new MemoryRevocationStore();
const mail = capturingSender();
const spec = {
  realm: REALM,
  apiClientId: "ipb-customer-api",
  adminClientId: "ipb-customer-admin",
  audience: "ipb-customer-api",
  customerRoles: ROLES,
};

beforeAll(async () => {
  kc = await startService("keycloak", {
    ports: [8080],
    env: {
      KC_BOOTSTRAP_ADMIN_USERNAME: admin.username,
      KC_BOOTSTRAP_ADMIN_PASSWORD: admin.password,
    },
    command: ["start-dev"],
    readyLog: /Listening on/,
    build: { context },
    configure: (c) => c.withStartupTimeout(240_000),
  });
  base = `http://${kc.host}:${kc.ports[8080]}`;
  secrets = await KeycloakCustomerIdentity.applyCustomerRealm({
    baseUrl: base,
    masterAdmin: admin,
    allowLoopbackHttp: true,
    spec,
  });
});
afterAll(async () => {
  await kc?.stop();
});

const adapter = () =>
  new KeycloakCustomerIdentity({
    baseUrl: base,
    realm: REALM,
    clientId: spec.apiClientId,
    clientSecret: secrets.clientSecret,
    adminClientId: spec.adminClientId,
    adminClientSecret: secrets.adminClientSecret,
    audience: spec.audience,
    store,
    // As a product runs it from R1-D-656 on: nothing of the login in the row of a code.
    hasher: testHasher(),
    replay,
    revocations,
    sender: mail.sender,
    customerRoles: ROLES,
    allowLoopbackHttp: true,
  });

customerFactorsLive(() => ({ base, admin }), testBrowser());

describe("@IPB-01-15 IDENTITY hermetic leg: customer sign-in on keycloak 26.8.1 + ipb-customer-otp", () => {
  defineContractSuite<CustomerIdentityPort>(
    "IDENTITY",
    adapter,
    [
      {
        name: "customer realm settings read back equal to the customer profile (IPB-02-03, C-12)",
        async run(p) {
          expect(await (p as KeycloakCustomerIdentity).readRealmSettings()).toStrictEqual(
            keycloakCustomerRealmSettings(customerIdentitySettings()),
          );
        },
      },
      ...customerCases({ inbox: mail.inbox, nativeBinding: true, roles: ROLES, pauseMs: 1_200 }),
    ],
    { leg: "hermetic" },
  );

  const token = (form: Record<string, string>, dpop?: string) =>
    fetch(`${base}/realms/${REALM}/protocol/openid-connect/token`, {
      method: "POST",
      headers: dpop ? { dpop } : {},
      body: new URLSearchParams(form),
    });
  const htu = () => `${base}/realms/${REALM}/protocol/openid-connect/token`;

  it("a second login leads to the same account, and takes over when the first is removed (PR-EQ-013)", async () => {
    const own = new MemoryCustomerAuthStore();
    const notices: string[] = [];
    const p = new KeycloakCustomerIdentity({
      baseUrl: base,
      realm: REALM,
      clientId: spec.apiClientId,
      clientSecret: secrets.clientSecret,
      adminClientId: spec.adminClientId,
      adminClientSecret: secrets.adminClientSecret,
      audience: spec.audience,
      store: own,
      replay,
      revocations,
      sender: { ...mail.sender, notice: async (m) => void notices.push(m.event) },
      customerRoles: ROLES,
      allowLoopbackHttp: true,
      secondLogin: true,
      holdsNoRecord: async ({ userId }) => userId !== "",
    });
    // The resend interval is another test's business.
    const noWait = () => (own as unknown as { guards: Map<string, unknown> }).guards.clear();
    const phone = { channel: "sms" as const, login: "+919800004321" };
    const email = { channel: "email" as const, login: "second.login@example.test" };
    const d = testDevice();
    const proof = () => d.proof("POST", htu());
    const signIn = async (r: { channel: "sms" | "email"; login: string }) => {
      noWait();
      const c = await p.startChallenge({ tenantId: "tnt_2l", ...r, dpopProof: proof() });
      const s = await p.verifyChallenge({
        tenantId: "tnt_2l",
        challengeId: c.challengeId,
        code: mail.inbox.get(r.login)!,
        dpopProof: proof(),
      });
      const url = "https://api.example.test/v1/me";
      return p.verifyRequest({
        authorization: `DPoP ${s.accessToken}`,
        dpopProof: d.proof("GET", url, { accessToken: s.accessToken }),
        method: "GET",
        url,
        fresh: true,
      });
    };
    // The address was typed once and never proved: that account is closed below (#340 (2)).
    await p.startChallenge({ tenantId: "tnt_2l", ...email, dpopProof: proof() });
    let claims = await signIn(phone);
    const { sub } = claims;
    noWait();
    const pair = { current: phone, added: email };
    const c = await p.startLoginLink({ claims, ...pair, dpopProof: proof() });
    await p.confirmLoginLink({
      claims,
      ...pair,
      challengeId: c.challengeId,
      currentCode: mail.inbox.get(phone.login)!,
      addedCode: mail.inbox.get(email.login)!,
      dpopProof: proof(),
    });
    claims = await signIn(email);
    expect(claims.sub).toBe(sub);
    // An account someone did sign in to is never closed.
    const other = { channel: "email" as const, login: "third.login@example.test" };
    const theirs = await signIn(other);
    const me = await signIn({ channel: "sms", login: "+919800004322" });
    noWait();
    const taken = { current: { channel: "sms" as const, login: "+919800004322" }, added: other };
    const t = await p.startLoginLink({ claims: me, ...taken, dpopProof: proof() });
    await expect(
      p.confirmLoginLink({
        claims: me,
        ...taken,
        challengeId: t.challengeId,
        currentCode: mail.inbox.get("+919800004322")!,
        addedCode: mail.inbox.get(other.login)!,
        dpopProof: proof(),
      }),
    ).rejects.toMatchObject({ meta: { reason: "login_taken" } });
    expect((await signIn(other)).sub).toBe(theirs.sub);
    claims = await signIn(email);
    noWait();
    const gone = { removed: phone, stays: email };
    const u = await p.startLoginUnlink({ claims, ...gone, dpopProof: proof() });
    expect(
      await p.confirmLoginUnlink({
        claims,
        ...gone,
        challengeId: u.challengeId,
        code: mail.inbox.get(email.login)!,
        dpopProof: proof(),
      }),
    ).toEqual({ noticed: true });
    expect((await signIn(email)).sub).toBe(sub);
    expect((await signIn(phone)).sub).not.toBe(sub);
    expect(notices).toEqual(["login_linked", "login_linked", "login_unlinked", "login_unlinked"]);
  });

  it("the extension: no code without the API client's secret, without DPoP, or for a public client", async () => {
    const p = adapter();
    const login = "+919800001234";
    // Creates the account through the adapter, then talks to the token endpoint directly.
    await p
      .startChallenge({
        tenantId: "tnt_x",
        channel: "sms",
        login,
        dpopProof: testDevice().proof("POST", htu()),
      })
      .catch(() => undefined);
    const username = keycloakCustomerUsername("tnt_x", login);
    const r1 = await token(
      { grant_type: "password", client_id: spec.apiClientId, username, ipb_otp_step: "send" },
      testDevice().proof("POST", htu()),
    );
    expect(r1.status).toBe(401);
    const r2 = await token({
      grant_type: "password",
      client_id: spec.apiClientId,
      client_secret: secrets.clientSecret,
      username,
      ipb_otp_step: "send",
    });
    expect(r2.status).toBe(400);
    expect(((await r2.json()) as { error_description: string }).error_description).toMatch(/DPoP/);
    // A verify without the code's challenge is refused.
    const r3 = await token(
      {
        grant_type: "password",
        client_id: spec.apiClientId,
        client_secret: secrets.clientSecret,
        username,
        ipb_otp_step: "verify",
        ipb_otp_challenge: "x".repeat(22),
        ipb_otp_code: "123456",
      },
      testDevice().proof("POST", htu()),
    );
    expect(r3.status).toBe(401);
    expect(await r3.text()).not.toMatch(/access_token/);
  });

  it("the image carries the breached-password list: a realm applied with it refuses a listed password (PR-LDC-04)", async () => {
    const realm = "ipb-blacklist";
    const s = await KeycloakIdentity.applyRealm({
      baseUrl: base,
      masterAdmin: admin,
      allowLoopbackHttp: true,
      spec: {
        realm,
        profile: "tenant",
        apiClient: { clientId: "ipb-bl-api", redirectUris: ["http://127.0.0.1/callback"] },
        adminClientId: "ipb-bl-admin",
        audience: "ipb-bl-api",
        passkeys: false,
        passwordBlacklist: KEYCLOAK_PASSWORD_BLACKLIST,
      },
    });
    const p = new KeycloakIdentity({
      baseUrl: base,
      realm,
      clientId: "ipb-bl-api",
      clientSecret: s.clientSecret,
      adminClientId: "ipb-bl-admin",
      adminClientSecret: s.adminClientSecret,
      audience: "ipb-bl-api",
      revocations,
      allowLoopbackHttp: true,
    });
    expect((await p.readRealmSettings()).passwordPolicy).toBe(
      keycloakPasswordPolicy(KEYCLOAK_PASSWORD_BLACKLIST),
    );
    const user = `bl.${Date.now()}@example.test`;
    await p.provisionUser({
      email: user,
      displayName: "Blacklist Check",
      tenantId: "tnt_a",
      roles: ["ORG_MEMBER"],
      password: { value: generateSeedPassword(), temporary: false },
      mfaRequired: false,
    });
    // On the list (12+ characters, so only the list refuses it), and in another case.
    for (const listed of ["123qweasdzxc", "QwertyQwerty"])
      await expect(p.setPassword(user, listed, false)).rejects.toMatchObject({
        code: "IPB-PORT-002",
        meta: { status: 400 },
      });
    await expect(p.setPassword(user, generateSeedPassword(), false)).resolves.toBeUndefined();
  });

  it("the stock image is refused: applyCustomerRealm needs the extension", async () => {
    const stock = await startService("keycloak", {
      ports: [8080],
      env: {
        KC_BOOTSTRAP_ADMIN_USERNAME: admin.username,
        KC_BOOTSTRAP_ADMIN_PASSWORD: admin.password,
      },
      command: ["start-dev"],
      readyLog: /Listening on/,
      configure: (c) => c.withStartupTimeout(240_000),
    });
    try {
      await expect(
        KeycloakCustomerIdentity.applyCustomerRealm({
          baseUrl: `http://${stock.host}:${stock.ports[8080]}`,
          masterAdmin: admin,
          allowLoopbackHttp: true,
          spec,
        }),
      ).rejects.toMatchObject({ code: "IPB-PORT-002" });
    } finally {
      await stock.stop();
    }
  });
});
