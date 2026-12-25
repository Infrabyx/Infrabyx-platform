// A step-up after a sign-in at a tenant's own provider (LawDocsComply PR-LDC-86, R1-D-635), live on
// Keycloak. The provider is a small one of this test: it always has a session with the person, so it
// answers at once, and it says what the test wants about when that person last signed in there.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  LocalKms,
  derToJose,
  randomBytes,
  spkiToEs256Jwk,
  toBase64Url,
  toHex,
} from "@infrabyx/crypto";
import {
  KeycloakLoginDriver,
  keycloakTotpSecret,
  startService,
  totp,
  type StartedService,
} from "@infrabyx/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MemoryRevocationStore, assertRecentSignIn } from "../common.js";
import { SoftwareKey } from "./software-key.js";
import {
  KEYCLOAK_BROKER_FACTOR_FLOW,
  KEYCLOAK_BROKER_FACTOR_READY,
  KeycloakIdentity,
  type KeycloakRealmSpec,
} from "../keycloak.js";

const REALM = "ipb-broker-stepup";
const API = "ipb-api";
const TENANT = "tnt_a";
const pw = () => `Aa1!${toHex(randomBytes(12))}`;
const admin = { username: "ipb-bootstrap", password: pw() };
const PASSWORD = pw();
const SECRET = pw();
const REF = "secret://memory/idp/contract#client_secret";

class Provider {
  /** Seconds from now that `auth_time` names; null leaves the claim out. */
  authTime: number | null = 0;
  extra: Record<string, unknown> = {};
  readonly asked: Record<string, string>[] = [];
  private readonly codes = new Map<string, string | undefined>();
  private readonly kms = new LocalKms();
  private readonly key = "local:sign:test-provider";
  private readonly server: Server = createServer((req, res) => void this.answer(req, res));
  host = "";

  async start() {
    await new Promise<void>((r) => this.server.listen(0, "0.0.0.0", r));
  }
  stop() {
    this.server.closeAllConnections();
    return new Promise((r) => this.server.close(r));
  }
  /** Keycloak reaches this machine by its gateway; the driver by loopback. */
  at(host: string) {
    return `http://${host}:${(this.server.address() as AddressInfo).port}`;
  }

  private async answer(
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
  ) {
    const url = new URL(req.url ?? "/", "http://provider");
    const json = (body: unknown) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/auth") {
      const q = Object.fromEntries(url.searchParams);
      this.asked.push(q);
      const code = toHex(randomBytes(16));
      this.codes.set(code, q.nonce);
      const back = new URL(q.redirect_uri!);
      back.searchParams.set("code", code);
      back.searchParams.set("state", q.state ?? "");
      res.writeHead(302, { location: back.toString() }).end();
    } else if (url.pathname === "/jwks") {
      const jwk = spkiToEs256Jwk(await this.kms.getPublicKey(this.key), "k1");
      json({ keys: [{ ...jwk, use: "sig", alg: "ES256" }] });
    } else if (url.pathname === "/token") {
      let body = "";
      for await (const c of req) body += String(c);
      const form = new URLSearchParams(body);
      if (form.get("client_secret") !== SECRET) return void res.writeHead(401).end();
      const code = form.get("code") ?? "";
      const nonce = this.codes.get(code);
      this.codes.delete(code);
      json({ access_token: "opaque", token_type: "Bearer", expires_in: 300, id_token: await this.idToken(nonce) }); // prettier-ignore
    } else res.writeHead(404).end();
  }

  private async idToken(nonce: string | undefined) {
    const now = Math.floor(Date.now() / 1000);
    const part = (o: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(o)));
    const input = `${part({ alg: "ES256", typ: "JWT", kid: "k1" })}.${part({
      iss: this.at("127.0.0.1"),
      aud: "platform",
      sub: "person-1",
      iat: now,
      exp: now + 300,
      ...(nonce ? { nonce } : {}),
      ...(this.authTime === null ? {} : { auth_time: now + this.authTime }),
      ...this.extra,
    })}`;
    const der = await this.kms.sign(this.key, new TextEncoder().encode(input), "ecdsa-p256-sha256");
    return `${input}.${toBase64Url(derToJose(der))}`;
  }
}

