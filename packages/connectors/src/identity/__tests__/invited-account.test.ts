// The account of an invited person and the way back in for one who lost their device (LawDocsComply
// PR-LDC-92), against recorded replies of the two providers. The live legs are in the contract tests.
import { describe, expect, it } from "vitest";
import { MemoryRevocationStore } from "../common.js";
import { KeycloakIdentity } from "../keycloak.js";
import { ZitadelIdentity } from "../zitadel.js";
import { recordedFetch, type Route } from "./recorded-idp.js";

const NOW = Date.UTC(2026, 11, 28, 10);
const at = "/admin/realms/r";
const PW = { id: "c-pw", type: "password" };
/** Keycloak keeps former passwords as credentials of this type (seen on 26.8.1). */
const FORMER = { id: "c-old", type: "password-history" };
const OTP = { id: "c-otp", type: "otp" };
const KEY = { id: "c-key", type: "webauthn-passwordless" };
const CODES = { id: "c-codes", type: "recovery-authn-codes" };
const person = {
  id: "u-1",
  username: "anita@example.test",
  email: "anita@example.test",
  enabled: true,
  attributes: { tenant_id: ["tnt_a"], note: ["kept"] },
  requiredActions: ["UPDATE_PASSWORD"],
};
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code: string; meta?: { reason?: string } }) => e.meta?.reason ?? e.code,
  );

function keycloak(
  o: {
    users?: object[];
    creds?: object[];
    linked?: object[];
    roles?: string[];
    enrol?: string;
    removal?: (id: string) => number;
    account?: object;
    put?: number;
    putBody?: object;
    /** Keycloak answers 204 and keeps the old name. */
    ignored?: boolean;
  } = {},
) {
  const rec = recordedFetch([
    [
      "POST",
      "/realms/r/protocol/openid-connect/token",
      { status: 200, body: { access_token: "t", expires_in: 300 } },
    ],
    ["GET", `${at}/users`, { status: 200, body: o.users ?? [person] }],
    ["POST", `${at}/users`, { status: 201, headers: { location: `https://kc${at}/users/u-9` } }],
    ["GET", /\/users\/[^/]+\/role-mappings\/realm$/, () => ({ status: 200, body: roles })],
    // The account as the last PUT left it.
    [
      "GET",
      `${at}/users/u-1`,
      () => {
        const put = o.ignored ? undefined : rec.calls.findLast((c) => c.method === "PUT")?.json;
        return { status: 200, body: { ...person, ...o.account, ...(put as object) } };
      },
    ],
    ["PUT", `${at}/users/u-1`, { status: o.put ?? 204, body: o.putBody }],
    [
      "GET",
      `${at}/users/u-1/credentials`,
      { status: 200, body: o.creds ?? [PW, FORMER, OTP, KEY, CODES] },
    ],
    ["GET", `${at}/users/u-1/federated-identity`, { status: 200, body: o.linked ?? [] }],
    [
      "DELETE",
      /\/users\/u-1\/credentials\/[^/]+$/,
      (r) => ({ status: o.removal?.(r.path.split("/").pop()!) ?? 204 }),
    ],
    ["GET", `${at}/users/u-1/sessions`, { status: 200, body: [{}, {}] }],
    ["POST", `${at}/users/u-1/logout`, { status: 204 }],
  ] as Route[]);
  const roles = (o.roles ?? []).map((name) => ({ id: name, name }));
  const revocations = new MemoryRevocationStore();
  const p = new KeycloakIdentity({
    baseUrl: "https://kc.example.test",
    realm: "r",
    clientId: "api",
    clientSecret: "x",
    adminClientId: "adm",
    adminClientSecret: "y",
    audience: "api",
    revocations,
    fetchImpl: rec.fetch,
    now: () => NOW,
    ...(o.enrol
      ? {
          mfaEnrolmentAction: o.enrol,
          mfaFloor: { roles: ["ORG_CHECKER"], smsExcludedRoles: ["ORG_CHECKER"] },
        }
      : {}),
  });
  const wrote = () =>
    rec.calls
      .filter((c) => c.method !== "GET" && !c.path.includes("/token"))
      .map((c) => `${c.method} ${c.path.replace(`${at}/users`, "")}`);
  const signedOut = () =>
    revocations.isRevoked({ tid: "tnt_a", sub: "u-1", sid: "s", iat: NOW / 1000 - 10 });
  return { p, calls: rec.calls, wrote, signedOut };
}
const spec = { email: "new@example.test", displayName: "New", tenantId: "tnt_a", roles: [] };
const who = { sub: "u-1", tid: "tnt_a" };

