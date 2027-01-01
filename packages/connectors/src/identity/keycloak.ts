// IDENTITY reference `keycloak` (PL2 plan §6.5): Keycloak 26.x over its OIDC endpoints and Admin
// REST API through the egress client. The realm is configuration as code (`ipbRealm`, applied by
// `KeycloakIdentity.applyRealm`): ES256 signing (C-12), IPB-02-03 session lifetimes, refresh-token
// rotation, brute-force protection, back-channel logout to the API, platform roles, and admin-only
// user attributes (tenant_id, principal_type, product_scope, external_id) mapped into the token.
// SCIM 2.0 operations go to the Admin API (PL2 plan A-08). RFC 8693 tokens with an `act` claim are
// unsupported on Keycloak (PL2-D-55): impersonation stays off on this adapter. `refreshSession` is the
// refresh grant under the realm's rotation (`revokeRefreshToken`, `refreshTokenMaxReuse` 0): a
// spent token is refused by Keycloak as reused, and the adapter then revokes its session (R1-D-77).
// Tenant SSO brokers (OIDC, SAML; linking only) and domain discovery go to the Admin API when the
// realm grants the admin account `manage-identity-providers` (`identityBrokers`, R1-D-78).
import { z } from "zod";
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import {
  IdpAlias,
  mfaRequiredBy,
  smsExcludedBy,
  PLATFORM_MFA_FLOOR,
  PLATFORM_ROLES,
  productRoleMfaFloor,
  isPlatformRole,
  RoleSchema,
  TENANT_ROLES,
  VerifiedDomain,
  type AdapterDescriptor,
  type IdentityFactor,
  type IdentityPasskey,
  type IdentityPasskeyEvent,
  type IdentityPasskeyEvents,
  type IdentityPort,
  type IdentityProviderInfo,
  type IdentityProviderSpec,
  type IdentityStaffMember,
  type IdentitySession,
  type FoundIdentityUser,
  type IdentityUser,
  type MfaFloor,
  type OwnSessionClaims,
  type PortHealth,
  type ProductRoleCatalogue,
  ProvisionNamedUserSchema,
  type ProvisionNamedUserSpec,
  type ProvisionUserSpec,
  type RefreshedTokens,
  type ScimOp,
  type SignInEvent,
  type VerifiedClaims,
  PLATFORM_KMS_TENANT,
} from "@infrabyx/contracts";
import { createEgress, type EgressResponse } from "../core/http.js";
import {
  assertRecentSignIn,
  brokerInfo,
  claimBroker,
  discoverBroker,
  oauthError,
  assertBrokerAddresses,
  parseBrokerSpec,
  refreshRefused,
  resolveBrokerSecret,
  TokenVerifier,
  unverifiedJwtPayload,
  type BrokerRecord,
  type BrokerSecretResolver,
  type HostLookup,
  type RevocationStore,
  type StaffClaimOptions,
  namesOf,
} from "./common.js";
import { callName, keycloakHint } from "./error-text.js";

const nameOf = (u: KcUser): string | undefined =>
  (u.attributes?.display_name?.[0] ?? u.firstName ?? "").trim() || undefined;

type Egress = ReturnType<typeof createEgress>;

/** IPB-02-03 lifetimes in seconds: tenant users, and staff/admin realms. */
export const KEYCLOAK_SESSION_PROFILES = {
  tenant: { ssoSessionIdleTimeout: 1800, ssoSessionMaxLifespan: 43_200 },
  staff: { ssoSessionIdleTimeout: 900, ssoSessionMaxLifespan: 28_800 },
} as const;

/** Realm settings the adapter applies and reads back (contract test: equal to the IPB values). */
export const KEYCLOAK_IPB_SETTINGS = {
  defaultSignatureAlgorithm: "ES256",
  accessTokenLifespan: 300,
  revokeRefreshToken: true,
  refreshTokenMaxReuse: 0,
  bruteForceProtected: true,
  failureFactor: 5,
  registrationAllowed: false,
  duplicateEmailsAllowed: false,
  loginWithEmailAllowed: true,
  sslRequired: "external",
  passwordPolicy: "length(12) and notUsername and notEmail and passwordHistory(5)",
} as const;

/**
 * The bundled breached-password list (PR-LDC-04, R1-D-83): the 10,000 most common passwords of 12
 * characters or more, lower-cased, from SecLists (MIT). The Keycloak customer image carries it at
 * `/opt/keycloak/data/password-blacklists/` (`infra/keycloak/customer-otp/password-blacklists/`),
 * where Keycloak's `passwordBlacklist` policy looks it up; nothing is fetched at runtime.
 */
export const KEYCLOAK_PASSWORD_BLACKLIST = "ipb-common-passwords.txt";
const BLACKLIST_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * The realm's password policy: the IPB floor, plus `passwordBlacklist(<file>)` when the realm names
 * a list the Keycloak server holds (IPB-02; PR-LDC-04, R1-D-83).
 */
export function keycloakPasswordPolicy(passwordBlacklist?: string): string {
  if (passwordBlacklist === undefined) return KEYCLOAK_IPB_SETTINGS.passwordPolicy;
  if (!BLACKLIST_FILE.test(passwordBlacklist) || passwordBlacklist.includes(".."))
    throw new RangeError("passwordBlacklist is a file name of A-Z a-z 0-9 . _ -");
  return `${KEYCLOAK_IPB_SETTINGS.passwordPolicy} and passwordBlacklist(${passwordBlacklist})`;
}

/** Realm role every MFA-required role carries as a composite (filtered out of `roles` by RoleSchema). */
export const KEYCLOAK_MFA_MARKER_ROLE = "ipb-mfa-required";
const MFA_MARKER_ROLE = KEYCLOAK_MFA_MARKER_ROLE;
/**
 * Required actions that enrol a second factor other than SMS (PR-FBX-49): Keycloak's TOTP and
 * WebAuthn enrolment. Keycloak itself has no SMS authenticator; a realm that adds one through an
 * extension still enrols an SMS-excluded role (`MfaFloor.smsExcludedRoles`) with one of these.
 */
export const KEYCLOAK_NON_SMS_ENROLMENT_ACTIONS: readonly string[] = [
  "CONFIGURE_TOTP",
  "webauthn-register",
  "webauthn-register-passwordless",
];
/** RFC 8176 `amr` values set on the flow executions the platform uses. */
const AMR_REFERENCES: Readonly<Record<string, string>> = {
  "auth-username-password-form": "pwd",
  "direct-grant-validate-password": "pwd",
  "auth-otp-form": "otp",
  "direct-grant-validate-otp": "otp",
  "webauthn-authenticator": "hwk",
  "webauthn-authenticator-passwordless": "hwk",
};

export interface KeycloakRealmSpec {
  realm: string;
  /** IPB-02-03 profile: `staff` for realms of PLT_ and OPS_ staff (15 min idle, 8 h absolute). */
  profile: "tenant" | "staff";
  /**
   * The API client: authorisation code + PKCE, client credentials, back-channel logout. On every
   * `applyRealm` run its redirect URIs and web origins (and, when given, its post-logout redirect
   * URIs) are set to exactly these (DEV-LOCAL-01, R1-D-290). With `applyRealm`'s `localOnly` or
   * `strictRedirects`, `realmRedirectProblem` refuses a wildcard, a fragment, user info or plain
   * HTTP off loopback first; without them the lists are applied as given, as before.
   */
  apiClient: {
    clientId: string;
    redirectUris: readonly string[];
    /** RP-initiated logout targets (`post.logout.redirect.uris`). Omitted, left as the realm has them. */
    postLogoutRedirectUris?: readonly string[];
    /**
     * CORS origins. Omitted: `+` (Keycloak's origins of the redirect URIs), or with `localOnly`
     * the exact origins of the redirect and post-logout URIs, listed.
     */
    webOrigins?: readonly string[];
    backchannelLogoutUrl?: string;
    /**
     * Refuse an authorisation request that your server did not push first (RFC 9126, PAR; PR-LDC-86).
     * In an ordinary request the browser can take `max_age` or `acr_values` out. Turn it on only when
     * every sign-in of the product pushes. Omitted, left as the realm has it.
     */
    requirePushedRequests?: boolean;
  };
  /** Service account the adapter uses for the Admin API. */
  adminClientId: string;
  /** Audience the API accepts (`aud`). */
  audience: string;
  /** Passkeys first (IPB-02-01, `int.identity.passkeys.enabled`). */
  passkeys: boolean;
  /**
   * The user name is the address and follows it; `changeEmail` needs it (PR-LDC-93). An account with
   * another name, made by hand, then signs in with its address only. Default: as the realm has it.
   */
  emailAsUsername?: boolean;
  /** WebAuthn relying party id (AUTH_PASSKEYS_RP_ID). */
  rpId?: string;
  /** Product roles to create beside the platform floor (e.g. FBX_CREDIT_HEAD). */
  productRoles?: readonly string[];
  /**
   * The product's MFA floor (`mfaFloor` from `@infrabyx/contracts`; PR-FBX-49): every role on it
   * carries the MFA marker role as a composite, exactly as the platform floor's roles do. Omitted,
   * the platform floor applies. Every role on a product floor must be a role of this realm
   * (`productRoles`, the platform's or the tenant's), so a typo fails the deployment instead of
   * leaving a role unguarded. Pass the same floor to `KeycloakIdentityOptions.mfaFloor`.
   */
  mfaFloor?: MfaFloor;
  /**
   * The product's declared roles (`defineProductRoles`; Finbyx PR-FBX-945, R1-D-468): each is
   * created beside `productRoles`, with its label as the description, and every role declared
   * `mfa` (a checker floor always is) joins the MFA floor (`productRoleMfaFloor`). Assignment stays
   * at the IdP, as for `ORG_*` roles. Pass the same catalogue to `KeycloakIdentityOptions` and to
   * the kernel (`PgKernelOptions.productRoles`).
   */
  productRoleCatalogue?: ProductRoleCatalogue;
  /**
   * Refuse passwords on a list the Keycloak server holds in `data/password-blacklists/`, usually
   * `KEYCLOAK_PASSWORD_BLACKLIST` on the Keycloak customer image (PR-LDC-04, R1-D-83). Omitted, the
   * policy stays length, username, email and history only. Keycloak refuses the realm when the file
   * is missing, so set it only where the server carries the list.
   */
  passwordBlacklist?: string;
  /**
   * Let the admin service account manage identity-provider brokers (`manage-identity-providers`,
   * `view-identity-providers`; PR-LDC-09, R1-D-78). Off by default: only a product that offers
   * tenant SSO turns it on.
   */
  identityBrokers?: boolean;
  /**
   * Keep sign-in, failed sign-in and sign-out events for this many days (1 to 30) and let the admin
   * service account read them, for `signInHistory` (EquatorCl PR-EQ-015, R1-D-555). Keycloak stores
   * the IP address with each event. 0 turns the events off again; omitted, the realm is left as it is.
   */
  signInEventDays?: number;
  /**
   * Keep an event each time a person adds or removes a passkey or another credential, and let the
   * admin service account read them, for `passkeyEventsOf` (`StaffKeys`; owner answer #347 (1)). On
   * by default in a realm with the `staff` profile. They are kept for `signInEventDays`, or for 7
   * days without it. Where that is omitted or 0 and the realm holds events already, `applyRealm` only
   * adds these two kinds and changes no period; under 3 hours they are not read (`not_enabled`). Keycloak stores the IP address with each event.
   */
  passkeyEvents?: boolean;
  /**
   * Keycloak's own pages (password, second factor, required actions, account) in the product's
   * colours, logo, name and languages (EquatorCl PR-EQ-031, R1-D-567). Omitted, the realm keeps
   * the look, name and languages it has. Needs the `infrabyx` theme, which the Keycloak customer
   * image carries (`infra/keycloak/customer-otp`).
   */
  pages?: KeycloakPages;
  /**
   * The `aal3` level that staff elevation asks for (PR-EQ-028, PR-EQ-031; R1-D-567): a sign-in with
   * `acr_values=aal3` asks, every time, for a passkey of one of these hardware models, and only then
   * does the token say `acr: aal3`. Staff realms only, since the list then binds every passkey of
   * the realm. The list holds the AAGUIDs of the models the operator issues; Keycloak must also
   * trust their makers' attestation roots (`KC_TRUSTSTORE_PATHS`), or it refuses the key. Give a
   * person the `webauthn-register-passwordless` required action to enrol. Omitted, nothing changes.
   */
  hardwarePasskeys?: { aaguids: readonly string[] };
  /**
   * The realm's own second factor after a sign-in at a tenant's own provider (PR-LDC-86), for
   * connections with `freshSignIn`; needs `identityBrokers`. The numbers are the realm's levels of
   * authentication (`acr.loa.map`) at which each is asked: a one-time code, and a passkey with user
   * check. It is asked every time such a level is asked for, and never at an ordinary sign-in. A
   * person without that factor stays at the first level and is offered no enrolment. `applyRealm`
   * builds the flow and binds it to those connections. Omitted, nothing changes. The level (`acr`) is
   * the proof; with it a step-up needs a pushed request that asked for an age, and `assertRecentSignIn`.
   */
  brokerSecondFactor?: { oneTimeCode?: number; passkey?: number };
  /**
   * The token says how somebody came (OperationsHub PR-OH-58): `amr` is `hwk` after a sign-in with a
   * passkey alone, and `pwd` only where a password was typed. Without it Keycloak 26.8 says `pwd` for
   * both. `hwk` names any passkey, also one that syncs between devices; for a key of the operator's
   * own models see `hardwarePasskeys`, which has its own flow and cannot be joined with this one.
   * Needs `passkeys: true`. `applyRealm` builds the flow `KEYCLOAK_PASSKEY_FLOW`, binds it to the
   * realm, and switches the set-up of a passkey and of an authenticator app on.
   *
   * `recoveryCodes` lets one of a person's recovery codes stand where the app's code is asked, and
   * switches their set-up on. The token then says `recovery`, which is no second factor for a role
   * on the MFA floor (IPB-02-02 names a passkey, an app and a hardware key): the person gets in and
   * sets a new factor up. Omitted, nothing changes.
   */
  passkeyProof?: { recoveryCodes?: boolean };
  /**
   * People of this realm have a user name and no mail address (PR-OH-58), as `provisionNamedUser`
   * makes them: the address is not compulsory and only an administrator may set one, nobody signs in
   * with an address, and the page for a forgotten password, which writes to one, is off. An account
   * whose user name is its address signs in as before. Not with `emailAsUsername`. Omitted, nothing
   * changes.
   */
  accountsWithoutEmail?: boolean;
}

