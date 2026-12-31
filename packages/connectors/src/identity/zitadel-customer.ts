// IDENTITY customer sign-in on Zitadel v4, the tested alternative (OWNER-QUESTIONS #84 (b),
// R1-D-19): one customer organisation per product, separate from the staff organisation. Zitadel's
// session API issues the code with `returnCode`, so the code comes back to the platform, which
// delivers it through NOTIFY; Zitadel checks it. The platform then finalises an OIDC authorisation
// request with the session (as a login client) and exchanges the code with PKCE. Zitadel does not
// bind tokens to a DPoP key, so the binding is the platform's (`customer.dpopBinding: emulated`):
// a request is accepted only with a proof by an active device key of the token's user, and a
// refresh only with the device's own key and current refresh token. A login client is a machine
// user with IAM_LOGIN_CLIENT on the instance and ORG_USER_MANAGER on the customer organisation.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type {
  AdapterDescriptor,
  CustomerOtpChannel,
  DpopTarget,
  PortHealth,
} from "@infrabyx/contracts";
import { randomBytes, sha256, sha256Hex, toBase64Url } from "@infrabyx/crypto";
import type { createEgress, EgressResponse } from "../core/http.js";
import type { AccountErasureIdp } from "./account-erasure.js";
import { TokenVerifier } from "./common.js";
import { callName, zitadelErrorId } from "./error-text.js";
import {
  CustomerIdentityBase,
  customerIdentitySettings,
  type ChallengeRecord,
  type CustomerIdentityBaseOptions,
  type CustomerIdentitySettings,
  type IdpTokens,
} from "./customer.js";
import { basicAuth, zitadelClaims, zitadelEgress } from "./zitadel.js";

type Egress = ReturnType<typeof createEgress>;

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

/** User id of a customer account: one per organisation, tenant and login. */
export const zitadelCustomerUserId = (orgId: string, tenantId: string, login: string): string =>
  `cus${sha256Hex(`${orgId}:${tenantId}:${login}`).slice(0, 40)}`;

export interface ZitadelCustomerIdentityOptions extends CustomerIdentityBaseOptions {
  /** Issuer and API base, e.g. https://id.example.in. */
  baseUrl: string;
  /** The product's customer organisation and its project. */
  orgId: string;
  projectId: string;
  /** The customer API application (code flow with PKCE, refresh tokens). */
  clientId: string;
  clientSecret: string;
  /** Registered redirect URI of that application; never followed. */
  redirectUri: string;
  /** The login client machine user and its token. */
  loginClient: { userId: string; token: string };
  jwksCacheSeconds?: number;
  allowLoopbackHttp?: boolean;
  /** Tests only: recorded HTTP fixtures, or a proxy in front of a real instance. */
  fetchImpl?: typeof fetch;
}

/**
 * States of a Zitadel v2 user (`zitadel.user.v2.UserState`, proto/zitadel/user/v2/user.proto at
 * v4.19.5) in which the account no longer holds its login: deactivated (how a login is retired)
 * or deleted. A locked or initial account still holds it; Zitadel refuses its sessions itself.
 */
const RELEASED_STATES = new Set(["USER_STATE_INACTIVE", "USER_STATE_DELETED"]);

export class ZitadelCustomerIdentity extends CustomerIdentityBase {
  readonly descriptor: AdapterDescriptor = {
    port: "IDENTITY",
    adapter: "zitadel-customer",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
    capabilities: { "customer.dpopBinding": "emulated" },
  };
  readonly issuer: string;
  readonly signInProofTarget: DpopTarget;
  protected readonly nativeBinding = false;
  protected readonly verifier: TokenVerifier;
  private readonly egress: Egress;

  constructor(private readonly o: ZitadelCustomerIdentityOptions) {
    super(o);
    this.issuer = o.baseUrl.replace(/\/$/, "");
    this.signInProofTarget = { htm: "POST", htu: `${this.issuer}/oauth/v2/token` };
    this.egress = zitadelEgress(this.issuer, o.allowLoopbackHttp, o.fetchImpl);
    this.verifier = new TokenVerifier({
      issuer: this.issuer,
      audience: o.projectId,
      jwksUrl: `${this.issuer}/oauth/v2/keys`,
      egress: this.egress,
      algorithms: ["ES256"],
      mapClaims: zitadelClaims,
      ...(o.jwksCacheSeconds !== undefined ? { jwksCacheSeconds: o.jwksCacheSeconds } : {}),
      revocations: o.revocations,
      ...(o.now ? { now: o.now } : {}),
    });
  }

