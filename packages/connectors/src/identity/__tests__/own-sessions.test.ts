// A person's own factors, sessions and sign-in history on Keycloak (PR-EQ-007, PR-EQ-015).
import { describe, expect, it } from "vitest";
import { MemoryRevocationStore } from "../common.js";
import { ipbRealm, KeycloakIdentity } from "../keycloak.js";
import { recordedFetch, type Route } from "./recorded-idp.js";

const KC = "https://kc.example.test";
const NOW = Date.UTC(2026, 11, 23, 10);
const sec = Math.floor(NOW / 1000);
const claims = { sub: "u-1", tid: "tnt_a", sid: "s-1", auth_time: sec - 60 };
const user = { id: "u-1", username: "a", enabled: true, attributes: { tenant_id: ["tnt_a"] } };
const OTP = { id: "c-otp", type: "otp", userLabel: "Phone", createdDate: NOW, secretData: "never" };
const KEY = { id: "c-key", type: "webauthn-passwordless" };
const PW = { id: "c-pw", type: "password" };

function setup(
  o: {
    creds?: object[];
    roles?: string[];
    events?: Route[2];
    eventsConfig?: Route[2];
    after?: object[];
  } = {},
) {
  let removed = false;
  const at = "/admin/realms/r";
  const rec = recordedFetch([
    [
      "POST",
      "/realms/r/protocol/openid-connect/token",
      { status: 200, body: { access_token: "t", expires_in: 300 } },
    ],
    ["GET", `${at}/users/u-1`, { status: 200, body: user }],
    ["PUT", `${at}/users/u-1`, { status: 204 }],
    [
      "GET",
      `${at}/users/u-1/role-mappings/realm`,
      { status: 200, body: (o.roles ?? []).map((name) => ({ name })) },
    ],
    [
      "GET",
      `${at}/users/u-1/credentials`,
      () => ({ status: 200, body: removed && o.after ? o.after : (o.creds ?? [PW, OTP, KEY]) }),
    ],
    [
      "DELETE",
      /^\/admin\/realms\/r\/users\/u-1\/credentials\/[^/]+$/,
      () => {
        removed = true;
        return { status: 204 };
      },
    ],
    [
      "GET",
      `${at}/users/u-1/sessions`,
      {
        status: 200,
        body: [
          {
            id: "s-1",
            ipAddress: "10.0.0.1",
            start: NOW - 9000,
            lastAccess: NOW - 5000,
            clients: { x: "web" },
          },
          {
            id: "s-2",
            ipAddress: "10.0.0.2",
            start: NOW - 8000,
            lastAccess: NOW - 1000,
            clients: { x: "web", y: "app" },
          },
        ],
      },
    ],
    ["DELETE", /^\/admin\/realms\/r\/sessions\/[^/]+$/, { status: 404 }],
    ["GET", `${at}/events`, o.events ?? { status: 403 }],
    ["GET", `${at}/events/config`, o.eventsConfig ?? { status: 403 }],
  ] as Route[]);
  const revocations = new MemoryRevocationStore();
  const p = new KeycloakIdentity({
    baseUrl: KC,
    realm: "r",
    clientId: "api",
    clientSecret: "x",
    adminClientId: "adm",
    adminClientSecret: "y",
    audience: "api",
    revocations,
    fetchImpl: rec.fetch,
    now: () => NOW,
  });
  const did = (m: string) =>
    rec.calls
      .filter((c) => c.method === m && !c.path.includes("/token"))
      .map((c) => c.path.replace(`${at}/`, ""));
  const revoked = (sid: string) =>
    revocations.isRevoked({ tid: "tnt_a", sub: "u-1", sid, iat: sec - 10 });
  return { p, did, revoked, calls: rec.calls };
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code: string; meta?: { reason?: string } }) => e.meta?.reason ?? e.code,
  );