const keepsPasskeyEvents = (spec: KeycloakRealmSpec): boolean =>
  spec.passkeyEvents ?? spec.profile === "staff";

function eventSettings(spec: KeycloakRealmSpec): Record<string, unknown> {
  const days = spec.signInEventDays;
  const keys = keepsPasskeyEvents(spec);
  if (days === undefined && !keys) return {};
  if (!days && !keys) return { eventsEnabled: false };
  return {
    eventsEnabled: true,
    eventsExpiration: (days || PASSKEY_EVENT_DAYS) * 86_400,
    enabledEventTypes: [
      ...(days ? Object.keys(SIGN_IN_EVENTS) : []),
      ...(keys ? Object.keys(PASSKEY_EVENTS) : []),
    ],
  };
}

const PUSHED_ONLY = "require.pushed.authorization.requests";

/** The browser flow of a realm with `hardwarePasskeys`. */
export const KEYCLOAK_STAFF_FLOW = "ipb-staff-browser";

/** The browser flow of a realm with `passkeyProof`. */
export const KEYCLOAK_PASSKEY_FLOW = "ipb-passkey-browser";
/** What `amr` says after a recovery code; no second factor in `mfa` or on the MFA floor. */
export const KEYCLOAK_RECOVERY_AMR = "recovery";

const AAGUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function hardwarePasskeySettings(spec: KeycloakRealmSpec): Record<string, unknown> {
  const aaguids = spec.hardwarePasskeys?.aaguids;
  if (!aaguids) return {};
  if (spec.profile !== "staff")
    throw new TypeError("hardwarePasskeys is for a realm with the staff profile");
  // All zeros is what a key that will not name its model sends.
  if (aaguids.length === 0 || !aaguids.every((a) => AAGUID.test(a) && /[1-9a-f]/.test(a)))
    throw new RangeError("hardwarePasskeys.aaguids is a list of lower-case, non-zero AAGUIDs");
  return {
    webAuthnPolicyPasswordlessAttestationConveyancePreference: "direct",
    webAuthnPolicyPasswordlessAcceptableAaguids: [...aaguids],
    attributes: { "acr.loa.map": JSON.stringify({ aal1: 1, aal3: 3 }) },
  };
}

type FlowStep = {
  requirement: "REQUIRED" | "ALTERNATIVE" | "CONDITIONAL";
  provider?: string;
  config?: Record<string, string>;
  flow?: string;
  steps?: FlowStep[];
};

const levelOf = (n: number, maxAge: number): FlowStep => ({
  requirement: "REQUIRED",
  provider: "conditional-level-of-authentication",
  config: { "loa-condition-level": String(n), "loa-max-age": String(maxAge) },
});
const CONFIGURED: FlowStep = { requirement: "REQUIRED", provider: "conditional-user-configured" };

/**
 * Keycloak's own sign-in (cookie, SSO, password, then the second factor a person has) as level 1,
 * and the hardware passkey as level 3. Level 3 has no lifetime (`loa-max-age` 0), so a passkey shown
 * earlier in the session never counts again. A person with no such passkey stays at level 1.
 */
function staffFlowSteps(sessionSeconds: number): FlowStep[] {
  return [
    { requirement: "ALTERNATIVE", provider: "auth-cookie" },
    { requirement: "ALTERNATIVE", provider: "identity-provider-redirector" },
    {
      requirement: "ALTERNATIVE",
      flow: `${KEYCLOAK_STAFF_FLOW} forms`,
      steps: [
        {
          requirement: "CONDITIONAL",
          flow: `${KEYCLOAK_STAFF_FLOW} level 1`,
          steps: [
            levelOf(1, sessionSeconds),
            { requirement: "REQUIRED", provider: "auth-username-password-form" },
            {
              requirement: "CONDITIONAL",
              flow: `${KEYCLOAK_STAFF_FLOW} second factor`,
              steps: [CONFIGURED, { requirement: "REQUIRED", provider: "auth-otp-form" }],
            },
          ],
        },
        {
          requirement: "CONDITIONAL",
          flow: `${KEYCLOAK_STAFF_FLOW} level 3`,
          steps: [
            levelOf(3, 0),
            CONFIGURED,
            { requirement: "REQUIRED", provider: "webauthn-authenticator-passwordless" },
          ],
        },
      ],
    },
  ];
}

/**
 * Keycloak's own sign-in, where the page that takes a password takes a passkey too. Which of the two
 * it was is asked afterwards, and each answer leaves its own reference: the page itself has none.
 */
function passkeyFlowSteps(spec: KeycloakRealmSpec): FlowStep[] | null {
  const want = spec.passkeyProof;
  if (!want) return null;
  if (!spec.passkeys) throw new TypeError("passkeyProof needs passkeys");
  if (spec.hardwarePasskeys)
    throw new TypeError("passkeyProof and hardwarePasskeys each have a flow of their own");
  const maxAge = String(KEYCLOAK_SESSION_PROFILES[spec.profile].ssoSessionMaxLifespan);
  const says = (amr: string) => ({
    "default.reference.value": amr,
    "default.reference.maxAge": maxAge,
  });
  const used = (credentials: string, included: boolean): FlowStep => ({
    requirement: "REQUIRED",
    provider: "conditional-credential",
    config: { credentials, included: String(included) },
  });
  const proof = (name: string, credentials: string, amr: string): FlowStep => ({
    requirement: "CONDITIONAL",
    flow: `${KEYCLOAK_PASSKEY_FLOW} ${name}`,
    steps: [
      used(credentials, true),
      { requirement: "REQUIRED", provider: "allow-access-authenticator", config: says(amr) },
    ],
  });
  return [
    { requirement: "ALTERNATIVE", provider: "auth-cookie" },
    { requirement: "ALTERNATIVE", provider: "identity-provider-redirector" },
    {
      requirement: "ALTERNATIVE",
      flow: `${KEYCLOAK_PASSKEY_FLOW} forms`,
      steps: [
        { requirement: "REQUIRED", provider: "auth-username-password-form" },
        proof("came with a passkey", "webauthn-passwordless", "hwk"),
        proof("came with a password", "password", "pwd"),
        {
          requirement: "CONDITIONAL",
          flow: `${KEYCLOAK_PASSKEY_FLOW} second factor`,
          steps: [
            CONFIGURED,
            used("webauthn-passwordless", false),
            { requirement: "ALTERNATIVE", provider: "auth-otp-form", config: says("otp") },
            ...(want.recoveryCodes
              ? [
                  {
                    requirement: "ALTERNATIVE" as const,
                    provider: "auth-recovery-authn-code-form",
                    config: says(KEYCLOAK_RECOVERY_AMR),
                  },
                ]
              : []),
          ],
        },
      ],
    },
  ];
}

const ownReference = (s: FlowStep): boolean =>
  s.config?.["default.reference.value"] !== undefined || (s.steps ?? []).some(ownReference);

/** The flow after a sign-in at a tenant's own provider, with `brokerSecondFactor`. */
export const KEYCLOAK_BROKER_FACTOR_FLOW = "ipb-after-broker";
/** Its description once it is whole; `applyRealm` writes it last, and no connection is bound before. */
export const KEYCLOAK_BROKER_FACTOR_READY =
  "IPB tenant SSO: the realm's own second factor after a tenant's provider";
const FLOW_BEING_BUILT = "IPB: being built, not for use";

function brokerFactorSteps(spec: KeycloakRealmSpec): FlowStep[] | null {
  const want = spec.brokerSecondFactor;
  if (!want) return null;
  if (!spec.identityBrokers) throw new TypeError("brokerSecondFactor needs identityBrokers");
  const levels = [want.oneTimeCode, want.passkey].filter((n) => n !== undefined);
  if (levels.length === 0 || !levels.every((n) => Number.isInteger(n) && n >= 2 && n <= 9))
    throw new RangeError(
      "brokerSecondFactor has at least one level, each a whole number from 2 to 9",
    );
  if (
    want.oneTimeCode !== undefined &&
    want.passkey !== undefined &&
    want.passkey <= want.oneTimeCode
  )
    throw new RangeError("brokerSecondFactor.passkey is a higher level than oneTimeCode");
  // There level 3 is `aal3`, which only a listed hardware passkey may give.
  if (spec.hardwarePasskeys && (want.oneTimeCode ?? 0) >= 3)
    throw new RangeError(
      "brokerSecondFactor.oneTimeCode is below 3 in a realm with hardwarePasskeys",
    );
  const ask = (name: string, level: number, provider: string): FlowStep => ({
    requirement: "CONDITIONAL",
    flow: `${KEYCLOAK_BROKER_FACTOR_FLOW} ${name}`,
    steps: [levelOf(level, 0), CONFIGURED, { requirement: "REQUIRED", provider }],
  });
  return [
    // While no level is asked for and none is reached, Keycloak counts the first condition as met:
    // without this one, every ordinary sign-in would ask for the code.
    {
      requirement: "CONDITIONAL",
      flow: `${KEYCLOAK_BROKER_FACTOR_FLOW} signed-in`,
      steps: [levelOf(1, 0), { requirement: "REQUIRED", provider: "allow-access-authenticator" }],
    },
    ...(want.oneTimeCode === undefined ? [] : [ask("code", want.oneTimeCode, "auth-otp-form")]),
    ...(want.passkey === undefined
      ? []
      : [ask("passkey", want.passkey, "webauthn-authenticator-passwordless")]),
  ];
}

export interface KeycloakPages {
  /** The name people read above the form, 1 to 60 characters; plain text. */
  displayName: string;
  /**
   * The languages the product has approved, by Keycloak's locale codes (`en`, `hi`). With one
   * language no language menu is shown. Keycloak has no text of its own in an Indian language:
   * put the product's approved file in `brand/messages/`, or the pages fall back to English.
   */
  languages: readonly string[];
  /** Default: the first language. */
  defaultLanguage?: string;
}

/** The theme of the Keycloak customer image that reads a product's `brand/` folder (PR-EQ-031). */
export const KEYCLOAK_THEME = "infrabyx";

/** The realm fields of `pages`; a value Keycloak would show or accept wrongly is refused first. */
export function keycloakPageSettings(p: KeycloakPages): Record<string, unknown> {
  const name = p.displayName.trim();
  if (name.length < 1 || name.length > 60 || /[<>&\p{Cc}]/u.test(name))
    throw new RangeError("pages.displayName is 1 to 60 characters of plain text");
  if (
    p.languages.length === 0 ||
    new Set(p.languages).size !== p.languages.length ||
    !p.languages.every((l) => /^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(l))
  )
    throw new RangeError("pages.languages is a list of different locale codes, such as en or hi");
  const fallback = p.defaultLanguage ?? p.languages[0]!;
  if (!p.languages.includes(fallback))
    throw new RangeError("pages.defaultLanguage is not one of pages.languages");
  return {
    displayName: name,
    // Keycloak shows this one first if it is set, as HTML.
    displayNameHtml: "",
    loginTheme: KEYCLOAK_THEME,
    accountTheme: KEYCLOAK_THEME,
    internationalizationEnabled: true,
    supportedLocales: [...p.languages],
    defaultLocale: fallback,
  };
}

/** The events `signInHistory` reads, and the only ones the realm then keeps. */
const SIGN_IN_EVENTS = { LOGIN: "signed_in", LOGIN_ERROR: "failed", LOGOUT: "signed_out" } as const;
/** What Keycloak writes when a person adds or removes a credential of their own. */
const PASSKEY_EVENTS = { UPDATE_CREDENTIAL: "added", REMOVE_CREDENTIAL: "removed" } as const;
/** How long a realm keeps them when it keeps no sign-in events: the job that reads them is hourly. */
const PASSKEY_EVENT_DAYS = 7;
const PASSKEY_KINDS: Readonly<Record<string, IdentityPasskey["kind"]>> = {
  "webauthn-passwordless": "passkey",
  webauthn: "second_factor",
};
const EVENT_PAGE = 100;
const EVENT_PAGES = 20;
/** An hourly read, its hour of overlap, and an hour for a late run. */
const PASSKEY_EVENT_MIN_MS = 3 * 3_600_000;
/** How recent a sign-in must be before a person may remove a factor (IPB-02-02). */
const REMOVE_FACTOR_MAX_AGE_SECONDS = 300;
const HISTORY_MAX = 200;

/** Keycloak broker config keys the adapter owns (R1-D-78): owner tenant, domains, source URL. */
export const KEYCLOAK_BROKER_KEYS = {
  tenant: "ipb.tenant_id",
  domains: "ipb.domains",
  source: "ipb.source_url",
} as const;

/**
 * The first-broker-login flow of every managed broker (R1-D-78): linking only. It finds the
 * existing account of the brokered identity (refused when there is none) and links it after its
 * user signs in to it again. No `idp-create-user-if-unique`, no `idp-review-profile`, no
 * automatic linking. `applyRealm` creates it with `identityBrokers` and removes anything else.
 */
export const KEYCLOAK_BROKER_LINK_FLOW = "ipb-broker-link-only";
export const KEYCLOAK_BROKER_LINK_EXECUTIONS = [
  "idp-detect-existing-broker-user",
  "idp-username-password-form",
] as const;

/** The access-token claim naming the broker a session signed in with (session note mapper). */
/**
 * The `uid` claim (PR-EQ-010, R1-D-378): the admin-only `user_id` attribute, the user's
 * `tenancy.user` id, on the API client's tokens. `applyRealm` adds it to a realm applied before.
 */
