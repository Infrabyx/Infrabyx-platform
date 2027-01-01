// IDENTITY alternative `zitadel` (PL2 plan §6.5): self-hosted Zitadel v4 on PostgreSQL, over its
// OIDC endpoints and v1/v2 APIs through the egress client. One organisation per product; a
// user's tenant, principal type, product scope and SCIM external id live in admin-set user
// metadata and reach the token through the `urn:zitadel:iam:user:metadata` scope; roles are
// project roles (`urn:zitadel:iam:org:project:roles`). Signing uses an ES256 web key (C-12).
// Zitadel cannot require MFA per role, so every organisation forces MFA at login (stricter than
// IPB-02-02, PL2-D-56; so every role of any product floor, PR-FBX-49), with TOTP and U2F as its
// only second factors (never SMS or email OTP), and the API guard still refuses privileged roles
// without it (IPB-SEC-001). RFC 8693 tokens with `act`
// are unsupported here as on Keycloak (PL2-D-55). Zitadel rotates every refresh token but reports a
// spent one only as invalid, so `refreshSession` detects reuse itself from a ledger of SHA-256
// hashes (`RefreshTokenLedger`; capability `refreshSession.reuseDetection: emulated`, R1-D-77).
// Tenant SSO brokers are organisation IdPs with linking only, routed by organisation metadata
// (`ipb.idp.<alias>`; R1-D-78).
import { z } from "zod";
import { PortError } from "@infrabyx/contracts/errors";
import {
  IdpAlias,
  RoleSchema,
  PLATFORM_KMS_TENANT,
  VerifiedDomain,
  type AdapterDescriptor,
  type IdentityPort,
  type IdentityProviderInfo,
  type IdentityProviderSpec,
  type FoundIdentityUser,
  type IdentityUser,
  type PortHealth,
  type ProductRoleCatalogue,
  type ProvisionUserSpec,
  type RefreshedTokens,
  type ScimOp,
  type VerifiedClaims,
} from "@infrabyx/contracts";
import { sha256Hex } from "@infrabyx/crypto";
import { createEgress, type EgressResponse } from "../core/http.js";
import {
  brokerInfo,
  claimBroker,
  discoverBroker,
  MemoryRefreshTokenLedger,
  oauthError,
  assertBrokerAddresses,
  parseBrokerSpec,
  refreshRefused,
  resolveBrokerSecret,
  TokenVerifier,
  type BrokerRecord,
  type BrokerSecretResolver,
  type HostLookup,
  type RefreshFamily,
  type RefreshTokenLedger,
  type RevocationStore,
  type StaffClaimOptions,
  namesOf,
} from "./common.js";
import { callName, zitadelErrorId } from "./error-text.js";

type Egress = ReturnType<typeof createEgress>;

/** Settings the adapter applies and reads back (contract test: equal to the IPB values). */
export const ZITADEL_IPB_SETTINGS = {
  tenant: {
    accessTokenLifetime: "300s",
    idTokenLifetime: "300s",
    refreshTokenIdleExpiration: "1800s",
    refreshTokenExpiration: "43200s",
    maxPasswordAttempts: "5",
    passwordMinLength: "12",
    allowRegister: false,
    forceMfa: true,
    passwordlessType: "PASSWORDLESS_TYPE_ALLOWED",
    secondFactors: ["SECOND_FACTOR_TYPE_OTP", "SECOND_FACTOR_TYPE_U2F"],
  },
  staff: {
    accessTokenLifetime: "300s",
    idTokenLifetime: "300s",
    refreshTokenIdleExpiration: "900s",
    refreshTokenExpiration: "28800s",
    maxPasswordAttempts: "5",
    passwordMinLength: "12",
    allowRegister: false,
    forceMfa: true,
    passwordlessType: "PASSWORDLESS_TYPE_ALLOWED",
    secondFactors: ["SECOND_FACTOR_TYPE_OTP", "SECOND_FACTOR_TYPE_U2F"],
  },
} as const;

const META = "urn:zitadel:iam:user:metadata";
const ROLES = "urn:zitadel:iam:org:project:roles";
/**
 * `amr` as Zitadel reports it, kept (PR-FBX-49). Zitadel v4 (`internal/api/oidc/amr.go`, tag
 * v4.19.5, read 18 Nov 2026) sends `pwd`, `user` for a passkey or U2F (both WebAuthn), `otp` for
 * TOTP, SMS OTP, email OTP or a recovery code, and `mfa` when two factors were checked. The
 * organisations this adapter sets up allow only TOTP and U2F as second factors
 * (`ZITADEL_IPB_SETTINGS.*.secondFactors`, read back by `readSettings`), so here `otp` is never SMS;
 * `user` gains `webauthn`, which names the factor for an SMS-excluded role.
 */
