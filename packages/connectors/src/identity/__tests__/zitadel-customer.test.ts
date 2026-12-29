// The Zitadel customer adapter against a Zitadel whose user search lags behind its writes
// (R1-D-166). Zitadel's `POST /v2/users` reads the user projection as it is, while
// `GET /v2/users/{id}` brings the projection up to date first (zitadel v4.19.5,
// internal/api/grpc/user/v2/user_query.go). The fake below keeps the two apart: the search answers
// from a snapshot taken by `index()`, every other route from the live accounts, so a stale search
// is a fixed state of the test, not a race. The session API's user check reads the user
// projection as it is too (`GetUserByID(ctx, false, ...)`, internal/api/grpc/session/v2/session.go;
// R1-D-171): the fake lets a session check see an account only after a `GET /v2/users/{id}` for
// it, the request that brings the projection up to date.
import { describe, expect, it } from "vitest";
import type { CustomerOtpChannel } from "@infrabyx/contracts";
import { MemoryReplayStore, type ValueHasher } from "@infrabyx/crypto";
import { MemoryRevocationStore } from "../common.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { firstStep, testHasher } from "./hash-mode.js";
import { ZitadelCustomerIdentity, zitadelCustomerUserId } from "../zitadel-customer.js";
import { capturingSender, testDevice } from "./dpop-device.js";
import { recordedFetch, type RecordedRequest, type RecordedReply } from "./recorded-idp.js";

const Z = "https://zitadel.example.test";
const ORG = "org_customers";
const T = "tnt_a";

interface Account {
  userId: string;
  username: string;
  state: "USER_STATE_ACTIVE" | "USER_STATE_INACTIVE";
  human?: { phone?: { phone: string }; email?: { email: string } };
}

function laggingZitadel() {
  const live = new Map<string, Account>();
  let indexed: Account[] = [];
  const sessions: string[] = [];
  const sessionAttempts: string[] = [];
  // Accounts the session API's user check can see (R1-D-171).
  const projected = new Set<string>();
  let projectionFrozen = false;
  let projectionSkips = 0;
  let getStatus: number | undefined;
  const body = (r: RecordedRequest) => r.json as Record<string, unknown>;
  const id = (r: RecordedRequest, at: number) => decodeURIComponent(r.path.split("/")[at]!);
  const { fetch } = recordedFetch([
    [
      "POST",
      "/v2/users",
      (r): RecordedReply => {
        const q = (body(r).queries as Array<{ userNameQuery?: { userName: string } }>)[0]!;
        const name = q.userNameQuery!.userName;
        return {
          status: 200,
          body: {
            result: indexed
              .filter((u) => u.username === name)
              .map((u) => ({ userId: u.userId, username: u.username, state: u.state })),
          },
        };
      },
    ],
    [
      "POST",
      "/v2/users/human",
      (r): RecordedReply => {
        const b = body(r) as { userId: string; username: string } & Account["human"];
        // Zitadel's unique constraints are written with the event, so they are never stale.
        if (live.has(b.userId) || [...live.values()].some((u) => u.username === b.username))
          return { status: 409, body: { code: 6, message: "User already exists" } };
        live.set(b.userId, {
          userId: b.userId,
          username: b.username,
          state: "USER_STATE_ACTIVE",
          human: { ...(b.phone ? { phone: b.phone } : {}), ...(b.email ? { email: b.email } : {}) },
        });
        return { status: 201, body: { userId: b.userId } };
      },
    ],
    [
      "PUT",
      /^\/v2\/users\/human\/[^/]+$/,
      (r): RecordedReply => {
        const u = live.get(id(r, 4));
        if (!u) return { status: 404, body: {} };
        u.username = (body(r) as { username: string }).username;
        return { status: 200, body: {} };
      },
    ],
    [
      "POST",
      /^\/v2\/users\/[^/]+\/deactivate$/,
      (r): RecordedReply => {
        const u = live.get(id(r, 3));
        if (!u) return { status: 404, body: {} };
        u.state = "USER_STATE_INACTIVE";
        return { status: 200, body: {} };
      },
    ],
    ["POST", /^\/v2\/users\/[^/]+\/otp_(sms|email)$/, { status: 200, body: {} }],
    ["POST", /^\/management\/v1\/users\/[^/]+\/grants$/, { status: 200, body: {} }],
    [
      "GET",
      /^\/v2\/users\/[^/]+$/,
      (r): RecordedReply => {
        if (getStatus !== undefined) return { status: getStatus, body: {} };
        const u = live.get(id(r, 3));
        if (u && !projectionFrozen) {
          if (projectionSkips > 0) projectionSkips--;
          else projected.add(u.userId);
        }
        return u
          ? { status: 200, body: { user: { ...u, human: u.human ?? {} } } }
          : { status: 404, body: { code: 5, message: "User could not be found" } };
      },
    ],
    [
      "POST",
      "/v2/sessions",
      (r): RecordedReply => {
        const userId = (body(r) as { checks: { user: { userId: string } } }).checks.user.userId;
        sessionAttempts.push(userId);
        if (!projected.has(userId))
          return { status: 404, body: { code: 5, message: "User could not be found" } };
        sessions.push(userId);
        return {
          status: 201,
          body: {
            sessionId: `s${sessions.length}`,
            sessionToken: "st",
            challenges: { otpSms: "123456" },
          },
        };
      },
    ],
  ]);
  return {
    fetch,
    live,
    sessions,
    sessionAttempts,
    /** The projection stops catching up, even on `GET /v2/users/{id}` (a failed trigger). */
    freezeProjection: () => {
      projectionFrozen = true;
    },
    /** The next `n` reads by id do not bring the projection up to date (a slow trigger). */
    lagProjection: (n: number) => {
      projectionSkips = n;
    },
    /** The search catches up with every write so far. */
    index: () => {
      indexed = [...live.values()].map((u) => ({ ...u }));
    },
    failGets: (status: number) => {
      getStatus = status;
    },
  };
}

