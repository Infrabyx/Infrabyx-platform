// A realm for people without a mail address, where the token says how somebody came, live
// (OperationsHub PR-OH-58). The stock Keycloak image, with the list of known passwords of this package.
import { resolve } from "node:path";
import { toHex, randomBytes } from "@infrabyx/crypto";
import {
  keycloakTotpSecret,
  KeycloakLoginDriver,
  startService,
  totp,
  type StartedService,
} from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertMfaForRoles, MemoryRevocationStore } from "../common.js";
import {
  KEYCLOAK_PASSKEY_FLOW,
  KEYCLOAK_PASSWORD_BLACKLIST,
  KeycloakIdentity,
  type KeycloakRealmSpec,
} from "../keycloak.js";
import { SoftwareKey } from "./software-key.js";

const REALM = "ipb-names";
const TENANT = "01900000-0000-7000-8000-000000000001";
const pw = () => `Aa1!${toHex(randomBytes(12))}`;
const admin = { username: "ipb-bootstrap", password: pw() };
const lists = resolve(import.meta.dirname, "../../../policy/keycloak");

let kc: StartedService;
let base: string;
let secrets: { clientSecret: string; adminClientSecret: string };
let adminToken: string;
const spec: KeycloakRealmSpec = {
  realm: REALM,
  profile: "staff",
  rpId: "localhost",
  apiClient: { clientId: "ipb-api", redirectUris: ["http://127.0.0.1/callback"] },
  adminClientId: "ipb-admin",
  audience: "https://api.example.test",
  passkeys: true,
  passkeyProof: { recoveryCodes: true },
  accountsWithoutEmail: true,
  passwordBlacklist: KEYCLOAK_PASSWORD_BLACKLIST,
};
const apply = () =>
  KeycloakIdentity.applyRealm({ baseUrl: base, masterAdmin: admin, allowLoopbackHttp: true, spec });

const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await fetch(`${base}/admin/realms/${REALM}${path}`, {
    method,
    headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!r.ok) throw new Error(`${method} ${path} ${r.status}`);
  const text = await r.text();
  return (text ? JSON.parse(text) : undefined) as T;
};

const identity = () =>
  new KeycloakIdentity({
    baseUrl: base,
    realm: REALM,
    clientId: "ipb-api",
    clientSecret: secrets.clientSecret,
    adminClientId: "ipb-admin",
    adminClientSecret: secrets.adminClientSecret,
    audience: spec.audience,
    revocations: new MemoryRevocationStore(),
    allowLoopbackHttp: true,
  });

beforeAll(async () => {
  kc = await startService("keycloak", {
    ports: [8080],
    env: {
      KC_BOOTSTRAP_ADMIN_USERNAME: admin.username,
      KC_BOOTSTRAP_ADMIN_PASSWORD: admin.password,
    },
    command: ["start-dev"],
    readyLog: /Listening on/,
    configure: (c) =>
      c.withCopyFilesToContainer([
        {
          source: resolve(lists, KEYCLOAK_PASSWORD_BLACKLIST),
          target: `/opt/keycloak/data/password-blacklists/${KEYCLOAK_PASSWORD_BLACKLIST}`,
          mode: 0o444,
        },
      ]),
  });
  base = `http://localhost:${kc.ports[8080]}`;
  secrets = await apply();
  const t = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", ...admin }),
  });
  adminToken = ((await t.json()) as { access_token: string }).access_token;
});
afterAll(async () => {
  await kc?.stop();
});

interface Person {
  id: string;
  username: string;
  password: string;
}
/** A person who has been in once and has a password of their own; `setUp` is asked for next. */
const person = async (setUp: string[] = []): Promise<Person> => {
  const username = `p${toHex(randomBytes(4))}`;
  const first = pw();
  const { id } = await identity().provisionNamedUser({
    username,
    firstPassword: first,
    displayName: "Asha Rao",
    tenantId: TENANT,
    roles: [],
    mfaRequired: false,
    userId: "usr_00000000000000000000000001",
  });
  const password = pw();
  await signIn(driver(), { id, username, password: first }, { next: password });
  if (setUp.length) {
    const u = await api<Record<string, unknown>>("GET", `/users/${id}`);
    await api("PUT", `/users/${id}`, { ...u, requiredActions: setUp });
  }
  return { id, username, password };
};

const driver = () => new KeycloakLoginDriver(`${base}/realms/${REALM}`, "ipb-api");

