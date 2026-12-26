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
import { MemoryReplayStore } from "@infrabyx/crypto";
import { MemoryRevocationStore } from "../common.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { ZitadelCustomerIdentity, zitadelCustomerUserId } from "../zitadel-customer.js";
import { firstStep, testHasher } from "./hash-mode.js";
import type { ValueHasher } from "@infrabyx/crypto";
import { capturingSender, testDevice } from "./dpop-device.js";
import { recordedFetch, type RecordedRequest, type RecordedReply } from "./recorded-idp.js";

const Z = "https://zitadel.example.test";
const ORG = "org_customers";
const T = "tnt_a";

interface Account {
  userId: string;
  username: string;
  state: "USER_STATE_ACTIVE" | "USER_STATE_INACTIVE";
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
        const b = body(r) as { userId: string; username: string };
        // Zitadel's unique constraints are written with the event, so they are never stale.
        if (live.has(b.userId) || [...live.values()].some((u) => u.username === b.username))
          return { status: 409, body: { code: 6, message: "User already exists" } };
        live.set(b.userId, { userId: b.userId, username: b.username, state: "USER_STATE_ACTIVE" });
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
          ? { status: 200, body: { user: { ...u, human: {} } } }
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

function adapter(z: ReturnType<typeof laggingZitadel>, hasher?: ValueHasher, fetchImpl = z.fetch) {
  return new Probe({
    baseUrl: Z,
    orgId: ORG,
    projectId: "proj_1",
    clientId: "client_1",
    clientSecret: "secret_1",
    redirectUri: "http://localhost/ipb-customer-callback",
    loginClient: { userId: "login_client", token: "pat" },
    store: new MemoryCustomerAuthStore(),
    ...(hasher ? { hasher } : {}),
    replay: new MemoryReplayStore(),
    revocations: new MemoryRevocationStore(),
    sender: capturingSender().sender,
    customerRoles: ["UDF_BORROWER"],
    fetchImpl,
  });
}
void testDevice;
const L = "+919812345678";
const M = "+919812345679";
const plainId = (login: string) => zitadelCustomerUserId(ORG, T, login);
const outcome = (p: Promise<string | undefined>) => p.catch((e: Error) => `error: ${e.message}`);

describe("a second login under a new key", () => {
  for (const [name, mine, other] of [
    [
      "second step, while a first-step replica makes the account",
      () => testHasher(),
      () => firstStep(),
    ],
    [
      "first step, while a second-step replica makes the account",
      () => firstStep(),
      () => testHasher(),
    ],
    ["control: both on the second step", () => testHasher(), () => testHasher()],
  ] as const)
    it(`${name}`, async () => {
      const z = laggingZitadel();
      let made: string | undefined;
      const racing: typeof z.fetch = async (u, i) => {
        if (String(u).endsWith("/v2/users/human") && made === undefined) {
          made = "";
          made = await adapter(z, other()).resolve(L);
        }
        return z.fetch(u, i);
      };
      const got = await outcome(adapter(z, mine(), racing).resolve(L));
      expect(z.live.size).toBe(1);
      expect(got).toBe(made);
    });

  it("an account whose login moved on is never taken for the login's holder, whatever its seed", async () => {
    for (const first of [undefined, testHasher(), testHasher("2", "1")]) {
      const z = laggingZitadel();
      const a = await adapter(z, first).resolve(L);
      const p = adapter(z, testHasher("2", "1"));
      z.index();
      await p.changeLogin(a, L, M); // the search still says L
      expect(await p.find(L)).toBeUndefined();
      const b = await p.resolve(L);
      expect(b).not.toBe(a);
      expect(await p.find(L)).toBe(b);
      z.index();
      expect(await p.find(M)).toBe(a);
      expect(await adapter(z, firstStep("1")).resolve(L)).toBe(b);
      // And back again, the search lagging.
      await p.changeLogin(b, L, "+919812345670");
      await p.changeLogin(a, M, L);
      expect(await p.find(L)).toBe(a);
      expect(await p.resolve(L)).toBe(a);
      expect(z.live.size).toBe(2);
    }
  });
  it("without a key, or on the first step, the id of a new account is still guessable", async () => {
    expect(await adapter(laggingZitadel(), firstStep()).resolve(L)).toBe(plainId(L));
  });
});