const provider = new Provider();
let kc: StartedService;
let base: string;
let secrets: { clientSecret: string; adminClientSecret: string };
let adminToken: string;
const spec: KeycloakRealmSpec = {
  realm: REALM,
  profile: "tenant",
  rpId: "localhost",
  apiClient: { clientId: API, redirectUris: ["http://127.0.0.1/callback"] },
  adminClientId: "ipb-admin",
  audience: "https://api.example.test",
  passkeys: false,
  identityBrokers: true,
  brokerSecondFactor: { oneTimeCode: 2, passkey: 3 },
};

const freshToken = async () => {
  const t = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", ...admin }),
  });
  adminToken = ((await t.json()) as { access_token: string }).access_token;
};
const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await fetch(`${base}/admin/realms/${REALM}${path}`, {
    method,
    headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${await r.text()}`);
  const text = await r.text();
  return (text ? JSON.parse(text) : undefined) as T;
};
const apply = (s: KeycloakRealmSpec) =>
  KeycloakIdentity.applyRealm({ baseUrl: base, masterAdmin: admin, allowLoopbackHttp: true, spec: s }); // prettier-ignore
const identity = () =>
  new KeycloakIdentity({
    baseUrl: base,
    realm: REALM,
    clientId: API,
    clientSecret: secrets.clientSecret,
    adminClientId: "ipb-admin",
    adminClientSecret: secrets.adminClientSecret,
    audience: spec.audience,
    revocations: new MemoryRevocationStore(),
    resolveSecret: async () => SECRET,
    allowLoopbackHttp: true,
  });
type Idp = {
  alias: string;
  config: Record<string, string>;
  postBrokerLoginFlowAlias?: string | null;
};
const idp = (alias: string) => call<Idp>("GET", `/identity-provider/instances/${alias}`);
const connection = (alias: string, freshSignIn: boolean) =>
  identity().upsertIdentityProvider({
    tenantId: TENANT,
    alias,
    protocol: "oidc",
    displayName: "Tenant SSO",
    // The realm's own document: Keycloak reads it from inside the container.
    discoveryUrl: "http://localhost:8080/realms/master/.well-known/openid-configuration",
    clientId: "platform",
    clientSecretRef: REF,
    freshSignIn,
  });
/** Point a connection at the test's provider; everything else stays as the platform wrote it. */
const toProvider = async (alias: string) => {
  const cur = await idp(alias);
  const [front, back] = [provider.at("127.0.0.1"), provider.at("host.docker.internal")];
  await call("PUT", `/identity-provider/instances/${alias}`, {
    ...cur,
    config: {
      ...cur.config,
      issuer: front,
      authorizationUrl: `${front}/auth`,
      tokenUrl: `${back}/token`,
      jwksUrl: `${back}/jwks`,
      clientSecret: SECRET,
      disableUserInfo: "true",
    },
  });
};

let userId: string;
let otpSecret: Uint8Array;
let used = 0;
/** Keycloak takes a code once: the next step of the clock where this one was used. */
const code = async () => {
  while (Math.floor(Date.now() / 30_000) <= used) await new Promise((r) => setTimeout(r, 500));
  used = Math.floor(Date.now() / 30_000);
  return totp(otpSecret);
};

const driver = () => new KeycloakLoginDriver(`${base}/realms/${REALM}`, API);
type Browser = Readonly<Record<string, string>>;
const signIn = async (
  params: Record<string, string>,
  o: {
    d?: KeycloakLoginDriver;
    browser?: Browser;
    otp?: string;
    plain?: boolean;
    key?: SoftwareKey;
  } = {},
) => {
  const otp = o.otp ?? (params.acr_values ? await code() : "");
  return (o.d ?? driver()).login(
    (page, html) => {
      if (page === "otp") return { otp };
      if (page === "passkey" && o.key) return o.key.use(html);
      throw new Error(`unexpected page ${page}`);
    },
    { kc_idp_hint: "sso", ...params },
    o.plain ? undefined : { clientSecret: secrets.clientSecret, browser: o.browser ?? {} },
  );
};
type Claims = { acr: string; amr?: string[]; auth_time: number };
const claimsOf = async (r: { code: string; codeVerifier: string; redirectUri: string }) => {
  const t = await fetch(`${base}/realms/${REALM}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: API,
      client_secret: secrets.clientSecret,
      code: r.code,
      code_verifier: r.codeVerifier,
      redirect_uri: r.redirectUri,
    }),
  });
  const { access_token } = (await t.json()) as { access_token: string };
  return JSON.parse(Buffer.from(access_token.split(".")[1]!, "base64url").toString()) as Claims;
};