describe("Keycloak: a proved address (PR-LDC-92 (1))", () => {
  it.each([
    [undefined, false],
    [false, false],
    [true, true],
  ])("emailVerified %s is stored as %s", async (emailVerified, stored) => {
    const { p, calls } = keycloak();
    await p.provisionUser({
      ...spec,
      mfaRequired: false,
      ...(emailVerified === undefined ? {} : { emailVerified }),
    });
    expect(calls.find((c) => c.method === "POST" && c.path === `${at}/users`)?.json).toMatchObject({
      emailVerified: stored,
    });
  });

  it("a directory's word is no proof: scimSync stores the address as not verified", async () => {
    const { p, calls } = keycloak();
    const user = { ...spec, mfaRequired: false, externalId: "e-1", emailVerified: true };
    expect(await p.scimSync([{ op: "create", user }])).toEqual([{ externalId: "e-1", ok: true }]);
    expect(calls.find((c) => c.method === "POST" && c.path === `${at}/users`)?.json).toMatchObject({
      emailVerified: false,
    });
  });
});

describe("Keycloak: findUser (PR-LDC-92 (2))", () => {
  it("answers the id, whether it is on, and whether the first password is still to be chosen", async () => {
    const { p, calls } = keycloak();
    expect(await p.findUser({ email: " Anita@Example.test ", tenantId: "tnt_a" })).toEqual({
      id: "u-1",
      enabled: true,
      passwordPending: true,
    });
    expect(calls.at(-1)!.path).toBe(`${at}/users?exact=true&email=anita%40example.test`);
    const used = keycloak({ users: [{ ...person, enabled: false, requiredActions: [] }] });
    expect(await used.p.findUser({ email: person.email, tenantId: "tnt_a" })).toEqual({
      id: "u-1",
      enabled: false,
      passwordPending: false,
    });
  });

  it("answers nothing for an unknown or an empty address, and never another person's account", async () => {
    expect(
      await keycloak({ users: [] }).p.findUser({ email: "no@example.test", tenantId: "tnt_a" }),
    ).toBeUndefined();
    const { p, calls } = keycloak();
    expect(await p.findUser({ email: "other@example.test", tenantId: "tnt_a" })).toBeUndefined();
    const before = calls.length;
    expect(await p.findUser({ email: "  ", tenantId: "tnt_a" })).toBeUndefined();
    expect(calls).toHaveLength(before);
  });

  it("refuses an address of another tenant, an account without a tenant, and no tenant", async () => {
    const { p } = keycloak();
    expect(await refusal(p.findUser({ email: person.email, tenantId: "tnt_b" }))).toBe(
      "tenant_mismatch",
    );
    const none = keycloak({ users: [{ ...person, attributes: {} }] }).p;
    for (const tenantId of ["tnt_a", ""])
      expect(await refusal(none.findUser({ email: person.email, tenantId }))).toBe(
        "tenant_mismatch",
      );
  });
});

describe("Keycloak: tenantOf (PR-LDC-93 (2))", () => {
  it("answers the tenant and the account, and nothing for an unknown, a switched-off or an ownerless one", async () => {
    const { p, calls } = keycloak();
    expect(await p.tenantOf(" Anita@Example.test ")).toEqual({ tenantId: "tnt_a", id: "u-1" });
    expect(calls.at(-1)!.path).toBe(`${at}/users?exact=true&email=anita%40example.test`);
    const before = calls.length;
    expect(await p.tenantOf("  ")).toBeUndefined();
    expect(calls).toHaveLength(before);
    for (const users of [
      [],
      [{ ...person, email: "other@example.test" }],
      [{ ...person, enabled: false }],
      [{ ...person, attributes: {} }],
    ])
      expect(await keycloak({ users }).p.tenantOf(person.email)).toBeUndefined();
  });
});