export const KEYCLOAK_UID_CLAIM_MAPPER = {
  name: "uid",
  protocol: "openid-connect",
  protocolMapper: "oidc-usermodel-attribute-mapper",
  config: {
    "access.token.claim": "true",
    "id.token.claim": "true",
    "user.attribute": "user_id",
    "claim.name": "uid",
    "jsonType.label": "String",
    multivalued: "false",
    "userinfo.token.claim": "false",
  },
} as const;

export const KEYCLOAK_BROKER_CLAIM_MAPPER = {
  name: "idp",
  protocol: "openid-connect",
  protocolMapper: "oidc-usersessionmodel-note-mapper",
  config: {
    "user.session.note": "identity_provider",
    "claim.name": "idp",
    "jsonType.label": "String",
    "access.token.claim": "true",
    "id.token.claim": "false",
    "userinfo.token.claim": "false",
  },
} as const;

/** Hosts plain HTTP may reach, and the only hosts a `localOnly` realm may name. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Why `realmRedirectProblem` refuses a URI: the field and the problem, never the URI itself. */
export interface RealmRedirectProblem {
  field: "redirectUris" | "postLogoutRedirectUris" | "webOrigins";
  index: number;
  problem:
    | "unparsable"
    | "scheme"
    | "wildcard"
    | "fragment"
    | "userinfo"
    | "http_off_loopback"
    | "not_local"
    | "not_origin"
    | "duplicate";
}

/** The exact origins of the spec's redirect and post-logout URIs (what Keycloak's `+` stands for). */
export function realmWebOrigins(apiClient: KeycloakRealmSpec["apiClient"]): string[] {
  if (apiClient.webOrigins) return [...apiClient.webOrigins];
  const out = new Set<string>();
  for (const u of [...apiClient.redirectUris, ...(apiClient.postLogoutRedirectUris ?? [])])
    out.add(new URL(u).origin);
  return [...out];
}

/**
 * Null when the API client's redirect, post-logout and web-origin lists are admitted, else the
 * first problem (DEV-LOCAL-01, R1-D-290): never wider than declared. Each URI is an absolute
 * `https:` (or loopback `http:`) URL with a host, no `*` anywhere, no fragment and no user info;
 * each web origin is an origin only (no path, never `*` or `+`); a list has no duplicate; with
 * `localOnly` every host is `localhost`, `127.0.0.1` or `[::1]`.
 */
export function realmRedirectProblem(
  apiClient: KeycloakRealmSpec["apiClient"],
  o: { localOnly?: boolean } = {},
): RealmRedirectProblem | null {
  const lists: Array<[RealmRedirectProblem["field"], readonly string[] | undefined]> = [
    ["redirectUris", apiClient.redirectUris],
    ["postLogoutRedirectUris", apiClient.postLogoutRedirectUris],
    ["webOrigins", apiClient.webOrigins],
  ];
  for (const [field, list] of lists) {
    if (!list) continue;
    const seen = new Set<string>();
    for (const [index, raw] of list.entries()) {
      const fail = (problem: RealmRedirectProblem["problem"]) => ({ field, index, problem });
      if (typeof raw !== "string" || raw.includes("*") || raw === "+")
        return fail(typeof raw === "string" ? "wildcard" : "unparsable");
      if (seen.has(raw)) return fail("duplicate");
      seen.add(raw);
      let u: URL;
      try {
        u = new URL(raw);
      } catch {
        return fail("unparsable");
      }
      if (u.protocol !== "https:" && u.protocol !== "http:") return fail("scheme");
      if (!u.hostname) return fail("unparsable");
      if (u.username || u.password) return fail("userinfo");
      if (raw.includes("#")) return fail("fragment");
      const loopback = LOOPBACK_HOSTS.has(u.hostname);
      if (u.protocol === "http:" && !loopback) return fail("http_off_loopback");
      if (o.localOnly && !loopback) return fail("not_local");
      if (field === "webOrigins" && raw !== u.origin) return fail("not_origin");
    }
  }
  return null;
}

/**
 * The MFA floor a realm and its adapter apply: the product's floor (default the platform's) with
 * the catalogue's `mfa` roles added (R1-D-468).
 */
export function realmMfaFloor(
  floor: MfaFloor | undefined,
  catalogue: ProductRoleCatalogue | undefined,
): MfaFloor {
  const base = floor ?? PLATFORM_MFA_FLOOR;
  return catalogue ? productRoleMfaFloor(catalogue, base) : base;
}