function zitadelAmr(raw: unknown): string[] {
  const amr = (Array.isArray(raw) ? raw : []).filter((a): a is string => typeof a === "string");
  return [...new Set([...amr, ...(amr.includes("user") ? ["webauthn"] : [])])];
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const unb64 = (s: unknown) =>
  typeof s === "string" ? Buffer.from(s, "base64").toString("utf8") : undefined;

/** Zitadel URN claims → the claim names `toVerifiedClaims` reads. */
export function zitadelClaims(raw: Record<string, unknown>): Record<string, unknown> {
  const meta = (raw[META] ?? {}) as Record<string, unknown>;
  const roleClaims = Object.entries(raw)
    .filter(([k]) => k === ROLES || /^urn:zitadel:iam:org:project:[^:]+:roles$/.test(k))
    .flatMap(([, v]) => (v && typeof v === "object" ? Object.keys(v) : []));
  const scope = unb64(meta.product_scope);
  const uid = unb64(meta.user_id);
  return {
    ...raw,
    ...(uid ? { uid } : {}),
    tid: unb64(meta.tenant_id),
    ptyp: unb64(meta.principal_type) ?? "user",
    ...(scope ? { product_scope: scope.split(",").filter(Boolean) } : {}),
    roles: [...new Set(roleClaims)],
    amr: zitadelAmr(raw.amr),
  };
}

/** Deterministic user id for a SCIM external id, so updates need no search (PL2-D-56). */
/**
 * The project roles `applyInstance` creates: `roles`, then the catalogue's roles not already
 * listed, each catalogue role with its label as display name (R1-D-468).
 */
export function zitadelProjectRoles(
  roles: readonly string[],
  catalogue?: ProductRoleCatalogue,
): { key: string; displayName: string }[] {
  const out = new Map<string, string>();
  for (const key of roles) out.set(key, key);
  for (const key of catalogue?.names ?? []) out.set(key, catalogue!.roles[key]!.label);
  return [...out].map(([key, displayName]) => ({ key, displayName }));
}

export const scimUserId = (orgId: string, externalId: string): string =>
  `ext${sha256Hex(`${orgId}:${externalId}`).slice(0, 40)}`;

export interface ZitadelIdentityOptions extends StaffClaimOptions {
  /** Issuer and API base, e.g. https://id.example.in (AUTH_ISSUER_URL). */
  baseUrl: string;
  /** Organisation of this product's users; project holding the platform roles. */
  orgId: string;
  projectId: string;
  /** API web application (AUTH_CLIENT_ID / AUTH_CLIENT_SECRET). */
  clientId: string;
  clientSecret: string;
  /** Platform service principal (machine user) for issueToken. */
  serviceClient: { clientId: string; clientSecret: string };
  /** Admin API credentials: a machine user's client credentials, or a PAT (dev and CI only). */
  admin:
    | { kind: "client_credentials"; clientId: string; clientSecret: string }
    | { kind: "pat"; token: string };
  revocations: RevocationStore;
  /**
   * Hashes of spent refresh tokens, for reuse detection (R1-D-77). Default: in memory, which
   * detects reuse on this replica only; several replicas share one.
   */
  refreshLedger?: RefreshTokenLedger;
  /** How long the ledger keeps a hash: the instance's absolute refresh lifetime (default 12 h). */
  refreshTokenMaxSeconds?: number;
  /**
   * Resolves identity-provider client secrets by SECRETS reference (R1-D-78); without it, OIDC
   * brokers are refused with IPB-PORT-001.
   */
  resolveSecret?: BrokerSecretResolver;
  /** Resolves a tenant provider's host names for the private-address check (PR-EQ-025 (2)). */
  lookupHost?: HostLookup;
  jwksCacheSeconds?: number;
  allowLoopbackHttp?: boolean;
  /** Tests only: recorded HTTP fixtures. */
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** Organisation metadata key prefix of the platform's brokers: `ipb.idp.<alias>` (R1-D-78). */
export const ZITADEL_BROKER_PREFIX = "ipb.idp.";
/** How long `discoverIdentityProvider` reuses the broker list read from the metadata. */
const BROKER_CACHE_MS = 30_000;
/** Brokered users link to an account the product provisioned; Zitadel creates none itself. */
const BROKER_OPTIONS = {
  isLinkingAllowed: true,
  isCreationAllowed: false,
  isAutoCreation: false,
  isAutoUpdate: false,
};

/** What the organisation metadata holds per broker: ids and routing, never a secret. */
const ZitadelBrokerMeta = z.object({
  tenantId: z.string().min(1),
  idpId: z.string().min(1),
  protocol: z.enum(["oidc", "saml"]),
  displayName: z.string(),
  enabled: z.boolean(),
  domains: VerifiedDomain.array(),
  source: z.string(),
  clientId: z.string().optional(),
});
type ZitadelBrokerMeta = z.infer<typeof ZitadelBrokerMeta>;

/** `https://idp.example/.well-known/openid-configuration` → `https://idp.example`. */
export const oidcIssuerOf = (discoveryUrl: string): string =>
  discoveryUrl.replace(/\/\.well-known\/openid-configuration$/, "");

/** How long after a sign-in the links of its account may still be missing from Zitadel's list. */
const LINKS_SETTLE_MS = 10_000;

interface ZUser {
  userId: string;
  state?: string;
  username?: string;
  human?: {
    profile?: { displayName?: string };
    email?: { email?: string };
    passwordChangeRequired?: boolean;
  };
  machine?: unknown;
}

/** OAuth token-endpoint errors that mean the refresh token itself was refused (RFC 6749 §5.2). */
const REFRESH_REFUSALS: ReadonlySet<string> = new Set([
  "invalid_grant",
  "invalid_request",
  "invalid_token",
]);

export class ZitadelIdentity implements IdentityPort {
  readonly descriptor: AdapterDescriptor = {
    port: "IDENTITY",
    adapter: "zitadel",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
    capabilities: {
      "authenticate.saml": "unsupported",
      "issueToken.actor": "unsupported",
      "provisionUser.mfaRequired": "emulated",
      provisionNamedUser: "unsupported",
      "refreshSession.reuseDetection": "emulated",
      discoverIdentityProvider: "emulated",
    },
  };
  readonly issuer: string;
  private readonly egress: Egress;
  private readonly verifier: TokenVerifier;
  private readonly ledger: RefreshTokenLedger;
  private adminToken: { value: string; until: number } | null = null;
  private brokerCache: { at: number; list: BrokerRecord[] } | null = null;
  private readonly linkCache = new Map<string, { at: number; idpIds: string[] }>();

  constructor(private readonly o: ZitadelIdentityOptions) {
    this.issuer = o.baseUrl.replace(/\/$/, "");
    this.egress = zitadelEgress(this.issuer, o.allowLoopbackHttp, o.fetchImpl);
    this.ledger = o.refreshLedger ?? new MemoryRefreshTokenLedger(() => this.now);
    this.verifier = new TokenVerifier({
      issuer: this.issuer,
      audience: o.projectId,
      jwksUrl: `${this.issuer}/oauth/v2/keys`,
      egress: this.egress,
      algorithms: ["ES256"],
      mapClaims: zitadelClaims,
      ...(o.jwksCacheSeconds !== undefined ? { jwksCacheSeconds: o.jwksCacheSeconds } : {}),
      ...(o.staffClaims ? { staffClaims: true } : {}),
      ...(o.extraClaims ? { extraClaims: o.extraClaims } : {}),
      revocations: o.revocations,
      ...(o.now ? { now: o.now } : {}),
    });
  }

  private get now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private fail(status: number, what: string, definite = false): never {
    if (status === 404)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "zitadel",
        detail: `not found: ${what}`,
        meta: { status, reason: "not_found", definite: true },
      });
    if (status === 409)
      throw new PortError("IPB-PORT-004", "IDENTITY", {
        adapter: "zitadel",
        detail: "the user or link already exists",
        meta: { status, definite: true },
      });
    throw new PortError(
      status === 401 || status === 403 ? "IPB-PORT-001" : "IPB-PORT-002",
      "IDENTITY",
      { adapter: "zitadel", detail: `${what} answered ${status}`, meta: { status, definite } },
    );
  }

  private token(form: Record<string, string>, basic?: { id: string; secret: string }) {
    return this.egress(`${this.issuer}/oauth/v2/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(basic ? { authorization: basicAuth(basic.id, basic.secret) } : {}),
      },
      body: new URLSearchParams(form).toString(),
    });
  }

  private async admin(): Promise<string> {
    const a = this.o.admin;
    if (a.kind === "pat") return a.token;
    if (this.adminToken && this.now < this.adminToken.until) return this.adminToken.value;
    const r = await this.token(
      {
        grant_type: "client_credentials",
        scope: "openid urn:zitadel:iam:org:project:id:zitadel:aud",
      },
      { id: a.clientId, secret: a.clientSecret },
    );
    if (r.status !== 200) this.fail(r.status, "admin token");
    const t = r.json<{ access_token: string; expires_in: number }>();
    this.adminToken = {
      value: t.access_token,
      until: this.now + Math.max(0, t.expires_in - 30) * 1000,
    };
    return t.access_token;
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.egress(`${this.issuer}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await this.admin()}`,
        "content-type": "application/json",
        "x-zitadel-orgid": this.o.orgId,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (r.status >= 300) this.fail(r.status, callName(method, path, 3));
    return (r.body.byteLength ? r.json<T>() : {}) as T;
  }

  // ---- users -------------------------------------------------------------------------------------

  private async setMetadata(userId: string, values: Record<string, string>): Promise<void> {
    await this.api("POST", `/management/v1/users/${userId}/metadata/_bulk`, {
      metadata: Object.entries(values).map(([key, value]) => ({ key, value: b64(value) })),
    });
  }

  private async metadata(userId: string, key: string): Promise<string | undefined> {
    try {
      const r = await this.api<{ metadata?: { value?: string } }>(
        "GET",
        `/management/v1/users/${userId}/metadata/${key}`,
      );
      return r.metadata?.value
        ? Buffer.from(r.metadata.value, "base64").toString("utf8")
        : undefined;
    } catch (e) {
      if ((e as PortError).meta?.status === 404) return undefined;
      throw e;
    }
  }

  /**
   * Zitadel's lists of users, role grants and sessions read a projection as it is, so just after a
   * change they can answer the state before it. A read by id brings that projection up to date
   * first, also for an id that nobody has, which is then a 404 (R1-D-166, R1-D-695). Source:
   * zitadel v4.19.5, internal/query/{user,user_grant,session}.go, read 28 Dec 2026. Call this before
   * a list decides about an account, a role or a session.
   */
  private async catchUp(noSuchId: string): Promise<void> {
    await this.tolerate(this.api("GET", noSuchId), [404]);
  }

  private async grants(userId: string): Promise<Array<{ id: string; roleKeys?: string[] }>> {
    await this.catchUp(`/management/v1/users/${userId}/grants/0`);
    const r = await this.api<{
      result?: Array<{ id: string; projectId: string; roleKeys?: string[] }>;
    }>("POST", "/management/v1/users/grants/_search", { queries: [{ userIdQuery: { userId } }] });
    return (r.result ?? []).filter((g) => g.projectId === this.o.projectId);
  }

  private async setRoles(userId: string, roles: readonly string[]): Promise<void> {
    const [g] = await this.grants(userId);
    if (g)
      await this.api("PUT", `/management/v1/users/${userId}/grants/${g.id}`, {
        roleKeys: [...roles],
      });
    else if (roles.length)
      await this.api("POST", `/management/v1/users/${userId}/grants`, {
        projectId: this.o.projectId,
        roleKeys: [...roles],
      });
  }

  async provisionUser(spec: ProvisionUserSpec & { externalId?: string }): Promise<{ id: string }> {
    const r = await this.api<{ userId: string }>("POST", "/v2/users/human", {
      ...(spec.externalId ? { userId: scimUserId(this.o.orgId, spec.externalId) } : {}),
      organization: { orgId: this.o.orgId },
      username: spec.email,
      profile: { givenName: spec.displayName, familyName: "-", displayName: spec.displayName },
      email: { email: spec.email, isVerified: spec.emailVerified === true },
      ...(spec.password
        ? { password: { password: spec.password.value, changeRequired: spec.password.temporary } }
        : {}),
    });
    await this.setMetadata(r.userId, {
      tenant_id: spec.tenantId,
      principal_type: "user",
      ...(spec.userId ? { user_id: spec.userId } : {}),
      ...(spec.externalId ? { external_id: spec.externalId } : {}),
    });
    await this.setRoles(r.userId, spec.roles);
    return { id: r.userId };
  }

  private async userIdByEmail(email: string): Promise<string> {
    await this.catchUp("/v2/users/0");
    const r = await this.api<{ result?: ZUser[] }>("POST", "/v2/users", {
      queries: [{ emailQuery: { emailAddress: email, method: "TEXT_QUERY_METHOD_EQUALS" } }],
    });
    if (r.result?.length !== 1) this.fail(404, "/v2/users");
    return r.result[0]!.userId;
  }

  async setPassword(email: string, password: string, temporary: boolean): Promise<void> {
    const id = await this.userIdByEmail(email);
    await this.api("POST", `/v2/users/${id}/password`, {
      newPassword: { password, changeRequired: temporary },
    });
  }

  /** The one account that has this address; an empty value would match everybody. */
  private async holderOf(address: string): Promise<ZUser | undefined> {
    const email = address.trim().toLowerCase();
    if (!email) return undefined;
    await this.catchUp("/v2/users/0");
    const r = await this.api<{ result?: ZUser[] }>("POST", "/v2/users", {
      queries: [
        { emailQuery: { emailAddress: email, method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE" } },
      ],
    });
    const hit = (r.result ?? []).filter((u) => u.human?.email?.email?.toLowerCase() === email);
    if (hit.length > 1) this.fail(409, "more than one account with the address");
    return hit[0];
  }

  /** An account by its address, in one tenant (PR-LDC-92). */
  async findUser(q: { email: string; tenantId: string }): Promise<FoundIdentityUser | undefined> {
    const u = await this.holderOf(q.email);
    if (!u) return undefined;
    if (!q.tenantId || (await this.metadata(u.userId, "tenant_id")) !== q.tenantId)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "the user is not in the tenant",
        meta: { reason: "tenant_mismatch", definite: true },
      });
    return {
      id: u.userId,
      enabled: u.state !== "USER_STATE_INACTIVE",
      passwordPending: u.human?.passwordChangeRequired === true,
    };
  }

  /** Whose organisation an address signs in to, for the server alone (PR-LDC-93 (2)). */
  async tenantOf(email: string): Promise<{ tenantId: string; id: string } | undefined> {
    const u = await this.holderOf(email);
    if (!u || u.state === "USER_STATE_INACTIVE") return undefined;
    const tenantId = await this.metadata(u.userId, "tenant_id");
    return tenantId ? { tenantId, id: u.userId } : undefined;
  }

  async getUser(id: string): Promise<IdentityUser> {
    const { user } = await this.api<{ user: ZUser }>("GET", `/v2/users/${encodeURIComponent(id)}`);
    const [tenant, grants, methods] = await Promise.all([
      this.metadata(user.userId, "tenant_id"),
      this.grants(user.userId),
      this.api<{ authMethodTypes?: string[] }>(
        "GET",
        `/v2/users/${user.userId}/authentication_methods`,
      ),
    ]);
    return {
      id: user.userId,
      email: user.human?.email?.email ?? user.username ?? "",
      displayName: user.human?.profile?.displayName ?? "",
      enabled: user.state !== "USER_STATE_INACTIVE",
      tenantId: tenant ?? "",
      roles: grants.flatMap((g) => g.roleKeys ?? []).filter((r) => RoleSchema.safeParse(r).success),
      // SMS and email OTP are not MFA factors (IPB-02-02).
      mfaEnrolled: (methods.authMethodTypes ?? []).some((m) => /TOTP|U2F|PASSKEY/.test(m)),
    };
  }

  /** The session's own display name (PR-FBX-989): the user's profile and tenant, nothing else. */
  async displayNameOf(claims: Pick<VerifiedClaims, "sub" | "tid">): Promise<string | undefined> {
    const [{ user }, tenant] = await Promise.all([
      this.api<{ user: ZUser }>("GET", `/v2/users/${encodeURIComponent(claims.sub)}`),
      this.metadata(encodeURIComponent(claims.sub), "tenant_id"),
    ]);
    if (tenant !== claims.tid)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "the user is not in the session's tenant",
        meta: { reason: "tenant_mismatch", definite: true },
      });
    const name = (user.human?.profile?.displayName ?? "").trim();
    return name || undefined;
  }

  /** Names of people of one tenant, a few reads at a time (PR-FBX-108). */
  displayNamesOf(tid: string, subs: readonly string[]): Promise<Record<string, string>> {
    return namesOf(subs, (sub) =>
      this.displayNameOf({ sub, tid }).catch((e: unknown) => {
        const m = (e as PortError).meta;
        if (m?.reason === "tenant_mismatch" || m?.status === 404) return undefined;
        throw e;
      }),
    );
  }

  /**
   * PR-EQ-029 (3): nothing to ask for. The organisation's login policy forces a factor on every
   * user, with no way to skip setting one up (`forceMfa`, `mfaInitSkipLifetime: 0s`).
   */
  async requireSecondFactor(
    user: Pick<VerifiedClaims, "sub" | "tid">,
  ): Promise<{ asked: boolean }> {
    await this.displayNameOf(user); // refuses a user of another tenant
    return { asked: false };
  }

  async linkFederation(userId: string, idp: { alias: string; subject: string }): Promise<void> {
    await this.api("POST", `/v2/users/${encodeURIComponent(userId)}/links`, {
      idpLink: { idpId: idp.alias, userId: idp.subject, userName: idp.subject },
    });
  }

  // ---- tokens ------------------------------------------------------------------------------------

  async authenticate(assertion: {
    kind: "oidc_code" | "saml";
    value: string;
    redirectUri?: string;
    codeVerifier?: string;
  }): Promise<{ accessToken: string; idToken?: string; refreshToken?: string; expiresIn: number }> {
    if (assertion.kind !== "oidc_code")
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "SAML responses are brokered by Zitadel, not exchanged by the API",
        meta: { reason: "unsupported" },
      });
    if (!assertion.redirectUri || !assertion.codeVerifier)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "an authorisation code needs its redirect URI and PKCE verifier",
      });
    const r = await this.token(
      {
        grant_type: "authorization_code",
        code: assertion.value,
        redirect_uri: assertion.redirectUri,
        code_verifier: assertion.codeVerifier,
      },
      { id: this.o.clientId, secret: this.o.clientSecret },
    ).catch((e: unknown) => {
      throw new PortError("IPB-IDN-002", "IDENTITY", {
        adapter: "zitadel",
        detail: "identity provider unavailable for new sessions",
        cause: e,
      });
    });
    if (r.status >= 500) throw new PortError("IPB-IDN-002", "IDENTITY", { adapter: "zitadel" });
    if (r.status !== 200)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "the authorisation code was refused",
        meta: { status: r.status },
      });
    const t = r.json<{
      access_token: string;
      id_token?: string;
      refresh_token?: string;
      expires_in: number;
    }>();
    await this.verifyAccess(t.access_token);
    return {
      accessToken: t.access_token,
      ...(t.id_token ? { idToken: t.id_token } : {}),
      ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}),
      expiresIn: t.expires_in,
    };
  }

  /**
   * The refresh grant (RFC 6749 §6; PR-LDC-03, R1-D-77). Zitadel always rotates; the ledger marks
   * each presented token spent. A spent token presented again revokes its session: the ledger
   * refuses the whole family from then on, the revocation store refuses its access tokens (the
   * session's `sid`, or the user when the tokens carry none), and the Zitadel session is ended.
   */
  async refreshSession(req: { refreshToken: string }): Promise<RefreshedTokens> {
    if (!req.refreshToken)
      throw refreshRefused("refresh_invalid", "a refresh needs a refresh token");
    const hash = sha256Hex(req.refreshToken);
    const known = await this.ledger.lookup(hash);
    if (known?.revoked) {
      // A descendant of a reused token: refused, and revoked at Zitadel now that it is in hand.
      await this.revokeAtIdp(req.refreshToken);
      throw refreshRefused("refresh_invalid", "the refresh token's session has been revoked");
    }
    if (known?.spent) {
      await this.revokeFamily(hash, known.family);
      throw refreshRefused(
        "refresh_reused",
        "a spent refresh token was presented again; the session is revoked",
      );
    }
    const r = await this.token(
      { grant_type: "refresh_token", refresh_token: req.refreshToken },
      { id: this.o.clientId, secret: this.o.clientSecret },
    ).catch((e: unknown) => {
      throw new PortError("IPB-IDN-002", "IDENTITY", {
        adapter: "zitadel",
        detail: "identity provider unavailable for refresh",
        cause: e,
      });
    });
    if (r.status !== 200) {
      const e = oauthError(r);
      // Zitadel answers an unknown or undecryptable refresh token with `invalid_request` (400),
      // a spent or revoked one with `invalid_grant`; to our well-formed refresh request either means
      // the token was refused (R1-D-77; seen on Zitadel v4.19.5 in the hermetic leg).
      if ((r.status === 400 || r.status === 401) && REFRESH_REFUSALS.has(e.error))
        throw refreshRefused("refresh_invalid", "the refresh token was refused");
      this.fail(r.status, "refresh");
    }
    const t = r.json<{
      access_token: string;
      id_token?: string;
      refresh_token?: string;
      expires_in: number;
    }>();
    if (!t.refresh_token || t.refresh_token === req.refreshToken)
      throw new PortError("IPB-PORT-002", "IDENTITY", {
        adapter: "zitadel",
        detail: "the instance did not rotate the refresh token",
      });
    const claims = await this.verifyAccess(t.access_token);
    await this.ledger.rotated(
      hash,
      sha256Hex(t.refresh_token),
      { tenantId: claims.tid, userId: claims.sub, ...(claims.sid ? { sid: claims.sid } : {}) },
      new Date(this.now + (this.o.refreshTokenMaxSeconds ?? 43_200) * 1000),
    );
    return {
      accessToken: t.access_token,
      ...(t.id_token ? { idToken: t.id_token } : {}),
      refreshToken: t.refresh_token,
      expiresIn: t.expires_in,
    };
  }

  /** Revoke a reused token's family: ledger, then revocation store, then the Zitadel session. */
  private async revokeFamily(hash: string, family: RefreshFamily): Promise<void> {
    await this.ledger.revokeFamily(hash);
    const at = new Date(this.now);
    if (!family.sid) {
      await this.o.revocations.revoke(family.tenantId, "user", family.userId, at, "security");
      return;
    }
    await this.o.revocations.revoke(family.tenantId, "session", family.sid, at, "security");
    // Best effort: the refusal above already holds whatever Zitadel answers.
    await this.api("DELETE", `/v2/sessions/${encodeURIComponent(family.sid)}`, {}).catch(
      () => undefined,
    );
  }

  /** RFC 7009 revocation of a refresh token at Zitadel; best effort. */
  private async revokeAtIdp(refreshToken: string): Promise<void> {
    await this.egress(`${this.issuer}/oauth/v2/revoke`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: basicAuth(this.o.clientId, this.o.clientSecret),
      },
      body: new URLSearchParams({
        token: refreshToken,
        token_type_hint: "refresh_token",
      }).toString(),
    }).catch(() => undefined);
  }

  /** Client credentials for the platform service principal. `actor` (RFC 8693 `act`) is unsupported. */
  async issueToken(
    claims: { subject: string; audience: string; actor?: string },
    ttlSeconds: number,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    if (claims.actor !== undefined)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "impersonation tokens are off on this adapter (PL2-D-55)",
        meta: { reason: "unsupported" },
      });
    if (claims.subject !== this.o.serviceClient.clientId || claims.audience !== this.o.projectId)
      throw new PortError("IPB-PORT-003", "IDENTITY", {
        adapter: "zitadel",
        detail:
          "client credentials are issued only for the configured service principal and audience",
      });
    const r = await this.token(
      {
        grant_type: "client_credentials",
        scope: `openid ${META} urn:zitadel:iam:org:projects:roles urn:zitadel:iam:org:project:id:${this.o.projectId}:aud`,
      },
      { id: this.o.serviceClient.clientId, secret: this.o.serviceClient.clientSecret },
    );
    if (r.status !== 200) this.fail(r.status, "client credentials");
    const t = r.json<{ access_token: string; expires_in: number }>();
    if (t.expires_in > ttlSeconds)
      throw new PortError("IPB-PORT-003", "IDENTITY", {
        adapter: "zitadel",
        detail: "the instance issues tokens with a longer lifetime than requested",
      });
    await this.verifier.verify(t.access_token);
    return { accessToken: t.access_token, expiresIn: t.expires_in };
  }

  async verifyToken(jwt: string): Promise<VerifiedClaims> {
    return this.verifyAccess(jwt);
  }

  /**
   * The tenant guard on brokered accounts (R1-D-78). Zitadel links a brokered login to whichever
   * account of the organisation its user signs in to, and its tokens do not name the IdP, so a
   * user's token is refused while the account is linked to a managed broker of another tenant: a
   * tenant's IdP never signs in to another tenant's account. Read only while the organisation has
   * such brokers; each user's links are cached for a minute. Zitadel offers no read that brings the
   * links up to date first, so an answer from the first seconds of a token is not kept: the link
   * may have been made by that very sign-in.
   */
  private async verifyAccess(jwt: string): Promise<VerifiedClaims> {
    const claims = await this.verifier.verify(jwt);
    if (claims.typ !== "user") return claims;
    const foreign = (await this.brokers(false)).filter((b) => b.tenantId !== claims.tid && b.idpId);
    if (!foreign.length) return claims;
    const linked = await this.linkedIdps(claims.sub, claims.iat * 1000);
    if (foreign.some((b) => linked.includes(b.idpId!)))
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "the account is linked to another tenant's identity provider",
        meta: { reason: "idp_tenant" },
      });
    return claims;
  }

  private async linkedIdps(userId: string, issuedAt: number): Promise<string[]> {
    const hit = this.linkCache.get(userId);
    if (hit && this.now - hit.at < 60_000 && hit.at - issuedAt >= LINKS_SETTLE_MS)
      return hit.idpIds;
    const r = await this.api<{ result?: Array<{ idpId?: string }> }>(
      "POST",
      `/v2/users/${encodeURIComponent(userId)}/links/_search`,
      {},
    );
    const idpIds = (r.result ?? []).flatMap((l) => (l.idpId ? [l.idpId] : []));
    if (this.linkCache.size > 10_000) this.linkCache.clear();
    this.linkCache.set(userId, { at: this.now, idpIds });
    return idpIds;
  }

  // ---- SCIM and revocation -----------------------------------------------------------------------

  async scimSync(
    ops: readonly ScimOp[],
  ): Promise<Array<{ externalId: string; ok: boolean; error?: string }>> {
    const out: Array<{ externalId: string; ok: boolean; error?: string }> = [];
    for (const op of ops) {
      const externalId = op.op === "create" ? op.user.externalId : op.externalId;
      try {
        // A directory's word that an address is verified is no proof (PR-LDC-92).
        if (op.op === "create") await this.provisionUser({ ...op.user, emailVerified: false });
        else {
          const id = scimUserId(this.o.orgId, op.externalId);
          await this.api("GET", `/v2/users/${id}`);
          if (op.op === "update") {
            if (op.patch.displayName !== undefined)
              await this.api("PUT", `/v2/users/human/${id}`, {
                profile: {
                  givenName: op.patch.displayName,
                  familyName: "-",
                  displayName: op.patch.displayName,
                },
              });
            if (op.patch.roles) {
              await this.setRoles(id, op.patch.roles);
              await this.revoke(id, "revoke_sessions");
            }
            if (op.patch.enabled === false) await this.deactivate(id);
            if (op.patch.enabled === true) await this.api("POST", `/v2/users/${id}/reactivate`, {});
          } else await this.deactivate(id);
        }
        out.push({ externalId, ok: true });
      } catch (e) {
        out.push({ externalId, ok: false, error: (e as { code?: string }).code ?? "error" });
      }
    }
    return out;
  }

  private async deactivate(id: string): Promise<void> {
    await this.revoke(id, "scim_deactivate");
    await this.api("POST", `/v2/users/${id}/deactivate`, {});
  }

  /** Record the revocation first, then end the user's Zitadel sessions. */
  private async revoke(
    userId: string,
    reason: "scim_deactivate" | "revoke_sessions" | "logout",
  ): Promise<number> {
    const tenant = await this.metadata(userId, "tenant_id");
    if (!tenant) this.fail(422, "user without tenant_id");
    await this.o.revocations.revoke(tenant!, "user", userId, new Date(this.now), reason);
    await this.catchUp("/v2/sessions/0");
    const r = await this.api<{ sessions?: Array<{ id: string }> }>("POST", "/v2/sessions/search", {
      queries: [{ userIdQuery: { id: userId } }],
    });
    for (const s of r.sessions ?? []) await this.api("DELETE", `/v2/sessions/${s.id}`, {});
    return r.sessions?.length ?? 0;
  }

  async revokeSessions(userId: string): Promise<{ revoked: number }> {
    return { revoked: await this.revoke(userId, "revoke_sessions") };
  }

  // ---- identity-provider brokers (PR-LDC-09, R1-D-78) --------------------------------------------
  // Zitadel IdPs of the organisation (generic OIDC, SAML) with linking only: a brokered login
  // links to an account the product provisioned (with its tenant metadata), and Zitadel creates
  // none; an account linked to another tenant's broker is refused at verification
  // (`verifyAccess`). Alias, owner tenant, domains and source URL live in organisation metadata
  // (`ipb.idp.<alias>`); an enabled broker is on the organisation's login policy. Every change is
  // a maker-checker action in the product.

  /** Run an admin call; a status in `ignore` (e.g. 404 on a delete) is not an error. */
  private async tolerate(call: Promise<unknown>, ignore: readonly number[]): Promise<void> {
    try {
      await call;
    } catch (e) {
      const status = (e as PortError).meta?.status;
      if (typeof status !== "number" || !ignore.includes(status)) throw e;
    }
  }

  private async brokers(fresh: boolean): Promise<BrokerRecord[]> {
    if (!fresh && this.brokerCache && this.now - this.brokerCache.at < BROKER_CACHE_MS)
      return this.brokerCache.list;
    const r = await this.api<{ result?: Array<{ key: string; value?: string }> }>(
      "POST",
      "/management/v1/metadata/_search",
      {
        query: { limit: 1000 },
        queries: [
          { keyQuery: { key: ZITADEL_BROKER_PREFIX, method: "TEXT_QUERY_METHOD_STARTS_WITH" } },
        ],
      },
    );
    const list: BrokerRecord[] = [];
    for (const m of r.result ?? []) {
      const alias = m.key.slice(ZITADEL_BROKER_PREFIX.length);
      let parsed: ReturnType<typeof ZitadelBrokerMeta.safeParse> | undefined;
      try {
        parsed = ZitadelBrokerMeta.safeParse(JSON.parse(unb64(m.value) ?? ""));
      } catch {
        parsed = undefined;
      }
      if (!m.key.startsWith(ZITADEL_BROKER_PREFIX) || !parsed?.success) continue;
      const b = parsed.data;
      list.push({
        managed: true,
        idpId: b.idpId,
        tenantId: b.tenantId,
        alias,
        protocol: b.protocol,
        displayName: b.displayName,
        enabled: b.enabled,
        domains: b.domains,
        ...(b.protocol === "oidc"
          ? { discoveryUrl: b.source, ...(b.clientId ? { clientId: b.clientId } : {}) }
          : { metadataUrl: b.source }),
      });
    }
    this.brokerCache = { at: this.now, list };
    return list;
  }

  private async dropIdp(idpId: string): Promise<void> {
    await this.tolerate(
      this.api("DELETE", `/management/v1/policies/login/idps/${encodeURIComponent(idpId)}`),
      [400, 404, 412],
    );
    await this.tolerate(
      this.api("DELETE", `/management/v1/idps/${encodeURIComponent(idpId)}`),
      [404],
    );
  }

  async upsertIdentityProvider(
    raw: IdentityProviderSpec,
  ): Promise<{ alias: string; created: boolean }> {
    const spec = parseBrokerSpec(raw, "zitadel", this.o.allowLoopbackHttp);
    // Zitadel hands no age on and does not check the provider's `auth_time`: never quietly ignored.
    if (spec.protocol === "oidc" && spec.freshSignIn)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "zitadel",
        detail: "a fresh sign-in at a tenant's own provider cannot be proved with this adapter",
        meta: { reason: "not_supported" },
      });
    await assertBrokerAddresses([spec.protocol === "oidc" ? spec.discoveryUrl : spec.metadataUrl], {
      adapter: "zitadel",
      allowLoopbackHttp: this.o.allowLoopbackHttp,
      lookupHost: this.o.lookupHost,
    });
    const same = claimBroker(spec, await this.brokers(true), "zitadel");
    // Another protocol under the same alias is a new IdP in Zitadel.
    let idpId = same && same.protocol === spec.protocol ? same.idpId : undefined;
    if (same?.idpId && !idpId) await this.dropIdp(same.idpId);
    if (spec.protocol === "oidc") {
      const body = {
        name: spec.displayName,
        issuer: oidcIssuerOf(spec.discoveryUrl),
        clientId: spec.clientId,
        clientSecret: await resolveBrokerSecret(spec, this.o.resolveSecret, "zitadel"),
        scopes: spec.scopes,
        isIdTokenMapping: true,
        providerOptions: BROKER_OPTIONS,
      };
      if (idpId) await this.api("PUT", `/management/v1/idps/generic_oidc/${idpId}`, body);
      else
        idpId = (await this.api<{ id: string }>("POST", "/management/v1/idps/generic_oidc", body))
          .id;
    } else {
      const body = {
        name: spec.displayName,
        metadataUrl: spec.metadataUrl,
        binding: "SAML_BINDING_POST",
        withSignedRequest: true,
        providerOptions: BROKER_OPTIONS,
      };
      if (idpId) await this.api("PUT", `/management/v1/idps/saml/${idpId}`, body);
      else idpId = (await this.api<{ id: string }>("POST", "/management/v1/idps/saml", body)).id;
    }
    const wasOn = Boolean(same?.enabled && same.idpId === idpId);
    if (spec.enabled && !wasOn)
      await this.tolerate(
        this.api("POST", "/management/v1/policies/login/idps", {
          idpId,
          ownerType: "IDP_OWNER_TYPE_ORG",
        }),
        [409],
      );
    if (!spec.enabled && wasOn)
      await this.tolerate(
        this.api("DELETE", `/management/v1/policies/login/idps/${encodeURIComponent(idpId!)}`),
        [400, 404, 412],
      );
    const meta: ZitadelBrokerMeta = {
      tenantId: spec.tenantId,
      idpId: idpId!,
      protocol: spec.protocol,
      displayName: spec.displayName,
      enabled: spec.enabled,
      domains: spec.domains,
      source: spec.protocol === "oidc" ? spec.discoveryUrl : spec.metadataUrl,
      ...(spec.protocol === "oidc" ? { clientId: spec.clientId } : {}),
    };
    await this.api("POST", `/management/v1/metadata/${ZITADEL_BROKER_PREFIX}${spec.alias}`, {
      value: b64(JSON.stringify(meta)),
    });
    this.brokerCache = null;
    return { alias: spec.alias, created: !same };
  }

  async removeIdentityProvider(tenantId: string, alias: string): Promise<{ removed: boolean }> {
    if (!IdpAlias.safeParse(alias).success) return { removed: false };
    const b = (await this.brokers(true)).find((x) => x.alias === alias);
    if (!b || b.tenantId !== tenantId) return { removed: false };
    if (b.idpId) await this.dropIdp(b.idpId);
    await this.tolerate(
      this.api("DELETE", `/management/v1/metadata/${ZITADEL_BROKER_PREFIX}${alias}`),
      [404],
    );
    this.brokerCache = null;
    return { removed: true };
  }

  async listIdentityProviders(tenantId: string): Promise<IdentityProviderInfo[]> {
    return (await this.brokers(true)).filter((b) => b.tenantId === tenantId).map(brokerInfo);
  }

  async discoverIdentityProvider(
    email: string,
  ): Promise<{ tenantId: string; alias: string } | null> {
    return discoverBroker(await this.brokers(false), email);
  }

  async handleLogoutToken(jwt: string): Promise<{ sid?: string; sub?: string }> {
    const r = await this.verifier.verifyLogoutToken(jwt, this.o.clientId);
    if (!r.sub) this.fail(422, "logout token without sub");
    const tenant = await this.metadata(r.sub!, "tenant_id");
    if (!tenant) this.fail(422, "user without tenant_id");
    if (r.sid)
      await this.o.revocations.revoke(tenant!, "session", r.sid, new Date(this.now), "logout");
    else await this.o.revocations.revoke(tenant!, "user", r.sub!, new Date(this.now), "logout");
    return r;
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

  /** The settings the IPB fixes, as Zitadel reports them (contract test: read-back). */
  async readSettings(): Promise<Record<string, unknown>> {
    const [oidc, lockout, complexity, login] = await Promise.all([
      this.api<{ settings: Record<string, unknown> }>("GET", "/admin/v1/settings/oidc"),
      this.api<{ policy: Record<string, unknown> }>("GET", "/admin/v1/policies/lockout"),
      this.api<{ policy: Record<string, unknown> }>(
        "GET",
        "/admin/v1/policies/password/complexity",
      ),
      this.api<{ policy: Record<string, unknown> }>("GET", "/management/v1/policies/login"),
    ]);
    return {
      accessTokenLifetime: oidc.settings.accessTokenLifetime,
      idTokenLifetime: oidc.settings.idTokenLifetime,
      refreshTokenIdleExpiration: oidc.settings.refreshTokenIdleExpiration,
      refreshTokenExpiration: oidc.settings.refreshTokenExpiration,
      maxPasswordAttempts: String(lockout.policy.maxPasswordAttempts),
      passwordMinLength: String(complexity.policy.minLength),
      allowRegister: login.policy.allowRegister ?? false,
      forceMfa: login.policy.forceMfa ?? false,
      passwordlessType: login.policy.passwordlessType,
      // PR-FBX-49: TOTP and U2F only; never SECOND_FACTOR_TYPE_OTP_SMS or _OTP_EMAIL.
      secondFactors: [...((login.policy.secondFactors as string[] | undefined) ?? [])].sort(),
    };
  }

  // ---- instance as code --------------------------------------------------------------------------

  /**
   * Apply the IPB settings and create the platform project, roles, API app and service principal
   * with an admin PAT (deploy jobs and tests only). Returns ids and generated secrets for the
   * SECRETS port; secrets are returned, never logged.
   */
  static async applyInstance(o: {
    baseUrl: string;
    pat: string;
    profile: "tenant" | "staff";
    redirectUris: readonly string[];
    backchannelLogoutUri?: string;
    roles: readonly string[];
    /**
     * The product's declared roles (`defineProductRoles`; PR-FBX-945, R1-D-468): created as project
     * roles beside `roles`, with their labels as display names. Every organisation already forces
     * MFA at login, so the catalogue's `mfa` roles need nothing more here.
     */
    productRoleCatalogue?: ProductRoleCatalogue;
    allowLoopbackHttp?: boolean;
  }): Promise<{
    orgId: string;
    projectId: string;
    clientId: string;
    clientSecret: string;
    serviceClient: { clientId: string; clientSecret: string };
    serviceUserId: string;
  }> {
    const base = o.baseUrl.replace(/\/$/, "");
    // Bootstrap only: keep Zitadel's id of a 5xx so a failed setup says why (egress hides it).
    let lastError = "";
    const egress = zitadelEgress(base, o.allowLoopbackHttp, async (input, init) => {
      const r = await fetch(input, init);
      const text =
        r.status >= 500
          ? await r
              .clone()
              .text()
              .catch(() => "")
          : "";
      lastError = zitadelErrorId({ text: () => text });
      return r;
    });
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T | null> => {
      // A fresh instance answers 503 for a short while after it reports ready.
      for (let attempt = 0; ; attempt++) {
        let r: EgressResponse;
        try {
          r = await egress(`${base}${path}`, {
            method,
            headers: { authorization: `Bearer ${o.pat}`, "content-type": "application/json" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
        } catch (e) {
          const status = (e as PortError).meta?.vendorStatus;
          if (status === 503 && attempt < 20) {
            await new Promise((res) => setTimeout(res, 1500));
            continue;
          }
          throw new PortError("IPB-PORT-002", "IDENTITY", {
            adapter: "zitadel",
            detail: `${callName(method, path, 6)} failed: ${(e as Error).message}${lastError}`,
          });
        }
        if (r.status >= 300)
          throw new PortError("IPB-PORT-002", "IDENTITY", {
            adapter: "zitadel",
            detail: `${callName(method, path, 6)} answered ${r.status}${zitadelErrorId(r)}`,
          });
        return (r.body.byteLength ? r.json<T>() : {}) as T;
      }
    };
    const s = ZITADEL_IPB_SETTINGS[o.profile];

    // ES256 signing (C-12): create and activate a P-256 web key (v4.19.5 serves the web key
    // service over HTTP under v2beta).
    const key = (await call<{ id: string }>("POST", "/v2beta/web_keys", {
      ecdsa: { curve: "ECDSA_CURVE_P256" },
    }))!;
    await call("POST", `/v2beta/web_keys/${key.id}/activate`, {});

    await call("PUT", "/admin/v1/settings/oidc", {
      accessTokenLifetime: s.accessTokenLifetime,
      idTokenLifetime: s.idTokenLifetime,
      refreshTokenIdleExpiration: s.refreshTokenIdleExpiration,
      refreshTokenExpiration: s.refreshTokenExpiration,
    });
    await call("PUT", "/admin/v1/policies/password/lockout", {
      maxPasswordAttempts: Number(s.maxPasswordAttempts),
    });
    await call("PUT", "/admin/v1/policies/password/complexity", {
      minLength: Number(s.passwordMinLength),
      hasUppercase: false,
      hasLowercase: false,
      hasNumber: false,
      hasSymbol: false,
    });
    const org = (await call<{ org: { id: string } }>("GET", "/management/v1/orgs/me"))!.org.id;
    const loginPolicy = {
      allowUsernamePassword: true,
      allowRegister: s.allowRegister,
      allowExternalIdp: true,
      forceMfa: s.forceMfa,
      forceMfaLocalOnly: false,
      passwordlessType: s.passwordlessType,
      hidePasswordReset: false,
      ignoreUnknownUsernames: true,
      allowDomainDiscovery: false,
      disableLoginWithEmail: false,
      disableLoginWithPhone: true,
      passwordCheckLifetime: "864000s",
      externalLoginCheckLifetime: "864000s",
      mfaInitSkipLifetime: "0s",
      secondFactorCheckLifetime: "64800s",
      multiFactorCheckLifetime: "43200s",
      secondFactors: [...s.secondFactors],
      multiFactors: ["MULTI_FACTOR_TYPE_U2F_WITH_VERIFICATION"],
    };
    // An organisation policy of its own (create, or update when one exists).
    const created = await egress(`${base}/management/v1/policies/login`, {
      method: "POST",
      headers: { authorization: `Bearer ${o.pat}`, "content-type": "application/json" },
      body: JSON.stringify(loginPolicy),
    });
    if (created.status >= 300) await call("PUT", "/management/v1/policies/login", loginPolicy);

    const project = (await call<{ id: string }>("POST", "/management/v1/projects", {
      name: "ipb-platform",
      projectRoleAssertion: true,
      projectRoleCheck: false,
    }))!.id;
    await call("POST", `/management/v1/projects/${project}/roles/_bulk`, {
      roles: zitadelProjectRoles(o.roles, o.productRoleCatalogue),
    });
    const app = (await call<{ clientId: string; clientSecret: string }>(
      "POST",
      `/management/v1/projects/${project}/apps/oidc`,
      {
        name: "ipb-api",
        redirectUris: [...o.redirectUris],
        responseTypes: ["OIDC_RESPONSE_TYPE_CODE"],
        grantTypes: ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
        appType: "OIDC_APP_TYPE_WEB",
        authMethodType: "OIDC_AUTH_METHOD_TYPE_BASIC",
        accessTokenType: "OIDC_TOKEN_TYPE_JWT",
        accessTokenRoleAssertion: true,
        idTokenRoleAssertion: true,
        idTokenUserinfoAssertion: true,
        devMode: o.allowLoopbackHttp === true,
        ...(o.backchannelLogoutUri ? { backChannelLogoutUri: o.backchannelLogoutUri } : {}),
      },
    ))!;

    const svc = (await call<{ userId: string }>("POST", "/management/v1/users/machine", {
      userName: "ipb-service",
      name: "IPB platform service",
      description: "Platform service principal (IDENTITY issueToken)",
      accessTokenType: "ACCESS_TOKEN_TYPE_JWT",
    }))!.userId;
    const svcSecret = (await call<{ clientId: string; clientSecret: string }>(
      "PUT",
      `/management/v1/users/${svc}/secret`,
      {},
    ))!;
    await call("POST", `/management/v1/users/${svc}/metadata/_bulk`, {
      metadata: [
        { key: "tenant_id", value: b64(PLATFORM_KMS_TENANT) },
        { key: "principal_type", value: b64("service") },
      ],
    });
    return {
      orgId: org,
      projectId: project,
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      serviceClient: { clientId: svcSecret.clientId, clientSecret: svcSecret.clientSecret },
      serviceUserId: svc,
    };
  }
}

export function zitadelEgress(
  base: string,
  allowLoopbackHttp?: boolean,
  fetchImpl?: typeof fetch,
): Egress {
  return createEgress({
    port: "IDENTITY",
    adapter: "zitadel",
    allow: [new URL(base).hostname],
    ...(allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    ...(fetchImpl ? { fetchImpl } : {}),
  });
}

/** RFC 6749 §2.3.1 client_secret_basic. */
export function basicAuth(id: string, secret: string): string {
  const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, "+");
  return `Basic ${Buffer.from(`${enc(id)}:${enc(secret)}`).toString("base64")}`;
}