class Probe extends ZitadelCustomerIdentity {
  resolve(login: string, channel: CustomerOtpChannel = "sms") {
    return this.resolveUser(T, channel, login);
  }
  find(login: string) {
    return this.idpFindUser(T, "sms", login);
  }
  changeLogin(userId: string, from: string, to: string) {
    return this.idpChangeLogin({ tenantId: T, userId, channel: "sms", from, to });
  }
}

function adapter(
  z: ReturnType<typeof laggingZitadel>,
  o: { hasher?: ValueHasher; store?: MemoryCustomerAuthStore } = {},
) {
  const mail = capturingSender();
  const p = new Probe({
    baseUrl: Z,
    orgId: ORG,
    projectId: "proj_1",
    clientId: "client_1",
    clientSecret: "secret_1",
    redirectUri: "http://localhost/ipb-customer-callback",
    loginClient: { userId: "login_client", token: "pat" },
    store: new MemoryCustomerAuthStore(),
    ...o,
    replay: new MemoryReplayStore(),
    revocations: new MemoryRevocationStore(),
    sender: mail.sender,
    customerRoles: ["UDF_BORROWER"],
    fetchImpl: z.fetch,
  });
  return { p, mail };
}

const LOGIN = "+919812345678";
const firstId = (login: string) => zitadelCustomerUserId(ORG, T, login);

describe("R1-D-656 the id of an account does not give its login away", () => {
  it("is made under the tenant's key, found again, and an earlier account keeps its plain one", async () => {
    const z = laggingZitadel();
    const old = await adapter(z).p.resolve(LOGIN);
    expect(old).toBe(firstId(LOGIN));
    const hasher = testHasher();
    const { p } = adapter(z, { hasher });
    // Before the search knows it, and after.
    expect(await p.resolve(LOGIN)).toBe(old);
    expect(await p.find(LOGIN)).toBe(old);
    const made = await p.resolve("+919812345679");
    expect(made).not.toBe(firstId("+919812345679"));
    expect(await p.find("+919812345679")).toBe(made);
    // During a deployment the replicas of the first step find it as well, and so does a later key.
    for (const h of [firstStep(), testHasher("2", "1")])
      expect(await adapter(z, { hasher: h }).p.resolve("+919812345679")).toBe(made);
    z.index();
    expect(await adapter(z).p.resolve("+919812345679")).toBe(made);
    expect(z.live.size).toBe(2);
  });

  it("nothing the store is given for a new account can be guessed from the number", async () => {
    const seen: string[] = [];
    const store = new Proxy(new MemoryCustomerAuthStore(), {
      get: (o, k) => {
        const v = Reflect.get(o, k) as unknown;
        return typeof v !== "function"
          ? v
          : (...a: unknown[]) => {
              seen.push(JSON.stringify(a));
              return (v as (...x: unknown[]) => unknown).apply(o, a);
            };
      },
    });
    const { p } = adapter(laggingZitadel(), { hasher: testHasher(), store });
    const t = p.signInProofTarget;
    await p.startChallenge({
      tenantId: T,
      channel: "sms",
      login: LOGIN,
      dpopProof: testDevice().proof(t.htm, t.htu),
    });
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.filter((x) => x.includes(firstId(LOGIN)))).toEqual([]);
  });
});

