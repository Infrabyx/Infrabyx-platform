// The Keycloak customer image in a staff realm, live (PR-EQ-031, R1-D-567): the `infrabyx` pages and
// the `aal3` level that staff elevation asks for (PR-EQ-028). The security key is software: its
// "maker" is a certificate made here, which Keycloak trusts the way an operator trusts a real one.
import { execFileSync } from "node:child_process";
// A security key's own cryptography, played by the test; nothing here ships.
// eslint-disable-next-line ipb/no-direct-crypto
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { resolve } from "node:path";
import { encodeCbor } from "@infrabyx/crypto/app-attest-test";
import { KeycloakLoginDriver, startService, type StartedService } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryRevocationStore } from "../common.js";
import { KEYCLOAK_STAFF_FLOW, KeycloakIdentity, type KeycloakRealmSpec } from "../keycloak.js";

const REALM = "ipb-staff";
const admin = { username: "ipb-bootstrap", password: `Aa1!${randomBytes(12).toString("hex")}` };
const PASSWORD = `Aa1!${randomBytes(12).toString("hex")}`;
const MODEL = "2f6a1c0e-5d3b-4a8e-9c71-0b5e8d4f7a21";
const TENANT = "01900000-0000-7000-8000-000000000001";
const OTHER_MODEL = "9b1d7e34-0c2a-4f6b-8e55-3a7c9d1f2b60";
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/** The maker's certificate and its key. */
const maker = (() => {
  const out = execFileSync(
    "openssl",
    // prettier-ignore
    ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "2",
      "-subj", "/C=IN/O=Test keys/OU=Authenticator Attestation/CN=Test key",
      "-addext", "basicConstraints=critical,CA:FALSE", "-keyout", "-", "-out", "-"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  const cert = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(out)![0];
  return {
    pem: `${cert}\n`,
    der: Buffer.from(cert.replace(/-----[^-]+-----|\s/g, ""), "base64"),
    key: createPrivateKey(out),
  };
})();

type Attestation = "maker" | "self" | "none";

class SoftwareKey {
  private readonly pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  private readonly id = randomBytes(32);
  private count = 0;

  constructor(
    private readonly model: string,
    private readonly attestation: Attestation,
    private readonly origin: string,
  ) {}

  private data(attested?: Buffer): Buffer {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(++this.count);
    // User present and verified; with the credential at enrolment.
    const flags = Buffer.from([attested ? 0x45 : 0x05]);
    return Buffer.concat([sha256("localhost"), flags, n, attested ?? Buffer.alloc(0)]);
  }

  private client(type: string, html: string): Buffer {
    const challenge = /challenge\s*:\s*"([^"]+)"/.exec(html)![1]!;
    return Buffer.from(
      JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }),
    );
  }

  register(html: string): Record<string, string> {
    const jwk = this.pair.publicKey.export({ format: "jwk" });
    // COSE EC2 key: kty 2, alg -7, crv 1, x, y.
    const cose = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(jwk.x!, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(jwk.y!, "base64url"),
    ]);
    const auth = this.data(
      Buffer.concat([
        Buffer.from(this.model.replaceAll("-", ""), "hex"),
        Buffer.from([0, this.id.length]),
        this.id,
        cose,
      ]),
    );
    const client = this.client("webauthn.create", html);
    const signed = Buffer.concat([auth, sha256(client)]);
    // -7 (ES256) is the CBOR byte 0x26, which the helper has no shape for: write it in place.
    const statement = (sig: Buffer, x5c?: Buffer) =>
      Buffer.concat([
        Buffer.from([x5c ? 0xa3 : 0xa2]),
        encodeCbor("alg"),
        Buffer.from([0x26]),
        encodeCbor("sig"),
        encodeCbor(sig),
        ...(x5c ? [encodeCbor("x5c"), encodeCbor([x5c])] : []),
      ]);
    const [fmt, stmt] =
      this.attestation === "none"
        ? ["none", Buffer.from([0xa0])]
        : this.attestation === "self"
          ? ["packed", statement(sign("sha256", signed, this.pair.privateKey))]
          : ["packed", statement(sign("sha256", signed, maker.key), maker.der)];
    const object = Buffer.concat([
      Buffer.from([0xa3]),
      encodeCbor("fmt"),
      encodeCbor(fmt as string),
      encodeCbor("attStmt"),
      stmt as Buffer,
      encodeCbor("authData"),
      encodeCbor(auth),
    ]);
    return {
      clientDataJSON: b64(client),
      attestationObject: b64(object),
      publicKeyCredentialId: b64(this.id),
      authenticatorLabel: "test key",
      transports: "usb",
      authenticatorAttachment: "cross-platform",
    };
  }

  use(html: string): Record<string, string> {
    const auth = this.data();
    const client = this.client("webauthn.get", html);
    return {
      clientDataJSON: b64(client),
      authenticatorData: b64(auth),
      signature: b64(sign("sha256", Buffer.concat([auth, sha256(client)]), this.pair.privateKey)),
      credentialId: b64(this.id),
      userHandle: "",
    };
  }
}