const signIn = async (
  d: KeycloakLoginDriver,
  p: Person,
  o: { next?: string; key?: SoftwareKey; app?: { secret?: Uint8Array }; codes?: string[] } = {},
  params: Record<string, string> = {},
) => {
  const r = await d.login((page, html) => {
    if (page === "login") return { username: p.username, password: p.password, credentialId: "" };
    if (page === "update_password" && o.next)
      return { "password-new": o.next, "password-confirm": o.next };
    if (page === "passkey_register" && o.key) return o.key.register(html);
    if (page === "configure_totp" && o.app) {
      o.app.secret = keycloakTotpSecret(html);
      return { totp: totp(o.app.secret), userLabel: "app" };
    }
    if (page === "otp" && o.app?.secret) return { otp: totp(o.app.secret, Date.now(), 1) };
    const made = /name="generatedRecoveryAuthnCodes"[^>]*value="([^"]+)"/.exec(html)?.[1];
    if (made && o.codes) {
      o.codes.push(...made.split(","));
      return { userLabel: "codes" };
    }
    if (html.includes('name="recoveryCodeInput"') && o.codes)
      return { recoveryCodeInput: o.codes[0]! };
    throw new Error(`unexpected page ${page}`);
  }, params);
  return { ...(await tokens(r)), pages: r.pages };
};

const passkeyOnly = async (d: KeycloakLoginDriver, p: Person, key: SoftwareKey) => {
  let shown = 0;
  const r = await d.login((page, html) => {
    if (page !== "login" || shown++) throw new Error(`refused at ${page}`);
    return key.use(html, Buffer.from(p.id).toString("base64url"));
  });
  return { ...(await tokens(r)), pages: r.pages };
};

const tokens = async (r: { code: string; codeVerifier: string; redirectUri: string }) => {
  const s = await identity().authenticate({
    kind: "oidc_code",
    value: r.code,
    redirectUri: r.redirectUri,
    codeVerifier: r.codeVerifier,
  });
  return { ...s, claims: await identity().verifyToken(s.accessToken) };
};
const newKey = () => new SoftwareKey("2f6a1c0e-5d3b-4a8e-9c71-0b5e8d4f7a21", "none", base);

describe("accounts with a name and no address (PR-OH-58 (1), (3), (5))", () => {
  it("lets a person in with a first password that works once, and asks for no address", async () => {
    const username = `p${toHex(randomBytes(4))}`;
    const first = pw();
    const own = pw();
    const { id } = await identity().provisionNamedUser({
      username,
      firstPassword: first,
      displayName: "Asha Rao",
      tenantId: TENANT,
      roles: ["PLT_SUPPORT"],
      mfaRequired: false,
      userId: "usr_00000000000000000000000001",
    });
    const u = await api<{ username: string; email?: string; requiredActions: string[] }>(
      "GET",
      `/users/${id}`,
    );
    expect(u.username).toBe(username);
    expect(u.email).toBeUndefined();
    // A role on the MFA floor is asked for a second factor, as with an address.
    expect(u.requiredActions.toSorted()).toEqual(["CONFIGURE_TOTP", "UPDATE_PASSWORD"]);

    const s = await signIn(driver(), { id, username, password: first }, { next: own, app: {} });
    expect(s.pages.toSorted()).toEqual(["configure_totp", "login", "update_password"]);
    expect(s.claims).toMatchObject({ sub: id, tid: TENANT, roles: ["PLT_SUPPORT"] });
    await expect(signIn(driver(), { id, username, password: first })).rejects.toThrow();
  });

  it("refuses a second account with the name, and a known password", async () => {
    const p = await person();
    const again = {
      username: p.username,
      firstPassword: pw(),
      displayName: "B",
      tenantId: TENANT,
      roles: [],
      mfaRequired: false,
    };
    await expect(identity().provisionNamedUser(again)).rejects.toThrow();
    const known = "passwordpassword";
    await expect(
      api("PUT", `/users/${p.id}/reset-password`, {
        type: "password",
        value: known,
        temporary: false,
      }),
    ).rejects.toThrow("400");
  });

  it("lets nobody give themselves an address, and has no page for a forgotten password", async () => {
    const profile = await api<{
      attributes: Array<{ name: string; required?: unknown; permissions: { edit: string[] } }>;
    }>("GET", "/users/profile");
    const mail = profile.attributes.find((a) => a.name === "email")!;
    expect(mail.required).toBeUndefined();
    expect(mail.permissions.edit).toEqual(["admin"]);
    expect(await api("GET", "")).toMatchObject({
      resetPasswordAllowed: false,
      loginWithEmailAllowed: false,
    });
  });
});

