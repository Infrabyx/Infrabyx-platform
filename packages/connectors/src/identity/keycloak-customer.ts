// IDENTITY customer sign-in on Keycloak (OWNER-QUESTIONS #84 (b), R1-D-19): one customer realm per
// product, separate from every staff realm, on the Keycloak image with the `ipb-customer-otp`
// extension (infra/keycloak/customer-otp). The realm's direct-grant flow is username, then the
// one-time-code step; its API client is confidential and DPoP-bound (`dpop.bound.access.tokens`),
// so Keycloak itself binds each access token to the device key (`cnf.jkt`). Keycloak returns each
// code to the API client, which delivers it through NOTIFY; Keycloak keeps only a hash of it.
// Usernames are derived from the tenant and the login (`cus` + 40 hex), so one person is one
// account per tenant and the login is never a username. The realm carries no `amr` mapper: a
// one-time code is not MFA (IPB-02-02).
// Run that image as built: its entrypoint turns the HotSpot Base64 intrinsic off on every node
// (CVE-2026-114938, owner answer #143, R1-D-192; product guide §7cp). With the stock Keycloak image,
// JAVA_OPTS_APPEND must end with -XX:-UseBASE64Intrinsics on every node.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type {
  AdapterDescriptor,
  CustomerFactorAcr,
  CustomerOtpChannel,
  DpopTarget,
  PasskeyAnswer,
  PortHealth,
} from "@infrabyx/contracts";
import { sha256Hex } from "@infrabyx/crypto";
import type { createEgress, EgressResponse } from "../core/http.js";
import type { AccountErasureIdp } from "./account-erasure.js";
import { TokenVerifier } from "./common.js";
import {
  CustomerIdentityBase,
  customerIdentitySettings,
  type ChallengeRecord,
  type CustomerIdentityBaseOptions,
  type CustomerIdentitySettings,
  type IdpTokens,
} from "./customer.js";
import type { FactorIdp } from "./customer-factors.js";
import { grantAdminApiScope, keycloakEgress } from "./keycloak.js";

type Egress = ReturnType<typeof createEgress>;

/** The flow and the extension's provider id. */
export const KEYCLOAK_CUSTOMER_FLOW = "ipb-customer-otp";
export const KEYCLOAK_CUSTOMER_OTP_PROVIDER = "ipb-customer-otp";

/** Username of a customer account: one per tenant and login, never the login itself. */
export const keycloakCustomerUsername = (tenantId: string, login: string): string =>
  `cus${sha256Hex(`${tenantId}:${login}`).slice(0, 40)}`;

export interface KeycloakCustomerRealmSpec {
  /** e.g. `udf-customers`; never a staff realm. */
  realm: string;
  /** The product API's client: direct grant only, confidential, DPoP-bound. */
  apiClientId: string;
  /** Service account the adapter uses for the Admin API (user management only). */
  adminClientId: string;
  /** Audience the API accepts (`aud`). */
  audience: string;
  /** Product roles customers may hold (e.g. UDF_BORROWER). */
  customerRoles?: readonly string[];
  settings?: Partial<CustomerIdentitySettings>;
  /**
   * Passkeys and authenticator apps for customers (R1-D-636). Without it the extension refuses every
   * step of theirs. Give the adapter the same `rpId` and `name` as `factorSite`.
   */
  factors?: KeycloakCustomerFactorSite;
}

/** The realm settings the customer profile fixes (contract test: read back equal). */
export function keycloakCustomerRealmSettings(s: CustomerIdentitySettings) {
  return {
    defaultSignatureAlgorithm: "ES256",
    accessTokenLifespan: 300,
    revokeRefreshToken: true,
    refreshTokenMaxReuse: 0,
    ssoSessionIdleTimeout: s.sessionIdleSeconds,
    ssoSessionMaxLifespan: s.sessionMaxSeconds,
    registrationAllowed: false,
    resetPasswordAllowed: false,
    loginWithEmailAllowed: false,
    duplicateEmailsAllowed: true,
    editUsernameAllowed: false,
    rememberMe: false,
    sslRequired: "external",
    bruteForceProtected: true,
    permanentLockout: false,
    failureFactor: s.lockoutAfterFailures,
    waitIncrementSeconds: 60,
    maxFailureWaitSeconds: s.lockoutSeconds,
    maxDeltaTimeSeconds: s.sendWindowSeconds,
  } as const;
}

/** The site customers' passkeys belong to (R1-D-636): the same for every tenant of the realm. */
export interface KeycloakCustomerFactorSite {
  /** A registrable domain or a host under it, e.g. `example.in`. It can never change afterwards. */
  rpId: string;
  /** Shown by the browser, and as the issuer in an authenticator app. */
  name: string;
  /**
   * Every origin that may use the passkeys, e.g. `https://app.example.in`, or an Android app's
   * `android:apk-key-hash:…`.
   */
  origins: readonly string[];
}

