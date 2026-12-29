// IDENTITY hermetic leg: Keycloak 26.8.1 in dev mode (PL2 plan §6.5). The realm is applied from
// `ipbRealm` with a generated bootstrap admin, then the adapter runs with its own service accounts.
// A test-only login driver walks the real login pages: provision → password → forced password
// change → TOTP enrolment (@IPB-02-31 first-login), an MFA login, the API MFA guard
// (@IPB-02-AT-02, API half), SCIM de-provisioning with old tokens refused (@IPB-02-05), revocation,
// back-channel logout, token verification rules (C-11) and the JWKS cache across an IdP outage.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  IdentityBrokerAdmin,
  IdentityPort,
  IdentitySessionRefresh,
  SecretRef,
} from "@infrabyx/contracts/ports";
import { mfaFloor } from "@infrabyx/contracts";
import { generateSeedPassword, randomBytes, toHex } from "@infrabyx/crypto";
import {
  defineContractSuite,
  identityBrokerContractCases,
  identityRefreshContractCases,
  KeycloakLoginDriver,
  keycloakTotpSecret,
  startService,
  totp,
  type StartedService,
} from "@infrabyx/testing";
import { assertMfaForRoles, MemoryRevocationStore } from "../common.js";
import {
  KEYCLOAK_IPB_SETTINGS,
  KEYCLOAK_MFA_MARKER_ROLE,
  KEYCLOAK_SESSION_PROFILES,
  KeycloakIdentity,
} from "../keycloak.js";

const REALM = "ipb-contract";
const API = "ipb-api";
const AUDIENCE = "ipb-api";
const pw = () => generateSeedPassword();
const admin = { username: "ipb-bootstrap", password: pw() };

let kc: StartedService;
let base = "";
let secrets = { clientSecret: "", adminClientSecret: "" };
let spec: Parameters<typeof KeycloakIdentity.applyRealm>[0]["spec"];
let logoutServer: Server;
const logoutTokens: string[] = [];
const revocations = new MemoryRevocationStore();
/** The broker client secret behind `secret://memory/idp/contract#client_secret` (R1-D-78). */
const BROKER_SECRET = pw();
const brokerSecret = async (ref: SecretRef) => {
  if (ref.adapter !== "memory" || ref.key !== "client_secret") throw new Error("unknown secret");
  return BROKER_SECRET;
};

beforeAll(async () => {
  logoutServer = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      const t = new URLSearchParams(body).get("logout_token");
      if (t) logoutTokens.push(t);
      res.writeHead(200).end();
    });
  });
  await new Promise<void>((r) => logoutServer.listen(0, "0.0.0.0", r));
  const hookPort = (logoutServer.address() as AddressInfo).port;

  kc = await startService("keycloak", {
    ports: [8080],
    env: {
      KC_BOOTSTRAP_ADMIN_USERNAME: admin.username,
      KC_BOOTSTRAP_ADMIN_PASSWORD: admin.password,
    },
    command: ["start-dev"],
    readyLog: /Listening on/,
    configure: (c) =>
      c.withExtraHosts([{ host: "host.docker.internal", ipAddress: "host-gateway" }]),
  });
  base = `http://${kc.host}:${kc.ports[8080]}`;
  spec = {
    realm: REALM,
    profile: "tenant",
    apiClient: {
      clientId: API,
      redirectUris: ["http://127.0.0.1/callback"],
      backchannelLogoutUrl: `http://host.docker.internal:${hookPort}/logout`,
    },
    adminClientId: "ipb-admin",
    audience: AUDIENCE,
    passkeys: true,
    identityBrokers: true,
    signInEventDays: 30,
    emailAsUsername: true,
  };
  secrets = await KeycloakIdentity.applyRealm({
    baseUrl: base,
    masterAdmin: admin,
    allowLoopbackHttp: true,
    spec,
  });
});
afterAll(async () => {
  await kc?.stop();
  await new Promise((r) => logoutServer?.close(r));
});

const adapter = () =>
  new KeycloakIdentity({
    baseUrl: base,
    realm: REALM,
    clientId: API,
    clientSecret: secrets.clientSecret,
    adminClientId: "ipb-admin",
    adminClientSecret: secrets.adminClientSecret,
    audience: AUDIENCE,
    revocations,
    resolveSecret: brokerSecret,
    allowLoopbackHttp: true,
  });
const issuer = () => `${base}/realms/${REALM}`;
const email = (n: string) => `${n}.${toHex(randomBytes(4))}@example.test`;

/** Log in with a password (and TOTP when asked); returns the access token. */
async function loginWith(
  p: KeycloakIdentity,
  username: string,
  password: string,
  otpSecret?: Uint8Array,
  exchangeDelayMs = 0,
): Promise<string> {
  const r = await new KeycloakLoginDriver(issuer(), API).login((page) => {
    if (page === "login") return { username, password, credentialId: "" };
    if (page === "otp" && otpSecret) return { otp: totp(otpSecret) };
    throw new Error(`unexpected page ${page}`);
  });
  if (exchangeDelayMs) await new Promise((res) => setTimeout(res, exchangeDelayMs));
  return (
    await p.authenticate({
      kind: "oidc_code",
      value: r.code,
      redirectUri: r.redirectUri,
      codeVerifier: r.codeVerifier,
    })
  ).accessToken;
}