describe("R1-D-166 a lagging user search never resolves a login to an account that no longer holds it", () => {
  it("a just-retired login gets a new account, and its code is issued for the new one", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    const retired = await p.resolve(LOGIN);
    expect(retired).toBe(firstId(LOGIN));
    z.index();
    await p.retireLogin({ tenantId: T, userId: retired, channel: "sms", login: LOGIN });
    // Zitadel has the account retired; its search still lists it under the login's username.
    expect(z.live.get(retired)).toMatchObject({ state: "USER_STATE_INACTIVE" });

    const device = testDevice();
    const t = p.signInProofTarget;
    await p.startChallenge({
      tenantId: T,
      channel: "sms",
      login: LOGIN,
      dpopProof: device.proof(t.htm, t.htu),
    });
    expect(z.sessions).toHaveLength(1);
    expect(z.sessions[0]).not.toBe(retired);
    expect(z.live.get(z.sessions[0]!)).toMatchObject({
      username: firstId(LOGIN),
      state: "USER_STATE_ACTIVE",
    });
    expect(await p.find(LOGIN)).toBe(z.sessions[0]);
  });

  it("a login that just moved to another number is not found on the old number", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    const to = "+919887654321";
    const moved = await p.resolve(LOGIN);
    z.index();
    await p.changeLogin(moved, LOGIN, to);
    expect(await p.find(LOGIN)).toBeUndefined();
    const fresh = await p.resolve(LOGIN);
    expect(fresh).not.toBe(moved);
    // The moved account keeps its id and is found under the new login once the search knows it.
    z.index();
    expect(await p.find(to)).toBe(moved);
  });

  it("an account the search has not indexed yet is found by its id, not created twice", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    const a = await p.resolve(LOGIN);
    expect(await p.resolve(LOGIN)).toBe(a);
    expect(z.live.size).toBe(1);
  });

  it("refuses rather than guesses when Zitadel cannot confirm a search hit", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    await p.resolve(LOGIN);
    z.index();
    z.failGets(500);
    // A 5xx is Zitadel unavailable for new sessions; nothing is created on a guess.
    await expect(p.resolve(LOGIN)).rejects.toMatchObject({ code: "IPB-IDN-002" });
    expect(z.live.size).toBe(1);
  });
});

describe("PR-LD-48 the person's own login", () => {
  const read = (p: Probe, sub: string) => p.accountLogin({ tid: T, sub, deviceId: "dev_1" });
  it("is the phone or the email the account was made for, and nothing when it is neither", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    const one = await p.resolve(LOGIN);
    expect(await read(p, one)).toEqual({ channel: "sms", login: LOGIN });
    const two = await p.resolve("a@example.test", "email");
    expect(await read(p, two)).toEqual({ channel: "email", login: "a@example.test" });
    // The number moved by hand in Zitadel, beside the username: it is not said to be the login.
    z.live.get(one)!.human = { phone: { phone: "+919812345699" } };
    expect(await read(p, one)).toBeUndefined();
    expect(await read(p, "gone")).toBeUndefined();
    // Switched off in Zitadel (PR-LD-56).
    expect(await read(p, two)).toBeDefined();
    Object.assign(z.live.get(two)!, { state: "USER_STATE_INACTIVE" });
    expect(await read(p, two)).toBeUndefined();
  });
});

describe("R1-D-171 a new account's first code does not depend on the session API's projection having caught up", () => {
  const start = (p: Probe, login = LOGIN) => {
    const device = testDevice();
    const t = p.signInProofTarget;
    return p.startChallenge({
      tenantId: T,
      channel: "sms",
      login,
      dpopProof: device.proof(t.htm, t.htu),
    });
  };

  it("a login never seen before gets its account and its code at the first try", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    await start(p);
    expect(z.sessions).toEqual([firstId(LOGIN)]);
    // The account was made readable before the session, so the session API never refused it.
    expect(z.sessionAttempts).toEqual([firstId(LOGIN)]);
  });

  it("a session refused as not found is retried once after the account is read again", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    z.lagProjection(1);
    await start(p);
    expect(z.sessionAttempts).toEqual([firstId(LOGIN), firstId(LOGIN)]);
    expect(z.sessions).toEqual([firstId(LOGIN)]);
  });

  it("reports Zitadel unavailable, never guesses, when the account stays unreadable", async () => {
    const z = laggingZitadel();
    const { p } = adapter(z);
    z.freezeProjection();
    await expect(start(p)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    // One try, one read by id, one retry; no second account is made.
    expect(z.sessionAttempts).toEqual([firstId(LOGIN), firstId(LOGIN)]);
    expect(z.sessions).toEqual([]);
    expect(z.live.size).toBe(1);
  });
});

describe("@IPB-02-02 customers' second factors (R1-D-636)", () => {
  it("are refused as unsupported on Zitadel, and no session gets a factor from it", async () => {
    const revocations = new MemoryRevocationStore();
    const p = new ZitadelCustomerIdentity({
      baseUrl: Z,
      orgId: ORG,
      projectId: "prj",
      clientId: "client",
      clientSecret: "secret",
      redirectUri: "https://app.example.test/cb",
      loginClient: { userId: "u", token: "t" } as never,
      store: new MemoryCustomerAuthStore(),
      replay: new MemoryReplayStore(),
      revocations,
      sender: capturingSender().sender,
      customerRoles: ["IPB_CUSTOMER"],
      factors: true,
      mayConfirmFactorReset: async () => true,
    });
    const d = testDevice();
    const t = p.signInProofTarget;
    const refused = { code: "IPB-PORT-001", meta: { reason: "unsupported" } };
    const dpopProof = d.proof(t.htm, t.htu);
    const claims = { tid: T, sub: "u1", deviceId: "dev_x" } as never;
    await expect(p.startPasskeySignIn({ tenantId: T, dpopProof })).rejects.toMatchObject(refused);
    await expect(
      p.startAddFactor({ claims, kind: "app", name: "Asha", dpopProof }),
    ).rejects.toMatchObject(refused);
    await expect(p.requestFactorReset({ claims, dpopProof })).rejects.toMatchObject(refused);
  });
});