/**
 * The realm's part of the second factors: Keycloak itself holds answers to this site, these origins and
 * a verified person, and an app's code to one use.
 */
export function keycloakCustomerFactorSettings(site: KeycloakCustomerFactorSite) {
  const host = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
  if (!host.test(site.rpId)) throw new RangeError("factors.rpId must be a lower-case host name");
  if (!/^[^\p{Cc}:]{1,64}$/u.test(site.name))
    throw new RangeError("factors.name must have 1 to 64 characters, and no colon");
  if (!site.origins.length) throw new RangeError("factors.origins must name an origin");
  for (const o of site.origins) {
    if (/^android:apk-key-hash:[A-Za-z0-9_-]{43}$/.test(o)) continue;
    const u = URL.canParse(o) ? new URL(o) : undefined;
    const own = u && (u.hostname === site.rpId || u.hostname.endsWith(`.${site.rpId}`));
    const safe =
      u?.protocol === "https:" || (u?.protocol === "http:" && u.hostname === "localhost");
    if (!u || u.origin !== o || !own || !safe)
      throw new RangeError(`factors.origins: ${o} is not an https origin of ${site.rpId}`);
  }
  return {
    webAuthnPolicyPasswordlessRpEntityName: site.name,
    webAuthnPolicyPasswordlessRpId: site.rpId,
    webAuthnPolicyPasswordlessExtraOrigins: [...site.origins],
    webAuthnPolicyPasswordlessSignatureAlgorithms: ["ES256", "RS256"],
    webAuthnPolicyPasswordlessAttestationConveyancePreference: "none",
    webAuthnPolicyPasswordlessRequireResidentKey: "Yes",
    webAuthnPolicyPasswordlessUserVerificationRequirement: "required",
    webAuthnPolicyPasswordlessAvoidSameAuthenticatorRegister: true,
    otpPolicyType: "totp",
    otpPolicyAlgorithm: "HmacSHA1",
    otpPolicyDigits: 6,
    otpPolicyPeriod: 30,
    otpPolicyLookAheadWindow: 1,
    otpPolicyCodeReusable: false,
  } as const;
}

/** The customer realm as configuration as code. Secrets are generated by Keycloak, never here. */
export function ipbCustomerRealm(spec: KeycloakCustomerRealmSpec): Record<string, unknown> {
  const s = customerIdentitySettings(spec.settings);
  const mapper = (name: string, protocolMapper: string, config: Record<string, string>) => ({
    name,
    protocol: "openid-connect",
    protocolMapper,
    config: { "access.token.claim": "true", "id.token.claim": "false", ...config },
  });
  const attr = (claim: string, attribute: string) =>
    mapper(claim, "oidc-usermodel-attribute-mapper", {
      "user.attribute": attribute,
      "claim.name": claim,
      "jsonType.label": "String",
      multivalued: "false",
      "userinfo.token.claim": "false",
    });
  return {
    realm: spec.realm,
    enabled: true,
    ...keycloakCustomerRealmSettings(s),
    ...(spec.factors ? keycloakCustomerFactorSettings(spec.factors) : {}),
    roles: { realm: (spec.customerRoles ?? []).map((name) => ({ name })) },
    components: {
      "org.keycloak.keys.KeyProvider": [
        {
          name: "ipb-es256",
          providerId: "ecdsa-generated",
          subComponents: {},
          config: {
            priority: ["200"],
            enabled: ["true"],
            active: ["true"],
            ecdsaEllipticCurveKey: ["P-256"],
          },
        },
      ],
    },
    clients: [
      {
        clientId: spec.apiClientId,
        protocol: "openid-connect",
        publicClient: false,
        standardFlowEnabled: false,
        implicitFlowEnabled: false,
        directAccessGrantsEnabled: true,
        serviceAccountsEnabled: false,
        frontchannelLogout: false,
        fullScopeAllowed: true,
        attributes: {
          "dpop.bound.access.tokens": "true",
          "ipb.customer.otp": "true",
          "ipb.customer.factors": spec.factors ? "true" : "false",
          "access.token.signed.response.alg": "ES256",
          "use.refresh.tokens": "true",
          "client_credentials.use_refresh_token": "false",
        },
        protocolMappers: [
          attr("tid", "tenant_id"),
          attr("ptyp", "principal_type"),
          mapper("roles", "oidc-usermodel-realm-role-mapper", {
            "claim.name": "roles",
            "jsonType.label": "String",
            multivalued: "true",
            "userinfo.token.claim": "false",
          }),
          mapper("audience", "oidc-audience-mapper", {
            "included.custom.audience": spec.audience,
          }),
        ],
      },
      {
        clientId: spec.adminClientId,
        protocol: "openid-connect",
        publicClient: false,
        standardFlowEnabled: false,
        directAccessGrantsEnabled: false,
        serviceAccountsEnabled: true,
        attributes: { "access.token.signed.response.alg": "ES256" },
      },
    ],
  };
}