  private fail(status: number, what: string): never {
    throw new PortError(
      status === 401 || status === 403 ? "IPB-PORT-001" : "IPB-PORT-002",
      "IDENTITY",
      {
        adapter: "zitadel-customer",
        detail: `${what} answered ${status}`,
        meta: { status },
      },
    );
  }

  private async call(
    method: string,
    path: string,
    body?: unknown,
    extra: RequestInit = {},
  ): Promise<EgressResponse> {
    return this.egress(`${this.issuer}${path}`, {
      method,
      ...extra,
      headers: {
        authorization: `Bearer ${this.o.loginClient.token}`,
        "content-type": "application/json",
        "x-zitadel-orgid": this.o.orgId,
        ...(extra.headers as Record<string, string> | undefined),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }).catch((e: unknown) => {
      if ((e as PortError).code === "IPB-PORT-002")
        throw new PortError("IPB-IDN-002", "IDENTITY", {
          adapter: "zitadel-customer",
          detail: "identity provider unavailable for new sessions",
          cause: e,
        });
      throw e;
    });
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.call(method, path, body);
    if (r.status >= 300)
      throw new PortError(
        r.status === 401 || r.status === 403 ? "IPB-PORT-001" : "IPB-PORT-002",
        "IDENTITY",
        {
          adapter: "zitadel-customer",
          detail: `${callName(method, path, 3)} answered ${r.status}${zitadelErrorId(r)}`,
          meta: { status: r.status },
        },
      );
    return (r.body.byteLength ? r.json<T>() : {}) as T;
  }

  /**
   * Whether account `userId` holds `username` now, read with `GET /v2/users/{id}` (R1-D-166).
   * Zitadel's user search (`POST /v2/users`, `SearchUsers`) reads the user projection as it is, so
   * just after a login change or retirement it can still return the account under its old
   * username. `GetUserByID` first triggers the user and login-name projections and waits for them
   * (`triggerUserProjections`, `handler.WithAwaitRunning()`), so it reads the account's own latest
   * events. Source: zitadel/zitadel v4.19.5, internal/api/grpc/user/v2/user_query.go
   * (`GetUserByIDWithPermission(ctx, true, ...)` against `SearchUsers(ctx, ...)`) and
   * internal/query/user.go and query.go, read 17 Nov 2026. [VERIFY] Zitadel logs a failed trigger
   * at debug level and reads anyway, so the guarantee is Zitadel's read-your-writes, not a
   * transaction; no Zitadel document states it as a contract.
   */
  private async holds(
    userId: string,
    username: string,
  ): Promise<"holds" | "released" | "other" | "absent"> {
    const r = await this.call("GET", `/v2/users/${encodeURIComponent(userId)}`);
    if (r.status === 404) return "absent";
    if (r.status !== 200) this.fail(r.status, "GET /v2/users/{id}");
    const u = r.json<{ user?: { userId?: string; username?: string; state?: string } }>().user;
    if (!u || u.userId !== userId || u.username !== username) return "other";
    return RELEASED_STATES.has(u.state ?? "") ? "released" : "holds";
  }

  /**
   * The login the account's username was made from: its verified phone or email, when the username
   * says so. `null` (cannot say) for any other account.
   */
  protected override async idpAccountLogin(
    tenantId: string,
    userId: string,
  ): Promise<string | null | undefined> {
    const r = await this.call("GET", `/v2/users/${encodeURIComponent(userId)}`);
    if (r.status === 404) return undefined;
    if (r.status !== 200) this.fail(r.status, "GET /v2/users/{id}");
    const u = r.json<{
      user?: {
        username?: string;
        state?: string;
        human?: { phone?: { phone?: string }; email?: { email?: string } };
      };
    }>().user;
    if (u?.state === "USER_STATE_INACTIVE") return undefined;
    return (
      [u?.human?.phone?.phone, u?.human?.email?.email].find(
        (l) => l && zitadelCustomerUserId(this.o.orgId, tenantId, l) === u?.username,
      ) ?? null
    );
  }

  /**
   * The active account whose username is `username` in the customer organisation (PR-UDF-034).
   * A search hit is used only once `holds` confirms it (R1-D-166): a stale hit, such as an account
   * whose login was just retired or moved on, is never returned.
   */
  private async userByName(username: string): Promise<string | undefined> {
    const r = await this.api<{ result?: Array<{ userId: string; username?: string }> }>(
      "POST",
      "/v2/users",
      {
        queries: [
          { userNameQuery: { userName: username, method: "TEXT_QUERY_METHOD_EQUALS" } },
          { organizationIdQuery: { organizationId: this.o.orgId } },
        ],
      },
    );
    for (const u of r.result ?? []) {
      if (u.username !== undefined && u.username !== username) continue;
      if ((await this.holds(u.userId, username)) === "holds") return u.userId;
    }
    return undefined;
  }

  /** The `n`th id an account for a login may have, from one of its `loginSeeds`: `seed`, `seed#1` and so on. */
  private candidateId(tenantId: string, seed: string, n: number): string {
    return zitadelCustomerUserId(this.o.orgId, tenantId, n === 0 ? seed : `${seed}#${n}`);
  }

  /**
   * The ids an account for this login may have, in order, without those of accounts that were erased
   * (PR-LD-17): such an id is never given again. Five are left, however many were erased.
   */
  private async candidateIds(tenantId: string, seed: string): Promise<string[]> {
    for (let most = 5; ; most *= 2) {
      const ids = Array.from({ length: most }, (_, n) => this.candidateId(tenantId, seed, n));
      const erased = await this.erasedIds(tenantId, ids);
      const free = ids.filter((id) => !erased.has(id));
      if (free.length >= 5) return free.slice(0, 5);
    }
  }

  /**
   * An account made for this login and not yet in the search is found by its own id (R1-D-166).
   * Ids are taken in order and those of erased accounts are left out, so the walk stops at the
   * first id nobody has (an account deleted by hand can make it miss; Zitadel's unique usernames
   * still refuse a second holder).
   */
  private async holderAmong(
    tenantId: string,
    username: string,
    seeds: readonly string[],
  ): Promise<string | undefined> {
    for (const seed of seeds)
      for (const userId of await this.candidateIds(tenantId, seed)) {
        const held = await this.holds(userId, username);
        if (held === "holds") return userId;
        if (held === "absent") break;
      }
    return undefined;
  }

  protected async resolveUser(
    tenantId: string,
    channel: CustomerOtpChannel,
    login: string,
  ): Promise<string> {
    // The username follows the login; the user id is fixed at creation (PR-UDF-034), so an
    // account whose login changed keeps its id, and a recycled login gets a new account.
    const username = zitadelCustomerUserId(this.o.orgId, tenantId, login);
    const found = await this.userByName(username);
    if (found) return found;
    const [seed, ...others] = this.loginSeeds(tenantId, login);
    const earlier = await this.holderAmong(tenantId, username, others);
    if (earlier) return earlier;
    for (const userId of await this.candidateIds(tenantId, seed!)) {
      // The account made under this id may hold the login although the search has not indexed
      // it yet (R1-D-166); an id held by an account whose login moved on, or was retired, is
      // skipped before trying to create it.
      const held = await this.holds(userId, username);
      if (held === "holds") return userId;
      if (held !== "absent") continue;
      const email = channel === "email" ? login : `${userId}@customer.invalid`;
      const created = await this.call("POST", "/v2/users/human", {
        userId,
        username,
        organization: { orgId: this.o.orgId },
        profile: { givenName: "Customer", familyName: "Customer" },
        email: { email, isVerified: true },
        ...(channel === "email" ? {} : { phone: { phone: login, isVerified: true } }),
        metadata: [
          { key: "tenant_id", value: b64(tenantId) },
          { key: "principal_type", value: b64("user") },
        ],
      });
      if (created.status >= 300) {
        // A concurrent request created the account first (under this id, or under another one
        // the search finds); otherwise report Zitadel's reason.
        if ((await this.holds(userId, username)) === "holds") return userId;
        const now = await this.userByName(username);
        if (now) return now;
        if (created.status === 409) {
          // Another replica made it under an id from another seed, and the search lags behind.
          const made = await this.holderAmong(tenantId, username, others);
          if (made) return made;
          continue;
        }
        throw new PortError("IPB-PORT-002", "IDENTITY", {
          adapter: "zitadel-customer",
          detail: `POST /v2/users/human answered ${created.status}${zitadelErrorId(created)}`,
          meta: { status: created.status },
        });
      }
      await this.api(
        "POST",
        `/v2/users/${userId}/${channel === "email" ? "otp_email" : "otp_sms"}`,
        {},
      );
      if (this.base.customerRoles?.length)
        await this.api("POST", `/management/v1/users/${userId}/grants`, {
          projectId: this.o.projectId,
          roleKeys: [...this.base.customerRoles],
        });
      // Read the new account by id before its first session (R1-D-171), which brings Zitadel's
      // user projection up to date for the session API's user check.
      await this.holds(userId, username);
      return userId;
    }
    this.fail(409, "no free account id for this login");
  }

  protected async idpFindUser(
    tenantId: string,
    _channel: CustomerOtpChannel,
    login: string,
  ): Promise<string | undefined> {
    const username = zitadelCustomerUserId(this.o.orgId, tenantId, login);
    const found = await this.userByName(username);
    if (found) return found;
    return this.holderAmong(tenantId, username, this.loginSeeds(tenantId, login));
  }

  /** PR-UDF-034: username, and the verified phone or email, follow the new login. */
  protected async idpChangeLogin(a: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    from: string;
    to: string;
  }): Promise<void> {
    await this.api("PUT", `/v2/users/human/${a.userId}`, {
      username: zitadelCustomerUserId(this.o.orgId, a.tenantId, a.to),
      ...(a.channel === "email"
        ? { email: { email: a.to, isVerified: true } }
        : { phone: { phone: a.to, isVerified: true } }),
    });
  }