describe("a person's own factors (PR-EQ-007)", () => {
  it("lists factors without the password or any secret", async () => {
    const list = await setup().p.listFactors(claims);
    expect(list).toEqual([
      { id: "c-otp", type: "totp", label: "Phone", createdAt: new Date(NOW).toISOString() },
      { id: "c-key", type: "passkey" },
    ]);
  });

  it("lists a staff person's passkeys for the platform's own job, in their tenant only (#343)", async () => {
    const key2 = { id: "c-2f", type: "webauthn", userLabel: "never", createdDate: NOW };
    const { p } = setup({ creds: [PW, OTP, KEY, key2] });
    expect(await p.passkeysOf("tnt_a", "u-1")).toEqual([
      { id: "c-key", kind: "passkey" },
      { id: "c-2f", kind: "second_factor", createdAt: new Date(NOW).toISOString() },
    ]);
    expect(await reason(p.passkeysOf("tnt_b", "u-1"))).toBe("tenant_mismatch");
  });

  it("reads when a passkey was added or removed, and never the id a browser sent (#347 (1))", async () => {
    const eventsConfig = {
      status: 200,
      body: { eventsEnabled: true, enabledEventTypes: ["UPDATE_CREDENTIAL", "REMOVE_CREDENTIAL"] },
    };
    const ev = (id: string, type: string, ago: number, details: object, userId = "u-1") => ({
      id,
      type,
      userId,
      time: NOW - ago,
      ipAddress: "10.0.0.1",
      details,
    });
    const key = { credential_type: "webauthn-passwordless" };
    const body = [
      ev("e-0", "UPDATE_CREDENTIAL", 90_000, key),
      ev("e-1", "UPDATE_CREDENTIAL", 5000, { ...key, public_key_credential_id: "c-key" }),
      ev("e-2", "UPDATE_CREDENTIAL", 4500, { credential_type: "password" }),
      ev("e-3", "UPDATE_CREDENTIAL", 4000, { credential_type: "webauthn" }),
      ev("e-4", "REMOVE_CREDENTIAL", 3000, {
        ...key,
        credential_id: "c-9",
        credential_user_label: "x",
      }),
      ev("e-5", "REMOVE_CREDENTIAL", 2000, { ...key, selected_credential_id: "c-8" }),
      ev("e-6", "UPDATE_CREDENTIAL", 1000, key, "u-2"),
    ];
    const since = new Date(NOW - 60_000);
    const { p, calls } = setup({ events: { status: 200, body }, eventsConfig });
    const when = (ago: number) => new Date(NOW - ago).toISOString();
    const read = await p.passkeyEventsOf("tnt_a", "u-1", since);
    expect([read.from, read.until]).toEqual([since.toISOString(), undefined]);
    expect(read.events).toEqual([
      { id: "e-1", what: "added", kind: "passkey", at: when(5000) },
      { id: "e-3", what: "added", kind: "second_factor", at: when(4000) },
      { id: "e-4", what: "removed", kind: "passkey", at: when(3000), keyId: "c-9" },
      { id: "e-5", what: "removed", kind: "passkey", at: when(2000), keyId: "c-8" },
    ]);
    const url = new URL(calls.at(-1)!.path, KC);
    expect(url.searchParams.getAll("type")).toEqual(["UPDATE_CREDENTIAL", "REMOVE_CREDENTIAL"]);
    expect(url.searchParams.get("user")).toBe("u-1");
    expect(url.searchParams.get("dateFrom")).toBe(String(since.getTime()));
    expect(await reason(p.passkeyEventsOf("tnt_b", "u-1", since))).toBe("tenant_mismatch");

    // An empty list from a realm that keeps none must not read as "nothing happened".
    const quiet = { status: 200, body: [] };
    for (const c of [
      undefined,
      { status: 200, body: { eventsEnabled: false, enabledEventTypes: ["UPDATE_CREDENTIAL"] } },
      { status: 200, body: { eventsEnabled: true, enabledEventTypes: ["UPDATE_CREDENTIAL"] } },
      { status: 200, body: { ...eventsConfig.body, eventsExpiration: 900 } },
    ])
      expect(
        await reason(
          setup({ events: quiet, ...(c ? { eventsConfig: c } : {}) }).p.passkeyEventsOf(
            "tnt_a",
            "u-1",
            since,
          ),
        ),
      ).toBe("not_enabled");
    // Every page is full: it says how far it came. Events the realm no longer keeps are said too.
    const full = Array.from({ length: 100 }, (_, i) =>
      ev(`f-${i}`, "UPDATE_CREDENTIAL", 1000, key),
    );
    const day = { status: 200, body: { ...eventsConfig.body, eventsExpiration: 86_400 } };
    const many = await setup({
      events: { status: 200, body: full },
      eventsConfig: day,
    }).p.passkeyEventsOf("tnt_a", "u-1", new Date(NOW - 172_800_000));
    expect(many.until).toBe(when(1000));
    expect(many.from).toBe(when(86_400_000));
    expect(many.events).toHaveLength(100);
  });

  it("removes one and ends the person's other sessions", async () => {
    const { p, did, revoked } = setup();
    expect(await p.removeFactor(claims, ["ORG_ADMIN"], "c-otp")).toEqual({ sessionsEnded: 1 });
    expect(did("DELETE")).toEqual(["users/u-1/credentials/c-otp", "sessions/s-2"]);
    expect([await revoked("s-1"), await revoked("s-2")]).toEqual([false, true]);
  });

  it("refuses the last factor of a role on the floor, from the product or from the IdP", async () => {
    const one = { creds: [PW, OTP] };
    const a = setup(one);
    expect(await reason(a.p.removeFactor(claims, ["ORG_ADMIN"], "c-otp"))).toBe("last_factor");
    const b = setup({ ...one, roles: ["ORG_ADMIN"] });
    expect(await reason(b.p.removeFactor(claims, [], "c-otp"))).toBe("last_factor");
    expect([...a.did("DELETE"), ...b.did("DELETE")]).toEqual([]);
    expect(await reason(setup(one).p.removeFactor(claims, [], "c-otp"))).toBeNull();
  });

  it("refuses the last way to sign in, an unknown factor and the password", async () => {
    expect(await reason(setup({ creds: [KEY] }).p.removeFactor(claims, [], "c-key"))).toBe(
      "last_factor",
    );
    expect(await reason(setup({ creds: [KEY, OTP] }).p.removeFactor(claims, [], "c-key"))).toBe(
      "last_factor",
    );
    for (const id of ["c-pw", "c-other", "../x"])
      expect(await reason(setup().p.removeFactor(claims, [], id))).toBe("not_found");
  });

  it("asks for a new factor when two removals at once left none", async () => {
    const { p, calls } = setup({ after: [PW] });
    await p.removeFactor(claims, ["ORG_ADMIN"], "c-otp");
    const put = calls.find((c) => c.method === "PUT");
    expect(JSON.stringify(put)).toContain("CONFIGURE_TOTP");
  });

  it("needs a sign-in of the last five minutes, and the person", async () => {
    const { p, calls } = setup();
    expect(await reason(p.removeFactor({ ...claims, auth_time: sec - 301 }, [], "c-otp"))).toBe(
      "IPB-SEC-001",
    );
    expect(calls).toHaveLength(0);
    const acting = { ...claims, act: { sub: "u-9", sid: "s-9" } };
    for (const call of [
      p.removeFactor(acting, [], "c-otp"),
      p.listFactors(acting),
      p.listSessions(acting),
      p.revokeSession(acting, "s-2"),
      p.signInHistory(acting, { days: 1 }),
    ])
      expect(await reason(call)).toBe("acting");
    expect(await reason(p.listFactors({ ...claims, tid: "tnt_b" }))).toBe("tenant_mismatch");
  });
});