export interface KeycloakCustomerIdentityOptions extends CustomerIdentityBaseOptions {
  /** Base URL, e.g. https://id.example.in (without `/realms/<realm>`). */
  baseUrl: string;
  realm: string;
  clientId: string;
  clientSecret: string;
  adminClientId: string;
  adminClientSecret: string;
  audience: string;
  jwksCacheSeconds?: number;
  allowLoopbackHttp?: boolean;
  /**
   * The site of the realm's `factors` (R1-D-636), when its realm has them: without it second factors
   * are `unsupported`. Keycloak checks an answer by the realm's own settings, never by these.
   */
  factorSite?: { rpId: string; name: string };
}

const PASSKEY_TYPE = "webauthn-passwordless";
const APP_TYPE = "otp";
const RECOVERY_TYPE = "recovery-authn-codes";
interface KcCredential {
  id: string;
  type: string;
  userLabel?: string;
  createdDate?: number;
  credentialData?: string;
}

interface KcUser {
  id: string;
  username: string;
  enabled: boolean;
  createdTimestamp?: number;
  email?: string;
  firstName?: string;
  lastName?: string;
  attributes?: Record<string, string[]>;
}

export class KeycloakCustomerIdentity extends CustomerIdentityBase {
  readonly descriptor: AdapterDescriptor = {
    port: "IDENTITY",
    adapter: "keycloak-customer",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
    capabilities: { "customer.dpopBinding": "native" },
  };
  readonly issuer: string;
  readonly signInProofTarget: DpopTarget;
  protected readonly nativeBinding = true;
  /** Codes are issued for the account, and the platform delivers them (R1-D-557). */
  protected override readonly secondLoginSupported = true;
  protected readonly verifier: TokenVerifier;
  private readonly egress: Egress;
  private adminToken: { value: string; until: number } | null = null;
  private readonly factorsOfKeycloak: FactorIdp | undefined;

  constructor(private readonly o: KeycloakCustomerIdentityOptions) {
    super(o);
    const base = o.baseUrl.replace(/\/$/, "");
    this.issuer = `${base}/realms/${o.realm}`;
    this.signInProofTarget = { htm: "POST", htu: `${this.issuer}/protocol/openid-connect/token` };
    this.egress = keycloakEgress(base, o.allowLoopbackHttp);
    this.factorsOfKeycloak = o.factorSite && this.makeFactorIdp(o.factorSite);
    this.verifier = new TokenVerifier({
      issuer: this.issuer,
      audience: o.audience,
      jwksUrl: `${this.issuer}/protocol/openid-connect/certs`,
      egress: this.egress,
      algorithms: ["ES256"],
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
        adapter: "keycloak-customer",
        detail: `${what} answered ${status}`,
        meta: { status },
      },
    );
  }

  private unavailable(cause?: unknown): never {
    throw new PortError("IPB-IDN-002", "IDENTITY", {
      adapter: "keycloak-customer",
      detail: "identity provider unavailable for new sessions",
      ...(cause ? { cause } : {}),
    });
  }