  /**
   * PR-LD-17: `GET` and `DELETE /v2/users/{id}`, `POST /v2/users/{id}/deactivate`. The tenant is in
   * the account's metadata, written when it was made.
   */
  protected override erasureIdp(): AccountErasureIdp {
    const at = (userId: string) => `/v2/users/${encodeURIComponent(userId)}`;
    const read = async (tenantId: string, userId: string) => {
      const r = await this.call("GET", at(userId));
      if (r.status === 404) {
        // Also a gateway or a wrong address answers 404. Only a search that works, and does not
        // find the account, says that it is gone.
        const s = await this.api<{ result?: Array<{ userId?: string }>; details?: object }>(
          "POST",
          "/v2/users",
          { queries: [{ inUserIdsQuery: { userIds: [userId] } }] },
        );
        if (typeof s.details !== "object" || (s.result ?? []).length)
          this.fail(404, "GET /v2/users/{id} against the search");
        return undefined;
      }
      if (r.status !== 200) this.fail(r.status, "GET /v2/users/{id}");
      const u = r.json<{
        user?: {
          userId?: string;
          state?: string;
          details?: { creationDate?: string; resourceOwner?: string };
        };
      }>().user;
      if (u?.userId !== userId || u.details?.resourceOwner !== this.o.orgId)
        this.fail(200, "GET /v2/users/{id} of another organisation");
      const m = await this.call(
        "GET",
        `/management/v1/users/${encodeURIComponent(userId)}/metadata/tenant_id`,
      );
      if (m.status !== 200) this.fail(m.status, "GET metadata/tenant_id");
      if (m.json<{ metadata?: { value?: string } }>().metadata?.value !== b64(tenantId))
        this.fail(200, "GET /v2/users/{id} of another tenant");
      return u;
    };
    return {
      account: async (tenantId, userId) => {
        const u = await read(tenantId, userId);
        if (!u) return undefined;
        const createdAt = new Date(u.details?.creationDate ?? "");
        if (Number.isNaN(createdAt.getTime())) this.fail(200, "age of the customer account");
        return { enabled: !RELEASED_STATES.has(u.state ?? ""), createdAt };
      },
      disable: async (tenantId, userId) => {
        const u = await read(tenantId, userId);
        if (u && !RELEASED_STATES.has(u.state ?? ""))
          await this.api("POST", `${at(userId)}/deactivate`, {});
      },
      remove: async (tenantId, userId) => {
        if (!(await read(tenantId, userId))) return;
        // 404: an earlier try took effect and its answer was lost. The caller reads the account again.
        const r = await this.call("DELETE", at(userId));
        if (r.status >= 300 && r.status !== 404) this.fail(r.status, "DELETE /v2/users/{id}");
      },
      endSession: (userId, session) => this.idpEndSession(userId, session),
      untouched: (tenantId, userId) => this.idpUntouched(tenantId, userId),
      keeps:
        "ZITADEL deletes an account by adding an event: its event store keeps the phone number or address and the login name. Whoever runs ZITADEL's database has to remove them",
    };
  }