beforeAll(async () => {
  await provider.start();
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
  // A passkey's relying party is `localhost`, which a browser accepts without TLS.
  base = `http://localhost:${kc.ports[8080]}`;
  secrets = await apply(spec);
  await freshToken();
  // The realm's own names for the levels, as a product sets them.
  const realm = await call<{ attributes: Record<string, string> }>("GET", "");
  await call("PUT", "", {
    ...realm,
    accessTokenLifespan: 300,
    attributes: {
      ...realm.attributes,
      "acr.loa.map": JSON.stringify({ one: 1, two: 2, three: 3 }),
    },
  });

  await connection("sso", true);
  await toProvider("sso");
  await call("POST", "/users", {
    username: "asha",
    email: "asha@example.test",
    emailVerified: true,
    firstName: "Asha",
    lastName: "Rao",
    enabled: true,
    attributes: { tenant_id: [TENANT], principal_type: ["user"] },
    credentials: [{ type: "password", value: PASSWORD, temporary: false }],
    requiredActions: ["CONFIGURE_TOTP"],
  });
  // The person sets up the realm's own second factor once, with the platform's own sign-in.
  await driver().login((page, html) => {
    if (page === "login") return { username: "asha", password: PASSWORD, credentialId: "" };
    if (page === "configure_totp") {
      otpSecret = keycloakTotpSecret(html);
      used = Math.floor(Date.now() / 30_000);
      return { totp: totp(otpSecret), userLabel: "test" };
    }
    throw new Error(`unexpected page ${page}`);
  });
  userId = (await call<Array<{ id: string }>>("GET", "/users?username=asha"))[0]!.id;
  await call("POST", `/users/${userId}/federated-identity/sso`, {
    identityProvider: "sso",
    userId: "person-1",
    userName: "asha",
  });
});
afterAll(async () => {
  await kc?.stop();
  await provider.stop();
});
beforeEach(async () => {
  await freshToken(); // the administrator's token lives for a minute
  provider.authTime = 0;
  provider.extra = {};
  provider.asked.length = 0;
});