describe("a person's own sessions (PR-EQ-015)", () => {
  it("lists them newest first, without IP addresses", async () => {
    const list = await setup().p.listSessions(claims);
    expect(list.map((s) => [s.id, s.current, s.clients])).toEqual([
      ["s-2", false, ["app", "web"]],
      ["s-1", true, ["web"]],
    ]);
    expect(JSON.stringify(list)).not.toContain("10.0.0");
  });

  it("ends one of the person's own and refuses another's", async () => {
    const { p, revoked, did } = setup();
    expect(await reason(p.revokeSession(claims, "s-7"))).toBe("not_found");
    expect(did("DELETE")).toEqual([]);
    await p.revokeSession(claims, "s-2"); // the IdP answers 404: it ended meanwhile
    expect(await revoked("s-2")).toBe(true);
    expect(await revoked("s-7")).toBe(false);
  });

  it("reads the sign-in history of the person, within the days asked", async () => {
    const ev = (type: string, ago: number, userId = "u-1") => ({
      type,
      userId,
      time: NOW - ago,
      clientId: "web",
      ipAddress: "10.0.0.1",
      details: { username: "a" },
    });
    const { p, calls } = setup({
      events: {
        status: 200,
        body: [
          ev("LOGOUT", 1000),
          ev("LOGIN_ERROR", 3000),
          ev("LOGIN", 2000),
          ev("LOGIN", 5, "u-2"),
          ev("LOGIN", 90_000_000),
          ev("UPDATE_EMAIL", 10),
        ],
      },
    });
    const list = await p.signInHistory(claims, { days: 1 });
    expect(list.map((e) => e.outcome)).toEqual(["signed_out", "signed_in", "failed"]);
    expect(Object.keys(list[0]!).sort()).toEqual(["at", "client", "outcome"]);
    const url = new URL(calls.at(-1)!.path, KC);
    expect(url.searchParams.getAll("type")).toEqual(["LOGIN", "LOGIN_ERROR", "LOGOUT"]);
    expect(url.searchParams.get("user")).toBe("u-1");
    expect(url.searchParams.get("dateFrom")).toBe("2026-12-21");
    expect(await reason(setup().p.signInHistory(claims, { days: 7 }))).toBe("not_enabled");
    for (const days of [0, 31, 1.5])
      await expect(p.signInHistory(claims, { days })).rejects.toThrow(RangeError);
  });

  it("the realm keeps events only when asked, and only three kinds", () => {
    const spec = {
      realm: "r",
      profile: "tenant" as const,
      apiClient: { clientId: "api", redirectUris: [] },
      adminClientId: "adm",
      audience: "api",
      passkeys: false,
    };
    expect(ipbRealm(spec)).not.toHaveProperty("eventsEnabled");
    expect(ipbRealm({ ...spec, signInEventDays: 0 })).toMatchObject({ eventsEnabled: false });
    expect(ipbRealm({ ...spec, signInEventDays: 30 })).toMatchObject({
      eventsEnabled: true,
      eventsExpiration: 2_592_000,
      enabledEventTypes: ["LOGIN", "LOGIN_ERROR", "LOGOUT"],
    });
    for (const signInEventDays of [31, -1, 1.5])
      expect(() => ipbRealm({ ...spec, signInEventDays })).toThrow(RangeError);
  });
});