let kc: StartedService;
let base: string;
let secrets: { clientSecret: string; adminClientSecret: string };
let spec: KeycloakRealmSpec;
let adminToken: string;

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
const apply = (s: KeycloakRealmSpec) =>
  KeycloakIdentity.applyRealm({
    baseUrl: base,
    masterAdmin: admin,
    allowLoopbackHttp: true,
    spec: s,
  });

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
    build: { context: resolve(import.meta.dirname, "../../../../../infra/keycloak/customer-otp") },
    env: {
      KC_BOOTSTRAP_ADMIN_USERNAME: admin.username,
      KC_BOOTSTRAP_ADMIN_PASSWORD: admin.password,
      KC_TRUSTSTORE_PATHS: "/tmp/maker.pem",
    },
    files: [{ content: maker.pem, target: "/tmp/maker.pem" }],
    command: ["start-dev"],
    readyLog: /Listening on/,
  });
  // The passkey's relying party is `localhost`, which a browser accepts without TLS.
  base = `http://localhost:${kc.ports[8080]}`;
  spec = {
    realm: REALM,
    profile: "staff",
    rpId: "localhost",
    apiClient: { clientId: "ipb-api", redirectUris: ["http://127.0.0.1/callback"] },
    adminClientId: "ipb-admin",
    audience: "https://api.example.test",
    passkeys: false,
    pages: { displayName: "Example Product", languages: ["en", "fr"] },
    hardwarePasskeys: { aaguids: [MODEL] },
  };
  secrets = await apply(spec);
  const t = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", ...admin }),
  });
  adminToken = ((await t.json()) as { access_token: string }).access_token;
});
afterAll(async () => {
  await kc?.stop();
});

const person = async (enrol: boolean): Promise<string> => {
  const username = `p${randomBytes(4).toString("hex")}`;
  await api("POST", "/users", {
    username,
    email: `${username}@example.test`,
    emailVerified: true,
    firstName: "A",
    lastName: "B",
    enabled: true,
    attributes: { tenant_id: [TENANT], principal_type: ["user"] },
    credentials: [{ type: "password", value: PASSWORD, temporary: false }],
    requiredActions: enrol ? ["webauthn-register-passwordless"] : [],
  });
  return username;
};

const driver = (client = "ipb-api") => new KeycloakLoginDriver(`${base}/realms/${REALM}`, client);

const signIn = async (
  d: KeycloakLoginDriver,
  username: string,
  key?: SoftwareKey,
  params: Record<string, string> = {},
) =>
  d.login((page, html) => {
    if (page === "login") return { username, password: PASSWORD, credentialId: "" };
    if (page === "passkey_register" && key) return key.register(html);
    if (page === "passkey" && key) return key.use(html);
    throw new Error(`unexpected page ${page}`);
  }, params);

