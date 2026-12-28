// The Zitadel adapter against a Zitadel whose lists lag behind its writes (R1-D-695). The lists of
// users, role grants and sessions read a projection as it is; a read by id brings that projection up
// to date first, also when nobody has the id (zitadel v4.19.5, internal/query/{user,user_grant,
// session}.go). In the fake a list answers its old state until such a read, so a stale list is a
// fixed state of the test, not a race.
import { describe, expect, it } from "vitest";
import { MemoryRevocationStore } from "../common.js";
import { ZitadelIdentity } from "../zitadel.js";
import { recordedFetch, type RecordedRequest } from "./recorded-idp.js";

type Kind = "users" | "grants" | "sessions";
const user = (userId: string, email: string, passwordChangeRequired: boolean) => ({
  userId,
  state: "USER_STATE_ACTIVE",
  human: { email: { email }, passwordChangeRequired },
});

function lagging(kind: Kind, before: object[], after: object[]) {
  let fresh = false;
  const list = (k: Kind, key: string) => () => ({
    status: 200,
    body: { [key]: k !== kind ? [] : fresh ? after : before },
  });
  const byId = (k: Kind) => () => {
    if (k === kind) fresh = true;
    return { status: 404, body: { code: 5 } };
  };
  const ok = { status: 200, body: {} };
  const rec = recordedFetch([
    ["GET", /^\/v2\/users\/[^/]+$/, byId("users")],
    ["GET", /^\/management\/v1\/users\/[^/]+\/grants\/[^/]+$/, byId("grants")],
    ["GET", /^\/v2\/sessions\/[^/]+$/, byId("sessions")],
    ["POST", "/v2/users", list("users", "result")],
    ["POST", "/management/v1/users/grants/_search", list("grants", "result")],
    ["POST", "/v2/sessions/search", list("sessions", "sessions")],
    ["POST", "/v2/users/human", { status: 201, body: { userId: "7" } }],
    [
      "GET",
      /\/metadata\/tenant_id$/,
      { status: 200, body: { metadata: { value: Buffer.from("tnt_a").toString("base64") } } },
    ],
    ["POST", /./, ok],
    ["PUT", /./, ok],
    ["DELETE", /./, ok],
  ]);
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
  const sent = (method: string, path: RegExp): RecordedRequest[] =>
    rec.calls.filter((c) => c.method === method && path.test(c.path));
  return { p, sent };
}

describe("ZitadelIdentity: a list that lags behind decides nothing (R1-D-695)", () => {
  const mail = "anita@example.test";
  const at = { email: mail, tenantId: "tnt_a" };

  it("findUser: a password chosen a moment ago, a new account and an address that moved on", async () => {
    const chosen = lagging("users", [user("7", mail, true)], [user("7", mail, false)]);
    expect(await chosen.p.findUser(at)).toMatchObject({ passwordPending: false });
    const made = lagging("users", [], [user("7", mail, true)]);
    expect(await made.p.findUser(at)).toMatchObject({ id: "7", passwordPending: true });
    const moved = lagging("users", [user("7", mail, false)], []);
    expect(await moved.p.findUser(at)).toBeUndefined();
  });

  it("setPassword: never the password of the account that had the address before", async () => {
    const { p, sent } = lagging("users", [user("7", mail, false)], [user("8", mail, false)]);
    await p.setPassword(mail, "a new passphrase", true);
    expect(sent("POST", /\/password$/).map((c) => c.path)).toEqual(["/v2/users/8/password"]);
  });

  it("roles: one that was given a moment ago is taken away, not left behind", async () => {
    const grant = { id: "g-1", projectId: "2", roleKeys: ["ORG_ADMIN"] };
    const { p, sent } = lagging("grants", [], [grant]);
    expect(
      await p.scimSync([{ op: "update", externalId: "e-1", patch: { displayName: "A" } }]),
    ).toEqual([{ externalId: "e-1", ok: false, error: "IPB-PORT-001" }]); // no such account
    await p.provisionUser({
      email: mail,
      displayName: "Anita",
      tenantId: "tnt_a",
      roles: [],
      mfaRequired: false,
    });
    expect(sent("PUT", /\/grants\/g-1$/).map((c) => c.json)).toEqual([{ roleKeys: [] }]);
  });

  it("sessions: one that was opened a moment ago ends too", async () => {
    const { p, sent } = lagging("sessions", [{ id: "s-1" }], [{ id: "s-1" }, { id: "s-2" }]);
    expect(await p.revokeSessions("7")).toEqual({ revoked: 2 });
    expect(sent("DELETE", /./).map((c) => c.path)).toEqual([
      "/v2/sessions/s-1",
      "/v2/sessions/s-2",
    ]);
  });

  it("a read that fails is an error, never an old answer", async () => {
    const rec = recordedFetch([["GET", "/v2/users/0", { status: 500 }]]);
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
    await expect(p.findUser(at)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    expect(rec.calls.some((c) => c.method === "POST")).toBe(false);
  });
});