/** The realm as configuration as code (PL2 plan §6.5). Secrets are generated by Keycloak, never here. */
export function ipbRealm(spec: KeycloakRealmSpec): Record<string, unknown> {
  const catalogue = spec.productRoleCatalogue;
  const eventDays = spec.signInEventDays;
  if (
    eventDays !== undefined &&
    !(Number.isInteger(eventDays) && eventDays >= 0 && eventDays <= 30)
  )
    throw new RangeError("signInEventDays is a whole number from 0 to 30");
  const roles = [
    ...new Set([
      ...PLATFORM_ROLES,
      ...TENANT_ROLES,
      ...(spec.productRoles ?? []),
      ...(catalogue?.names ?? []),
    ]),
  ];
  const floor = realmMfaFloor(spec.mfaFloor, catalogue);
  const description = (name: string): { description?: string } =>
    catalogue && Object.prototype.hasOwnProperty.call(catalogue.roles, name)
      ? { description: catalogue.roles[name]!.label }
      : {};
  for (const r of floor.roles)
    if (!roles.includes(r))
      throw new TypeError(
        `ipbRealm: MFA floor role ${r} is not a role of realm ${spec.realm}; add it to productRoles`,
      );
  const mapper = (name: string, protocolMapper: string, config: Record<string, string>) => ({
    name,
    protocol: "openid-connect",
    protocolMapper,
    config: { "access.token.claim": "true", "id.token.claim": "true", ...config },
  });
  const attr = (claim: string, attribute: string, multivalued = false) =>
    mapper(claim, "oidc-usermodel-attribute-mapper", {
      "user.attribute": attribute,
      "claim.name": claim,
      "jsonType.label": "String",
      multivalued: String(multivalued),
      "userinfo.token.claim": "false",
    });
  return {
    realm: spec.realm,
    enabled: true,
    ...KEYCLOAK_IPB_SETTINGS,
    passwordPolicy: keycloakPasswordPolicy(spec.passwordBlacklist),
    ...KEYCLOAK_SESSION_PROFILES[spec.profile],
    ...(spec.pages ? keycloakPageSettings(spec.pages) : {}),
    permanentLockout: false,
    waitIncrementSeconds: 60,
    maxFailureWaitSeconds: 900,
    verifyEmail: false,
    ...eventSettings(spec),
    resetPasswordAllowed: spec.accountsWithoutEmail !== true,
    ...(spec.accountsWithoutEmail ? { loginWithEmailAllowed: false } : {}),
    editUsernameAllowed: false,
    ...(spec.emailAsUsername !== undefined
      ? { registrationEmailAsUsername: spec.emailAsUsername }
      : {}),
    rememberMe: false,
    otpPolicyType: "totp",
    otpPolicyAlgorithm: "HmacSHA1",
    otpPolicyDigits: 6,
    otpPolicyPeriod: 30,
    // The step beside the present one too, as RFC 6238 and the customers' realm (#365, R1-D-659).
    otpPolicyLookAheadWindow: 1,
    otpPolicyCodeReusable: false,
    webAuthnPolicyPasswordlessRpId: spec.rpId ?? "",
    webAuthnPolicyPasswordlessUserVerificationRequirement: "required",
    // WebAuthn's own word. Keycloak 26.8 hands this text to the browser as it stands, and a browser
    // takes one it does not know ("Yes") for no wish at all: the key might not be found again on the
    // sign-in page, where nobody has typed a name yet (PR-OH-58).
    webAuthnPolicyPasswordlessResidentKey: "required",
    webAuthnPolicyPasswordlessPasskeysEnabled: spec.passkeys,
    webAuthnPolicyRpId: spec.rpId ?? "",
    webAuthnPolicySignatureAlgorithms: ["ES256"],
    ...hardwarePasskeySettings(spec),
    roles: {
      realm: [
        { name: MFA_MARKER_ROLE, description: "IPB-02-02 marker; not a platform role" },
        ...roles.map((name) =>
          mfaRequiredBy(floor, [name])
            ? {
                name,
                ...description(name),
                composite: true,
                composites: { realm: [MFA_MARKER_ROLE] },
              }
            : { name, ...description(name) },
        ),
      ],
    },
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
        clientId: spec.apiClient.clientId,
        protocol: "openid-connect",
        publicClient: false,
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        directAccessGrantsEnabled: false,
        serviceAccountsEnabled: true,
        frontchannelLogout: false,
        redirectUris: [...spec.apiClient.redirectUris],
        webOrigins: [...(spec.apiClient.webOrigins ?? ["+"])],
        attributes: {
          ...(spec.apiClient.postLogoutRedirectUris
            ? { "post.logout.redirect.uris": spec.apiClient.postLogoutRedirectUris.join("##") }
            : {}),
          ...(spec.apiClient.requirePushedRequests !== undefined
            ? { [PUSHED_ONLY]: String(spec.apiClient.requirePushedRequests) }
            : {}),
          "pkce.code.challenge.method": "S256",
          "access.token.signed.response.alg": "ES256",
          "id.token.signed.response.alg": "ES256",
          "use.refresh.tokens": "true",
          "client_credentials.use_refresh_token": "false",
          "backchannel.logout.session.required": "true",
          "backchannel.logout.revoke.offline.tokens": "true",
          ...(spec.apiClient.backchannelLogoutUrl
            ? { "backchannel.logout.url": spec.apiClient.backchannelLogoutUrl }
            : {}),
        },
        protocolMappers: [
          attr("tid", "tenant_id"),
          attr("uid", "user_id"),
          attr("ptyp", "principal_type"),
          attr("product_scope", "product_scope", true),
          mapper("roles", "oidc-usermodel-realm-role-mapper", {
            "claim.name": "roles",
            "jsonType.label": "String",
            multivalued: "true",
            "userinfo.token.claim": "false",
          }),
          mapper("amr", "oidc-amr-mapper", {}),
          mapper("audience", "oidc-audience-mapper", {
            "included.custom.audience": spec.audience,
            "id.token.claim": "false",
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

export interface KeycloakIdentityOptions extends StaffClaimOptions {
  /** Base URL, e.g. https://id.example.in (AUTH_ISSUER_URL without `/realms/<realm>`). */
  baseUrl: string;
  realm: string;
  /** API client (AUTH_CLIENT_ID; secret from AUTH_CLIENT_SECRET). */
  clientId: string;
  clientSecret: string;
  /** Admin service account (AUTH_ADMIN_CLIENT_ID; secret from AUTH_ADMIN_CLIENT_SECRET). */
  adminClientId: string;
  adminClientSecret: string;
  audience: string;
  revocations: RevocationStore;
  jwksCacheSeconds?: number;
  /** Required action that enrols MFA (default CONFIGURE_TOTP; passkey realms may use webauthn-register-passwordless). */
  mfaEnrolmentAction?: string;
  /**
   * The product's MFA floor (PR-FBX-49), the same one the realm was applied with: a user holding a
   * role on it gets the MFA enrolment action on creation and when a sync gives them the role, and
   * `requireMfaEnrolment` finds those who still lack a factor. For a role in `smsExcludedRoles`
   * the enrolment action is never an SMS one (`KEYCLOAK_NON_SMS_ENROLMENT_ACTIONS`). Omitted, the
   * platform floor applies.
   */
  mfaFloor?: MfaFloor;
  /**
   * The product's declared roles (R1-D-468), the same catalogue the realm was applied with: its
   * `mfa` roles join `mfaFloor` for enrolment and `requireMfaEnrolment`.
   */
  productRoleCatalogue?: ProductRoleCatalogue;
  /**
   * Resolves identity-provider client secrets by SECRETS reference (R1-D-78); without it, OIDC
   * brokers are refused with IPB-PORT-001.
   */
  resolveSecret?: BrokerSecretResolver;
  /** Resolves a tenant provider's host names for the private-address check (PR-EQ-025 (2)). */
  lookupHost?: HostLookup;
  allowLoopbackHttp?: boolean;
  /** Tests only: recorded HTTP fixtures. */
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** The addresses in an imported document that Keycloak or a browser is sent to; ids are not. */
const KEYCLOAK_BROKER_ADDRESS_KEYS = [
  "authorizationUrl",
  "tokenUrl",
  "tokenIntrospectionUrl",
  "userInfoUrl",
  "jwksUrl",
  "logoutUrl",
  "singleSignOnServiceUrl",
  "singleLogoutServiceUrl",
  "artifactResolutionServiceUrl",
  "metadataDescriptorUrl",
] as const;

/** How long `discoverIdentityProvider` reuses the broker list read from the Admin API. */
const BROKER_CACHE_MS = 30_000;

/** Keycloak hands `max_age` on to an OpenID provider and checks the `auth_time` it answers with. */
const PASS_MAX_AGE = "passMaxAge";

interface KcIdp {
  alias: string;
  postBrokerLoginFlowAlias?: string | null;
  internalId?: string;
  displayName?: string;
  providerId: string;
  enabled?: boolean;
  config?: Record<string, string>;
  [k: string]: unknown;
}

/** A Keycloak broker as the port sees it; one without the platform's tenant key is unmanaged. */
function kcBroker(i: KcIdp): BrokerRecord {
  const c = i.config ?? {};
  const tenantId = c[KEYCLOAK_BROKER_KEYS.tenant] ?? "";
  let domains: VerifiedDomain[] = [];
  try {
    const d = VerifiedDomain.array().safeParse(JSON.parse(c[KEYCLOAK_BROKER_KEYS.domains] ?? "[]"));
    if (d.success) domains = d.data;
  } catch {
    domains = [];
  }
  const protocol = i.providerId === "saml" ? "saml" : "oidc";
  const source = c[KEYCLOAK_BROKER_KEYS.source];
  return {
    managed: tenantId !== "",
    tenantId,
    alias: i.alias,
    protocol,
    displayName: i.displayName ?? i.alias,
    enabled: i.enabled !== false,
    domains,
    ...(protocol === "oidc"
      ? {
          ...(source ? { discoveryUrl: source } : {}),
          ...(c.clientId ? { clientId: c.clientId } : {}),
          ...(c[PASS_MAX_AGE] === "true" ? { freshSignIn: true as const } : {}),
        }
      : source
        ? { metadataUrl: source }
        : {}),
  };
}

/**
 * Keycloak's descriptions of a refresh token refused under `revokeRefreshToken`: a token older
 * than the session's last refresh (`Stale token`) or one used past `refreshTokenMaxReuse`.
 */
export const KEYCLOAK_REFRESH_REUSED =
  /^(stale token|maximum allowed refresh token reuse exceeded)/i;

interface KcUser {
  id: string;
  username: string;
  email?: string;
  firstName?: string;
  emailVerified?: boolean;
  enabled: boolean;
  attributes?: Record<string, string[]>;
  requiredActions?: string[];
  /** The user store that keeps the account, such as an LDAP directory. */
  federationLink?: string;
}

interface KcCredential {
  id: string;
  type: string;
  userLabel?: string;
  createdDate?: number;
}
interface KcSession {
  id: string;
  start: number;
  lastAccess: number;
  clients?: Record<string, string>;
}
interface KcEvent {
  id?: string;
  time: number;
  type: string;
  userId?: string;
  clientId?: string;
  details?: Record<string, string>;
}
interface KcEventsConfig {
  eventsEnabled?: boolean;
  /** Seconds; 0 or absent: kept for ever. */
  eventsExpiration?: number;
  enabledEventTypes?: string[];
}

const isFactor = (c: { type: string }) => c.type === "otp" || c.type.startsWith("webauthn");

/** Characters Keycloak's person-name validator rejects (`error-person-name-invalid-character`). */
const PERSON_NAME_PROHIBITED = /[<>&"$%!#?§;*~/\\|^=[\]{}()\p{Cc}]/gu;

/**
 * The first name Keycloak accepts for a display name: the prohibited characters removed and the
 * whitespace collapsed (`Platform auditor (RO)` → `Platform auditor RO`). The display name itself
 * is kept whole in the `display_name` attribute, which `getUser` prefers.
 */
export function keycloakPersonName(displayName: string): string {
  return displayName.replace(PERSON_NAME_PROHIBITED, " ").replace(/\s+/g, " ").trim();
}

export class KeycloakIdentity implements IdentityPort {
  readonly descriptor: AdapterDescriptor = {
    port: "IDENTITY",
    adapter: "keycloak",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
    capabilities: {
      "authenticate.saml": "unsupported",
      "issueToken.actor": "unsupported",
      discoverIdentityProvider: "emulated",
    },
  };
  readonly issuer: string;
  private readonly egress: Egress;
  private readonly verifier: TokenVerifier;
  private adminToken: { value: string; until: number } | null = null;
  private brokerCache: { at: number; list: BrokerRecord[] } | null = null;

  constructor(private readonly o: KeycloakIdentityOptions) {
    const base = o.baseUrl.replace(/\/$/, "");
    this.issuer = `${base}/realms/${o.realm}`;
    this.egress = keycloakEgress(base, o.allowLoopbackHttp, o.fetchImpl);
    this.verifier = new TokenVerifier({
      issuer: this.issuer,
      audience: o.audience,
      jwksUrl: `${this.issuer}/protocol/openid-connect/certs`,
      egress: this.egress,
      algorithms: ["ES256"],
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

  // ---- transport ---------------------------------------------------------------------------------

  private fail(status: number, what: string, hint = ""): never {
    throw new PortError(
      status === 401 || status === 403 ? "IPB-PORT-001" : "IPB-PORT-002",
      "IDENTITY",
      { adapter: "keycloak", detail: `${what} answered ${status}${hint}`, meta: { status } },
    );
  }

  private async tokenRequest(form: Record<string, string>): Promise<EgressResponse> {
    return this.egress(`${this.issuer}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
  }

  private async admin(): Promise<string> {
    if (this.adminToken && this.now < this.adminToken.until) return this.adminToken.value;
    const r = await this.tokenRequest({
      grant_type: "client_credentials",
      client_id: this.o.adminClientId,
      client_secret: this.o.adminClientSecret,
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
    ok: readonly number[] = [200, 201, 204],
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
    if (!ok.includes(r.status)) {
      if (r.status === 404) this.notFound(path);
      if (r.status === 409)
        throw new PortError("IPB-PORT-004", "IDENTITY", {
          adapter: "keycloak",
          detail: "the user or link already exists",
          meta: { status: 409, definite: true },
        });
      this.fail(r.status, callName(method, path, 1), keycloakHint(r));
    }
    return {
      status: r.status,
      data: (r.body.byteLength ? r.json<T>() : undefined) as T,
      headers: r.headers,
    };
  }

  private notFound(path: string): never {
    throw new PortError("IPB-PORT-001", "IDENTITY", {
      adapter: "keycloak",
      detail: callName("not found:", path, 1),
      meta: { status: 404, reason: "not_found", definite: true },
    });
  }

  // ---- users -------------------------------------------------------------------------------------

  private async userByEmail(email: string): Promise<KcUser> {
    const { data } = await this.api<KcUser[]>(
      "GET",
      `/users?exact=true&email=${encodeURIComponent(email)}`,
    );
    if (data.length !== 1) this.notFound("/users");
    return data[0]!;
  }

  private async userByExternalId(externalId: string): Promise<KcUser> {
    const { data } = await this.api<KcUser[]>(
      "GET",
      `/users?exact=true&q=${encodeURIComponent(`external_id:${externalId}`)}`,
    );
    const hit = data.filter((u) => u.attributes?.external_id?.[0] === externalId);
    if (hit.length !== 1) this.notFound("/users");
    return hit[0]!;
  }

  /**
   * Writes `change` over the account `u`. Keycloak wants the whole account back, so what we read a
   * moment ago goes with it, but never on or off, the open actions or the proof of the address:
   * those are written only when `change` names them. Otherwise an account that was switched off
   * after our read would be on again.
   */
  private async change(u: KcUser, change: Partial<KcUser>): Promise<void> {
    const { enabled: _on, requiredActions: _open, emailVerified: _proved, ...rest } = u;
    await this.api("PUT", `/users/${u.id}`, { ...rest, ...change });
  }

  private async setRoles(userId: string, roles: readonly string[]): Promise<void> {
    const want = new Set(roles);
    const { data: current } = await this.api<Array<{ id: string; name: string }>>(
      "GET",
      `/users/${userId}/role-mappings/realm`,
    );
    const managed = new Set<string>([...PLATFORM_ROLES, ...TENANT_ROLES]);
    const remove = current.filter(
      (r) => !want.has(r.name) && (managed.has(r.name) || /^[A-Z]{2,4}_[A-Z]/.test(r.name)),
    );
    const have = new Set(current.map((r) => r.name));
    const add: Array<{ id: string; name: string }> = [];
    for (const name of want) {
      if (have.has(name)) continue;
      const { data } = await this.api<{ id: string; name: string }>(
        "GET",
        `/roles/${encodeURIComponent(name)}`,
      );
      add.push({ id: data.id, name: data.name });
    }
    if (remove.length) await this.api("DELETE", `/users/${userId}/role-mappings/realm`, remove);
    if (add.length) await this.api("POST", `/users/${userId}/role-mappings/realm`, add);
  }

  private get floor(): MfaFloor {
    return realmMfaFloor(this.o.mfaFloor, this.o.productRoleCatalogue);
  }

  /**
   * The enrolment action for a user with `roles`: the configured one, except that a user holding
   * an SMS-excluded role always enrols a non-SMS factor (TOTP unless the configured action is
   * WebAuthn).
   */
  private mfaAction(roles: readonly string[] = []): string {
    const configured = this.o.mfaEnrolmentAction ?? "CONFIGURE_TOTP";
    const smsExcluded = smsExcludedBy(this.floor, roles);
    if (smsExcluded && !KEYCLOAK_NON_SMS_ENROLMENT_ACTIONS.includes(configured))
      return "CONFIGURE_TOTP";
    return configured;
  }

  async provisionUser(spec: ProvisionUserSpec & { externalId?: string }): Promise<{ id: string }> {
    return this.createUser(spec, {
      username: spec.email,
      email: spec.email,
      emailVerified: spec.emailVerified === true,
    });
  }

  async provisionNamedUser(spec: ProvisionNamedUserSpec): Promise<{ id: string }> {
    const { username, firstPassword, ...rest } = ProvisionNamedUserSchema.parse(spec);
    return this.createUser(
      { ...rest, password: { value: firstPassword, temporary: true } },
      { username },
    );
  }

  private async createUser(
    spec: Omit<ProvisionUserSpec, "email" | "emailVerified" | "userId"> & {
      userId?: string | undefined;
      externalId?: string;
    },
    name: { username: string; email?: string; emailVerified?: boolean },
  ): Promise<{ id: string }> {
    const required = [
      ...(spec.password?.temporary ? ["UPDATE_PASSWORD"] : []),
      ...(spec.mfaRequired || mfaRequiredBy(this.floor, spec.roles)
        ? [this.mfaAction(spec.roles)]
        : []),
    ];
    const { headers } = await this.api("POST", "/users", {
      ...name,
      ...(keycloakPersonName(spec.displayName)
        ? { firstName: keycloakPersonName(spec.displayName) }
        : {}),
      enabled: true,
      attributes: {
        tenant_id: [spec.tenantId],
        principal_type: ["user"],
        display_name: [spec.displayName],
        ...(spec.userId ? { user_id: [spec.userId] } : {}),
        ...(spec.externalId ? { external_id: [spec.externalId] } : {}),
      },
      requiredActions: required,
      ...(spec.password
        ? {
            credentials: [
              { type: "password", value: spec.password.value, temporary: spec.password.temporary },
            ],
          }
        : {}),
    });
    const id = headers.get("location")?.split("/").pop();
    if (!id) this.fail(201, "create user without a location");
    await this.setRoles(id!, spec.roles);
    return { id: id! };
  }

  /**
   * PR-FBX-49: give the MFA enrolment action to every user who holds a role on the floor and has
   * no second factor yet (no OTP or WebAuthn credential), so the realm challenges them at their
   * next sign-in instead of the API refusing their sessions. Users who already have the action are
   * left as they are. Run it after `applyRealm` with a new or wider floor (a deployment job or an
   * administrator's action; the caller records the counts in its own ledger entry). Reads only
   * users who hold a floor role directly, as the platform's provisioning assigns them.
   */
  async requireMfaEnrolment(): Promise<{ checked: number; flagged: number }> {
    const PAGE = 100;
    const { data: realmRoles } = await this.api<Array<{ name: string }>>("GET", "/roles");
    const floorRoles = realmRoles
      .map((r) => r.name)
      .filter((n) => RoleSchema.safeParse(n).success && mfaRequiredBy(this.floor, [n]));
    const holders = new Map<string, string[]>();
    for (const role of floorRoles) {
      for (let first = 0; ; first += PAGE) {
        const { data: page } = await this.api<Array<{ id: string }>>(
          "GET",
          `/roles/${encodeURIComponent(role)}/users?first=${first}&max=${PAGE}`,
        );
        for (const u of page) holders.set(u.id, [...(holders.get(u.id) ?? []), role]);
        if (page.length < PAGE) break;
      }
    }
    let flagged = 0;
    for (const [id, roles] of holders) if (await this.askForFactor(id, roles)) flagged++;
    return { checked: holders.size, flagged };
  }

  /** One person's half of the sweep above, for roles granted outside the IdP (PR-EQ-029 (3)). */
  async requireSecondFactor(
    user: Pick<VerifiedClaims, "sub" | "tid">,
    roles: readonly string[],
  ): Promise<{ asked: boolean }> {
    const u = await this.userOfTenant(user);
    return { asked: mfaRequiredBy(this.floor, roles) && (await this.askForFactor(u.id, roles, u)) };
  }

  /** Adds the enrolment action unless the user has a factor or the action already. */
  private async askForFactor(
    id: string,
    roles: readonly string[],
    known?: KcUser,
  ): Promise<boolean> {
    const { data: creds } = await this.api<Array<{ type: string }>>(
      "GET",
      `/users/${id}/credentials`,
    );
    if (creds.some(isFactor)) return false;
    const u = known ?? (await this.api<KcUser>("GET", `/users/${id}`)).data;
    const action = this.mfaAction(roles);
    if (u.requiredActions?.includes(action)) return false;
    await this.change(u, { requiredActions: [...(u.requiredActions ?? []), action] });
    return true;
  }

  async setPassword(email: string, password: string, temporary: boolean): Promise<void> {
    const u = await this.userByEmail(email);
    await this.api("PUT", `/users/${u.id}/reset-password`, {
      type: "password",
      value: password,
      temporary,
    });
  }

  /** The one account that has this address; an empty value would match everybody. */
  private async holderOf(address: string): Promise<KcUser | undefined> {
    const email = address.trim().toLowerCase();
    if (!email) return undefined;
    const { data } = await this.api<KcUser[]>(
      "GET",
      `/users?exact=true&email=${encodeURIComponent(email)}`,
    );
    const hit = data.filter((u) => u.email?.toLowerCase() === email);
    if (hit.length > 1) this.fail(409, "more than one account with the address");
    return hit[0];
  }

  /** An account by its address, in one tenant (PR-LDC-92). */
  async findUser(q: { email: string; tenantId: string }): Promise<FoundIdentityUser | undefined> {
    const u = await this.holderOf(q.email);
    if (!u) return undefined;
    this.assertTenant(u, q.tenantId);
    return {
      id: u.id,
      enabled: u.enabled,
      passwordPending: u.requiredActions?.includes("UPDATE_PASSWORD") ?? false,
    };
  }

  /** Whose organisation an address signs in to, for the server alone (PR-LDC-93 (2)). */
  async tenantOf(email: string): Promise<{ tenantId: string; id: string } | undefined> {
    const u = await this.holderOf(email);
    const tenantId = u?.attributes?.tenant_id?.[0];
    return u?.enabled && tenantId ? { tenantId, id: u.id } : undefined;
  }

  /**
   * A proved new address (PR-LDC-93 (1)). The user name goes with it: the realm signs people in by
   * either, so an old address left there would still open the account and stay taken.
   */
  async changeEmail(
    user: Pick<VerifiedClaims, "sub" | "tid">,
    address: string,
  ): Promise<{ changed: boolean }> {
    const email = address.trim().toLowerCase();
    if (email.length > 254 || !z.email().safeParse(email).success)
      this.refuse("address_invalid", "not an e-mail address");
    const u = await this.userOfTenant(user);
    const { data: linked } = await this.api<unknown[]>("GET", `/users/${u.id}/federated-identity`);
    if (linked.length || u.federationLink || u.attributes?.external_id?.[0])
      this.refuse("linked_provider", "a linked provider or a directory keeps this address");
    const has = (x: KcUser) =>
      x.email?.toLowerCase() === email && x.username.toLowerCase() === email;
    if (has(u) && u.emailVerified) return { changed: false };
    const taken = () => this.refuse("address_in_use", "another account has this address");
    for (const by of ["email", "username"] as const) {
      const { data } = await this.api<KcUser[]>(
        "GET",
        `/users?exact=true&${by}=${encodeURIComponent(email)}`,
      );
      if (data.some((x) => x.id !== u.id && x[by]?.toLowerCase() === email)) taken();
    }
    const actions = u.requiredActions?.filter((a) => a !== "VERIFY_EMAIL");
    try {
      await this.change(u, {
        username: email,
        email,
        emailVerified: true,
        ...(actions && actions.length !== u.requiredActions!.length
          ? { requiredActions: actions }
          : {}),
      });
    } catch (e) {
      if (!(e instanceof PortError)) throw e;
      // Taken since we looked.
      if (e.meta?.status === 409) taken();
      if (e.message.includes("username: error-user-attribute-read-only"))
        throw new PortError("IPB-PORT-001", "IDENTITY", {
          adapter: "keycloak",
          detail: "the realm keeps user names fixed; apply it with `emailAsUsername: true`",
          meta: { reason: "adapter_unconfigured", definite: true },
          cause: e,
        });
      throw e;
    }
    const { data: now } = await this.api<KcUser>("GET", `/users/${u.id}`);
    if (!has(now)) this.fail(409, "the account kept its old name");
    return { changed: true };
  }

  /** Every factor of another person, after the product's own approval by two people (PR-LDC-92). */
  async resetFactors(
    user: Pick<VerifiedClaims, "sub" | "tid">,
    o: { roles?: readonly string[] } = {},
  ): Promise<{ removed: number; sessionsEnded: number }> {
    const u = await this.userOfTenant(user);
    const [creds, idp, { data: linked }] = await Promise.all([
      this.credentials(u.id),
      this.getUser(u.id),
      this.api<unknown[]>("GET", `/users/${u.id}/federated-identity`),
    ]);
    if (!creds.some((c) => c.type === "password") && !linked.length)
      this.refuse("last_factor", "nothing would be left to sign in with");
    // The new factor is asked for before the old ones go: never a moment with neither.
    const action = this.mfaAction([...(o.roles ?? []), ...idp.roles]);
    if (!u.requiredActions?.includes(action))
      await this.change(u, { requiredActions: [...(u.requiredActions ?? []), action] });
    // Recovery codes stand in for a factor, so they go too. The password stays, and so does its
    // history (`password-history`), without which an old password could be chosen again.
    const factors = creds.filter((c) => isFactor(c) || c.type === "recovery-authn-codes");
    let sessionsEnded: number;
    try {
      for (const c of factors)
        // 404: it went meanwhile.
        await this.api(
          "DELETE",
          `/users/${u.id}/credentials/${encodeURIComponent(c.id)}`,
          undefined,
          [200, 204, 404],
        );
    } finally {
      // Last, so that a sign-in with an old factor meanwhile ends too; also when a removal failed.
      sessionsEnded = await this.revokeUser(u, "security");
    }
    return { removed: factors.length, sessionsEnded };
  }

  async getUser(id: string): Promise<IdentityUser> {
    const { data: u } = await this.api<KcUser>("GET", `/users/${encodeURIComponent(id)}`);
    const [{ data: roles }, { data: creds }] = await Promise.all([
      this.api<Array<{ name: string }>>("GET", `/users/${u.id}/role-mappings/realm`),
      this.api<Array<{ type: string }>>("GET", `/users/${u.id}/credentials`),
    ]);
    return {
      id: u.id,
      email: u.email ?? u.username,
      displayName: u.attributes?.display_name?.[0] ?? u.firstName ?? "",
      enabled: u.enabled,
      tenantId: u.attributes?.tenant_id?.[0] ?? "",
      roles: roles.map((r) => r.name).filter((n) => RoleSchema.safeParse(n).success),
      mfaEnrolled: creds.some((c) => c.type === "otp" || c.type.startsWith("webauthn")),
    };
  }

  /** The user `sub`, refused unless it belongs to tenant `tid`. */
  private async userOfTenant(claims: Pick<VerifiedClaims, "sub" | "tid">): Promise<KcUser> {
    const { data: u } = await this.api<KcUser>("GET", `/users/${encodeURIComponent(claims.sub)}`);
    this.assertTenant(u, claims.tid);
    return u;
  }

  private assertTenant(u: KcUser, tid: string): void {
    if (!tid || (u.attributes?.tenant_id?.[0] ?? "") !== tid)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "keycloak",
        detail: "the user is not in the session's tenant",
        meta: { reason: "tenant_mismatch", definite: true },
      });
  }

  /** The session's own display name (PR-FBX-989): one read of the user, tenant checked. */
  async displayNameOf(claims: Pick<VerifiedClaims, "sub" | "tid">): Promise<string | undefined> {
    return nameOf(await this.userOfTenant(claims));
  }

  // ---- a person's own factors and sessions (PR-EQ-007, PR-EQ-015; R1-D-555) ----------------------

  /** The person behind the claims; refused when someone else acts for them. */
  private async own(claims: OwnSessionClaims): Promise<KcUser> {
    if (claims.act)
      throw new IpbError("IPB-SEC-001", {
        detail: "only the person can do this, not someone acting for them",
        meta: { reason: "acting" },
      });
    return this.userOfTenant(claims);
  }

  private refuse(
    reason: "not_found" | "last_factor" | "address_invalid" | "address_in_use" | "linked_provider",
    detail: string,
  ): never {
    throw new PortError("IPB-IDN-001", "IDENTITY", {
      adapter: "keycloak",
      detail,
      meta: { reason, definite: true },
    });
  }

  private async credentials(userId: string): Promise<KcCredential[]> {
    return (await this.api<KcCredential[]>("GET", `/users/${userId}/credentials`)).data;
  }

  private async sessions(userId: string): Promise<KcSession[]> {
    return (await this.api<KcSession[]>("GET", `/users/${userId}/sessions`)).data;
  }

  /** The revocation is recorded first, so the API refuses the session even if the IdP call fails. */
  private async endSession(tid: string, sid: string): Promise<void> {
    await this.o.revocations.revoke(tid, "session", sid, new Date(this.now), "revoke_sessions");
    // 404: it ended meanwhile.
    await this.api("DELETE", `/sessions/${encodeURIComponent(sid)}`, undefined, [200, 204, 404]);
  }

  async listFactors(claims: OwnSessionClaims): Promise<IdentityFactor[]> {
    const u = await this.own(claims);
    return (await this.credentials(u.id)).filter(isFactor).map((c) => ({
      id: c.id,
      type: c.type === "otp" ? "totp" : "passkey",
      ...(c.userLabel ? { label: c.userLabel } : {}),
      ...(c.createdDate ? { createdAt: new Date(c.createdDate).toISOString() } : {}),
    }));
  }

  /** For the job that watches staff accounts (owner answer #343). */
  async passkeysOf(tid: string, sub: string): Promise<IdentityPasskey[]> {
    const u = await this.userOfTenant({ tid, sub });
    return (await this.credentials(u.id))
      .filter((c) => c.type.startsWith("webauthn"))
      .map((c) => ({
        id: c.id,
        kind: c.type === "webauthn-passwordless" ? "passkey" : "second_factor",
        ...(c.createdDate ? { createdAt: new Date(c.createdDate).toISOString() } : {}),
      }));
  }

  /**
   * For the job that keeps the platform's list of its own staff (PR-LDC-83). Roles that a person has
   * through a group or as a part of another role are not in the answer; the platform gives none so.
   */
  async staffMembers(tid: string): Promise<IdentityStaffMember[]> {
    const PAGE = 100;
    const { data: known } = await this.api<Array<{ name: string }>>("GET", "/roles");
    const found = new Map<string, IdentityStaffMember>();
    for (const role of known.map((r) => r.name).filter(isPlatformRole)) {
      for (let first = 0; ; first += PAGE) {
        const { data: page } = await this.api<KcUser[]>(
          "GET",
          `/roles/${role}/users?briefRepresentation=false&first=${first}&max=${PAGE}`,
        );
        for (const u of page) {
          // The short form of a user has no attributes, and without them nobody is of any tenant.
          const full = u.attributes ? u : (await this.api<KcUser>("GET", `/users/${u.id}`)).data;
          if (full.attributes?.tenant_id?.[0] !== tid) continue;
          if ((full.attributes.principal_type?.[0] ?? "user") !== "user") continue;
          const m = found.get(u.id) ?? { sub: u.id, roles: [], enabled: full.enabled };
          if (!m.roles.includes(role)) m.roles.push(role);
          found.set(u.id, m);
        }
        if (page.length < PAGE) break;
      }
    }
    return [...found.values()];
  }

  async passkeyEventsOf(tid: string, sub: string, since: Date): Promise<IdentityPasskeyEvents> {
    const u = await this.userOfTenant({ tid, sub });
    const types = Object.keys(PASSKEY_EVENTS);
    const config = await this.api<KcEventsConfig>("GET", "/events/config", undefined, [200, 403]);
    // A realm that keeps none answers an empty list, which must not pass for "nothing happened".
    if (
      config.status === 403 ||
      !config.data.eventsEnabled ||
      !types.every((t) => config.data.enabledEventTypes?.includes(t))
    )
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "keycloak",
        detail: "the realm keeps no passkey events for this adapter: apply it with passkeyEvents",
        meta: { reason: "not_enabled", definite: true },
      });
    // Keycloak deletes what is older than the realm's period; 0 or none keeps everything.
    const keptMs = (config.data.eventsExpiration ?? 0) * 1000;
    if (keptMs > 0 && keptMs < PASSKEY_EVENT_MIN_MS)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "keycloak",
        detail: "the realm deletes its events before an hourly job is sure to have read them",
        meta: { reason: "not_enabled", definite: true },
      });
    const from = since.getTime();
    const covered = keptMs > 0 ? Math.max(from, this.now - keptMs) : from;
    const found = new Map<string, KcEvent>();
    let until: number | undefined;
    // Password changes write the same type of event, so one person can make many: a read stops after
    // so many pages, oldest first, and says how far it came.
    for (let page = 0; page < EVENT_PAGES; page++) {
      const q = new URLSearchParams({
        user: u.id,
        dateFrom: String(from),
        direction: "asc",
        first: String(page * EVENT_PAGE),
        max: String(EVENT_PAGE),
      });
      for (const t of types) q.append("type", t);
      const { data } = await this.api<KcEvent[]>("GET", `/events?${q}`);
      data.forEach((e, i) => found.set(e.id ?? `${e.time}-${e.type}-${page * EVENT_PAGE + i}`, e));
      if (data.length < EVENT_PAGE) break;
      if (page === EVENT_PAGES - 1) until = data.at(-1)!.time;
    }
    const events = [...found]
      .filter(([, e]) => e.userId === u.id && e.time >= from)
      .sort(([, a], [, b]) => a.time - b.time)
      .flatMap(([id, e]): IdentityPasskeyEvent[] => {
        const what = PASSKEY_EVENTS[e.type as keyof typeof PASSKEY_EVENTS];
        const kind = PASSKEY_KINDS[e.details?.["credential_type"] ?? ""];
        if (!what || !kind) return [];
        // An added key's id in its event comes from the browser, unchecked: it is never used.
        const keyId =
          what === "removed"
            ? (e.details?.["credential_id"] ?? e.details?.["selected_credential_id"])
            : undefined;
        return [
          { id, what, kind, at: new Date(e.time).toISOString(), ...(keyId ? { keyId } : {}) },
        ];
      });
    return {
      events,
      from: new Date(covered).toISOString(),
      ...(until === undefined ? {} : { until: new Date(until).toISOString() }),
    };
  }

  async removeFactor(
    claims: OwnSessionClaims,
    roles: readonly string[],
    factorId: string,
  ): Promise<{ sessionsEnded: number }> {
    assertRecentSignIn(claims, { maxAgeSeconds: REMOVE_FACTOR_MAX_AGE_SECONDS, now: this.now });
    const u = await this.own(claims);
    const [creds, idp] = await Promise.all([this.credentials(u.id), this.getUser(u.id)]);
    const factor = creds.find((c) => c.id === factorId && isFactor(c));
    if (!factor) this.refuse("not_found", "the person has no such factor");
    const rest = creds.filter((c) => c.id !== factorId);
    // Roles the product knows and those at the IdP: either can put the person on the floor.
    const held = [...new Set([...roles, ...idp.roles])];
    if (mfaRequiredBy(this.floor, held) && !rest.some(isFactor))
      this.refuse("last_factor", "a role of this person needs a second factor");
    if (!rest.some((c) => c.type === "password" || c.type === "webauthn-passwordless"))
      this.refuse("last_factor", "nothing would be left to sign in with");
    await this.api("DELETE", `/users/${u.id}/credentials/${encodeURIComponent(factorId)}`);
    // Two removals at once can each have seen the other's factor: ask for a new one then.
    if (mfaRequiredBy(this.floor, held)) await this.askForFactor(u.id, held);
    const others = (await this.sessions(u.id)).filter((s) => s.id !== claims.sid);
    for (const s of others) await this.endSession(claims.tid, s.id);
    return { sessionsEnded: others.length };
  }

  async listSessions(claims: OwnSessionClaims): Promise<IdentitySession[]> {
    const u = await this.own(claims);
    return (await this.sessions(u.id))
      .sort((a, b) => b.lastAccess - a.lastAccess)
      .map((s) => ({
        id: s.id,
        current: s.id === claims.sid,
        clients: Object.values(s.clients ?? {}).sort(),
        startedAt: new Date(s.start).toISOString(),
        lastActiveAt: new Date(s.lastAccess).toISOString(),
      }));
  }

  async revokeSession(claims: OwnSessionClaims, sessionId: string): Promise<void> {
    const u = await this.own(claims);
    if (!(await this.sessions(u.id)).some((s) => s.id === sessionId))
      this.refuse("not_found", "the person has no such session");
    await this.endSession(claims.tid, sessionId);
  }

  async signInHistory(claims: OwnSessionClaims, o: { days: number }): Promise<SignInEvent[]> {
    if (!Number.isInteger(o.days) || o.days < 1 || o.days > 30)
      throw new RangeError("days is a whole number from 1 to 30");
    const u = await this.own(claims);
    const from = this.now - o.days * 86_400_000;
    const q = new URLSearchParams({
      user: u.id,
      // Keycloak takes a day here, in the server's time zone; the exact moment is applied below.
      dateFrom: new Date(from - 86_400_000).toISOString().slice(0, 10),
      max: String(HISTORY_MAX),
    });
    for (const t of Object.keys(SIGN_IN_EVENTS)) q.append("type", t);
    const { status, data } = await this.api<KcEvent[]>(
      "GET",
      `/events?${q}`,
      undefined,
      [200, 403],
    );
    if (status === 403)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "keycloak",
        detail: "the realm keeps no sign-in events for this adapter: set signInEventDays",
        meta: { reason: "not_enabled", definite: true },
      });
    return data
      .filter((e) => e.userId === u.id && e.time >= from && Object.hasOwn(SIGN_IN_EVENTS, e.type))
      .sort((a, b) => b.time - a.time)
      .map((e) => ({
        at: new Date(e.time).toISOString(),
        outcome: SIGN_IN_EVENTS[e.type as keyof typeof SIGN_IN_EVENTS],
        ...(e.clientId ? { client: e.clientId } : {}),
      }));
  }

  /** Names of people of one tenant, a few reads at a time (PR-FBX-108). */
  displayNamesOf(tid: string, subs: readonly string[]): Promise<Record<string, string>> {
    return namesOf(subs, async (sub) => {
      const { data: u, status } = await this.api<KcUser | undefined>(
        "GET",
        `/users/${encodeURIComponent(sub)}`,
        undefined,
        [200, 404],
      );
      if (status === 404 || !u || u.attributes?.tenant_id?.[0] !== tid) return undefined;
      return nameOf(u);
    });
  }

  async linkFederation(userId: string, idp: { alias: string; subject: string }): Promise<void> {
    await this.api(
      "POST",
      `/users/${encodeURIComponent(userId)}/federated-identity/${encodeURIComponent(idp.alias)}`,
      { identityProvider: idp.alias, userId: idp.subject, userName: idp.subject },
    );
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
        adapter: "keycloak",
        detail: "SAML responses are brokered by the realm, not exchanged by the API",
        meta: { reason: "unsupported" },
      });
    if (!assertion.redirectUri || !assertion.codeVerifier)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "keycloak",
        detail: "an authorisation code needs its redirect URI and PKCE verifier",
      });
    const r = await this.tokenRequest({
      grant_type: "authorization_code",
      code: assertion.value,
      redirect_uri: assertion.redirectUri,
      code_verifier: assertion.codeVerifier,
      client_id: this.o.clientId,
      client_secret: this.o.clientSecret,
    }).catch((e: unknown) => {
      throw new PortError("IPB-IDN-002", "IDENTITY", {
        adapter: "keycloak",
        detail: "identity provider unavailable for new sessions",
        cause: e,
      });
    });
    if (r.status >= 500) throw new PortError("IPB-IDN-002", "IDENTITY", { adapter: "keycloak" });
    if (r.status !== 200)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "keycloak",
        detail: "the authorisation code was refused",
        meta: { status: r.status },
      });
    const t = r.json<{
      access_token: string;
      id_token?: string;
      refresh_token?: string;
      expires_in: number;
    }>();
    // A token the platform cannot verify is never handed out.
    await this.verifyAccess(t.access_token);
    return {
      accessToken: t.access_token,
      ...(t.id_token ? { idToken: t.id_token } : {}),
      ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}),
      expiresIn: t.expires_in,
    };
  }

  /**
   * The refresh grant (RFC 6749 §6) under the realm's rotation (PR-LDC-03, R1-D-77). A token
   * Keycloak reports as reused revokes its session: recorded first, so the API refuses the
   * session's access tokens even if the IdP call fails, then ended at Keycloak, which kills the
   * session's current refresh token.
   */
  async refreshSession(req: { refreshToken: string }): Promise<RefreshedTokens> {
    if (!req.refreshToken)
      throw refreshRefused("refresh_invalid", "a refresh needs a refresh token");
    const r = await this.tokenRequest({
      grant_type: "refresh_token",
      refresh_token: req.refreshToken,
      client_id: this.o.clientId,
      client_secret: this.o.clientSecret,
    }).catch((e: unknown) => {
      throw new PortError("IPB-IDN-002", "IDENTITY", {
        adapter: "keycloak",
        detail: "identity provider unavailable for refresh",
        cause: e,
      });
    });
    if (r.status !== 200) {
      const e = oauthError(r);
      if ((r.status === 400 || r.status === 401) && e.error === "invalid_grant") {
        if (KEYCLOAK_REFRESH_REUSED.test(e.description)) {
          await this.revokeReused(req.refreshToken);
          throw refreshRefused(
            "refresh_reused",
            "a spent refresh token was presented again; the session is revoked",
          );
        }
        throw refreshRefused("refresh_invalid", "the refresh token was refused");
      }
      this.fail(r.status, "refresh", e.error ? ` (${e.error})` : "");
    }
    const t = r.json<{
      access_token: string;
      id_token?: string;
      refresh_token?: string;
      expires_in: number;
    }>();
    if (!t.refresh_token || t.refresh_token === req.refreshToken)
      throw new PortError("IPB-PORT-002", "IDENTITY", {
        adapter: "keycloak",
        detail: "the realm did not rotate the refresh token (revokeRefreshToken is off)",
      });
    await this.verifyAccess(t.access_token);
    return {
      accessToken: t.access_token,
      ...(t.id_token ? { idToken: t.id_token } : {}),
      refreshToken: t.refresh_token,
      expiresIn: t.expires_in,
    };
  }

  /**
   * Revoke the session of a refresh token Keycloak has verified and reported as reused. Its `sid`
   * names the session; without one, every session of its user is revoked.
   */
  private async revokeReused(refreshToken: string): Promise<void> {
    const p = unverifiedJwtPayload(refreshToken);
    const sub = typeof p.sub === "string" ? p.sub : undefined;
    const sid =
      typeof p.sid === "string"
        ? p.sid
        : typeof p.session_state === "string"
          ? p.session_state
          : undefined;
    if (!sub) this.fail(422, "a reused refresh token without a subject");
    const { data: u } = await this.api<KcUser>("GET", `/users/${encodeURIComponent(sub!)}`);
    if (!sid) {
      await this.revokeUser(u, "security");
      return;
    }
    const tenant = u.attributes?.tenant_id?.[0];
    if (!tenant) this.fail(422, "user without tenant_id");
    await this.o.revocations.revoke(tenant!, "session", sid, new Date(this.now), "security");
    await this.api("DELETE", `/sessions/${encodeURIComponent(sid)}`, undefined, [200, 204, 404]);
  }

  /** Client credentials for the API client's service account. `actor` (RFC 8693 `act`) is unsupported. */
  async issueToken(
    claims: { subject: string; audience: string; actor?: string },
    ttlSeconds: number,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    if (claims.actor !== undefined)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "keycloak",
        detail: "Keycloak does not issue RFC 8693 tokens with an act claim (PL2-D-55)",
        meta: { reason: "unsupported" },
      });
    if (claims.subject !== this.o.clientId)
      throw new PortError("IPB-PORT-003", "IDENTITY", {
        adapter: "keycloak",
        detail: "client credentials are issued only for the configured API client",
      });
    const r = await this.tokenRequest({
      grant_type: "client_credentials",
      client_id: this.o.clientId,
      client_secret: this.o.clientSecret,
    });
    if (r.status !== 200) this.fail(r.status, "client credentials");
    const t = r.json<{ access_token: string; expires_in: number }>();
    if (claims.audience !== this.o.audience || t.expires_in > ttlSeconds)
      throw new PortError("IPB-PORT-003", "IDENTITY", {
        adapter: "keycloak",
        detail: "the realm issues this client's tokens for another audience or a longer lifetime",
      });
    await this.verifyAccess(t.access_token);
    return { accessToken: t.access_token, expiresIn: t.expires_in };
  }

  async verifyToken(jwt: string): Promise<VerifiedClaims> {
    return this.verifyAccess(jwt);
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
          const u = await this.userByExternalId(op.externalId);
          if (op.op === "update") {
            const { displayName, enabled, roles } = op.patch;
            if (displayName !== undefined || enabled !== undefined)
              await this.change(u, {
                ...(displayName !== undefined
                  ? {
                      firstName: keycloakPersonName(displayName),
                      attributes: { ...u.attributes, display_name: [displayName] },
                    }
                  : {}),
                ...(enabled !== undefined ? { enabled } : {}),
              });
            if (roles) {
              await this.setRoles(u.id, roles);
              // Reads the account again: `u` is from before the change above.
              if (mfaRequiredBy(this.floor, roles)) await this.askForFactor(u.id, roles);
              // IPB-02-03: a privilege change rotates the session.
              await this.revokeUser(u, "revoke_sessions");
            }
            if (enabled === false) await this.revokeUser(u, "scim_deactivate");
          } else {
            await this.change(u, { enabled: false });
            await this.revokeUser(u, "scim_deactivate");
          }
        }
        out.push({ externalId, ok: true });
      } catch (e) {
        out.push({ externalId, ok: false, error: (e as { code?: string }).code ?? "error" });
      }
    }
    return out;
  }

  private async revokeUser(
    u: KcUser,
    reason: "scim_deactivate" | "revoke_sessions" | "security",
  ): Promise<number> {
    const tenant = u.attributes?.tenant_id?.[0];
    if (!tenant) this.fail(422, "user without tenant_id");
    // The revocation is recorded first, so the API refuses old tokens even if the IdP call fails.
    await this.o.revocations.revoke(tenant!, "user", u.id, new Date(this.now), reason);
    const { data: sessions } = await this.api<unknown[]>("GET", `/users/${u.id}/sessions`);
    await this.api("POST", `/users/${u.id}/logout`);
    return sessions.length;
  }

  async revokeSessions(userId: string): Promise<{ revoked: number }> {
    const { data: u } = await this.api<KcUser>("GET", `/users/${encodeURIComponent(userId)}`);
    return { revoked: await this.revokeUser(u, "revoke_sessions") };
  }

  async handleLogoutToken(jwt: string): Promise<{ sid?: string; sub?: string }> {
    const r = await this.verifier.verifyLogoutToken(jwt, this.o.clientId);
    if (!r.sub) this.fail(422, "logout token without sub");
    const { data: u } = await this.api<KcUser>("GET", `/users/${encodeURIComponent(r.sub!)}`);
    const tenant = u.attributes?.tenant_id?.[0];
    if (!tenant) this.fail(422, "user without tenant_id");
    if (r.sid)
      await this.o.revocations.revoke(tenant!, "session", r.sid, new Date(this.now), "logout");
    else await this.o.revocations.revoke(tenant!, "user", r.sub!, new Date(this.now), "logout");
    return r;
  }

  // ---- identity-provider brokers (PR-LDC-09, R1-D-78) --------------------------------------------
  // Each broker carries its owner tenant, verified domains and source URL in its config
  // (`KEYCLOAK_BROKER_KEYS`). Brokers are linking only (`KEYCLOAK_BROKER_LINK_FLOW`): a brokered
  // login reaches only an account the product provisioned, never creates one, and a session
  // whose broker belongs to another tenant than its account is refused (`verifyAccess`).
  // Keycloak reads the discovery or metadata document itself (`import-config`). Every change is
  // a maker-checker action in the product.

  private async brokers(fresh: boolean): Promise<BrokerRecord[]> {
    if (!fresh && this.brokerCache && this.now - this.brokerCache.at < BROKER_CACHE_MS)
      return this.brokerCache.list;
    const { data } = await this.api<KcIdp[]>(
      "GET",
      "/identity-provider/instances?briefRepresentation=false&first=0&max=1000",
    );
    const list = (data ?? []).map(kcBroker);
    this.brokerCache = { at: this.now, list };
    return list;
  }

  async upsertIdentityProvider(
    raw: IdentityProviderSpec,
  ): Promise<{ alias: string; created: boolean }> {
    const spec = parseBrokerSpec(raw, "keycloak", this.o.allowLoopbackHttp);
    const source = spec.protocol === "oidc" ? spec.discoveryUrl : spec.metadataUrl;
    const check = {
      adapter: "keycloak",
      allowLoopbackHttp: this.o.allowLoopbackHttp,
      lookupHost: this.o.lookupHost,
    };
    await assertBrokerAddresses([source], check);
    const same = claimBroker(spec, await this.brokers(true), "keycloak");
    const fresh = spec.protocol === "oidc" && spec.freshSignIn;
    if (fresh) {
      const { data: flows } = await this.api<Array<{ alias: string; description?: string }>>(
        "GET",
        "/authentication/flows",
      );
      const ready = flows.find((f) => f.alias === KEYCLOAK_BROKER_FACTOR_FLOW);
      if (ready?.description !== KEYCLOAK_BROKER_FACTOR_READY)
        throw new PortError("IPB-PORT-001", "IDENTITY", {
          adapter: "keycloak",
          detail: "freshSignIn needs a realm applied with brokerSecondFactor",
          meta: { reason: "not_configured" },
        });
    }
    const secret =
      spec.protocol === "oidc"
        ? await resolveBrokerSecret(spec, this.o.resolveSecret, "keycloak")
        : undefined;
    const { data: imported } = await this.api<Record<string, string>>(
      "POST",
      "/identity-provider/import-config",
      { providerId: spec.protocol, fromUrl: source },
    );
    await assertBrokerAddresses(
      KEYCLOAK_BROKER_ADDRESS_KEYS.flatMap((k) => (imported[k] ? [imported[k]] : [])),
      check,
    );
    const config: Record<string, string> = {
      ...imported,
      syncMode: "IMPORT",
      [KEYCLOAK_BROKER_KEYS.tenant]: spec.tenantId,
      [KEYCLOAK_BROKER_KEYS.domains]: JSON.stringify(spec.domains),
      [KEYCLOAK_BROKER_KEYS.source]: source,
      ...(spec.protocol === "oidc"
        ? {
            clientId: spec.clientId,
            clientSecret: secret!,
            clientAuthMethod: "client_secret_post",
            defaultScope: spec.scopes.join(" "),
            validateSignature: "true",
            useJwksUrl: "true",
            pkceEnabled: "true",
            pkceMethod: "S256",
            ...(fresh ? { [PASS_MAX_AGE]: "true" } : {}),
          }
        : { validateSignature: "true", wantAssertionsSigned: "true" }),
    };
    const rep = {
      alias: spec.alias,
      displayName: spec.displayName,
      providerId: spec.protocol,
      enabled: spec.enabled,
      // The realm serves many tenants: without this its own sign-in page names every tenant's
      // provider to any visitor. `kc_idp_hint` still reaches it (PR-EQ-025 (4)).
      hideOnLogin: true,
      // Linking only (R1-D-78): the first brokered login finds the existing account and links it
      // once its user has signed in to it; no account is ever created and no profile reviewed.
      // An email from a tenant's IdP never proves an account by itself.
      trustEmail: false,
      storeToken: false,
      addReadTokenRoleOnCreate: false,
      linkOnly: false,
      firstBrokerLoginFlowAlias: KEYCLOAK_BROKER_LINK_FLOW,
      config,
    };
    const path = `/identity-provider/instances/${encodeURIComponent(spec.alias)}`;
    if (same && same.protocol === spec.protocol) {
      const { data: cur } = await this.api<KcIdp>("GET", path);
      // A flow of the operator's own after this provider stays; the platform's goes with its option.
      const after = fresh
        ? KEYCLOAK_BROKER_FACTOR_FLOW
        : cur.postBrokerLoginFlowAlias === KEYCLOAK_BROKER_FACTOR_FLOW
          ? null
          : cur.postBrokerLoginFlowAlias;
      await this.api("PUT", path, {
        ...cur,
        ...rep,
        postBrokerLoginFlowAlias: after,
        internalId: cur.internalId,
      });
    } else {
      // Another protocol under the same alias is a new broker in Keycloak.
      if (same) await this.api("DELETE", path, undefined, [200, 204, 404]);
      await this.api("POST", "/identity-provider/instances", {
        ...rep,
        ...(fresh ? { postBrokerLoginFlowAlias: KEYCLOAK_BROKER_FACTOR_FLOW } : {}),
      });
    }
    this.brokerCache = null;
    return { alias: spec.alias, created: !same };
  }

  /**
   * The tenant guard on brokered sessions (R1-D-78). Keycloak links a brokered login to whichever
   * existing account its user signs in to, so a token whose `idp` claim names a managed broker
   * is refused unless the account belongs to that broker's tenant: a tenant's IdP never signs in
   * to another tenant's account. Tokens without `idp` (no broker) are not affected.
   */
  private async verifyAccess(jwt: string): Promise<VerifiedClaims> {
    const { claims, raw } = await this.verifier.verifyWithRaw(jwt);
    const idp = typeof raw.idp === "string" ? raw.idp : "";
    if (!idp) return claims;
    const broker = (await this.brokers(false)).find((b) => b.alias === idp);
    if (broker?.managed && broker.tenantId !== claims.tid)
      throw new PortError("IPB-IDN-001", "IDENTITY", {
        adapter: "keycloak",
        detail:
          "the account belongs to another tenant than the identity provider it signed in with",
        meta: { reason: "idp_tenant" },
      });
    // Only the tenant's own provider is vouched for; another alias proves nothing (PR-EQ-025 (1)).
    return broker?.managed ? { ...claims, idp } : claims;
  }

  async removeIdentityProvider(tenantId: string, alias: string): Promise<{ removed: boolean }> {
    if (!IdpAlias.safeParse(alias).success) return { removed: false };
    const b = (await this.brokers(true)).find((x) => x.alias === alias);
    if (!b?.managed || b.tenantId !== tenantId) return { removed: false };
    await this.api(
      "DELETE",
      `/identity-provider/instances/${encodeURIComponent(alias)}`,
      undefined,
      [200, 204, 404],
    );
    this.brokerCache = null;
    return { removed: true };
  }

  async listIdentityProviders(tenantId: string): Promise<IdentityProviderInfo[]> {
    return (await this.brokers(true))
      .filter((b) => b.managed && b.tenantId === tenantId)
      .map(brokerInfo);
  }

  async discoverIdentityProvider(
    email: string,
  ): Promise<{ tenantId: string; alias: string } | null> {
    return discoverBroker(await this.brokers(false), email);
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

  /** The realm settings the IPB fixes, as Keycloak reports them (contract test: read-back). */
  async readRealmSettings(): Promise<Record<string, unknown>> {
    const r = await this.egress(
      `${this.o.baseUrl.replace(/\/$/, "")}/admin/realms/${this.o.realm}`,
      { headers: { authorization: `Bearer ${await this.admin()}` } },
    );
    if (r.status !== 200) this.fail(r.status, "GET realm");
    const realm = r.json<Record<string, unknown>>();
    const keys = [
      ...Object.keys(KEYCLOAK_IPB_SETTINGS),
      "ssoSessionIdleTimeout",
      "ssoSessionMaxLifespan",
    ];
    return Object.fromEntries(keys.map((k) => [k, realm[k]]));
  }

  // ---- realm as code -----------------------------------------------------------------------------

  /**
   * Create or update the realm from `ipbRealm(spec)` with a master-realm admin token (deploy jobs
   * and tests only; never the API at runtime). Returns the generated client secrets for the
   * SECRETS port. Secrets are returned, never logged.
   */
  static async applyRealm(o: {
    baseUrl: string;
    masterAdmin: { username: string; password: string };
    spec: KeycloakRealmSpec;
    allowLoopbackHttp?: boolean;
    /**
     * A local stack's realm (`pnpm dev:up`): the redirect lists are checked strictly and every
     * redirect URI and web origin must be on a loopback host; web origins default to the exact
     * origins of the URIs.
     */
    localOnly?: boolean;
    /**
     * Check the redirect lists with `realmRedirectProblem` before any call (implied by
     * `localOnly`). Off by default so a deploy job's spec (a mobile app's own scheme, say) is
     * applied as before; owner question #207 asks whether it becomes the default in a major.
     */
    strictRedirects?: boolean;
    /** Tests only: recorded HTTP fixtures. */
    fetchImpl?: typeof fetch;
  }): Promise<{ clientSecret: string; adminClientSecret: string }> {
    const factorSteps = brokerFactorSteps(o.spec);
    const passkeySteps = passkeyFlowSteps(o.spec);
    if (o.spec.accountsWithoutEmail && o.spec.emailAsUsername)
      throw new TypeError("accountsWithoutEmail and emailAsUsername exclude each other");
    // Never wider than declared (R1-D-290): refused before any call, naming the field, never the URI.
    const strict = o.localOnly === true || o.strictRedirects === true;
    const problem = strict
      ? realmRedirectProblem(o.spec.apiClient, { localOnly: o.localOnly === true })
      : null;
    if (problem)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: "keycloak",
        detail: `apiClient.${problem.field}[${problem.index}] refused: ${problem.problem}`,
        meta: {
          reason: "redirect_uri_invalid",
          field: problem.field,
          index: problem.index,
          problem: problem.problem,
        },
      });
    const base = o.baseUrl.replace(/\/$/, "");
    const egress = keycloakEgress(base, o.allowLoopbackHttp, o.fetchImpl);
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
    const fail = (status: number, what: string): never => {
      throw new PortError("IPB-PORT-002", "IDENTITY", {
        adapter: "keycloak",
        detail: `${what} answered ${status}`,
      });
    };
    if (tr.status !== 200) fail(tr.status, "master admin token");
    const token = tr.json<{ access_token: string }>().access_token;
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const r = await egress(`${base}/admin/realms${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (r.status >= 300) fail(r.status, callName(method, `/admin/realms${path}`, 4));
      return (r.body.byteLength ? r.json<T>() : undefined) as T;
    };
    const realm = o.spec.realm;
    const apiClient =
      o.localOnly === true && !o.spec.apiClient.webOrigins
        ? { ...o.spec.apiClient, webOrigins: realmWebOrigins(o.spec.apiClient) }
        : o.spec.apiClient;
    const rep = ipbRealm({ ...o.spec, apiClient });
    const exists = await egress(`${base}/admin/realms/${realm}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (exists.status === 404) await call("POST", "", rep);
    else {
      const { roles: _r, clients: _c, components: _k, ...settings } = rep;
      if (!o.spec.signInEventDays && keepsPasskeyEvents(o.spec)) {
        // Events somebody already keeps in this realm stay, and so does how long they are kept, also
        // when they are switched off just now. Never shortened and never lengthened here.
        const now = await call<KcEventsConfig>("GET", `/${realm}/events/config`);
        if (
          now.eventsEnabled ||
          (await call<unknown[]>("GET", `/${realm}/events?max=1`)).length > 0
        )
          delete settings["eventsExpiration"];
        if (now.eventsEnabled)
          settings["enabledEventTypes"] = [
            ...new Set([
              // 0 asks for no sign-in events: their type goes, what is stored runs its own period.
              ...(now.enabledEventTypes ?? []).filter(
                (t) => o.spec.signInEventDays === undefined || !(t in SIGN_IN_EVENTS),
              ),
              ...Object.keys(PASSKEY_EVENTS),
            ]),
          ];
      }
      await call("PUT", `/${realm}`, settings);
      // The clients on a realm applied before (DEV-LOCAL-01, R1-D-290): a client the spec names
      // that is missing is created, and the API client's redirect URIs, web origins and (when the
      // spec gives them) post-logout URIs are set to exactly the spec's, so a re-run with more or
      // fewer apps changes them; nothing else on the client is touched.
      const wantClients = rep.clients as Array<Record<string, unknown> & { clientId: string }>;
      const have = await call<Array<{ id: string; clientId: string }>>("GET", `/${realm}/clients`);
      for (const c of wantClients)
        if (!have.some((h) => h.clientId === c.clientId))
          await call("POST", `/${realm}/clients`, c);
      const api = have.find((h) => h.clientId === o.spec.apiClient.clientId);
      if (api) {
        const cur = await call<Record<string, unknown> & { attributes?: Record<string, string> }>(
          "GET",
          `/${realm}/clients/${api.id}`,
        );
        const post = o.spec.apiClient.postLogoutRedirectUris;
        await call("PUT", `/${realm}/clients/${api.id}`, {
          ...cur,
          redirectUris: [...o.spec.apiClient.redirectUris],
          webOrigins: [...(apiClient.webOrigins ?? ["+"])],
          attributes: {
            ...(cur.attributes ?? {}),
            ...(post ? { "post.logout.redirect.uris": post.join("##") } : {}),
            ...(o.spec.apiClient.requirePushedRequests !== undefined
              ? { [PUSHED_ONLY]: String(o.spec.apiClient.requirePushedRequests) }
              : {}),
          },
        });
      }
    }

    // Roles on a realm applied before (PR-FBX-49): create the roles the spec names and give every
    // MFA-required role (the platform floor and the spec's `mfaFloor`) the marker composite.
    // Tighten only: no role and no marker is ever removed here.
    const wanted = (
      rep.roles as {
        realm: Array<{ name: string; description?: string; composite?: boolean }>;
      }
    ).realm;
    const present = new Set(
      (await call<Array<{ name: string }>>("GET", `/${realm}/roles`)).map((r) => r.name),
    );
    for (const r of wanted)
      if (!present.has(r.name))
        await call("POST", `/${realm}/roles`, {
          name: r.name,
          ...(r.description ? { description: r.description } : {}),
        });
    const marker = await call<{ id: string; name: string }>(
      "GET",
      `/${realm}/roles/${encodeURIComponent(MFA_MARKER_ROLE)}`,
    );
    for (const r of wanted) {
      if (!r.composite) continue;
      const path = `/${realm}/roles/${encodeURIComponent(r.name)}/composites`;
      const composites = await call<Array<{ name: string }>>("GET", `${path}/realm`);
      if (!composites.some((c) => c.name === MFA_MARKER_ROLE))
        await call("POST", path, [{ id: marker.id, name: marker.name }]);
    }

    // Admin-only attributes (IPB-02-13: users cannot set their own tenant or type).
    const profile = await call<{
      attributes: Array<Record<string, unknown> & { name: string }>;
      unmanagedAttributePolicy?: string;
    }>("GET", `/${realm}/users/profile`);
    profile.unmanagedAttributePolicy = "ADMIN_EDIT";
    for (const a of profile.attributes)
      if (a.name === "firstName" || a.name === "lastName") delete a.required;
      else if (a.name === "email" && o.spec.accountsWithoutEmail) {
        delete a.required;
        a["permissions"] = { view: ["admin", "user"], edit: ["admin"] };
      }
    await call("PUT", `/${realm}/users/profile`, profile);

    // A flow of the platform's, built whole. One that differs is taken out of use first (`release`), so
    // that until the new one is ready nobody meets a half-built level.
    const ensureFlow = async (
      alias: string,
      description: string,
      steps: FlowStep[],
      release: () => Promise<void>,
    ): Promise<void> => {
      type Exec = {
        id: string;
        level: number;
        displayName?: string;
        providerId?: string;
        requirement: string;
        authenticationFlow?: boolean;
        authenticationConfig?: string;
      };
      const auth = `/${realm}/authentication`;
      const execsOf = (flow: string) =>
        call<Exec[]>("GET", `${auth}/flows/${encodeURIComponent(flow)}/executions`);
      const SET = ["loa-condition-level", "loa-max-age", "credentials", "included"];
      // Where the platform's own references stand in the plan, they are compared too.
      if (steps.some(ownReference)) SET.push("default.reference.value", "default.reference.maxAge");
      const set = (c: Record<string, string> | undefined) => SET.map((k) => c?.[k] ?? "").join("|");
      const plan = (list: FlowStep[], depth = 0): string[] =>
        list.flatMap((s) => [
          [depth, s.flow ?? s.provider, s.requirement, set(s.config)].join("|"),
          ...plan(s.steps ?? [], depth + 1),
        ]);
      const found = async (): Promise<string[]> =>
        Promise.all(
          (await execsOf(alias)).map(async (e) => {
            const config = e.authenticationConfig
              ? await call<{ config?: Record<string, string> }>(
                  "GET",
                  `${auth}/config/${e.authenticationConfig}`,
                )
              : undefined;
            const name = e.authenticationFlow ? e.displayName : e.providerId;
            return [e.level, name, e.requirement, set(config?.config)].join("|");
          }),
        );
      const build = async (parent: string, list: FlowStep[]): Promise<void> => {
        const path = `${auth}/flows/${encodeURIComponent(parent)}/executions`;
        for (const s of list) {
          const known = new Set((await execsOf(parent)).map((e) => e.id));
          await (s.flow
            ? call("POST", `${path}/flow`, { alias: s.flow, type: "basic-flow", description: "" })
            : call("POST", `${path}/execution`, { provider: s.provider }));
          const added = (await execsOf(parent)).find((e) => !known.has(e.id))!;
          await call("PUT", path, { ...added, requirement: s.requirement });
          if (s.config)
            await call("POST", `${auth}/executions/${added.id}/config`, {
              alias: `ipb-loa-${added.id.slice(0, 8)}`,
              config: s.config,
            });
          if (s.steps) await build(s.flow!, s.steps);
        }
      };
      const flowNow = async () =>
        (
          await call<Array<{ id: string; alias: string; description?: string }>>(
            "GET",
            `${auth}/flows`,
          )
        ).find((f) => f.alias === alias);
      const markWhole = async () => {
        const f = (await flowNow())!;
        if (f.description !== description)
          await call("PUT", `${auth}/flows/${f.id}`, { ...f, description });
      };
      const old = await flowNow();
      if (old && (await found()).join() === plan(steps).join()) return markWhole();
      if (old) {
        await release();
        await call("DELETE", `${auth}/flows/${old.id}`);
      }
      await call("POST", `${auth}/flows`, {
        alias,
        description: FLOW_BEING_BUILT,
        providerId: "basic-flow",
        topLevel: true,
        builtIn: false,
      });
      await build(alias, steps);
      if ((await found()).join() !== plan(steps).join())
        fail(500, `the sign-in flow ${alias} read back different, and`);
      await markWhole();
    };

    // The staff browser flow (`hardwarePasskeys`, R1-D-567), bound only when whole.
    if (o.spec.hardwarePasskeys) {
      await ensureFlow(
        KEYCLOAK_STAFF_FLOW,
        "IPB staff sign-in with the hardware passkey level (aal3)",
        staffFlowSteps(KEYCLOAK_SESSION_PROFILES[o.spec.profile].ssoSessionMaxLifespan),
        () => call("PUT", `/${realm}`, { browserFlow: "browser" }),
      );
      await call("PUT", `/${realm}`, { browserFlow: KEYCLOAK_STAFF_FLOW });
    }

    // The browser flow that tells a passkey from a password (`passkeyProof`, PR-OH-58), bound when whole.
    if (passkeySteps) {
      for (const alias of [
        "webauthn-register-passwordless",
        "CONFIGURE_TOTP",
        ...(o.spec.passkeyProof?.recoveryCodes ? ["CONFIGURE_RECOVERY_AUTHN_CODES"] : []),
      ]) {
        const path = `/${realm}/authentication/required-actions/${alias}`;
        const action = await call<{ enabled?: boolean }>("GET", path);
        if (!action.enabled) await call("PUT", path, { ...action, enabled: true });
      }
      await ensureFlow(
        KEYCLOAK_PASSKEY_FLOW,
        "IPB sign-in that says whether a passkey or a password was used",
        passkeySteps,
        () => call("PUT", `/${realm}`, { browserFlow: "browser" }),
      );
      await call("PUT", `/${realm}`, { browserFlow: KEYCLOAK_PASSKEY_FLOW });
    }

    // The realm's own second factor after a tenant's provider (`brokerSecondFactor`, PR-LDC-86).
    if (factorSteps) {
      const path = `/${realm}/identity-provider/instances`;
      const brokers = async () =>
        call<KcIdp[]>("GET", `${path}?briefRepresentation=false&first=0&max=1000`);
      // Read just before it is written: nothing changed meanwhile (a connection switched off) is undone.
      const bind = async (alias: string, flow: string | null) => {
        const one = `${path}/${encodeURIComponent(alias)}`;
        await call("PUT", one, {
          ...(await call<KcIdp>("GET", one)),
          postBrokerLoginFlowAlias: flow,
        });
      };
      const released = new Set<string>();
      await ensureFlow(
        KEYCLOAK_BROKER_FACTOR_FLOW,
        KEYCLOAK_BROKER_FACTOR_READY,
        factorSteps,
        async () => {
          for (const b of await brokers())
            if (b.postBrokerLoginFlowAlias === KEYCLOAK_BROKER_FACTOR_FLOW) {
              released.add(b.alias);
              await bind(b.alias, null);
            }
        },
      );
      // Also after a run that stopped half-way: what the connection itself says decides.
      for (const b of await brokers()) {
        const { managed, freshSignIn } = kcBroker(b);
        if (b.postBrokerLoginFlowAlias === KEYCLOAK_BROKER_FACTOR_FLOW) continue;
        if (released.has(b.alias) || (managed && freshSignIn))
          await bind(b.alias, KEYCLOAK_BROKER_FACTOR_FLOW);
      }
    }

    // `amr` references on the built-in browser and direct-grant flows. Keycloak keeps a reference
    // while `authTime + maxAge >= now` (whole seconds), so the maximum age is the session's
    // lifetime: a factor proved in a session is reported for that session, and no longer. With 0
    // the reference survived only a code exchange in the same second as the step, and no refresh.
    const maxAge = String(KEYCLOAK_SESSION_PROFILES[o.spec.profile].ssoSessionMaxLifespan);
    for (const flow of [
      "browser",
      "direct grant",
      ...(o.spec.hardwarePasskeys ? [KEYCLOAK_STAFF_FLOW] : []),
      ...(factorSteps ? [KEYCLOAK_BROKER_FACTOR_FLOW] : []),
    ]) {
      const execs = await call<
        Array<{ id: string; providerId?: string; authenticationConfig?: string }>
      >("GET", `/${realm}/authentication/flows/${encodeURIComponent(flow)}/executions`);
      for (const e of execs) {
        const amr = e.providerId ? AMR_REFERENCES[e.providerId] : undefined;
        if (!amr) continue;
        const config = { "default.reference.value": amr, "default.reference.maxAge": maxAge };
        if (!e.authenticationConfig) {
          await call("POST", `/${realm}/authentication/executions/${e.id}/config`, {
            alias: `ipb-amr-${e.id.slice(0, 8)}`,
            config,
          });
          continue;
        }
        // A realm applied before: update the platform's own reference, leave any other config.
        const cur = await call<{ id: string; alias?: string; config?: Record<string, string> }>(
          "GET",
          `/${realm}/authentication/config/${e.authenticationConfig}`,
        );
        if (cur.alias?.startsWith("ipb-amr-"))
          await call("PUT", `/${realm}/authentication/config/${cur.id}`, { ...cur, config });
      }
    }

    // The admin service account gets user management only (and brokers, when turned on).
    const clients = await call<Array<{ id: string; clientId: string }>>("GET", `/${realm}/clients`);
    const id = (cid: string) => clients.find((c) => c.clientId === cid)!.id;

    // The `uid` claim on a realm applied before PR-EQ-010 (R1-D-378).
    {
      const uidModels = `/${realm}/clients/${id(o.spec.apiClient.clientId)}/protocol-mappers/models`;
      const have = await call<Array<{ name: string }>>("GET", uidModels);
      if (!have.some((m) => m.name === KEYCLOAK_UID_CLAIM_MAPPER.name))
        await call("POST", uidModels, KEYCLOAK_UID_CLAIM_MAPPER);
    }
    const adminCid = id(o.spec.adminClientId);
    const rm = id("realm-management");
    const sa = await call<{ id: string }>(
      "GET",
      `/${realm}/clients/${adminCid}/service-account-user`,
    );
    const available = await call<Array<{ id: string; name: string }>>(
      "GET",
      `/${realm}/clients/${rm}/roles`,
    );
    const grant = available.filter((r) =>
      [
        "manage-users",
        "view-users",
        "query-users",
        "view-realm",
        // Tenant SSO only where the product turns it on (R1-D-78).
        ...(o.spec.identityBrokers ? ["manage-identity-providers", "view-identity-providers"] : []),
        ...(o.spec.signInEventDays || keepsPasskeyEvents(o.spec) ? ["view-events"] : []),
      ].includes(r.name),
    );
    await call("POST", `/${realm}/users/${sa.id}/role-mappings/clients/${rm}`, grant);
    await grantAdminApiScope(call, `/${realm}`, adminCid);
    // The API client's own service account: a platform service principal (issueToken).
    const apiSa = await call<Record<string, unknown> & { id: string }>(
      "GET",
      `/${realm}/clients/${id(o.spec.apiClient.clientId)}/service-account-user`,
    );
    await call("PUT", `/${realm}/users/${apiSa.id}`, {
      ...apiSa,
      attributes: { tenant_id: [PLATFORM_KMS_TENANT], principal_type: ["service"] },
    });

    // Tenant SSO (R1-D-78): the linking-only first-broker-login flow every managed broker uses,
    // exactly as `KEYCLOAK_BROKER_LINK_EXECUTIONS` (anything else is removed), and the `idp`
    // claim that names a session's broker for the adapter's tenant guard.
    if (o.spec.identityBrokers) {
      const flows = await call<Array<{ alias: string }>>("GET", `/${realm}/authentication/flows`);
      if (!flows.some((f) => f.alias === KEYCLOAK_BROKER_LINK_FLOW))
        await call("POST", `/${realm}/authentication/flows`, {
          alias: KEYCLOAK_BROKER_LINK_FLOW,
          description: "IPB tenant SSO: link a brokered login to an existing account only",
          providerId: "basic-flow",
          topLevel: true,
          builtIn: false,
        });
      type Exec = { id: string; providerId?: string; requirement?: string; level?: number };
      const flowPath = `/${realm}/authentication/flows/${encodeURIComponent(KEYCLOAK_BROKER_LINK_FLOW)}`;
      const top = (await call<Exec[]>("GET", `${flowPath}/executions`)).filter(
        (e) => (e.level ?? 0) === 0,
      );
      const wanted: readonly string[] = KEYCLOAK_BROKER_LINK_EXECUTIONS;
      if (top.map((e) => e.providerId).join() !== wanted.join()) {
        for (const e of top) await call("DELETE", `/${realm}/authentication/executions/${e.id}`);
        for (const provider of wanted)
          await call("POST", `${flowPath}/executions/execution`, { provider });
      }
      for (const e of await call<Exec[]>("GET", `${flowPath}/executions`))
        if (e.requirement !== "REQUIRED")
          await call("PUT", `${flowPath}/executions`, { ...e, requirement: "REQUIRED" });
      const models = `/${realm}/clients/${id(o.spec.apiClient.clientId)}/protocol-mappers/models`;
      const mappers = await call<Array<{ name: string }>>("GET", models);
      if (!mappers.some((m) => m.name === KEYCLOAK_BROKER_CLAIM_MAPPER.name))
        await call("POST", models, KEYCLOAK_BROKER_CLAIM_MAPPER);
    }

    const secret = async (cid: string) =>
      (await call<{ value: string }>("GET", `/${realm}/clients/${id(cid)}/client-secret`)).value;
    return {
      clientSecret: await secret(o.spec.apiClient.clientId),
      adminClientSecret: await secret(o.spec.adminClientId),
    };
  }
}

export function keycloakEgress(
  base: string,
  allowLoopbackHttp?: boolean,
  fetchImpl?: typeof fetch,
): Egress {
  return createEgress({
    port: "IDENTITY",
    adapter: "keycloak",
    allow: [new URL(base).hostname],
    ...(allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    ...(fetchImpl ? { fetchImpl } : {}),
  });
}

/** The client scope Keycloak 26.8.2's Admin REST API audience check requires (R1-D-152). */
export const KEYCLOAK_ADMIN_API_SCOPE = "kc-admin-api";

/**
 * From Keycloak 26.8.2 the Admin REST API refuses (401) a token without the admin audience, which
 * only the built-in `kc-admin-api` client scope adds; the built-in admin clients get it and a
 * realm's own service account does not. Make it a default scope of the admin service account's
 * client, so its client-credentials token carries the audience. A realm on an earlier version has
 * no such scope, and nothing changes (R1-D-152; #253).
 */
export async function grantAdminApiScope(
  call: <T>(method: string, path: string, body?: unknown) => Promise<T>,
  realmPath: string,
  clientUuid: string,
): Promise<boolean> {
  const scopes = await call<Array<{ id: string; name: string }>>(
    "GET",
    `${realmPath}/client-scopes`,
  );
  const scope = scopes.find((x) => x.name === KEYCLOAK_ADMIN_API_SCOPE);
  if (!scope) return false;
  await call("PUT", `${realmPath}/clients/${clientUuid}/default-client-scopes/${scope.id}`);
  return true;
}