describe("the platform's own staff (PR-LDC-83)", () => {
  const at = "/admin/realms/r";
  const user = (id: string, tenant = "tnt_p", more: object = {}) => ({
    id,
    username: id,
    enabled: true,
    attributes: { tenant_id: [tenant], principal_type: ["user"] },
    ...more,
  });
  const list = (roles: Record<string, (first: number) => { status: number; body?: object }>) => {
    const rec = recordedFetch([
      [
        "POST",
        "/realms/r/protocol/openid-connect/token",
        { status: 200, body: { access_token: "t", expires_in: 300 } },
      ],
      [
        "GET",
        `${at}/roles`,
        {
          status: 200,
          body: [...Object.keys(roles), "ORG_ADMIN", "PLT_X"].map((name) => ({ name })),
        },
      ],
      ["GET", `${at}/users/short`, { status: 200, body: user("short") }],
      ...Object.entries(roles).map(([r, f]) => {
        let page = 0;
        return ["GET", `${at}/roles/${r}/users`, () => f(page++)] as Route;
      }),
    ] as Route[]);
    const p = new KeycloakIdentity({
      baseUrl: KC,
      realm: "r",
      clientId: "api",
      clientSecret: "x",
      adminClientId: "adm",
      adminClientSecret: "y",
      audience: "api",
      revocations: new MemoryRevocationStore(),
      fetchImpl: rec.fetch,
      now: () => NOW,
    });
    return p.staffMembers("tnt_p");
  };
  const page = (body: object[]) => ({ status: 200, body });

  it("reads every page, joins the roles, and leaves out other tenants and services", async () => {
    const many = Array.from({ length: 100 }, (_, i) => user(`u${i}`));
    const r = await list({
      PLT_SUPPORT: (n) => page(n === 0 ? many : [user("last"), user("x", "tnt_b")]),
      PLT_DPO: () =>
        page([
          user("u0"),
          { id: "short", username: "short", enabled: true },
          user("svc", "tnt_p", {
            attributes: { tenant_id: ["tnt_p"], principal_type: ["service"] },
          }),
        ]),
    });
    expect(r).toHaveLength(102);
    expect(r[0]).toEqual({ sub: "u0", roles: ["PLT_SUPPORT", "PLT_DPO"], enabled: true });
    expect(r.at(-1)).toEqual({ sub: "short", roles: ["PLT_DPO"], enabled: true });
  });

  it("answers no part of the list when a page fails", async () => {
    const full = page(Array.from({ length: 100 }, (_, i) => user(`u${i}`)));
    await expect(
      list({ PLT_SUPPORT: (n) => (n === 0 ? full : { status: 500 }) }),
    ).rejects.toThrow();
  });
});