describe("Keycloak: changeEmail (PR-LDC-93 (1))", () => {
  const NEW = "anita.new@example.test";

  it("changes what the person signs in with, as a proved address, and nothing else", async () => {
    const { p, calls, wrote, signedOut } = keycloak({
      users: [],
      account: { requiredActions: ["UPDATE_PASSWORD", "VERIFY_EMAIL"] },
    });
    expect(await p.changeEmail(who, ` ${NEW.toUpperCase()} `)).toEqual({ changed: true });
    expect(wrote()).toEqual(["PUT /u-1"]);
    const sent = calls.find((c) => c.method === "PUT")!.json as Record<string, unknown>;
    expect(sent).toEqual({
      id: "u-1",
      username: NEW,
      email: NEW,
      emailVerified: true,
      attributes: { tenant_id: ["tnt_a"], note: ["kept"] },
      requiredActions: ["UPDATE_PASSWORD"], // nothing left to prove
    });
    expect(await signedOut()).toBe(false);
  });

  it("says so when the account has it already, and proves an address that was not", async () => {
    const same = keycloak({ account: { emailVerified: true } });
    expect(await same.p.changeEmail(who, person.email.toUpperCase())).toEqual({ changed: false });
    expect(same.wrote()).toEqual([]);
    const open = keycloak({ account: { emailVerified: false } });
    expect(await open.p.changeEmail(who, person.email)).toEqual({ changed: true });
  });

  it("refuses, and changes nothing: another tenant, a linked provider, a directory, an address in use", async () => {
    const other = { ...person, id: "u-2", email: NEW, username: NEW };
    for (const [o, tid, why] of [
      [{}, "tnt_b", "tenant_mismatch"],
      [{ users: [], linked: [{ identityProvider: "own" }] }, "tnt_a", "linked_provider"],
      [{ users: [], account: { federationLink: "ldap" } }, "tnt_a", "linked_provider"],
      [
        { users: [], account: { attributes: { tenant_id: ["tnt_a"], external_id: ["e-1"] } } },
        "tnt_a",
        "linked_provider",
      ],
      [{ users: [other] }, "tnt_a", "address_in_use"],
      // Somebody signs in with it as a name, without having it as an address.
      [{ users: [{ ...other, email: "x@example.test" }] }, "tnt_a", "address_in_use"],
    ] as const) {
      const k = keycloak(o as Parameters<typeof keycloak>[0]);
      expect(await refusal(k.p.changeEmail({ sub: "u-1", tid }, NEW)), why).toBe(why);
      expect(k.wrote()).toEqual([]);
    }
    // Taken between our look and the change: the realm refuses the second one.
    const raced = keycloak({ users: [], put: 409 });
    expect(await refusal(raced.p.changeEmail(who, NEW))).toBe("address_in_use");
  });

  it("refuses what is no address, and never says done when the old name still signs in", async () => {
    const k = keycloak({ users: [] });
    for (const v of ["", "anita", "a@b", "a b@example.test", "a@example.test\nx"])
      expect(await refusal(k.p.changeEmail(who, v)), v).toBe("address_invalid");
    expect(k.calls).toEqual([]);
    expect(await refusal(keycloak({ users: [], ignored: true }).p.changeEmail(who, NEW))).toBe(
      "IPB-PORT-002",
    );
    // As Keycloak 26.8.1 answers in a realm from before `registrationEmailAsUsername`.
    const old = { field: "username", errorMessage: "error-user-attribute-read-only", params: [] };
    const k400 = keycloak({ users: [], put: 400, putBody: old });
    expect(await refusal(k400.p.changeEmail(who, NEW))).toBe("adapter_unconfigured");
  });
});