describe("a step-up after a tenant's own provider (PR-LDC-86)", () => {
  it("an ordinary sign-in asks nothing more and is no step-up", async () => {
    provider.authTime = -40_000;
    const r = await signIn({});
    expect(r.pages).toEqual([]);
    const c = await claimsOf(r);
    expect(c.acr).not.toBe("two");
    expect(c.amr ?? []).not.toContain("otp");
    // It keeps the provider's old time, so it passes no check of a recent sign-in.
    expect(() => assertRecentSignIn(c, { maxAgeSeconds: 300 })).toThrow();
    // Where the provider names no time, the token has Keycloak's own, which proves nothing about the
    // provider: only a sign-in that asked for an age counts, and that must be pushed.
    provider.authTime = null;
    const own = await claimsOf(await signIn({}));
    expect(() => assertRecentSignIn(own, { maxAgeSeconds: 300 })).not.toThrow();
    expect(own.acr).not.toBe("two");
  });

  it("asks the provider for a fresh sign-in and then the realm's own code", async () => {
    const r = await signIn({ acr_values: "two", max_age: "300" });
    expect(r.pages).toEqual(["otp"]);
    expect(provider.asked.at(-1)).toMatchObject({ max_age: "300" });
    const c = await claimsOf(r);
    expect(c.acr).toBe("two");
    expect(c.amr).toContain("otp");
    expect(() => assertRecentSignIn(c, { maxAgeSeconds: 300 })).not.toThrow();
  });

  it.each([
    ["is missing", null],
    ["is older than asked", -4_000],
  ])("refuses an answer whose auth_time %s", async (_n, authTime) => {
    provider.authTime = authTime;
    await expect(signIn({ acr_values: "two", max_age: "300" }, { otp: "0" })).rejects.toThrow(
      /error|no form/,
    );
  });

  it("a time in the future passes Keycloak and is refused by assertRecentSignIn", async () => {
    provider.authTime = 3_600;
    const c = await claimsOf(await signIn({ acr_values: "two", max_age: "300" }));
    expect(c.auth_time).toBeGreaterThan(Date.now() / 1000 + 3_000);
    expect(() => assertRecentSignIn(c, { maxAgeSeconds: 300 })).toThrow();
  });

  it("never counts what the provider says of its own second factor", async () => {
    provider.extra = { amr: ["mfa", "otp", "hwk"], acr: "three" };
    const c = await claimsOf(await signIn({}));
    expect(["two", "three"]).not.toContain(c.acr);
    expect(c.amr ?? []).not.toContain("hwk");
    expect(c.amr ?? []).not.toContain("otp");
  });

  it("a wrong code ends no step-up, and guessing locks the person out", async () => {
    await expect(signIn({ acr_values: "two", max_age: "300" }, { otp: "000000" })).rejects.toThrow(
      /otp → otp/,
    );
    await expect(signIn({ acr_values: "two", max_age: "300" })).rejects.toThrow();
    await call("DELETE", "/attack-detection/brute-force/users");
    expect((await signIn({})).pages).toEqual([]);
  });

  it("asks for the code each time, also in a browser that gave one just before", async () => {
    const d = driver();
    await signIn({ acr_values: "two", max_age: "300" }, { d });
    const again = await signIn({ acr_values: "two", max_age: "300" }, { d });
    expect(again.pages).toEqual(["otp"]);
    expect((await claimsOf(again)).acr).toBe("two");
    // An ordinary sign-in in that browser asks nothing. `amr` still names the code of before, so the
    // level is what proves a step-up.
    const plain = await signIn({}, { d });
    expect(plain.pages).toEqual([]);
    const after = await claimsOf(plain);
    expect(after.acr).not.toBe("two");
    expect(after.amr).toContain("otp");
  });

  it("a person without the factor stays at the first level and is offered no enrolment", async () => {
    // The passkey level: this person has none, so nothing says that there was one.
    const c = await claimsOf(await signIn({ acr_values: "three", max_age: "300" }));
    expect(c.acr).not.toBe("three");
    expect(c.amr ?? []).not.toContain("hwk");
  });

  it("asks for the passkey with user check at its own level, after the code", async () => {
    const key = new SoftwareKey("00000000-0000-0000-0000-000000000000", "none", base);
    await call("PUT", `/users/${userId}`, {
      ...(await call<object>("GET", `/users/${userId}`)),
      requiredActions: ["webauthn-register-passwordless"],
    });
    const otp = await code();
    await driver().login((page, html) => {
      if (page === "login") return { username: "asha", password: PASSWORD, credentialId: "" };
      if (page === "otp") return { otp };
      if (page === "passkey_register") return key.register(html);
      throw new Error(`unexpected page ${page}`);
    });
    const r = await signIn({ acr_values: "three", max_age: "300" }, { key });
    expect(r.pages).toEqual(["otp", "passkey"]);
    const c = await claimsOf(r);
    expect(c.acr).toBe("three");
    expect(c.amr).toEqual(expect.arrayContaining(["otp", "hwk"]));
  });

  it("a pushed request cannot be weakened in the browser, and one that was not pushed is refused", async () => {
    provider.authTime = -4_000;
    await expect(
      signIn(
        { acr_values: "two", max_age: "300" },
        { otp: "0", browser: { max_age: "99999", acr_values: "one" } },
      ),
    ).rejects.toThrow(/error|no form/);
    provider.authTime = 0;
    await signIn({}, { plain: true });
    await apply({ ...spec, apiClient: { ...spec.apiClient, requirePushedRequests: true } });
    await expect(signIn({}, { plain: true })).rejects.toThrow();
    expect((await signIn({})).pages).toEqual([]);
    // Omitted: left as the realm has it. False: off again.
    await apply(spec);
    await expect(signIn({}, { plain: true })).rejects.toThrow();
    await apply({ ...spec, apiClient: { ...spec.apiClient, requirePushedRequests: false } });
    await signIn({}, { plain: true });
  });
});