const tamper = (jwt: string) => {
  const [h, p, s] = jwt.split(".") as [string, string, string];
  const sig = Buffer.from(s, "base64url");
  sig.writeUInt8(sig.readUInt8(0) ^ 0x01, 0);
  return `${h}.${p}.${sig.toString("base64url")}`;
};

describe("@IPB-01-15 IDENTITY hermetic leg: keycloak 26.8.1", () => {
  defineContractSuite<IdentityPort>(
    "IDENTITY",
    adapter,
    [
      {
        name: "realm settings read back equal to the IPB values (IPB-02-03, C-12)",
        async run(p) {
          expect(await (p as KeycloakIdentity).readRealmSettings()).toEqual({
            ...KEYCLOAK_IPB_SETTINGS,
            ...KEYCLOAK_SESSION_PROFILES.tenant,
          });
        },
      },
      {
        name: "@IPB-02-31 first login forces a password change and MFA enrolment; @IPB-02-AT-02 the API refuses a privileged token without MFA",
        async run(p) {
          const kp = p as KeycloakIdentity;
          const user = email("admin");
          const first = pw();
          const second = pw();
          await kp.provisionUser({
            email: user,
            displayName: "Tenant Admin",
            tenantId: "tnt_a",
            roles: ["ORG_ADMIN"],
            password: { value: first, temporary: true },
            mfaRequired: true,
          });
          let secret: Uint8Array = new Uint8Array();
          const r = await new KeycloakLoginDriver(issuer(), API).login((page, html) => {
            if (page === "login") return { username: user, password: first, credentialId: "" };
            if (page === "update_password")
              return { "password-new": second, "password-confirm": second };
            if (page === "configure_totp") {
              secret = keycloakTotpSecret(html);
              return {
                totp: totp(secret),
                totpSecret: new TextDecoder().decode(secret),
                userLabel: "contract",
              };
            }
            throw new Error(`unexpected page ${page}`);
          });
          // Keycloak orders required actions by priority: TOTP enrolment, then the password change.
          expect(r.pages).toEqual(["login", "configure_totp", "update_password"]);
          const firstToken = (
            await kp.authenticate({
              kind: "oidc_code",
              value: r.code,
              redirectUri: r.redirectUri,
              codeVerifier: r.codeVerifier,
            })
          ).accessToken;
          const claims = await kp.verifyToken(firstToken);
          expect(claims).toMatchObject({ tid: "tnt_a", typ: "user", roles: ["ORG_ADMIN"] });
          // Enrolment is not an MFA login: the API guard refuses the privileged role.
          expect(claims.mfa).toBe(false);
          expect(() => assertMfaForRoles(claims)).toThrow(
            expect.objectContaining({ code: "IPB-SEC-001" }),
          );
          // The next login asks for the TOTP and the token carries amr otp. A code is accepted
          // once, so wait for the next 30 s window after the enrolment code.
          await new Promise((res) => setTimeout(res, 30_500 - (Date.now() % 30_000)));
          // The code is exchanged seconds after the TOTP step, as a slow client would: `amr`
          // still carries otp (a zero reference max age dropped it after the same second).
          const mfaToken = await loginWith(kp, user, second, secret, 2_500);
          const mfa = await kp.verifyToken(mfaToken);
          expect(mfa.mfa).toBe(true);
          expect(() => assertMfaForRoles(mfa)).not.toThrow();
          const u = await kp.getUser(claims.sub);
          expect(u).toMatchObject({
            email: user,
            tenantId: "tnt_a",
            roles: ["ORG_ADMIN"],
            mfaEnrolled: true,
          });
        },
      },
      {
        name: "@IPB-02-05 SCIM create, update and deactivate; the old token is refused at once",
        async run(p) {
          const kp = p as KeycloakIdentity;
          const user = email("scim");
          const password = pw();
          const ext = `ext-${toHex(randomBytes(4))}`;
          expect(
            await kp.scimSync([
              {
                op: "create",
                user: {
                  externalId: ext,
                  email: user,
                  displayName: "Scim User",
                  tenantId: "tnt_a",
                  roles: ["ORG_MEMBER"],
                  password: { value: password, temporary: false },
                  mfaRequired: false,
                },
              },
            ]),
          ).toEqual([{ externalId: ext, ok: true }]);
          const token = await loginWith(kp, user, password);
          const c = await kp.verifyToken(token);
          expect(c.roles).toEqual(["ORG_MEMBER"]);
          expect(
            await kp.scimSync([
              { op: "update", externalId: ext, patch: { displayName: "Renamed" } },
            ]),
          ).toEqual([{ externalId: ext, ok: true }]);
          expect((await kp.getUser(c.sub)).displayName).toBe("Renamed");
          // The session's own display name, tenant checked; nothing else read out (PR-FBX-989).
          expect(await kp.displayNameOf({ sub: c.sub, tid: c.tid })).toBe("Renamed");
          await expect(kp.displayNameOf({ sub: c.sub, tid: "tnt_b" })).rejects.toMatchObject({
            code: "IPB-IDN-001",
            meta: { reason: "tenant_mismatch" },
          });
          // Names of a tenant's people; another tenant's and an unknown id are left out (PR-FBX-108).
          expect(await kp.displayNamesOf(c.tid, [c.sub, c.sub, "nobody", "../users"])).toEqual({
            [c.sub]: "Renamed",
          });
          expect(await kp.displayNamesOf("tnt_b", [c.sub])).toEqual({});
          // A leaver whose roles change in the same message stays off, under the new name: asking
          // for a factor must not write an older copy of the account back.
          expect(
            await kp.scimSync([
              {
                op: "update",
                externalId: ext,
                patch: { displayName: "Leaver", roles: ["ORG_ADMIN"], enabled: false },
              },
            ]),
          ).toEqual([{ externalId: ext, ok: true }]);
          expect(await kp.getUser(c.sub)).toMatchObject({
            displayName: "Leaver",
            enabled: false,
            roles: ["ORG_ADMIN"],
          });
          const at = { email: user, tenantId: "tnt_a" };
          expect(await kp.findUser(at)).toMatchObject({ enabled: false });
          expect(await kp.scimSync([{ op: "deactivate", externalId: ext }])).toEqual([
            { externalId: ext, ok: true },
          ]);
          await expect(kp.verifyToken(token)).rejects.toMatchObject({ code: "IPB-IDN-001" });
          expect((await kp.getUser(c.sub)).enabled).toBe(false);
          expect(await kp.scimSync([{ op: "deactivate", externalId: "ext-missing" }])).toEqual([
            { externalId: "ext-missing", ok: false, error: "IPB-PORT-001" },
          ]);
        },
      },
      {
        name: "revokeSessions and back-channel logout refuse the old tokens (PR-012)",
        async run(p) {
          const kp = p as KeycloakIdentity;
          const user = email("revoke");
          const password = pw();
          const { id } = await kp.provisionUser({
            email: user,
            displayName: "Revoke Me",
            tenantId: "tnt_b",
            roles: ["ORG_MAKER"],
            password: { value: password, temporary: false },
            mfaRequired: false,
          });
          const t1 = await loginWith(kp, user, password);
          await kp.verifyToken(t1);
          expect((await kp.revokeSessions(id)).revoked).toBeGreaterThanOrEqual(1);
          await expect(kp.verifyToken(t1)).rejects.toMatchObject({ code: "IPB-IDN-001" });
          // A new login after the revocation works; a back-channel logout then revokes its session.
          await new Promise((r) => setTimeout(r, 1100));
          const t2 = await loginWith(kp, user, password);
          const c2 = await kp.verifyToken(t2);
          const before = logoutTokens.length;
          await adminCall("DELETE", `/sessions/${c2.sid}`);
          for (let i = 0; i < 50 && logoutTokens.length === before; i++)
            await new Promise((r) => setTimeout(r, 100));
          expect(logoutTokens.length).toBeGreaterThan(before);
          expect(await kp.handleLogoutToken(logoutTokens.at(-1)!)).toMatchObject({
            sid: c2.sid,
            sub: id,
          });
          await expect(kp.verifyToken(t2)).rejects.toMatchObject({ code: "IPB-IDN-001" });
          await expect(kp.handleLogoutToken(t2)).rejects.toMatchObject({ code: "IPB-IDN-001" });
        },
      },
      {
        name: "verifyToken refuses tampered tokens, other issuers and algorithms (C-11, IPB-IDN-001)",
        async run(p) {
          const { access_token } = await masterToken();
          await expect(p.verifyToken(access_token)).rejects.toMatchObject({ code: "IPB-IDN-001" });
          const svc = await p.issueToken({ subject: API, audience: AUDIENCE }, 300);
          await expect(p.verifyToken(tamper(svc.accessToken))).rejects.toMatchObject({
            code: "IPB-IDN-001",
          });
          await expect(p.verifyToken("a.b")).rejects.toMatchObject({ code: "IPB-IDN-001" });
        },
      },
      {
        name: "issueToken: client credentials give a platform service principal",
        method: "issueToken",
        async run(p) {
          const t = await p.issueToken({ subject: API, audience: AUDIENCE }, 300);
          expect(await p.verifyToken(t.accessToken)).toMatchObject({
            typ: "service",
            tid: "platform",
          });
          await expect(
            p.issueToken({ subject: API, audience: "someone-else" }, 300),
          ).rejects.toMatchObject({ code: "IPB-PORT-003" });
        },
      },
      {
        name: "issueToken with an actor (RFC 8693 act) is declared unsupported (PL2-D-55)",
        async run(p) {
          await expect(
            p.issueToken({ subject: "usr_x", audience: AUDIENCE, actor: "usr_ops" }, 300),
          ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "unsupported" } });
          await expect(p.authenticate({ kind: "saml", value: "x" })).rejects.toMatchObject({
            meta: { reason: "unsupported" },
          });
        },
      },
      {
        name: "linkFederation records the external identity",
        async run(p) {
          await adminCall("POST", "/identity-provider/instances", {
            alias: "partner",
            providerId: "oidc",
            enabled: true,
            config: {
              clientId: "x",
              clientSecret: "x",
              authorizationUrl: "https://partner.example.test/auth",
              tokenUrl: "https://partner.example.test/token",
            },
          });
          const { id } = await p.provisionUser({
            email: email("fed"),
            displayName: "Fed User",
            tenantId: "tnt_a",
            roles: ["ORG_MEMBER"],
            mfaRequired: false,
          });
          await p.linkFederation(id, { alias: "partner", subject: "partner-123" });
          const links = (await adminCall("GET", `/users/${id}/federated-identity`)) as Array<{
            identityProvider: string;
            userId: string;
          }>;
          expect(links).toEqual([
            expect.objectContaining({ identityProvider: "partner", userId: "partner-123" }),
          ]);
        },
      },
    ],
    { leg: "hermetic" },
  );

  // The refresh grant under the realm's rotation (PR-LDC-03, R1-D-77): a real login per session.
  defineContractSuite<IdentitySessionRefresh>(
    "IDENTITY",
    adapter,
    identityRefreshContractCases(
      {
        async signIn() {
          const p = adapter();
          const user = email("refresh");
          const password = pw();
          await p.provisionUser({
            email: user,
            displayName: "Refresh User",
            tenantId: "tnt_a",
            roles: ["ORG_MEMBER"],
            password: { value: password, temporary: false },
            mfaRequired: false,
          });
          const r = await new KeycloakLoginDriver(issuer(), API).login((page) => {
            if (page === "login") return { username: user, password, credentialId: "" };
            throw new Error(`unexpected page ${page}`);
          });
          const t = await p.authenticate({
            kind: "oidc_code",
            value: r.code,
            redirectUri: r.redirectUri,
            codeVerifier: r.codeVerifier,
          });
          if (!t.refreshToken) throw new Error("the realm issued no refresh token");
          return { refreshToken: t.refreshToken };
        },
      },
      // Keycloak compares a refresh token's issue time with the session's last refresh in seconds.
      { pauseMs: 1100 },
    ),
    { leg: "hermetic" },
  );

  // Tenant SSO brokers (PR-LDC-09, R1-D-78). Keycloak reads the discovery and metadata documents
  // itself (`import-config`), so they are its own master realm's, on its loopback address. A first
  // brokered login is answered from what Keycloak would run: the broker's first-login flow as the
  // realm holds it (applied by `applyRealm` with `identityBrokers`). The tenant guard on brokered
  // sessions needs a token Keycloak signs after a real brokered login, so it is unit-tested only.
  defineContractSuite<IdentityBrokerAdmin>(
    "IDENTITY",
    adapter,
    identityBrokerContractCases({
      tenants: ["tnt_a", "tnt_b"],
      oidc: {
        discoveryUrl: "http://localhost:8080/realms/master/.well-known/openid-configuration",
        clientId: "tenant-sso",
        clientSecretRef: "secret://memory/idp/contract#client_secret",
        secretValue: BROKER_SECRET,
      },
      saml: { metadataUrl: "http://localhost:8080/realms/master/protocol/saml/descriptor" },
      async brokerSignIn(_p, alias, user) {
        const rep = (await adminCall("GET", `/identity-provider/instances/${alias}`)) as {
          enabled?: boolean;
          trustEmail?: boolean;
          firstBrokerLoginFlowAlias?: string;
        };
        const flow = encodeURIComponent(rep.firstBrokerLoginFlowAlias ?? "");
        const steps = (
          (await adminCall("GET", `/authentication/flows/${flow}/executions`)) as Array<{
            providerId?: string;
            requirement?: string;
          }>
        )
          .filter((e) => e.requirement !== "DISABLED")
          .map((e) => e.providerId);
        if (rep.enabled === false) return "refused";
        if (user.existingIn === undefined)
          return steps.includes("idp-create-user-if-unique") ? "linked" : "refused";
        return steps.includes("idp-detect-existing-broker-user") ? "linked" : "refused";
      },
    }),
    { leg: "hermetic" },
  );

  it("a person sees and ends their own sessions, reads their history and removes a factor (PR-EQ-007, PR-EQ-015)", async () => {
    const p = adapter();
    const user = email("own");
    const password = pw();
    await p.provisionUser({
      email: user,
      displayName: "Own Sessions",
      tenantId: "tnt_a",
      roles: ["ORG_MEMBER"],
      password: { value: password, temporary: false },
      mfaRequired: false,
    });
    const signIn = async (wrongFirst = false) => {
      let wrong = wrongFirst;
      const r = await new KeycloakLoginDriver(issuer(), API).login((page, html) => {
        if (page === "login") {
          const value = wrong ? pw() : password;
          wrong = false;
          return { username: user, password: value, credentialId: "" };
        }
        if (page === "configure_totp") {
          const secret = keycloakTotpSecret(html);
          return {
            totp: totp(secret),
            totpSecret: new TextDecoder().decode(secret),
            userLabel: "Phone",
          };
        }
        throw new Error(`unexpected page ${page}`);
      });
      const t = await p.authenticate({
        kind: "oidc_code",
        value: r.code,
        redirectUri: r.redirectUri,
        codeVerifier: r.codeVerifier,
      });
      return { t, claims: await p.verifyToken(t.accessToken) };
    };
    const one = await signIn();
    const two = await signIn(true);
    const mine = await p.listSessions(two.claims);
    expect(mine.map((s) => [s.id, s.current]).sort()).toEqual(
      [
        [one.claims.sid, false],
        [two.claims.sid, true],
      ].sort(),
    );
    expect(mine[0]!.clients).toEqual([API]);
    await p.revokeSession(two.claims, one.claims.sid!);
    await expect(p.verifyToken(one.t.accessToken)).rejects.toMatchObject({ code: "IPB-IDN-001" });
    expect(await p.listSessions(two.claims)).toHaveLength(1);

    const outcomes = (await p.signInHistory(two.claims, { days: 1 })).map((e) => e.outcome);
    expect(outcomes.filter((o) => o === "signed_in")).toHaveLength(2);
    expect(outcomes).toContain("failed");

    // Asked to set up a second factor at the third sign-in.
    await p.requireSecondFactor(two.claims, ["ORG_ADMIN"]);
    const three = await signIn();
    const factors = await p.listFactors(three.claims);
    expect(factors).toMatchObject([{ type: "totp", label: "Phone" }]);
    await expect(p.removeFactor(three.claims, ["ORG_ADMIN"], factors[0]!.id)).rejects.toMatchObject(
      { meta: { reason: "last_factor" } },
    );
    expect(await p.removeFactor(three.claims, [], factors[0]!.id)).toEqual({ sessionsEnded: 1 });
    expect(await p.listFactors(three.claims)).toEqual([]);
    await expect(p.verifyToken(two.t.accessToken)).rejects.toMatchObject({ code: "IPB-IDN-001" });
    await expect(p.verifyToken(three.t.accessToken)).resolves.toBeDefined();
  });

  it("an invited person's account is found, and a lost second factor is reset (PR-LDC-92)", async () => {
    const p = adapter();
    const user = email("invited");
    const start = pw();
    const own = pw();
    const { id } = await p.provisionUser({
      email: user,
      displayName: "Invited Person",
      tenantId: "tnt_a",
      roles: ["ORG_MEMBER"],
      password: { value: start, temporary: true },
      mfaRequired: true,
      emailVerified: true,
    });
    const rep = (await adminCall("GET", `/users/${id}`)) as { emailVerified?: boolean };
    expect(rep.emailVerified).toBe(true);
    const who = { sub: id, tid: "tnt_a" };
    const at = { email: user.toUpperCase(), tenantId: "tnt_a" };
    expect(await p.findUser(at)).toEqual({ id, enabled: true, passwordPending: true });
    await expect(p.findUser({ ...at, tenantId: "tnt_b" })).rejects.toMatchObject({
      code: "IPB-IDN-001",
      meta: { reason: "tenant_mismatch" },
    });
    expect(await p.findUser({ ...at, email: `no-${user}` })).toBeUndefined();

    // Every page of the sign-in, so that the enrolment is seen to be asked for again.
    let password = start;
    const signIn = async () => {
      const pages: string[] = [];
      const r = await new KeycloakLoginDriver(issuer(), API).login((page, html) => {
        pages.push(page);
        if (page === "login") return { username: user, password, credentialId: "" };
        if (page === "update_password") {
          password = own;
          return { "password-new": own, "password-confirm": own };
        }
        if (page === "configure_totp") {
          const secret = keycloakTotpSecret(html);
          return {
            totp: totp(secret),
            totpSecret: new TextDecoder().decode(secret),
            userLabel: "Phone",
          };
        }
        throw new Error(`unexpected page ${page}`);
      });
      const t = await p.authenticate({
        kind: "oidc_code",
        value: r.code,
        redirectUri: r.redirectUri,
        codeVerifier: r.codeVerifier,
      });
      return { t, pages, claims: await p.verifyToken(t.accessToken) };
    };
    const first = await signIn();
    expect(first.pages).toEqual(expect.arrayContaining(["update_password", "configure_totp"]));
    expect(await p.findUser(at)).toMatchObject({ passwordPending: false });
    const old = await p.listFactors(first.claims);
    expect(old).toHaveLength(1);

    await expect(p.resetFactors({ sub: id, tid: "tnt_b" })).rejects.toMatchObject({
      meta: { reason: "tenant_mismatch" },
    });
    expect(await p.resetFactors(who)).toEqual({ removed: 1, sessionsEnded: 1 });
    // The password and its history stay: the start password cannot be chosen again.
    const kept = (await adminCall("GET", `/users/${id}/credentials`)) as { type: string }[];
    expect(kept.map((c) => c.type).sort()).toEqual(["password", "password-history"]);
    await expect(p.verifyToken(first.t.accessToken)).rejects.toMatchObject({ code: "IPB-IDN-001" });
    expect((await p.getUser(id)).mfaEnrolled).toBe(false);

    // Tokens of the second of the reset are refused too (IPB-02: revocation by issue time).
    await new Promise((r) => setTimeout(r, 1100));
    const again = await signIn();
    expect(again.pages).toEqual(["login", "configure_totp"]);
    const now = await p.listFactors(again.claims);
    expect(now).toHaveLength(1);
    expect(now[0]!.id).not.toBe(old[0]!.id);
  });

  it("a proved new address signs in, the old one no more, and a taken one is refused (PR-LDC-93)", async () => {
    const p = adapter();
    const [was, next, other] = [email("before"), email("after"), email("holder")];
    const password = pw();
    const person = {
      displayName: "New Address",
      roles: ["ORG_MEMBER"],
      password: { value: password, temporary: false },
      mfaRequired: false,
    };
    const { id } = await p.provisionUser({ ...person, email: was, tenantId: "tnt_a" });
    const holder = await p.provisionUser({ ...person, email: other, tenantId: "tnt_b" });
    const who = { sub: id, tid: "tnt_a" };
    expect(await p.tenantOf(other.toUpperCase())).toEqual({ tenantId: "tnt_b", id: holder.id });
    const session = await p.verifyToken(await loginWith(p, was, password));

    await expect(p.changeEmail({ ...who, tid: "tnt_b" }, next)).rejects.toMatchObject({
      meta: { reason: "tenant_mismatch" },
    });
    await expect(p.changeEmail(who, other)).rejects.toMatchObject({
      meta: { reason: "address_in_use" },
    });
    expect(await p.tenantOf(was)).toEqual({ tenantId: "tnt_a", id });

    expect(await p.changeEmail(who, next.toUpperCase())).toEqual({ changed: true });
    expect(await p.changeEmail(who, next)).toEqual({ changed: false });
    expect(await adminCall("GET", `/users/${id}`)).toMatchObject({
      username: next,
      email: next,
      emailVerified: true,
      enabled: true,
      attributes: { tenant_id: ["tnt_a"], display_name: ["New Address"] },
    });
    // The same person with the same password; the session goes on; the old address is free again.
    const again = await p.verifyToken(await loginWith(p, next, password));
    expect([again.sub, again.tid]).toEqual([session.sub, "tnt_a"]);
    expect((await p.listSessions(again)).some((s) => s.id === session.sid)).toBe(true);
    await expect(loginWith(p, was, password)).rejects.toThrow();
    expect(await p.tenantOf(was)).toBeUndefined();
    const taken = await p.provisionUser({ ...person, email: was, tenantId: "tnt_b" });
    await expect(p.changeEmail(who, was)).rejects.toMatchObject({
      meta: { reason: "address_in_use" },
    });
    expect(await p.tenantOf(was)).toEqual({ tenantId: "tnt_b", id: taken.id });
  });

  it("a change writes only what it names: on, open actions and the proved address stay (R1-D-695)", async () => {
    const p = adapter();
    const externalId = `ext-${toHex(randomBytes(4))}`;
    const { id } = await p.provisionUser({
      email: email("kept"),
      displayName: "Kept",
      tenantId: "tnt_a",
      roles: ["ORG_MEMBER"],
      password: { value: pw(), temporary: true },
      mfaRequired: false,
      emailVerified: true,
      externalId,
    });
    const account = () => adminCall("GET", `/users/${id}`);
    const rename = { op: "update", externalId, patch: { displayName: "Renamed" } } as const;
    expect(await p.scimSync([rename])).toEqual([{ externalId, ok: true }]);
    expect(await account()).toMatchObject({
      enabled: true,
      emailVerified: true,
      requiredActions: ["UPDATE_PASSWORD"],
      attributes: { display_name: ["Renamed"], tenant_id: ["tnt_a"] },
    });
    expect(await p.scimSync([{ op: "deactivate", externalId }])).toEqual([
      { externalId, ok: true },
    ]);
    const who = { sub: id, tid: "tnt_a" };
    expect(await p.requireSecondFactor(who, ["ORG_ADMIN"])).toEqual({ asked: true });
    const off = (await account()) as { requiredActions: string[] };
    expect(off).toMatchObject({ enabled: false, emailVerified: true });
    expect(off.requiredActions.sort()).toEqual(["CONFIGURE_TOTP", "UPDATE_PASSWORD"]);
  });

  it("a renewed staff token keeps the time the person signed in (PR-EQ-027 (4))", async () => {
    const p = adapter();
    const user = email("authtime");
    const password = pw();
    await p.provisionUser({
      email: user,
      displayName: "Auth Time",
      tenantId: "tnt_a",
      roles: ["ORG_MEMBER"],
      password: { value: password, temporary: false },
      mfaRequired: false,
    });
    const r = await new KeycloakLoginDriver(issuer(), API).login((page) => {
      if (page === "login") return { username: user, password, credentialId: "" };
      throw new Error(`unexpected page ${page}`);
    });
    const t = await p.authenticate({
      kind: "oidc_code",
      value: r.code,
      redirectUri: r.redirectUri,
      codeVerifier: r.codeVerifier,
    });
    const first = await p.verifyToken(t.accessToken);
    expect(first.auth_time).toBeGreaterThan(Date.now() / 1000 - 60);
    await new Promise((done) => setTimeout(done, 2100));
    const later = await p.verifyToken(
      (await p.refreshSession({ refreshToken: t.refreshToken! })).accessToken,
    );
    expect(later.iat).toBeGreaterThan(first.iat);
    expect(later.auth_time).toBe(first.auth_time);
  });

  it("a tenant's broker is not named on the realm's sign-in page, and still answers its own hint (PR-EQ-025 (4))", async () => {
    await adapter().upsertIdentityProvider({
      tenantId: "tnt_a",
      alias: "hidden-sso",
      protocol: "saml",
      displayName: "Hidden Tenant Provider",
      metadataUrl: "http://localhost:8080/realms/master/protocol/saml/descriptor",
    });
    const open = (hint?: string) =>
      fetch(
        `${issuer()}/protocol/openid-connect/auth?${new URLSearchParams({
          client_id: API,
          redirect_uri: "http://127.0.0.1/callback",
          response_type: "code",
          scope: "openid",
          state: "s",
          code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          code_challenge_method: "S256",
          ...(hint ? { kc_idp_hint: hint } : {}),
        })}`,
        { redirect: "manual" },
      );
    const page = await open();
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<form");
    expect(html).not.toContain("Hidden Tenant Provider");
    expect(html).not.toContain("hidden-sso");
    const hinted = await open("hidden-sso");
    expect([302, 303]).toContain(hinted.status);
    expect(hinted.headers.get("location")).toContain("/broker/hidden-sso/login");
    await adapter().removeIdentityProvider("tnt_a", "hidden-sso");
  });

  it("re-applying the realm brings the amr references to the session lifetime", async () => {
    const tr = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", ...admin }),
    });
    const auth = {
      authorization: `Bearer ${((await tr.json()) as { access_token: string }).access_token}`,
    };
    const adminApi = `${base}/admin/realms/${REALM}/authentication`;
    const references = async () => {
      const execs = (await (
        await fetch(`${adminApi}/flows/browser/executions`, { headers: auth })
      ).json()) as Array<{ authenticationConfig?: string }>;
      const out: Array<{ id: string; alias: string; config: Record<string, string> }> = [];
      for (const e of execs)
        if (e.authenticationConfig)
          out.push(
            (await (
              await fetch(`${adminApi}/config/${e.authenticationConfig}`, { headers: auth })
            ).json()) as (typeof out)[number],
          );
      return out.filter((c) => c.alias.startsWith("ipb-amr-"));
    };
    const before = await references();
    expect(before.map((c) => c.config["default.reference.value"])).toEqual(
      expect.arrayContaining(["otp", "pwd"]),
    );
    const lifetime = String(KEYCLOAK_SESSION_PROFILES.tenant.ssoSessionMaxLifespan);
    for (const c of before) expect(c.config["default.reference.maxAge"]).toBe(lifetime);
    // A realm applied by an earlier version holds 0; applying again corrects it.
    for (const c of before)
      await fetch(`${adminApi}/config/${c.id}`, {
        method: "PUT",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ ...c, config: { ...c.config, "default.reference.maxAge": "0" } }),
      });
    await KeycloakIdentity.applyRealm({
      baseUrl: base,
      masterAdmin: admin,
      allowLoopbackHttp: true,
      spec,
    });
    for (const c of await references()) expect(c.config["default.reference.maxAge"]).toBe(lifetime);
  });

  it("@IPB-02-AT-02 a product MFA floor applied to an existing realm marks its role, and the realm challenges it (PR-FBX-49)", async () => {
    const floor = mfaFloor({ roles: ["PRD_MAKER"], smsExcludedRoles: ["PRD_MAKER"] });
    // The realm exists without the product's roles; applying again with the floor adds them.
    await KeycloakIdentity.applyRealm({
      baseUrl: base,
      masterAdmin: admin,
      allowLoopbackHttp: true,
      spec: { ...spec, productRoles: ["PRD_MAKER", "PRD_VIEWER"], mfaFloor: floor },
    });
    const tr = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", ...admin }),
    });
    const auth = {
      authorization: `Bearer ${((await tr.json()) as { access_token: string }).access_token}`,
    };
    const composites = async (role: string) =>
      (
        (await (
          await fetch(`${base}/admin/realms/${REALM}/roles/${role}/composites/realm`, {
            headers: auth,
          })
        ).json()) as Array<{ name: string }>
      ).map((r) => r.name);
    expect(await composites("PRD_MAKER")).toContain(KEYCLOAK_MFA_MARKER_ROLE);
    expect(await composites("PRD_VIEWER")).not.toContain(KEYCLOAK_MFA_MARKER_ROLE);
    expect(await composites("ORG_ADMIN")).toContain(KEYCLOAK_MFA_MARKER_ROLE);

    // A maker provisioned before the floor (no enrolment action) is caught by the sweep.
    const before = adapter();
    const early = email("early-maker");
    const earlyPw = pw();
    const { id: earlyId } = await before.provisionUser({
      email: early,
      displayName: "Early Maker",
      tenantId: "tnt_a",
      roles: ["PRD_MAKER"],
      password: { value: earlyPw, temporary: false },
      mfaRequired: false,
    });
    const withFloor = new KeycloakIdentity({
      baseUrl: base,
      realm: REALM,
      clientId: API,
      clientSecret: secrets.clientSecret,
      adminClientId: "ipb-admin",
      adminClientSecret: secrets.adminClientSecret,
      audience: AUDIENCE,
      revocations,
      allowLoopbackHttp: true,
      mfaFloor: floor,
    });
    // One person, whose floor role this realm was never told of (PR-EQ-029 (3)).
    const quiet = email("quiet");
    const { id: quietId } = await withFloor.provisionUser({
      email: quiet,
      displayName: "Quiet Person",
      tenantId: "tnt_a",
      roles: ["ORG_MEMBER"],
      password: { value: pw(), temporary: false },
      mfaRequired: false,
    });
    const who = { sub: quietId, tid: "tnt_a" };
    expect(await withFloor.requireSecondFactor(who, ["ORG_MEMBER"])).toEqual({ asked: false });
    expect(await withFloor.requireSecondFactor(who, ["ORG_ADMIN"])).toEqual({ asked: true });
    expect(await withFloor.requireSecondFactor(who, ["ORG_ADMIN"])).toEqual({ asked: false });

    const swept = await withFloor.requireMfaEnrolment();
    expect(swept.flagged).toBeGreaterThanOrEqual(1);
    expect((await withFloor.requireMfaEnrolment()).flagged).toBe(0);

    // The realm now challenges both the early maker and a new one at their next sign-in.
    const fresh = email("maker");
    const freshPw = pw();
    await withFloor.provisionUser({
      email: fresh,
      displayName: "New Maker",
      tenantId: "tnt_a",
      roles: ["PRD_MAKER"],
      password: { value: freshPw, temporary: false },
      mfaRequired: false,
    });
    for (const [user, password] of [
      [early, earlyPw],
      [fresh, freshPw],
    ] as const) {
      const r = await new KeycloakLoginDriver(issuer(), API).login((page, html) => {
        if (page === "login") return { username: user, password, credentialId: "" };
        if (page === "configure_totp") {
          const secret = keycloakTotpSecret(html);
          return {
            totp: totp(secret),
            totpSecret: new TextDecoder().decode(secret),
            userLabel: "contract",
          };
        }
        throw new Error(`unexpected page ${page}`);
      });
      expect(r.pages).toEqual(["login", "configure_totp"]);
    }
    expect((await withFloor.getUser(earlyId)).mfaEnrolled).toBe(true);
  });

  it("a second applyRealm run sets the API client's redirect, post-logout and origin lists to the spec's (DEV-LOCAL-01)", async () => {
    type Client = {
      id: string;
      clientId: string;
      redirectUris: string[];
      webOrigins: string[];
      attributes: Record<string, string>;
    };
    const client = async () =>
      ((await adminCall("GET", `/clients?clientId=${API}`)) as Client[])[0]!;
    const two = {
      ...spec,
      apiClient: {
        ...spec.apiClient,
        redirectUris: [
          "http://localhost:53227/auth/callback",
          "http://localhost:53228/auth/callback",
        ],
        postLogoutRedirectUris: ["http://localhost:53227/", "http://localhost:53228/"],
      },
    };
    await KeycloakIdentity.applyRealm({
      baseUrl: base,
      masterAdmin: admin,
      allowLoopbackHttp: true,
      localOnly: true,
      spec: two,
    });
    const after = await client();
    expect([...after.redirectUris].sort()).toEqual(two.apiClient.redirectUris);
    expect([...after.webOrigins].sort()).toEqual([
      "http://localhost:53227",
      "http://localhost:53228",
    ]);
    expect(after.attributes["post.logout.redirect.uris"]).toBe(
      "http://localhost:53227/##http://localhost:53228/",
    );
    // The client's other settings are untouched by the update.
    expect(after.attributes["pkce.code.challenge.method"]).toBe("S256");
    // A wildcard is refused before Keycloak is called; the realm keeps the lists above.
    await expect(
      KeycloakIdentity.applyRealm({
        baseUrl: base,
        masterAdmin: admin,
        allowLoopbackHttp: true,
        localOnly: true,
        spec: {
          ...spec,
          apiClient: { ...spec.apiClient, redirectUris: ["http://localhost:53227/*"] },
        },
      }),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { problem: "wildcard" } });
    expect([...(await client()).redirectUris].sort()).toEqual(two.apiClient.redirectUris);
    // Back to the suite's spec: the lists narrow again.
    await KeycloakIdentity.applyRealm({
      baseUrl: base,
      masterAdmin: admin,
      allowLoopbackHttp: true,
      spec,
    });
    expect((await client()).redirectUris).toEqual(["http://127.0.0.1/callback"]);
  });

  it("JWKS stays cached across an IdP outage; new logins fail with IPB-IDN-002", async () => {
    const p = adapter();
    const t = await p.issueToken({ subject: API, audience: AUDIENCE }, 300);
    await p.verifyToken(t.accessToken);
    await kc.stop();
    expect((await p.verifyToken(t.accessToken)).typ).toBe("service");
    expect((await p.health()).status).toBe("down");
    await expect(
      p.authenticate({
        kind: "oidc_code",
        value: "x",
        redirectUri: "http://127.0.0.1/callback",
        codeVerifier: "v",
      }),
    ).rejects.toMatchObject({ code: "IPB-IDN-002" });
  });
});

async function masterToken(): Promise<{ access_token: string }> {
  const r = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      ...admin,
    }).toString(),
  });
  return (await r.json()) as { access_token: string };
}

async function adminCall(method: string, path: string, body?: unknown): Promise<unknown> {
  const { access_token } = await masterToken();
  const r = await fetch(`${base}/admin/realms/${REALM}${path}`, {
    method,
    headers: { authorization: `Bearer ${access_token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : undefined;
}