describe("the token says how somebody came (PR-OH-58 (2), (4))", () => {
  it("says hwk for a passkey alone, and pwd for a password", async () => {
    const key = newKey();
    const p = await person(["webauthn-register-passwordless"]);
    const typed = await signIn(driver(), p, { key });
    expect(typed.pages).toEqual(["login", "passkey_register"]);
    expect(typed.claims).toMatchObject({ amr: ["pwd"], mfa: false });

    const came = await passkeyOnly(driver(), p, key);
    expect(came.claims).toMatchObject({ sub: p.id, amr: ["hwk"], mfa: true });
    expect(() => assertMfaForRoles({ ...came.claims, roles: ["PLT_SUPPORT"] })).not.toThrow();
    // A renewal still says it.
    const renewed = await identity().refreshSession({ refreshToken: came.refreshToken! });
    expect((await identity().verifyToken(renewed.accessToken)).amr).toEqual(["hwk"]);

    // The password of somebody who has a passkey stays a password.
    expect((await signIn(driver(), p)).claims).toMatchObject({ amr: ["pwd"], mfa: false });
  });

  it("takes hwk away when a password is typed in the same browser later", async () => {
    const key = newKey();
    const p = await person(["webauthn-register-passwordless"]);
    await signIn(driver(), p, { key });
    const d = driver();
    expect((await passkeyOnly(d, p, key)).claims.amr).toEqual(["hwk"]);
    expect((await signIn(d, p, {}, { prompt: "login" })).claims.amr).toEqual(["pwd"]);
  });

  it("lets nobody in with a key the account does not have", async () => {
    const key = newKey();
    const p = await person(["webauthn-register-passwordless"]);
    await signIn(driver(), p, { key });
    await expect(passkeyOnly(driver(), p, newKey())).rejects.toThrow("refused");
  });

  it("asks for the app after a password and not after a passkey", async () => {
    const key = newKey();
    const app: { secret?: Uint8Array } = {};
    const p = await person(["webauthn-register-passwordless", "CONFIGURE_TOTP"]);
    await signIn(driver(), p, { key, app });
    const typed = await signIn(driver(), p, { app });
    expect(typed.pages).toEqual(["login", "otp"]);
    expect(typed.claims.amr?.toSorted()).toEqual(["otp", "pwd"]);
    expect(typed.claims.mfa).toBe(true);
    const came = await passkeyOnly(driver(), p, key);
    expect(came.pages).toEqual(["login"]);
    expect(came.claims.amr).toEqual(["hwk"]);
  });

  it("lets a recovery code in once, and never counts it as a second factor", async () => {
    const codes: string[] = [];
    const p = await person(["CONFIGURE_RECOVERY_AUTHN_CODES"]);
    await signIn(driver(), p, { codes });
    expect(codes.length).toBeGreaterThan(5);
    const came = await signIn(driver(), p, { codes });
    expect(came.claims.amr?.toSorted()).toEqual(["pwd", "recovery"]);
    expect(came.claims.mfa).toBe(false);
    expect(() => assertMfaForRoles({ ...came.claims, roles: ["PLT_SUPPORT"] })).toThrow(
      /multi-factor/,
    );
    // Spent: the same code is refused.
    await expect(signIn(driver(), p, { codes })).rejects.toThrow();
  });

  it("is left alone by a second run, and built anew when somebody changed it", async () => {
    type Exec = { id: string; providerId?: string; requirement: string };
    const path = `/authentication/flows/${KEYCLOAK_PASSKEY_FLOW}/executions`;
    const before = await api<Exec[]>("GET", path);
    await apply();
    expect((await api<Exec[]>("GET", path)).map((e) => e.id)).toEqual(before.map((e) => e.id));

    // A condition turned round would say hwk for a password.
    const condition = before.find((e) => e.providerId === "conditional-credential")! as Exec & {
      authenticationConfig: string;
    };
    const config = `/authentication/config/${condition.authenticationConfig}`;
    const now = await api<{ config: Record<string, string> }>("GET", config);
    await api("PUT", config, { ...now, config: { ...now.config, included: "false" } });
    await apply();
    const after = await api<Array<Exec & { authenticationConfig?: string }>>("GET", path);
    expect(after.map((e) => e.providerId)).toEqual(before.map((e) => e.providerId));
    const first = after.find((e) => e.providerId === "conditional-credential")!;
    expect(await api("GET", `/authentication/config/${first.authenticationConfig}`)).toMatchObject({
      config: { credentials: "webauthn-passwordless", included: "true" },
    });
    expect(await api("GET", "")).toMatchObject({ browserFlow: KEYCLOAK_PASSKEY_FLOW });
  });
});