describe("the flow and the connections it is bound to", () => {
  it("goes with the option, in both directions, and an operator's own flow stays", async () => {
    await connection("turns", true);
    expect(await idp("turns")).toMatchObject({
      postBrokerLoginFlowAlias: KEYCLOAK_BROKER_FACTOR_FLOW,
      config: { passMaxAge: "true" },
    });
    const listed = await identity().listIdentityProviders(TENANT);
    expect(listed.find((b) => b.alias === "turns")?.freshSignIn).toBe(true);
    await connection("turns", false);
    const off = await idp("turns");
    expect(off.postBrokerLoginFlowAlias ?? null).toBeNull();
    expect(off.config.passMaxAge).toBeUndefined();
    await call("PUT", "/identity-provider/instances/turns", {
      ...off,
      postBrokerLoginFlowAlias: "browser",
    });
    await connection("turns", false);
    expect((await idp("turns")).postBrokerLoginFlowAlias).toBe("browser");
    await identity().removeIdentityProvider(TENANT, "turns");
  });

  it("is left alone when right, and built anew and bound again when changed", async () => {
    type Exec = { id: string; providerId?: string; requirement: string };
    const path = `/authentication/flows/${KEYCLOAK_BROKER_FACTOR_FLOW}/executions`;
    const before = await call<Exec[]>("GET", path);
    await apply(spec);
    expect((await call<Exec[]>("GET", path)).map((e) => e.id)).toEqual(before.map((e) => e.id));
    const flow = async () =>
      (
        await call<Array<{ id: string; alias: string; description: string }>>(
          "GET",
          "/authentication/flows",
        )
      ).find((f) => f.alias === KEYCLOAK_BROKER_FACTOR_FLOW)!;
    // One that a stopped run left half-built is not used for a new connection.
    const whole = await flow();
    await call("PUT", `/authentication/flows/${whole.id}`, { ...whole, description: "half" });
    await expect(connection("early", true)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    await apply(spec);
    expect((await flow()).description).toBe(KEYCLOAK_BROKER_FACTOR_READY);
    // A connection made by hand that uses the flow gets it back; one switched off stays off.
    await call("PUT", "/identity-provider/instances/sso", { ...(await idp("sso")), enabled: true });
    await call("POST", "/identity-provider/instances", {
      alias: "by-hand",
      providerId: "oidc",
      enabled: false,
      postBrokerLoginFlowAlias: KEYCLOAK_BROKER_FACTOR_FLOW,
      config: {
        clientId: "x",
        authorizationUrl: "https://sso.example.test/a",
        tokenUrl: "https://sso.example.test/t",
      },
    });
    const otp = before.find((e) => e.providerId === "auth-otp-form")!;
    await call("PUT", path, { ...otp, requirement: "DISABLED" });
    await apply(spec);
    const after = await call<Exec[]>("GET", path);
    expect(after.map((e) => [e.providerId, e.requirement])).toEqual(
      before.map((e) => [e.providerId, e.requirement]),
    );
    expect((await idp("sso")).postBrokerLoginFlowAlias).toBe(KEYCLOAK_BROKER_FACTOR_FLOW);
    expect(await idp("by-hand")).toMatchObject({
      enabled: false,
      postBrokerLoginFlowAlias: KEYCLOAK_BROKER_FACTOR_FLOW,
    });
    // The connection still works as a whole: binding it again changed nothing else.
    const r = await signIn({ acr_values: "two", max_age: "300" });
    expect((await claimsOf(r)).acr).toBe("two");
  });
});