  /** ZITADEL's accounts are not noted as unused, and nothing here tells whether one is. */
  override unusedAccountErasure(): never {
    throw new TypeError("zitadel-customer has no list of accounts nobody ever signed in to");
  }

  /** PR-UDF-034: the account is deactivated under a username no login maps to; its id stays. */
  protected async idpRetireLogin(a: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    login: string;
  }): Promise<void> {
    await this.api("PUT", `/v2/users/human/${a.userId}`, {
      username: `ret${sha256Hex(`retired:${a.userId}`).slice(0, 40)}`,
    });
    await this.api("POST", `/v2/users/${a.userId}/deactivate`, {});
  }

  protected async idpSend(a: {
    tenantId: string;
    userId: string;
    login: string;
    channel: CustomerOtpChannel;
  }): Promise<{ ref: Record<string, string>; code: string }> {
    const challenge =
      a.channel === "email" ? { otpEmail: { returnCode: {} } } : { otpSms: { returnCode: true } };
    const session = () =>
      this.call("POST", "/v2/sessions", {
        checks: { user: { userId: a.userId } },
        challenges: challenge,
      });
    let r = await session();
    // R1-D-171: the session API checks the user against Zitadel's user projection as it is
    // (`GetUserByID(ctx, false, ...)` in internal/api/grpc/session/v2/session.go, zitadel v4.19.5
    // at a618740b, read 17 Nov 2026), so an account created or changed a moment ago, here or on
    // another instance, can be "not found". `GET /v2/users/{id}` brings the projection up to date
    // first (R1-D-167); after it the session is tried once more, and a second 404 stays an error.
    if (r.status === 404) {
      const read = await this.call("GET", `/v2/users/${encodeURIComponent(a.userId)}`);
      if (read.status === 200) r = await session();
    }
    if (r.status === 400 || r.status === 412)
      throw new IpbError("IPB-SEC-019", {
        detail: "the identity provider refused a code for this account now",
        meta: { reason: "idp_refused", retryAfterSeconds: 60 },
      });
    if (r.status >= 300) this.fail(r.status, "POST /v2/sessions");
    const s = r.json<{
      sessionId: string;
      sessionToken: string;
      challenges?: { otpSms?: string; otpEmail?: string };
    }>();
    const code = a.channel === "email" ? s.challenges?.otpEmail : s.challenges?.otpSms;
    if (!code) this.fail(r.status, "a session without the code it was asked to return");
    return { ref: { sessionId: s.sessionId, sessionToken: s.sessionToken }, code: code! };
  }

  private async tokenRequest(form: Record<string, string>): Promise<EgressResponse> {
    return this.egress(`${this.issuer}/oauth/v2/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: basicAuth(this.o.clientId, this.o.clientSecret),
      },
      body: new URLSearchParams(form).toString(),
    });
  }

  private tokens(r: EgressResponse, session?: string): IdpTokens {
    const t = r.json<{ access_token: string; refresh_token?: string; expires_in: number }>();
    if (!t.refresh_token) this.fail(r.status, "token without a refresh token");
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token!,
      expiresIn: t.expires_in,
      ...(session ? { session } : {}),
    };
  }

  protected async idpVerify(c: ChallengeRecord, code: string): Promise<IdpTokens | null> {
    const check = c.channel === "email" ? { otpEmail: { code } } : { otpSms: { code } };
    const checked = await this.call("PATCH", `/v2/sessions/${c.idpRef.sessionId}`, {
      sessionToken: c.idpRef.sessionToken,
      checks: check,
    });
    if (checked.status === 400 || checked.status === 404 || checked.status === 412) return null;
    if (checked.status >= 300) this.fail(checked.status, "PATCH /v2/sessions");
    const sessionToken = checked.json<{ sessionToken: string }>().sessionToken;

    // An authorisation request finalised with the session, as the login UI would.
    const verifier = toBase64Url(randomBytes(32));
    const q = new URLSearchParams({
      client_id: this.o.clientId,
      redirect_uri: this.o.redirectUri,
      response_type: "code",
      scope: `openid offline_access urn:zitadel:iam:user:metadata urn:zitadel:iam:org:projects:roles urn:zitadel:iam:org:project:id:${this.o.projectId}:aud`,
      code_challenge: toBase64Url(sha256(new TextEncoder().encode(verifier))),
      code_challenge_method: "S256",
    });
    const az = await this.call("GET", `/oauth/v2/authorize?${q}`, undefined, {
      redirect: "manual",
      headers: { "x-zitadel-login-client": this.o.loginClient.userId },
    });
    const location = az.headers.get("location");
    const authRequest = location
      ? new URL(location, this.issuer).searchParams.get("authRequest")
      : null;
    if (az.status !== 302 || !authRequest)
      this.fail(az.status, "authorize without an auth request");
    const fin = await this.api<{ callbackUrl: string }>(
      "POST",
      `/v2/oidc/auth_requests/${encodeURIComponent(authRequest!)}`,
      {
        session: { sessionId: c.idpRef.sessionId, sessionToken },
      },
    );
    const callback = new URL(fin.callbackUrl);
    const target = new URL(this.o.redirectUri);
    if (callback.origin !== target.origin || callback.pathname !== target.pathname)
      this.fail(502, "a callback to another redirect URI");
    const authCode = callback.searchParams.get("code");
    if (!authCode) this.fail(502, "a callback without a code");
    const r = await this.tokenRequest({
      grant_type: "authorization_code",
      code: authCode!,
      redirect_uri: this.o.redirectUri,
      code_verifier: verifier,
    });
    if (r.status !== 200) this.fail(r.status, "code exchange");
    return this.tokens(r, c.idpRef.sessionId);
  }

  protected async idpRefresh(refreshToken: string): Promise<IdpTokens | null> {
    const r = await this.tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
    if (r.status >= 500) this.fail(r.status, "refresh");
    if (r.status !== 200) return null;
    return this.tokens(r);
  }

  protected async idpEndSession(_userId: string, session: string): Promise<void> {
    await this.call("DELETE", `/v2/sessions/${encodeURIComponent(session)}`, {});
  }

  async health(): Promise<PortHealth> {
    const t0 = Date.now();
    let status: PortHealth["status"];
    try {
      const r = await this.egress(`${this.issuer}/.well-known/openid-configuration`);
      status = r.status === 200 ? "up" : "down";
    } catch {
      status = "down";
    }
    return { status, latency_ms: Date.now() - t0, checked_at: new Date().toISOString() };
  }

  /**
   * Create the product's customer organisation with its project, roles, API application and login
   * client, with an admin PAT (deploy jobs and tests only). `instanceSettings` also applies the
   * customer token lifetimes and six-digit codes of `codeTtlSeconds` to the whole instance: give
   * customers an instance of their own, or accept the staff instance's values. Secrets are
   * returned for the SECRETS port, never logged.
   */
  static async applyCustomerOrg(o: {
    baseUrl: string;
    pat: string;
    orgName: string;
    redirectUri: string;
    customerRoles?: readonly string[];
    settings?: Partial<CustomerIdentitySettings>;
    instanceSettings?: boolean;
    allowLoopbackHttp?: boolean;
  }): Promise<{
    orgId: string;
    projectId: string;
    clientId: string;
    clientSecret: string;
    loginClient: { userId: string; token: string };
  }> {
    const base = o.baseUrl.replace(/\/$/, "");
    const egress = zitadelEgress(base, o.allowLoopbackHttp);
    const s = customerIdentitySettings(o.settings);
    const call = async <T>(
      method: string,
      path: string,
      body?: unknown,
      org?: string,
    ): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        let r: EgressResponse;
        try {
          r = await egress(`${base}${path}`, {
            method,
            headers: {
              authorization: `Bearer ${o.pat}`,
              "content-type": "application/json",
              ...(org ? { "x-zitadel-orgid": org } : {}),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
        } catch (e) {
          // A fresh instance answers 503 for a short while after it reports ready.
          if ((e as PortError).meta?.vendorStatus === 503 && attempt < 20) {
            await new Promise((res) => setTimeout(res, 1500));
            continue;
          }
          throw e;
        }
        // Re-applying a setting that already holds the value is "No changes" (400); that is done.
        if (method === "PUT" && r.status === 400 && /COMMAND-0pk2nu|No changes/.test(r.text()))
          return {} as T;
        if (r.status >= 300)
          throw new PortError("IPB-PORT-002", "IDENTITY", {
            adapter: "zitadel-customer",
            detail: `${callName(method, path, 6)} answered ${r.status}${zitadelErrorId(r)}`,
          });
        return (r.body.byteLength ? r.json<T>() : {}) as T;
      }
    };
    if (o.instanceSettings) {
      await call("PUT", "/admin/v1/settings/oidc", {
        accessTokenLifetime: "300s",
        idTokenLifetime: "300s",
        refreshTokenIdleExpiration: `${s.sessionIdleSeconds}s`,
        refreshTokenExpiration: `${s.sessionMaxSeconds}s`,
      });
      for (const type of ["SECRET_GENERATOR_TYPE_OTP_SMS", "SECRET_GENERATOR_TYPE_OTP_EMAIL"])
        await call("PUT", `/admin/v1/secretgenerators/${type}`, {
          length: 6,
          expiry: `${s.codeTtlSeconds}s`,
          includeDigits: true,
          includeLowerLetters: false,
          includeUpperLetters: false,
          includeSymbols: false,
        });
    }
    const org = (
      await call<{ organizationId: string }>("POST", "/v2/organizations", { name: o.orgName })
    ).organizationId;
    const project = (
      await call<{ id: string }>(
        "POST",
        "/management/v1/projects",
        { name: "ipb-customers", projectRoleAssertion: true, projectRoleCheck: false },
        org,
      )
    ).id;
    if (o.customerRoles?.length)
      await call(
        "POST",
        `/management/v1/projects/${project}/roles/_bulk`,
        { roles: o.customerRoles.map((key) => ({ key, displayName: key })) },
        org,
      );
    const app = await call<{ clientId: string; clientSecret: string }>(
      "POST",
      `/management/v1/projects/${project}/apps/oidc`,
      {
        name: "ipb-customer-api",
        redirectUris: [o.redirectUri],
        responseTypes: ["OIDC_RESPONSE_TYPE_CODE"],
        grantTypes: ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
        appType: "OIDC_APP_TYPE_WEB",
        authMethodType: "OIDC_AUTH_METHOD_TYPE_BASIC",
        accessTokenType: "OIDC_TOKEN_TYPE_JWT",
        accessTokenRoleAssertion: true,
        devMode: o.allowLoopbackHttp === true,
      },
      org,
    );
    const login = (
      await call<{ userId: string }>(
        "POST",
        "/management/v1/users/machine",
        {
          userName: "ipb-customer-login",
          name: "IPB customer login client",
          description: "Customer sign-in: sessions and auth requests (R1-D-19)",
          accessTokenType: "ACCESS_TOKEN_TYPE_BEARER",
        },
        org,
      )
    ).userId;
    await call("POST", "/admin/v1/members", { userId: login, roles: ["IAM_LOGIN_CLIENT"] });
    await call(
      "POST",
      "/management/v1/orgs/me/members",
      { userId: login, roles: ["ORG_USER_MANAGER"] },
      org,
    );
    const expiry = new Date(Date.now() + 365 * 86_400_000).toISOString();
    const pat = await call<{ token: string }>(
      "POST",
      `/management/v1/users/${login}/pats`,
      { expirationDate: expiry },
      org,
    );
    return {
      orgId: org,
      projectId: project,
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      loginClient: { userId: login, token: pat.token },
    };
  }
}