  private async token(form: Record<string, string>, dpopProof?: string): Promise<EgressResponse> {
    return this.egress(this.signInProofTarget.htu, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(dpopProof ? { dpop: dpopProof } : {}),
      },
      body: new URLSearchParams({
        client_id: this.o.clientId,
        client_secret: this.o.clientSecret,
        ...form,
      }).toString(),
    }).catch((e: unknown) => this.unavailable(e));
  }

  private async admin(): Promise<string> {
    if (this.adminToken && this.now < this.adminToken.until) return this.adminToken.value;
    const r = await this.egress(this.signInProofTarget.htu, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.o.adminClientId,
        client_secret: this.o.adminClientSecret,
      }).toString(),
    });
    if (r.status !== 200) this.fail(r.status, "admin token");
    const t = r.json<{ access_token: string; expires_in: number }>();
    this.adminToken = {
      value: t.access_token,
      until: this.now + Math.max(0, t.expires_in - 30) * 1000,
    };
    return t.access_token;
  }

  private async api<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; data: T; headers: Headers }> {
    const r = await this.egress(
      `${this.o.baseUrl.replace(/\/$/, "")}/admin/realms/${this.o.realm}${path}`,
      {
        method,
        headers: {
          authorization: `Bearer ${await this.admin()}`,
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
    if (r.status >= 300 && r.status !== 409 && r.status !== 404)
      this.fail(r.status, `${method} ${path.split("?")[0]!.split("/").slice(0, 2).join("/")}`);
    return {
      status: r.status,
      data: (r.body.byteLength ? r.json<T>() : undefined) as T,
      headers: r.headers,
    };
  }

  /**
   * The enabled account holding `login` in the tenant, by its `customer_login` attribute (the
   * username is fixed at creation, so a changed login is found here; PR-UDF-034). Accounts made
   * before 1.x of this method carry the attribute too.
   */
  private async byLogin(tenantId: string, login: string): Promise<KcUser | undefined> {
    const q = encodeURIComponent(`tenant_id:${tenantId} customer_login:${login}`);
    const { data } = await this.api<KcUser[]>(
      "GET",
      `/users?exact=true&briefRepresentation=false&q=${q}`,
    );
    return (data ?? []).find(
      (u) =>
        u.enabled &&
        u.attributes?.customer_login?.[0] === login &&
        u.attributes?.tenant_id?.[0] === tenantId,
    );
  }

  protected async resolveUser(
    tenantId: string,
    _channel: CustomerOtpChannel,
    login: string,
  ): Promise<string> {
    const found = await this.byLogin(tenantId, login);
    if (found) return found.id;
    // The login's own username may belong to an account whose login moved on; then the next.
    for (let n = 0; n < 5; n++) {
      const username = keycloakCustomerUsername(tenantId, n === 0 ? login : `${login}#${n}`);
      const created = await this.api("POST", "/users", {
        username,
        enabled: true,
        attributes: {
          tenant_id: [tenantId],
          principal_type: ["user"],
          customer_login: [login],
        },
      });
      if (created.status === 409) {
        const now = await this.byLogin(tenantId, login); // a concurrent request created it
        if (now) return now.id;
        continue;
      }
      const id = created.headers.get("location")?.split("/").pop();
      if (created.status !== 201 || !id) this.fail(created.status, "create customer");
      if (this.base.customerRoles?.length) {
        const roles = [];
        for (const name of this.base.customerRoles)
          roles.push(
            (
              await this.api<{ id: string; name: string }>(
                "GET",
                `/roles/${encodeURIComponent(name)}`,
              )
            ).data,
          );
        await this.api("POST", `/users/${id}/role-mappings/realm`, roles);
      }
      await this.accountOpened(tenantId, id);
      return id;
    }
    this.fail(409, "no free username for this login");
  }

  protected async idpSend(
    a: { tenantId: string; userId: string; login: string; channel: CustomerOtpChannel },
    dpopProof: string,
  ): Promise<{ ref: Record<string, string>; code: string }> {
    // The account's own username: fixed at creation, so it may be another login's hash.
    const username = (await this.userById(a.userId)).username;
    const r = await this.token(
      { grant_type: "password", username, ipb_otp_step: "send" },
      dpopProof,
    );
    if (r.status >= 500) this.unavailable();
    if (r.status !== 202) {
      // The realm's own brute-force protection, or a disabled account.
      if (r.status === 400 || r.status === 401)
        throw new IpbError("IPB-SEC-019", {
          detail: "the identity provider refused a code for this account now",
          meta: { reason: "idp_refused", retryAfterSeconds: 60 },
        });
      this.fail(r.status, "send code");
    }
    const b = r.json<{ ipb_otp_challenge?: unknown; ipb_otp_code?: unknown }>();
    if (typeof b.ipb_otp_challenge !== "string" || typeof b.ipb_otp_code !== "string")
      this.fail(r.status, "send code without a challenge (is the extension installed?)");
    return {
      ref: {
        challenge: b.ipb_otp_challenge as string,
        // A plain hash of the login, beside the keyed one: not once the key is in use (R1-D-656).
        ...(this.keyed ? {} : { username }),
      },
      code: b.ipb_otp_code as string,
    };
  }

  private tokens(r: EgressResponse): IdpTokens {
    const t = r.json<{
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      token_type?: string;
    }>();
    if (!t.refresh_token || t.token_type?.toLowerCase() !== "dpop")
      this.fail(r.status, "token without a DPoP binding or a refresh token");
    return { accessToken: t.access_token, refreshToken: t.refresh_token!, expiresIn: t.expires_in };
  }

  protected async idpVerify(
    c: ChallengeRecord,
    code: string,
    dpopProof: string,
  ): Promise<IdpTokens | null> {
    const r = await this.token(
      {
        grant_type: "password",
        username: c.idpRef.username ?? (await this.userById(c.userId)).username,
        ipb_otp_step: "verify",
        ipb_otp_challenge: c.idpRef.challenge!,
        ipb_otp_code: code,
      },
      dpopProof,
    );
    if (r.status >= 500) this.unavailable();
    if (r.status !== 200) return null;
    return this.tokens(r);
  }

  protected async idpRefresh(refreshToken: string, dpopProof: string): Promise<IdpTokens | null> {
    const r = await this.token(
      { grant_type: "refresh_token", refresh_token: refreshToken },
      dpopProof,
    );
    if (r.status >= 500) this.unavailable();
    if (r.status !== 200) return null;
    return this.tokens(r);
  }

  protected async idpEndSession(_userId: string, session: string): Promise<void> {
    await this.api("DELETE", `/sessions/${encodeURIComponent(session)}`);
  }

  // ---- second factors (R1-D-636): the steps of `CustomerFactors.java`, and the admin API to list -----

  protected override factorIdp(): FactorIdp | undefined {
    return this.factorsOfKeycloak;
  }

  /** One step of the extension. `null` when Keycloak refused it, for whatever reason. */
  private async factorStep(
    userId: string,
    step: string,
    form: Record<string, string | undefined>,
    dpopProof: string,
  ): Promise<Record<string, unknown> | null> {
    const { username } = await this.userById(userId);
    const given = Object.entries(form).filter((x): x is [string, string] => x[1] !== undefined);
    const r = await this.token(
      { grant_type: "password", username, ipb_otp_step: step, ...Object.fromEntries(given) },
      dpopProof,
    );
    if (r.status >= 500) this.unavailable();
    if (r.status === 202) return r.json<Record<string, unknown>>();
    // 409: two calls at once gave two factors one name.
    if ([400, 401, 409].includes(r.status)) return null;
    return this.fail(r.status, "second factor (is this version of the extension installed?)");
  }

  private readonly passkeyForm = (challenge: string, a: PasskeyAnswer) => ({
    ipb_challenge: challenge,
    ipb_credential_id: a.id,
    ipb_client_data: a.response.clientDataJSON,
    ipb_authenticator_data: a.response.authenticatorData,
    ipb_signature: a.response.signature,
    ipb_user_handle: a.response.userHandle ?? undefined,
  });

  private addedFactor(b: Record<string, unknown> | null) {
    if (!b) return null;
    if (typeof b.id !== "string") this.fail(202, "new factor without an id");
    return {
      id: b.id as string,
      ...(typeof b.recovery_code === "string" ? { recoveryCode: b.recovery_code } : {}),
    };
  }

  private async credentials(userId: string): Promise<KcCredential[]> {
    const r = await this.api<KcCredential[]>(
      "GET",
      `/users/${encodeURIComponent(userId)}/credentials`,
    );
    if (r.status !== 200) this.fail(r.status, "credentials");
    return r.data;
  }

  private makeFactorIdp(site: { rpId: string; name: string }): FactorIdp {
    const kinds: Record<string, CustomerFactorAcr> = {
      [PASSKEY_TYPE]: "passkey",
      [APP_TYPE]: "app",
    };
    return {
      site,
      account: async (tenantId, userId) => {
        const { status, data: u } = await this.api<KcUser>(
          "GET",
          `/users/${encodeURIComponent(userId)}`,
        );
        if (status === 404 || !u?.enabled || u.attributes?.tenant_id?.[0] !== tenantId)
          return undefined;
        const login = u.attributes.customer_login?.[0];
        return login ? { login } : {};
      },
      list: async (userId) => {
        const all = await this.credentials(userId);
        const factors = all.flatMap((c) => {
          const kind = kinds[c.type];
          if (!kind) return [];
          // Keycloak writes the passkey's own id as Base64; the browser as Base64url.
          const own =
            kind === "passkey" && c.credentialData
              ? (JSON.parse(c.credentialData) as { credentialId?: string }).credentialId
              : undefined;
          return {
            id: c.id,
            kind,
            ...(c.userLabel ? { label: c.userLabel } : {}),
            addedAt: new Date(c.createdDate ?? 0).toISOString(),
            ...(own ? { credentialId: Buffer.from(own, "base64").toString("base64url") } : {}),
          };
        });
        return { factors, recoveryCode: all.some((c) => c.type === RECOVERY_TYPE) };
      },
      passkeySignIn: async (userId, challenge, answer, proof) => {
        const { username } = await this.userById(userId);
        const form = Object.entries(this.passkeyForm(challenge, answer)).filter(
          (x): x is [string, string] => x[1] !== undefined,
        );
        const r = await this.token(
          {
            grant_type: "password",
            username,
            ipb_otp_step: "passkey_sign_in",
            ...Object.fromEntries(form),
          },
          proof,
        );
        if (r.status >= 500) this.unavailable();
        return r.status === 200 ? this.tokens(r) : null;
      },
      passkeyCheck: async (userId, challenge, answer, proof) =>
        (await this.factorStep(
          userId,
          "passkey_check",
          this.passkeyForm(challenge, answer),
          proof,
        )) !== null,
      passkeyAdd: async (userId, challenge, answer, label, proof) =>
        this.addedFactor(
          await this.factorStep(
            userId,
            "passkey_add",
            {
              ipb_challenge: challenge,
              ipb_client_data: answer.response.clientDataJSON,
              ipb_attestation_object: answer.response.attestationObject,
              ipb_transports: answer.response.transports?.join(","),
              ipb_label: label,
            },
            proof,
          ),
        ),
      appStart: async (userId, proof) => {
        const b = await this.factorStep(userId, "app_start", {}, proof);
        return b && { ref: String(b.ref), secret: String(b.secret) };
      },
      appAdd: async (userId, ref, code, label, proof) =>
        this.addedFactor(
          await this.factorStep(
            userId,
            "app_add",
            { ipb_ref: ref, ipb_code: code, ipb_label: label },
            proof,
          ),
        ),
      appCheck: async (userId, code, proof) =>
        (await this.factorStep(userId, "app_check", { ipb_code: code }, proof)) !== null,
      recoveryNew: async (userId, proof) => {
        const b = await this.factorStep(userId, "recovery_new", {}, proof);
        return b && String(b.recovery_code);
      },
      recoveryUse: async (userId, code, proof) => {
        const b = await this.factorStep(userId, "recovery_use", { ipb_code: code }, proof);
        return b && Number(b.removed);
      },
      remove: async (userId, factorId) => {
        const at = `/users/${encodeURIComponent(userId)}/credentials`;
        const all = await this.credentials(userId);
        const gone = all.filter((c) => kinds[c.type] && (!factorId || c.id === factorId));
        const left = all.filter((c) => kinds[c.type] && !gone.includes(c));
        // The recovery code last: until then a call that stopped half-way can be made again.
        const codes = left.length ? [] : all.filter((c) => c.type === RECOVERY_TYPE);
        for (const c of [...gone, ...codes])
          await this.api("DELETE", `${at}/${encodeURIComponent(c.id)}`);
        return gone.length;
      },
    };
  }

  protected async idpFindUser(
    tenantId: string,
    _channel: CustomerOtpChannel,
    login: string,
  ): Promise<string | undefined> {
    return (await this.byLogin(tenantId, login))?.id;
  }

  protected override async idpAccountLogin(tenantId: string, userId: string) {
    const r = await this.api<KcUser>("GET", `/users/${encodeURIComponent(userId)}`);
    const u = r.status === 404 ? undefined : r.data;
    return u?.enabled && u.attributes?.tenant_id?.[0] === tenantId
      ? u.attributes.customer_login?.[0]
      : undefined;
  }

  private async userById(userId: string): Promise<KcUser> {
    const r = await this.api<KcUser>("GET", `/users/${encodeURIComponent(userId)}`);
    if (r.status === 404 || !r.data) this.fail(404, "customer account");
    return r.data;
  }

  private async update(userId: string, rep: Record<string, unknown>, what: string): Promise<void> {
    const r = await this.egress(
      `${this.o.baseUrl.replace(/\/$/, "")}/admin/realms/${this.o.realm}/users/${encodeURIComponent(userId)}`,
      {
        method: "PUT",
        headers: {
          authorization: `Bearer ${await this.admin()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(rep),
      },
    );
    if (r.status >= 300)
      throw new PortError("IPB-PORT-002", "IDENTITY", {
        adapter: "keycloak-customer",
        detail: `${what} answered ${r.status}: ${r.text().slice(0, 200)}`,
        meta: { status: r.status },
      });
  }

  /** PR-UDF-034: `customer_login` follows the new login; the username, id and devices stay. */
  protected async idpChangeLogin(a: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    from: string;
    to: string;
  }): Promise<void> {
    const u = await this.userById(a.userId);
    await this.update(
      a.userId,
      {
        username: u.username,
        enabled: u.enabled,
        attributes: { ...(u.attributes ?? {}), customer_login: [a.to] },
      },
      "change login",
    );
  }

  /** PR-UDF-034: the account is disabled and its login cleared; its id and username stay. */
  protected override async idpUntouched(tenantId: string, userId: string): Promise<boolean> {
    const u = await this.userById(userId);
    const own = ["tenant_id", "principal_type", "customer_login"];
    if (
      !u.enabled ||
      u.attributes?.tenant_id?.[0] !== tenantId ||
      !Object.keys(u.attributes).every((k) => own.includes(k)) ||
      u.email ||
      u.firstName ||
      u.lastName
    )
      return false;
    const at = `/users/${encodeURIComponent(userId)}`;
    for (const path of ["credentials", "sessions", "federated-identity", "consents"]) {
      const { status, data } = await this.api<unknown>("GET", `${at}/${path}`);
      if (status !== 200 || !Array.isArray(data) || data.length > 0) return false;
    }
    return true;
  }

  /** PR-LD-17: `GET`, `PUT` and `DELETE /admin/realms/{realm}/users/{id}`; 404 is "no such account". */
  protected override erasureIdp(): AccountErasureIdp {
    const at = (userId: string) => `/users/${encodeURIComponent(userId)}`;
    const read = async (tenantId: string, userId: string): Promise<KcUser | undefined> => {
      const { status, data } = await this.api<KcUser>("GET", at(userId));
      // A gateway, or a realm that is not there, answers 404 too: only Keycloak's own words count.
      if (status === 404 && (data as { error?: unknown } | undefined)?.error === "User not found")
        return undefined;
      if (status !== 200 || data?.id !== userId) this.fail(status, "customer account");
      if (data.attributes?.tenant_id?.[0] !== tenantId)
        this.fail(status, "customer account of this tenant");
      return data;
    };
    return {
      account: async (tenantId, userId) => {
        const u = await read(tenantId, userId);
        if (!u) return undefined;
        if (typeof u.createdTimestamp !== "number") this.fail(200, "age of the customer account");
        return { enabled: u.enabled, createdAt: new Date(u.createdTimestamp) };
      },
      disable: async (tenantId, userId) => {
        const u = await read(tenantId, userId);
        if (!u) return;
        await this.update(
          userId,
          { username: u.username, enabled: false, attributes: u.attributes ?? {} },
          "disable customer account",
        );
        await this.api("POST", `${at(userId)}/logout`);
      },
      remove: async (tenantId, userId) => {
        if (!(await read(tenantId, userId))) return;
        const { status } = await this.api("DELETE", at(userId));
        if (status !== 204 && status !== 404) this.fail(status, "delete customer account");
      },
      endSession: (userId, session) => this.idpEndSession(userId, session),
      untouched: (tenantId, userId) => this.idpUntouched(tenantId, userId),
    };
  }

  protected async idpRetireLogin(a: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    login: string;
  }): Promise<void> {
    const u = await this.userById(a.userId);
    const attributes = { ...(u.attributes ?? {}) };
    delete attributes.customer_login;
    await this.update(
      a.userId,
      { username: u.username, enabled: false, attributes },
      "retire login",
    );
    await this.api("POST", `/users/${encodeURIComponent(a.userId)}/logout`);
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

  /** The realm settings the customer profile fixes, as Keycloak reports them. */
  async readRealmSettings(): Promise<Record<string, unknown>> {
    const r = await this.egress(
      `${this.o.baseUrl.replace(/\/$/, "")}/admin/realms/${this.o.realm}`,
      {
        headers: { authorization: `Bearer ${await this.admin()}` },
      },
    );
    if (r.status !== 200) this.fail(r.status, "GET realm");
    const realm = r.json<Record<string, unknown>>();
    return Object.fromEntries(
      Object.keys(keycloakCustomerRealmSettings(this.s)).map((k) => [k, realm[k]]),
    );
  }

  /**
   * Create or update the customer realm with a master-realm admin token (deploy jobs and tests
   * only). Fails when the Keycloak image lacks the extension. Returns the generated client secrets
   * for the SECRETS port; secrets are returned, never logged.
   */
  static async applyCustomerRealm(o: {
    baseUrl: string;
    masterAdmin: { username: string; password: string };
    spec: KeycloakCustomerRealmSpec;
    allowLoopbackHttp?: boolean;
  }): Promise<{ clientSecret: string; adminClientSecret: string }> {
    const base = o.baseUrl.replace(/\/$/, "");
    const egress = keycloakEgress(base, o.allowLoopbackHttp);
    const fail = (status: number, what: string): never => {
      throw new PortError("IPB-PORT-002", "IDENTITY", {
        adapter: "keycloak-customer",
        detail: `${what} answered ${status}`,
      });
    };
    const tr = await egress(`${base}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "admin-cli",
        username: o.masterAdmin.username,
        password: o.masterAdmin.password,
      }).toString(),
    });
    if (tr.status !== 200) fail(tr.status, "master admin token");
    const token = tr.json<{ access_token: string }>().access_token;
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const r = await egress(`${base}/admin${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (r.status >= 300)
        fail(r.status, `${method} /admin${path.split("/").slice(0, 4).join("/")}`);
      return (r.body.byteLength ? r.json<T>() : undefined) as T;
    };
    const providers = await call<{
      providers?: Record<string, { providers?: Record<string, unknown> }>;
    }>("GET", "/serverinfo");
    if (!providers.providers?.authenticator?.providers?.[KEYCLOAK_CUSTOMER_OTP_PROVIDER])
      fail(501, "this Keycloak has no ipb-customer-otp extension (infra/keycloak/customer-otp)");

    const realm = o.spec.realm;
    const s = customerIdentitySettings(o.spec.settings);
    const rep = ipbCustomerRealm(o.spec);
    const exists = await egress(`${base}/admin/realms/${realm}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (exists.status === 404) await call("POST", "/realms", rep);
    else {
      const site = exists.json<{ webAuthnPolicyPasswordlessRpId?: string }>()
        .webAuthnPolicyPasswordlessRpId;
      // Every passkey belongs to its site name: under another one none of them works again.
      if (o.spec.factors && site && site !== o.spec.factors.rpId)
        fail(409, `the realm's passkeys belong to ${site}; another factors.rpId`);
      const { roles: _r, clients: _c, components: _k, ...settings } = rep;
      await call("PUT", `/realms/${realm}`, settings);
    }
    const R = `/realms/${realm}`;

    // Attributes are admin-only (IPB-02-13); no name or email is required of a customer.
    const profile = await call<{
      attributes: Array<Record<string, unknown> & { name: string }>;
      unmanagedAttributePolicy?: string;
    }>("GET", `${R}/users/profile`);
    profile.unmanagedAttributePolicy = "ADMIN_EDIT";
    for (const a of profile.attributes)
      if (a.name === "firstName" || a.name === "lastName" || a.name === "email") delete a.required;
    await call("PUT", `${R}/users/profile`, profile);

    // The direct-grant flow: username, then the one-time code.
    const flows = await call<Array<{ id: string; alias: string }>>(
      "GET",
      `${R}/authentication/flows`,
    );
    let flow = flows.find((f) => f.alias === KEYCLOAK_CUSTOMER_FLOW);
    if (!flow) {
      await call("POST", `${R}/authentication/flows`, {
        alias: KEYCLOAK_CUSTOMER_FLOW,
        description: "Infrabyx customer sign-in: username, then a one-time code (R1-D-19)",
        providerId: "basic-flow",
        topLevel: true,
        builtIn: false,
      });
      for (const provider of ["direct-grant-validate-username", KEYCLOAK_CUSTOMER_OTP_PROVIDER])
        await call(
          "POST",
          `${R}/authentication/flows/${KEYCLOAK_CUSTOMER_FLOW}/executions/execution`,
          { provider },
        );
      flow = (
        await call<Array<{ id: string; alias: string }>>("GET", `${R}/authentication/flows`)
      ).find((f) => f.alias === KEYCLOAK_CUSTOMER_FLOW)!;
    }
    const execs = await call<
      Array<{ id: string; providerId?: string; requirement: string; authenticationConfig?: string }>
    >("GET", `${R}/authentication/flows/${KEYCLOAK_CUSTOMER_FLOW}/executions`);
    const config = { ttl: String(s.codeTtlSeconds), attempts: String(s.attemptsPerCode) };
    for (const e of execs) {
      if (e.requirement !== "REQUIRED")
        await call("PUT", `${R}/authentication/flows/${KEYCLOAK_CUSTOMER_FLOW}/executions`, {
          ...e,
          requirement: "REQUIRED",
        });
      if (e.providerId !== KEYCLOAK_CUSTOMER_OTP_PROVIDER) continue;
      if (!e.authenticationConfig)
        await call("POST", `${R}/authentication/executions/${e.id}/config`, {
          alias: `ipb-customer-otp-${e.id.slice(0, 8)}`,
          config,
        });
      else {
        const cur = await call<Record<string, unknown>>(
          "GET",
          `${R}/authentication/config/${e.authenticationConfig}`,
        );
        await call("PUT", `${R}/authentication/config/${e.authenticationConfig}`, {
          ...cur,
          config,
        });
      }
    }

    // Bind the API client to the flow; on an existing realm, bring the client's settings back too.
    const clients = await call<Array<Record<string, unknown> & { id: string; clientId: string }>>(
      "GET",
      `${R}/clients`,
    );
    const want = (rep.clients as Array<Record<string, unknown>>).find(
      (c) => c.clientId === o.spec.apiClientId,
    )!;
    const api = clients.find((c) => c.clientId === o.spec.apiClientId);
    if (api) {
      const { protocolMappers: _m, ...wanted } = want;
      await call("PUT", `${R}/clients/${api.id}`, {
        ...api,
        ...wanted,
        attributes: {
          ...(api.attributes as Record<string, string>),
          ...(want.attributes as Record<string, string>),
        },
        authenticationFlowBindingOverrides: { direct_grant: flow.id },
      });
    }
    // Keycloak's own account pages and their API: a session by code could remove a second factor there,
    // without a notice or a line in the ledger (R1-D-636). The product's pages are the only ones.
    for (const c of clients)
      if ((c.clientId === "account" || c.clientId === "account-console") && c.enabled !== false)
        await call("PUT", `${R}/clients/${c.id}`, { ...c, enabled: false });
    const id = (cid: string) => clients.find((c) => c.clientId === cid)!.id;
    const rm = id("realm-management");
    const sa = await call<{ id: string }>(
      "GET",
      `${R}/clients/${id(o.spec.adminClientId)}/service-account-user`,
    );
    const available = await call<Array<{ id: string; name: string }>>(
      "GET",
      `${R}/clients/${rm}/roles`,
    );
    await call(
      "POST",
      `${R}/users/${sa.id}/role-mappings/clients/${rm}`,
      available.filter((r) =>
        ["manage-users", "view-users", "query-users", "view-realm"].includes(r.name),
      ),
    );
    await grantAdminApiScope(call, R, id(o.spec.adminClientId));
    const secret = async (cid: string) =>
      (await call<{ value: string }>("GET", `${R}/clients/${id(cid)}/client-secret`)).value;
    return {
      clientSecret: await secret(o.spec.apiClientId),
      adminClientSecret: await secret(o.spec.adminClientId),
    };
  }
}