const token = async (form: Record<string, string>) => {
  const r = await fetch(`${base}/realms/${REALM}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      client_id: "ipb-api",
      client_secret: secrets.clientSecret,
      ...form,
    }),
  });
  const j = (await r.json()) as { access_token: string; refresh_token: string };
  const claims = JSON.parse(Buffer.from(j.access_token.split(".")[1]!, "base64url").toString()) as {
    acr: string;
    amr: string[];
    auth_time: number;
  };
  return { ...j, claims };
};
const exchange = (r: { code: string; codeVerifier: string; redirectUri: string }) =>
  token({
    grant_type: "authorization_code",
    code: r.code,
    code_verifier: r.codeVerifier,
    redirect_uri: r.redirectUri,
  });
const key = (model = MODEL, attestation: Attestation = "maker") =>
  new SoftwareKey(model, attestation, base);

describe("the staff realm (PR-EQ-031)", () => {
  it("shows the product's name, colours and approved languages", async () => {
    const q = new URLSearchParams({
      client_id: "ipb-api",
      redirect_uri: "http://127.0.0.1/callback",
      response_type: "code",
      scope: "openid",
      code_challenge: b64(sha256("a page only")),
      code_challenge_method: "S256",
    });
    const html = await (
      await fetch(`${base}/realms/${REALM}/protocol/openid-connect/auth?${q}`)
    ).text();
    expect(html).toMatch(/id="kc-header-wrapper"[^>]*>\s*Example Product\s*</);
    expect(html).toContain("Français");
    expect(html).not.toContain("Deutsch");
    for (const file of ["ipb/brand/brand.css", "ipb/infrabyx.css", "ipb/labels.js"]) {
      const path = new RegExp(`"(/resources/[^"]+/${file.replaceAll(".", "\\.")})"`).exec(html);
      expect((await fetch(`${base}${path![1]}`)).status).toBe(200);
    }
    const account = await (await fetch(`${base}/realms/${REALM}/account/`)).text();
    expect(account).toContain("Your account");
    expect(account).toContain("ipb/brand/brand.css");
    const script = /"(\/resources\/[^"]+\/ipb\/language-field\.js)"/.exec(account);
    expect((await fetch(`${base}${script![1]}`)).status).toBe(200);
  });

  it("gives aal3 only for a passkey shown at that very sign-in", async () => {
    const username = await person(true);
    const d = driver();
    const k = key();
    const enrolled = await signIn(d, username, k);
    expect(enrolled.pages).toEqual(["login", "passkey_register"]);
    expect((await exchange(enrolled)).claims.acr).toBe("aal1");

    const first = await signIn(d, username, k, { acr_values: "aal3" });
    expect(first.pages).toEqual(["passkey"]);
    // The job that watches staff accounts reads the same credential from Keycloak (#343).
    const users = await api<Array<{ id: string }>>("GET", `/users?username=${username}`);
    const seen = await identity().passkeysOf(TENANT, users[0]!.id);
    expect(seen).toEqual([
      { id: expect.any(String), kind: "passkey", createdAt: expect.any(String) },
    ]);
    expect(Math.abs(Date.parse(seen[0]!.createdAt!) - Date.now())).toBeLessThan(120_000);
    // And its own event of it, a moment after the key's date: `StaffKeys` pairs the two (#347 (1)).
    const { events } = await identity().passkeyEventsOf(
      TENANT,
      users[0]!.id,
      new Date(Date.now() - 3_600_000),
    );
    expect(events).toEqual([
      { id: expect.any(String), what: "added", kind: "passkey", at: expect.any(String) },
    ]);
    const lag = Date.parse(events[0]!.at) - Date.parse(seen[0]!.createdAt!);
    expect(lag).toBeGreaterThanOrEqual(-1000);
    expect(lag).toBeLessThan(10_000);
    expect((await exchange(first)).claims).toMatchObject({
      acr: "aal3",
      amr: expect.arrayContaining(["hwk"]) as string[],
    });

    // Asked for again: shown again. Not asked for: not said.
    const again = await signIn(d, username, k, { acr_values: "aal3" });
    expect(again.pages).toEqual(["passkey"]);
    expect((await exchange(await signIn(d, username, k))).claims.acr).toBe("aal1");
  });

  it("adds the passkey events to those a realm keeps already, and changes no period (#347 (1))", async () => {
    type Config = {
      eventsEnabled: boolean;
      eventsExpiration?: number;
      enabledEventTypes: string[];
    };
    const own = await api<Config>("GET", "/events/config");
    expect(own).toMatchObject({ eventsEnabled: true, eventsExpiration: 604_800 });
    expect([...own.enabledEventTypes].sort()).toEqual(["REMOVE_CREDENTIAL", "UPDATE_CREDENTIAL"]);
    await api("PUT", "/events/config", {
      ...own,
      eventsExpiration: 8_640_000,
      enabledEventTypes: ["LOGIN"],
    });
    await apply(spec);
    const after = await api<Config>("GET", "/events/config");
    expect(after.eventsExpiration).toBe(8_640_000);
    expect([...after.enabledEventTypes].sort()).toEqual([
      "LOGIN",
      "REMOVE_CREDENTIAL",
      "UPDATE_CREDENTIAL",
    ]);
  });

  it("never lets a later password sign-in pass for the passkey", async () => {
    await api("POST", "/clients", {
      clientId: "second",
      publicClient: true,
      redirectUris: ["http://127.0.0.1/callback"],
    });
    const username = await person(true);
    const d = driver();
    const k = key();
    await signIn(d, username, k);
    const strong = await exchange(await signIn(d, username, k, { acr_values: "aal3" }));
    await new Promise((r) => setTimeout(r, 2_100));
    // The same browser session, another client, the password only.
    const cookies = (d as unknown as { cookies: Map<string, string> }).cookies;
    const other = driver("second");
    for (const [n, v] of cookies)
      (other as unknown as { cookies: Map<string, string> }).cookies.set(n, v);
    await signIn(other, username, undefined, { prompt: "login" });
    const renewed = await token({
      grant_type: "refresh_token",
      refresh_token: strong.refresh_token,
    });
    // Keycloak moves `auth_time` for the whole session and keeps the first client's `acr`. This is
    // why `assertHardwarePasskey` also asks for `hwk`, which the password sign-in removes.
    expect(renewed.claims.auth_time).toBeGreaterThan(strong.claims.auth_time);
    expect(renewed.claims.acr).toBe("aal3");
    expect(renewed.claims.amr).not.toContain("hwk");
  });

  it("signs a person without a passkey in at aal1, and offers no enrolment", async () => {
    const r = await signIn(driver(), await person(false), undefined, { acr_values: "aal3" });
    expect(r.pages).toEqual(["login"]);
    expect((await exchange(r)).claims.acr).toBe("aal1");
  });

  it.each([
    ["another model", OTHER_MODEL, "maker"],
    ["an allowed model it only claims, with no attestation", MODEL, "none"],
    ["an allowed model it only claims, attested by itself", MODEL, "self"],
  ] as const)("refuses a key of %s", async (_name, model, attestation) => {
    const username = await person(true);
    await expect(signIn(driver(), username, key(model, attestation))).rejects.toThrow();
    const users = await api<Array<{ id: string }>>("GET", `/users?username=${username}`);
    const credentials = await api<Array<{ type: string }>>(
      "GET",
      `/users/${users[0]!.id}/credentials`,
    );
    expect(credentials.map((c) => c.type)).toEqual(["password"]);
  });

  it("leaves a flow that is right alone, and rebuilds one that was changed", async () => {
    type Exec = { id: string; providerId?: string; requirement: string };
    const path = `/authentication/flows/${KEYCLOAK_STAFF_FLOW}/executions`;
    const before = await api<Exec[]>("GET", path);
    await apply(spec);
    expect((await api<Exec[]>("GET", path)).map((e) => e.id)).toEqual(before.map((e) => e.id));
    const passkey = before.find((e) => e.providerId === "webauthn-authenticator-passwordless")!;
    await api("PUT", path, { ...passkey, requirement: "DISABLED" });
    await apply(spec);
    const after = await api<Exec[]>("GET", path);
    expect(after.map((e) => [e.providerId, e.requirement])).toEqual(
      before.map((e) => [e.providerId, e.requirement]),
    );
    expect((await api<{ browserFlow: string }>("GET", "")).browserFlow).toBe(KEYCLOAK_STAFF_FLOW);
  });
});