describe("Keycloak: resetFactors (PR-LDC-92 (3))", () => {
  it("asks for a new factor first, then removes every old one, then ends the sessions", async () => {
    const { p, wrote, calls, signedOut } = keycloak();
    expect(await p.resetFactors(who)).toEqual({ removed: 3, sessionsEnded: 2 });
    expect(wrote()).toEqual([
      "PUT /u-1",
      "DELETE /u-1/credentials/c-otp",
      "DELETE /u-1/credentials/c-key",
      "DELETE /u-1/credentials/c-codes",
      "POST /u-1/logout",
    ]);
    expect(calls.find((c) => c.method === "PUT")?.json).toMatchObject({
      attributes: { tenant_id: ["tnt_a"], note: ["kept"] },
      requiredActions: ["UPDATE_PASSWORD", "CONFIGURE_TOTP"],
    });
    expect(await signedOut()).toBe(true);
  });

  it("the product's roles decide the kind of factor: never an SMS one where it is excluded", async () => {
    const sms = { enrol: "sms-enrol" };
    const actions = async (roles?: string[]) => {
      const k = keycloak(sms);
      await k.p.resetFactors(who, roles ? { roles } : {});
      return (k.calls.find((c) => c.method === "PUT")!.json as typeof person).requiredActions;
    };
    expect(await actions()).toEqual(["UPDATE_PASSWORD", "sms-enrol"]);
    expect(await actions(["ORG_CHECKER"])).toEqual(["UPDATE_PASSWORD", "CONFIGURE_TOTP"]);
  });

  it("changes nothing for a person of another tenant, or where nothing would be left to sign in with", async () => {
    const other = keycloak();
    expect(await refusal(other.p.resetFactors({ sub: "u-1", tid: "tnt_b" }))).toBe(
      "tenant_mismatch",
    );
    const bare = keycloak({ creds: [FORMER, KEY] });
    expect(await refusal(bare.p.resetFactors(who))).toBe("last_factor");
    expect([...other.wrote(), ...bare.wrote()]).toEqual([]);
    const sso = keycloak({ creds: [KEY], linked: [{ identityProvider: "own" }] });
    expect(await sso.p.resetFactors(who)).toEqual({ removed: 1, sessionsEnded: 2 });
  });

  it("a failed removal is an error, and the sessions end all the same; a factor already gone is not one", async () => {
    const broken = keycloak({ removal: () => 500 });
    expect(await refusal(broken.p.resetFactors(who))).toBe("IPB-PORT-002");
    expect(await broken.signedOut()).toBe(true);
    const gone = keycloak({ removal: () => 404 });
    expect(await gone.p.resetFactors(who)).toEqual({ removed: 3, sessionsEnded: 2 });
  });
});

describe("Zitadel (PR-LDC-92)", () => {
  const b64 = (v: string) => Buffer.from(v).toString("base64");
  function zitadel(users: object[], tenant = "tnt_a") {
    const rec = recordedFetch([
      ["POST", "/v2/users/human", { status: 201, body: { userId: "9" } }],
      ["POST", "/v2/users", { status: 200, body: { result: users } }],
      ["POST", /\/metadata\/_bulk$/, { status: 200, body: {} }],
      [
        "GET",
        /\/metadata\/tenant_id$/,
        { status: 200, body: { metadata: { value: b64(tenant) } } },
      ],
      ["POST", "/management/v1/users/grants/_search", { status: 200, body: {} }],
      ["GET", /\/(users|grants)\/0$/, { status: 404 }], // brings the lists up to date
    ] as Route[]);
    const p = new ZitadelIdentity({
      baseUrl: "https://z.example.test",
      orgId: "1",
      projectId: "2",
      clientId: "api",
      clientSecret: "x",
      serviceClient: { clientId: "svc", clientSecret: "x" },
      admin: { kind: "pat", token: "t" },
      revocations: new MemoryRevocationStore(),
      fetchImpl: rec.fetch,
    });
    return { p, calls: rec.calls };
  }
  const human = (o: object = {}) => ({
    userId: "7",
    state: "USER_STATE_ACTIVE",
    human: { email: { email: "Anita@example.test" }, passwordChangeRequired: true },
    ...o,
  });

  it("stores a proved address, and finds an account in its own tenant only", async () => {
    const { p, calls } = zitadel([human()]);
    await p.provisionUser({ ...spec, mfaRequired: false, emailVerified: true });
    expect(calls.find((c) => c.path === "/v2/users/human")?.json).toMatchObject({
      email: { email: spec.email, isVerified: true },
    });
    const q = { email: "anita@example.test", tenantId: "tnt_a" };
    expect(await p.findUser(q)).toEqual({ id: "7", enabled: true, passwordPending: true });
    expect(await refusal(p.findUser({ ...q, tenantId: "tnt_b" }))).toBe("tenant_mismatch");
    expect(await zitadel([]).p.findUser(q)).toBeUndefined();
    const off = { state: "USER_STATE_INACTIVE", human: { email: { email: q.email } } };
    expect(await zitadel([human(off)]).p.findUser(q)).toEqual({
      id: "7",
      enabled: false,
      passwordPending: false,
    });
    // PR-LDC-93 (2): the tenant of an address, and nothing for one that signs in nowhere.
    expect(await p.tenantOf(" ANITA@example.test ")).toEqual({ tenantId: "tnt_a", id: "7" });
    for (const none of [zitadel([]), zitadel([human(off)]), zitadel([human()], "")])
      expect(await none.p.tenantOf(q.email)).toBeUndefined();
  });
});
