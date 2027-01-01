// IDENTITY port (IPB-01 §01.4.4.2, IPB-02 §02.3.A). PL1 defined the verified claims and the
// provisioning calls seeds need; PL2 adds the full interface (plan §6.5).
import { z } from "zod";
import { idSchema } from "../ids.js";
import { PrincipalType, RoleSchema, type PlatformRole } from "../roles.js";
import type { Port } from "./common.js";
import { isSecretRef } from "./secrets.js";

/** Claims of a token already verified by the IDENTITY adapter. The tenancy context is built only from these. */
export const VerifiedClaims = z.object({
  sub: z.string().min(1),
  /**
   * The principal's `tenancy.user` id (`usr_…`), from an admin-only IdP attribute (PR-EQ-010,
   * R1-D-378). When present, the context's `principal.id` is this id and `principal.subject` the
   * `sub`. A malformed value refuses the token.
   */
  uid: idSchema("usr").optional(),
  /** Tenant id (`tid`). */
  tid: z.string().min(1),
  /** Legal entity id, when the session is entity-scoped. */
  ent: z.string().optional(),
  typ: PrincipalType,
  roles: z.array(RoleSchema),
  product_scope: z.array(z.string()).optional(),
  /** RFC 8693 actor claim, present during impersonation (IPB-02 §02.4.2). */
  act: z.object({ sub: z.string(), sid: z.string() }).optional(),
  /** Break-glass grant id when the token was issued under break-glass (IPB-02 §02.4.2). */
  bg: z.string().optional(),
  mfa: z.boolean().optional(),
  /** Authentication methods (RFC 8176), as the IdP reported them; read by the SMS exclusion. */
  amr: z.array(z.string().max(32)).max(16).optional(),
  /** Authentication context class (OIDC `acr`), as the IdP reported it. */
  acr: z.string().max(255).optional(),
  /**
   * When the person authenticated (OIDC `auth_time`, seconds since the epoch), as the IdP reported
   * it. Count the age of a step-up from this, not from `iat`: a silent renewal gives a new `iat`
   * and leaves this one (PR-EQ-027 (4)).
   */
  auth_time: z.number().int().nonnegative().optional(),
  /**
   * The alias of the tenant's identity provider the person signed in through (PR-EQ-025 (1)), as
   * the adapter verified it; absent for a sign-in on the platform's own page, and for a provider
   * the adapter cannot tie to the tenant (configured by hand, or removed since). Set by an adapter
   * that can tell (Keycloak with `identityBrokers`), so absence alone never proves a local sign-in.
   */
  idp: z.string().min(1).max(255).optional(),
  /**
   * The Ecosystem Spec's staff claims (v1.2 §4.6; OperationsHub PR-OH-14): the staff organisation,
   * the legal entities the person works for, and the grants the session holds. Read only by an
   * adapter with `staffClaims` on; absent means the token did not say, never "all" or "none".
   */
  org_id: z.string().min(1).max(128).optional(),
  entity_scope: z.array(z.string().min(1).max(128)).max(200).optional(),
  grant_ids: z.array(z.string().min(1).max(128)).max(200).optional(),
  /** The claims a product named in its adapter's `extraClaims`, each checked by its own schema. */
  ext: z.record(z.string(), z.unknown()).optional(),
  /** Session id, checked against revoked sessions (IPB-02-05). */
  sid: z.string().optional(),
  exp: z.number().int(),
  iat: z.number().int(),
});
export type VerifiedClaims = z.infer<typeof VerifiedClaims>;

export interface ProvisionUserSpec {
  email: string;
  displayName: string;
  tenantId: string;
  roles: string[];
  /** Initial password; `temporary` forces a change on first login (IPB-11-37). */
  password?: { value: string; temporary: boolean };
  mfaRequired: boolean;
  /**
   * The user's `tenancy.user` id (`usr_…`): stored as the admin-only `user_id` attribute and sent
   * as the `uid` claim, so the context's principal id joins to `tenancy.user` (PR-EQ-010).
   */
  userId?: string;
  /**
   * The product has proved that the person holds this address: they opened a one-time link or typed
   * a code that was sent to it (LawDocsComply PR-LDC-92). Default false. Never set it from what
   * somebody typed or from a list. `scimSync` ignores it: a directory's word is no proof.
   */
  emailVerified?: boolean;
}

/** What `findUser` says of an account; no name, no role, no factor. */
export interface FoundIdentityUser {
  id: string;
  /** False when the account is switched off. */
  enabled: boolean;
  /**
   * The provider will ask for a password of the person's own at the next sign-in, because the
   * present one was set for them. True for an account that was opened and never used, and after a
   * temporary password for a forgotten one.
   */
  passwordPending: boolean;
}

/**
 * A user name that is no mail address: 3 to 64 small letters, digits, `.`, `_` and `-`, with a letter
 * or digit first and last. It has no `@`, so it is never taken for somebody's address.
 */
export const IdentityUsernameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/, "a user name of 3 to 64 a-z 0-9 . _ -");

/** An account for a person without a mail address (OperationsHub PR-OH-58). */
export const ProvisionNamedUserSchema = z.strictObject({
  username: IdentityUsernameSchema,
  /** Works once: the provider asks for a password of the person's own at the first sign-in. */
  firstPassword: z.string().min(12).max(128),
  displayName: z.string().trim().min(1).max(200),
  tenantId: z.string().min(1).max(64),
  roles: z.array(RoleSchema).max(64),
  mfaRequired: z.boolean(),
  /** As in `ProvisionUserSpec`; a malformed one is refused here, and not at the first sign-in. */
  userId: idSchema("usr").optional(),
});
export type ProvisionNamedUserSpec = z.infer<typeof ProvisionNamedUserSchema>;

export interface IdentityProvisioning {
  provisionUser(spec: ProvisionUserSpec): Promise<{ id: string }>;
  /**
   * Opens an account with a user name and no address. Absent where the adapter cannot. The methods
   * that take an address (`setPassword`, `findUser`) do not find such an account.
   */
  provisionNamedUser?(spec: ProvisionNamedUserSpec): Promise<{ id: string }>;
  setPassword(email: string, password: string, temporary: boolean): Promise<void>;
}

export interface IdentityUser {
  id: string;
  email: string;
  displayName: string;
  enabled: boolean;
  tenantId: string;
  roles: string[];
  mfaEnrolled: boolean;
}

/** SCIM 2.0 operations applied to the IdP (IPB-02-05; PL2-D-27 for Keycloak). */
export type ScimOp =
  | { op: "create"; user: Omit<ProvisionUserSpec, "emailVerified"> & { externalId: string } }
  | {
      op: "update";
      externalId: string;
      patch: Partial<Pick<IdentityUser, "displayName" | "enabled" | "roles">>;
    }
  | { op: "deactivate"; externalId: string };

// ---- refresh-token grant (LawDocsComply PR-LDC-03, R1-D-77) -------------------------------------
// RFC 6749 §6 with rotation: every refresh spends the presented token and returns a new one. A
// spent token presented again means it has been copied: the session it belongs to is revoked
// (its access tokens refused within 60 s, IPB-02-05; its current refresh token dead) and the call
// raises IPB-IDN-001 with `meta.reason: "refresh_reused"`. Refresh tokens are never logged, put in
// an error or stored in clear; adapters that remember them keep a SHA-256 only.

/** `meta.reason` of an IPB-IDN-001 refusal from `refreshSession`. */
export const REFRESH_REFUSAL_REASONS = ["refresh_reused", "refresh_invalid"] as const;
export type RefreshRefusalReason = (typeof REFRESH_REFUSAL_REASONS)[number];

/** Tokens from a refresh: the refresh token is always a new one (rotation is on). */
export interface RefreshedTokens {
  accessToken: string;
  idToken?: string;
  refreshToken: string;
  /** Seconds. */
  expiresIn: number;
}

/** The refresh grant and the check that proves a revoked session (contract cases, fakes). */
export interface IdentitySessionRefresh extends Port {
  /**
   * Exchange a refresh token for new tokens (PR-LDC-03, R1-D-77). Refusals: IPB-IDN-001 with
   * `refresh_reused` (a spent token: the session is revoked first) or `refresh_invalid` (expired,
   * revoked, unknown or another client's); IPB-IDN-002 when the IdP cannot be reached.
   */
  refreshSession(req: { refreshToken: string }): Promise<RefreshedTokens>;
  verifyToken(jwt: string): Promise<VerifiedClaims>;
}

/** What a person's own factor and session calls look at. */
export type OwnSessionClaims = Pick<VerifiedClaims, "sub" | "tid" | "sid" | "act" | "auth_time">;

/** One second factor or passkey; never its secret or key. */
export interface IdentityFactor {
  id: string;
  type: "totp" | "passkey";
  /** The name the person gave it. */
  label?: string;
  createdAt?: string;
}

/** A passkey or security key on an account; never its secret, its public key or its name. */
export interface IdentityPasskey {
  id: string;
  /** `passkey` signs in alone (and can prove `aal3`); `second_factor` follows a password. */
  kind: "passkey" | "second_factor";
  /** When it was added, by the identity provider's clock; absent when it does not say. */
  createdAt?: string;
}

/** The identity provider's own record that a passkey was added to an account or removed from it. */
export interface IdentityPasskeyEvent {
  id: string;
  what: "added" | "removed";
  kind: IdentityPasskey["kind"];
  /** By the identity provider's clock. */
  at: string;
  /** The `IdentityPasskey.id` it concerns, only where the provider itself says so. */
  keyId?: string;
}

/** One read of `passkeyEventsOf`: what it covers, so that a gap is never taken for "nothing". */
export interface IdentityPasskeyEvents {
  /** Oldest first. */
  events: IdentityPasskeyEvent[];
  /** Later than `since` when the provider no longer keeps events from as far back. */
  from: string;
  /** Set when there was more than one read takes: every event before it is here; go on from it. */
  until?: string;
}

/** A person of the platform's own staff, as the identity provider lists them; no name, no address. */
export interface IdentityStaffMember {
  sub: string;
  /** The platform roles (`PLT_*`) given to the account itself. */
  roles: PlatformRole[];
  /** False when the account is switched off. */
  enabled: boolean;
}

/** One open session. The IP address is left out on purpose. */
export interface IdentitySession {
  id: string;
  current: boolean;
  /** The applications the session is signed in to, by client id. */
  clients: string[];
  startedAt: string;
  lastActiveAt: string;
}

export interface SignInEvent {
  at: string;
  outcome: "signed_in" | "failed" | "signed_out";
  client?: string;
}

export interface IdentityPort extends Port, IdentityProvisioning {
  /**
   * The refresh-token grant with rotation and reuse detection (PR-LDC-03, R1-D-77); see
   * `IdentitySessionRefresh`. Optional: an adapter without it refuses with IPB-PORT-001
   * `unsupported`.
   */
  refreshSession?(req: { refreshToken: string }): Promise<RefreshedTokens>;
  /**
   * Identity-provider brokers and domain discovery (PR-LDC-09, R1-D-78); see
   * `IdentityBrokerAdmin`. Optional: an adapter without them refuses with IPB-PORT-001
   * `unsupported`.
   */
  upsertIdentityProvider?: IdentityBrokerAdmin["upsertIdentityProvider"];
  removeIdentityProvider?: IdentityBrokerAdmin["removeIdentityProvider"];
  listIdentityProviders?: IdentityBrokerAdmin["listIdentityProviders"];
  discoverIdentityProvider?: IdentityBrokerAdmin["discoverIdentityProvider"];
  /** Exchange a login assertion (authorisation code, SAML response) for tokens. */
  authenticate(assertion: {
    kind: "oidc_code" | "saml";
    value: string;
    redirectUri?: string;
    /** PKCE verifier (RFC 7636, S256); required for `oidc_code` by both platform IdPs. */
    codeVerifier?: string;
  }): Promise<{ accessToken: string; idToken?: string; refreshToken?: string; expiresIn: number }>;
  getUser(id: string): Promise<IdentityUser>;
  /**
   * The display name of the person a verified session belongs to, for the shell's account menu
   * (FinbyxCl PR-FBX-989, R1-D-492). Pass the request's own verified claims, never another
   * person's id: `sub` must be a user of tenant `tid`, or IPB-IDN-001 with `meta.reason:
   * "tenant_mismatch"`. No other profile field is read out. `undefined` when the user has no
   * display name. Optional: an adapter without it refuses with IPB-PORT-001 `unsupported`.
   */
  displayNameOf?(claims: Pick<VerifiedClaims, "sub" | "tid">): Promise<string | undefined>;
  /**
   * The display names of up to 100 people of tenant `tid`, by their `sub`, for a screen that shows
   * who did something (FinbyxCl PR-FBX-108). Names only. A person of another tenant, an unknown id
   * and a person without a name are left out, and the answer does not say which. `tid` is the
   * caller's own verified tenant; the product decides who may ask and limits how often. Optional:
   * an adapter without it refuses with IPB-PORT-001 `unsupported`.
   */
  displayNamesOf?(tid: string, subs: readonly string[]): Promise<Record<string, string>>;
  /**
   * A person's own second factors and passkeys (EquatorCl PR-EQ-007). Each of these five methods
   * takes the person's verified claims, checks the tenant, and refuses claims with `act` (someone
   * acting for the person) with IPB-SEC-001. All optional: an adapter without one refuses with
   * IPB-PORT-001 `unsupported`.
   */
  listFactors?(claims: OwnSessionClaims): Promise<IdentityFactor[]>;
  /**
   * Remove one of the person's own factors. Needs a sign-in at most 300 seconds old (IPB-SEC-001,
   * `meta.step_up`). `roles` are all roles the person holds as the product knows them, those of
   * `tenancy.membership` included. Refused with IPB-IDN-001: `not_found`, or `last_factor` where a
   * role needs a second factor or where nothing would be left to sign in with. The person's other
   * sessions end.
   */
  removeFactor?(
    claims: OwnSessionClaims,
    roles: readonly string[],
    factorId: string,
  ): Promise<{ sessionsEnded: number }>;
  /** The person's own open sessions, newest first; `current` marks this one (PR-EQ-015). */
  listSessions?(claims: OwnSessionClaims): Promise<IdentitySession[]>;
  /** End one of the person's own sessions; IPB-IDN-001 `not_found` for any other. */
  revokeSession?(claims: OwnSessionClaims, sessionId: string): Promise<void>;
  /**
   * The person's own sign-ins, failed sign-ins and sign-outs, newest first, at most 200. `days` is
   * 1 to 30. Refused with IPB-PORT-001 `not_enabled` where the realm keeps no such events. The
   * product records each read in its audit ledger.
   */
  signInHistory?(claims: OwnSessionClaims, o: { days: number }): Promise<SignInEvent[]>;
  /**
   * The passkeys and security keys on the account of `sub`, a person of tenant `tid`, for the
   * platform's own job that watches staff accounts (`StaffKeys` in `@infrabyx/tenancy`; owner answer
   * #343). Never for a screen about another person. IPB-IDN-001 `tenant_mismatch` for a person of
   * another tenant. Optional: an adapter without it refuses with IPB-PORT-001 `unsupported`.
   */
  passkeysOf?(tid: string, sub: string): Promise<IdentityPasskey[]>;
  /**
   * The passkeys added to and removed from a person's account since `since`, so that
   * one added and removed between two calls of `passkeysOf` is still seen (owner answer #347 (1)).
   * For the same job only, with the same refusals. IPB-PORT-001 `not_enabled` when the provider keeps
   * no such events, keeps them for too short a time, or does not let the adapter read them. Optional, as `passkeysOf` is.
   */
  passkeyEventsOf?(tid: string, sub: string, since: Date): Promise<IdentityPasskeyEvents>;
  /**
   * Everybody of tenant `tid` who holds a platform role (`PLT_*`), for the job that keeps the
   * platform's list of its own staff (`StaffRegister` in `@infrabyx/tenancy`; LawDocsComply
   * PR-LDC-83). It answers the whole list or throws, never a part of it. Roles that a group or
   * another role brings are not seen. Optional: an adapter without it refuses with IPB-PORT-001
   * `unsupported`.
   */
  staffMembers?(tid: string): Promise<IdentityStaffMember[]>;
  /**
   * Tell the IdP that a person now holds `roles`, so that it asks for a second factor at their next
   * sign-in when one of them is on the factor floor and none is set up (EquatorCl PR-EQ-029 (3)).
   * Call it after a role grant the IdP does not see, such as one kept in `tenancy.membership`; it
   * assigns no role, and the API's own floor still refuses the role until the factor is used. `sub`
   * must be a user of tenant `tid`, or IPB-IDN-001 with `meta.reason: "tenant_mismatch"`. `asked`
   * is true when the request was added now. Optional: an adapter without it refuses with
   * IPB-PORT-001 `unsupported`.
   */
  requireSecondFactor?(
    user: Pick<VerifiedClaims, "sub" | "tid">,
    roles: readonly string[],
  ): Promise<{ asked: boolean }>;
  /**
   * The account with this address in tenant `tenantId`, or `undefined` when nobody has one
   * (LawDocsComply PR-LDC-92). An address that signs in to another tenant is refused with IPB-IDN-001
   * and `meta.reason: "tenant_mismatch"`. Both answers tell who has an account: use them only after
   * the person proved the address, or for an administrator of that tenant, and never pass them on to
   * a visitor. Optional: absent on an adapter that cannot do it.
   */
  findUser?(q: { email: string; tenantId: string }): Promise<FoundIdentityUser | undefined>;
  /**
   * The tenant that this address signs in to, for a request that names none, such as a forgotten
   * password (LawDocsComply PR-LDC-93 (2)). `undefined` when nobody has the address, the account is
   * switched off or it has no tenant. **For the server alone:** whoever asked gets the same answer, in
   * the same time, in every case. Optional: absent on an adapter that cannot do it.
   */
  tenantOf?(email: string): Promise<{ tenantId: string; id: string } | undefined>;
  /**
   * Another address for an account (LawDocsComply PR-LDC-93 (1)): the person signs in with it from now
   * on, and with the old one no more. The product calls it only after that person proved the new
   * address (a code or a one-time link), so it is stored as verified; password, factors and sessions
   * stay. `sub` must be a user of tenant `tid`. Refused with IPB-IDN-001 and `meta.reason`:
   * `tenant_mismatch`; `address_in_use` when another account has it, in whatever tenant;
   * `linked_provider` for an account whose address a linked provider or a directory keeps. `changed` is
   * false when the account had it already. Tell the old address. Optional: absent on an adapter that
   * cannot do it (Zitadel today).
   */
  changeEmail?(
    user: Pick<VerifiedClaims, "sub" | "tid">,
    email: string,
  ): Promise<{ changed: boolean }>;
  /**
   * Take every second factor and passkey of ANOTHER person away, ask for a new one at their next
   * sign-in and end their sessions (LawDocsComply PR-LDC-92), for a person who lost their device.
   * Whoever holds the password sets up the new factor, so the product calls this only as the last
   * step of its own approval by two people, neither of them the person; it writes the reason in its
   * audit ledger and tells the person. `roles` are those the product knows and the provider does
   * not; they decide which kind of factor is asked for. `sub` must be a user of tenant `tid`, or
   * IPB-IDN-001 with `tenant_mismatch`; `last_factor` where no password and no linked provider would
   * be left to sign in with (set a temporary password first). Safe to repeat after a failure.
   * Optional: absent on an adapter that cannot do it (Zitadel today).
   */
  resetFactors?(
    user: Pick<VerifiedClaims, "sub" | "tid">,
    o?: { roles?: readonly string[] },
  ): Promise<{ removed: number; sessionsEnded: number }>;
  linkFederation(userId: string, idp: { alias: string; subject: string }): Promise<void>;
  /** Client-credentials or RFC 8693 token exchange (impersonation `act`). */
  issueToken(
    claims: { subject: string; audience: string; actor?: string },
    ttlSeconds: number,
  ): Promise<{ accessToken: string; expiresIn: number }>;
  /** Verifies with cached JWKS (24 h) under the per-issuer algorithm allow-list (C-11); IPB-IDN-001 on failure. */
  verifyToken(jwt: string): Promise<VerifiedClaims>;
  scimSync(
    ops: readonly ScimOp[],
  ): Promise<Array<{ externalId: string; ok: boolean; error?: string }>>;
  /** OIDC back-channel logout token; revokes the session it names (PR-012). */
  handleLogoutToken(jwt: string): Promise<{ sid?: string; sub?: string }>;
  /** Revoke every session of a user; old tokens fail within 60 s (IPB-02-05, PR-012). */
  revokeSessions(userId: string): Promise<{ revoked: number }>;
}

// ---- customer sign-in (OWNER-QUESTIONS #84 (b), R1-D-19) --------------------------------------
// End users who are not staff (borrowers, clients, parties) sign in with a one-time code, in a
// customer realm (Keycloak) or organisation (Zitadel) of their product, separate from every staff
// realm. Tokens are the IdP's, bound to a per-device ES256 key by DPoP (RFC 9449): each request
// carries a proof made with that key, and the platform verifies it (R1-D-18). Codes go out through
// NOTIFY (`CustomerOtpSender`), never through an IdP's own vendor credentials, and are never
// stored in clear or logged.

export const CUSTOMER_OTP_CHANNELS = ["sms", "whatsapp", "email"] as const;
export const CustomerOtpChannel = z.enum(CUSTOMER_OTP_CHANNELS);
export type CustomerOtpChannel = z.infer<typeof CustomerOtpChannel>;

/** E.164 mobile number (`+91…`) for SMS and WhatsApp. */
export const CustomerPhone = z.string().regex(/^\+[1-9][0-9]{6,14}$/);
/** Email login, compared lowercased. */
export const CustomerEmail = z.email().max(254);

/** The login a customer proves: a mobile number, or an email address for the `email` channel. */
export function customerLogin(channel: CustomerOtpChannel, login: string): string {
  const v = login.trim();
  return channel === "email" ? CustomerEmail.parse(v.toLowerCase()) : CustomerPhone.parse(v);
}

/**
 * What a code is for, when it is not for signing in: proving a contact point, adding a second login to
 * an account or removing one, or opening a letter that was sent to the account (PR-LD-65). The message must say so, so that nobody reads it out as something else.
 */
export type CustomerOtpPurpose = "contact" | "login_link" | "login_unlink" | "letter";

/** One code to deliver. `to` is the login being proven; it is never stored by the sender. */
export interface CustomerOtpMessage {
  tenantId: string;
  /** The IdP user id; NOTIFY records the delivery against `cus:<userId>`. */
  userId: string;
  channel: CustomerOtpChannel;
  to: string;
  code: string;
  /** Absent for a sign-in, step-up or login-change code. A sender that cannot say it must refuse. */
  purpose?: CustomerOtpPurpose;
  expiresAt: Date;
  locale?: string;
  /** Stable per challenge, so a retried send is the same message. */
  idempotencyKey: string;
}

/** Delivery of one-time codes; `@infrabyx/notify` provides the NOTIFY implementation. */
export interface CustomerOtpSender {
  send(message: CustomerOtpMessage): Promise<void>;
  /**
   * Tell the person that a login was added to or removed from their account (PR-EQ-013). It goes to
   * both logins. Optional, but adding or removing a login is refused without it.
   */
  notice?(message: CustomerLoginNotice): Promise<void>;
  /**
   * Tell an address of the account about its second factors (R1-D-636). Optional, but adding,
   * removing and resetting factors is refused without it.
   */
  factorNotice?(message: CustomerFactorNotice): Promise<void>;
}

/** A notice about an account's second factors. `to` is never stored by the sender. */
export interface CustomerFactorNotice {
  tenantId: string;
  userId: string;
  event: CustomerFactorEvent;
  channel: CustomerOtpChannel;
  to: string;
  /** When a reset can be finished, for `factor_reset_confirmed`. */
  opensAt?: Date;
  /** The platform's two people confirmed it, not a colleague: the text should say so. */
  byPlatform?: true;
  locale?: string;
  idempotencyKey: string;
}
export const CUSTOMER_FACTOR_EVENTS = [
  "factor_added",
  "factor_removed",
  "recovery_code_new",
  "recovery_code_used",
  "factor_reset_requested",
  "factor_reset_confirmed",
  "factor_reset_done",
] as const;
export type CustomerFactorEvent = (typeof CUSTOMER_FACTOR_EVENTS)[number];

/** A notice about an account's logins. `to` is never stored by the sender. */
export interface CustomerLoginNotice {
  tenantId: string;
  userId: string;
  event: "login_linked" | "login_unlinked";
  channel: CustomerOtpChannel;
  to: string;
  /** The login that was added or removed, masked. */
  hint: string;
  locale?: string;
  idempotencyKey: string;
}

/** What the login calls look at in the request's verified customer claims. */
export type CustomerLoginClaims = Pick<VerifiedCustomerClaims, "tid" | "sub" | "deviceId" | "act">;
export interface CustomerLoginRef {
  channel: CustomerOtpChannel;
  login: string;
}
/** A done change of logins. `noticed` is false when a notice could not be sent: send your own. */
export interface CustomerLoginChanged {
  noticed: boolean;
}
export interface CustomerSecondLogin {
  channel: CustomerOtpChannel;
  /** Masked: the last four digits, or the first letter and the domain. */
  hint: string;
  linkedAt: string;
}

/** Where the device's sign-in and refresh proofs point: the IdP's token endpoint. */
export interface DpopTarget {
  htm: "POST";
  htu: string;
}

export interface CustomerChallenge {
  /** Opaque; the device sends it back with the code. */
  challengeId: string;
  expiresAt: string;
  /** No new code is sent for this account before this instant. */
  resendAfter: string;
}

export interface CustomerDevice {
  /** `dev_…` */
  id: string;
  /** RFC 7638 thumbprint of the device's DPoP key. */
  jkt: string;
  label?: string;
  createdAt: string;
  lastUsedAt: string;
  revokedAt?: string;
}

export interface CustomerSession {
  tokenType: "DPoP";
  accessToken: string;
  refreshToken: string;
  /** Seconds. */
  expiresIn: number;
  device: CustomerDevice;
}

/**
 * Claims of a verified customer request: the token's, with the device that proved it. `acr` and
 * `auth_time` are the platform's (PR-UDF-056; R1-D-244), not the IdP's: the assurance of the
 * session's latest authentication (its sign-in code or its last step-up) and when it happened.
 */
export interface VerifiedCustomerClaims extends VerifiedClaims {
  /** Thumbprint of the key that signed this request's proof. */
  jkt: string;
  deviceId: string;
  /**
   * Epoch seconds of the device session's latest authentication: its sign-in or, if later, its last
   * step-up. A refresh is not an authentication. Set by the platform adapters.
   */
  auth_time?: number;
  /**
   * The last passkey or app code shown on this device session, and when (epoch seconds; R1-D-636).
   * `mfa` is true while it is younger than `int.identity.customer.factors.mfa_hours` and it is a
   * passkey, which always checks the person (R1-D-659), or the session also proved a one-time code or
   * a passkey. `amr` then names it: `passkey` or `totp`.
   */
  factor?: { acr: CustomerFactorAcr; auth_time: number };
}

// ---- customer step-up (Udofin PR-UDF-056; R1-D-244) -------------------------------------------
// A product declares, per sensitive borrower action, the assurance it needs and how old that
// assurance may be (OIDC `acr_values` and `max_age`). A session that is too old answers in the
// RFC 9470 step-up form; the borrower then proves the registered login again with a fresh code,
// bound to the same device key, and the session's `acr` and `auth_time` move to that step-up.

/**
 * Customer assurance levels, weakest first. `otp`: a one-time code to the account's login. `app`: a
 * code of the person's authenticator app. `passkey`: a passkey, with the person verified by it.
 */
export const CUSTOMER_ACR_VALUES = ["otp", "app", "passkey"] as const;
export const CustomerAcr = z.enum(CUSTOMER_ACR_VALUES);
export type CustomerAcr = z.infer<typeof CustomerAcr>;
/** The levels only a second factor gives. */
export const CustomerFactorAcr = CustomerAcr.exclude(["otp"]);
export type CustomerFactorAcr = z.infer<typeof CustomerFactorAcr>;

/** Bounds of a policy's max age in seconds; the default is a fresh code within five minutes. */
export const CUSTOMER_STEP_UP_MAX_AGE = Object.freeze({ default: 300, min: 60, max: 3600 });

/** What one sensitive action needs: at least `acr`, proved at most `maxAgeSeconds` ago. */
export const CustomerStepUpPolicy = z.strictObject({
  acr: CustomerAcr.default("otp"),
  maxAgeSeconds: z
    .number()
    .int()
    .min(CUSTOMER_STEP_UP_MAX_AGE.min)
    .max(CUSTOMER_STEP_UP_MAX_AGE.max)
    .default(CUSTOMER_STEP_UP_MAX_AGE.default),
});
export type CustomerStepUpPolicyInput = z.input<typeof CustomerStepUpPolicy>;
export type CustomerStepUpPolicy = z.output<typeof CustomerStepUpPolicy>;

/** The default policy (e.g. downloading an original document): a fresh code within 300 s. */
export const CUSTOMER_STEP_UP_DEFAULT: Readonly<CustomerStepUpPolicy> = Object.freeze({
  acr: "otp",
  maxAgeSeconds: CUSTOMER_STEP_UP_MAX_AGE.default,
});

/** A sensitive action's name in a product's policy table, e.g. `document.original.download`. */
export const CustomerStepUpAction = z
  .string()
  .max(100)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/);

/**
 * Validate and freeze a product's policy table at boot, so a typo fails at start rather than at
 * the borrower's request. Entries may leave out `acr` and `maxAgeSeconds` (the defaults).
 */
export function customerStepUpPolicies<K extends string>(
  table: Readonly<Record<K, CustomerStepUpPolicyInput>>,
): Readonly<Record<K, Readonly<CustomerStepUpPolicy>>> {
  const out = {} as Record<K, Readonly<CustomerStepUpPolicy>>;
  for (const [action, input] of Object.entries(table) as Array<[K, CustomerStepUpPolicyInput]>) {
    if (!CustomerStepUpAction.safeParse(action).success)
      throw new TypeError(`customerStepUpPolicies: "${action}" is not an action name`);
    const p = CustomerStepUpPolicy.safeParse(input);
    if (!p.success)
      throw new TypeError(
        `customerStepUpPolicies: ${action}: ${p.error.issues[0]?.path.join(".") || "policy"} ${p.error.issues[0]?.message ?? "is invalid"}`,
      );
    out[action] = Object.freeze(p.data);
  }
  return Object.freeze(out);
}

/** A step-up the borrower completed on one device session. */
export interface CustomerStepUp {
  deviceId: string;
  acr: CustomerAcr;
  /** When the step-up was proved (ISO 8601); the session's `auth_time` from now on. */
  authTime: string;
}

// ---- a customer's second factor (LawDocs PR-LD-12 and PR-LD-28; R1-D-636) ------------------------
// A passkey or an authenticator app beside the code to the login, added and removed by the person.
// The code stays: it always signs the person in, but it never gives or removes a factor they have.

export const CUSTOMER_FACTOR_LIMITS = Object.freeze({ passkey: 10, app: 2 });

export interface CustomerFactor {
  id: string;
  kind: CustomerFactorAcr;
  /** The name the person gave it. */
  label?: string;
  addedAt: string;
}

/** Base64url without padding, as `PublicKeyCredential.toJSON()` gives it in the browser. */
const WebAuthnBytes = z
  .string()
  .min(1)
  .max(16_384)
  .regex(/^[A-Za-z0-9_-]+$/);

/** What `navigator.credentials.get()` answered (`credential.toJSON()`); other members are dropped. */
export const PasskeyAnswer = z.object({
  id: WebAuthnBytes,
  response: z.object({
    clientDataJSON: WebAuthnBytes,
    authenticatorData: WebAuthnBytes,
    signature: WebAuthnBytes,
    userHandle: WebAuthnBytes.nullish(),
  }),
});
export type PasskeyAnswer = z.infer<typeof PasskeyAnswer>;

/** What `navigator.credentials.create()` answered (`credential.toJSON()`). */
export const NewPasskeyAnswer = z.object({
  id: WebAuthnBytes,
  response: z.object({
    clientDataJSON: WebAuthnBytes,
    attestationObject: WebAuthnBytes,
    transports: z.array(z.string().max(32)).max(10).optional(),
  }),
});
export type NewPasskeyAnswer = z.infer<typeof NewPasskeyAnswer>;

/** For `PublicKeyCredential.parseRequestOptionsFromJSON()`. */
export interface PasskeyRequestOptions {
  challenge: string;
  rpId: string;
  timeout: number;
  userVerification: "required";
  allowCredentials: Array<{ type: "public-key"; id: string }>;
}
/** For `PublicKeyCredential.parseCreationOptionsFromJSON()`. */
export interface PasskeyCreationOptions {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeout: number;
  attestation: "none";
  authenticatorSelection: { residentKey: "required"; userVerification: "required" };
  excludeCredentials: Array<{ type: "public-key"; id: string }>;
}

export interface PasskeyChallenge {
  challengeId: string;
  expiresAt: string;
  publicKey: PasskeyRequestOptions;
}
/** One of the two: the browser's options for a passkey, or the secret for the app. */
export type NewFactorChallenge = { challengeId: string; expiresAt: string } & (
  | { kind: "passkey"; publicKey: PasskeyCreationOptions }
  | {
      kind: "app";
      /** To type by hand. Show it once; never store or log it. */
      secret: string;
      /** `otpauth://…`, for a QR code drawn on the page itself, never by another service. */
      uri: string;
    }
);
/** One of the two: the browser's options for a passkey, or nothing more for a code of the app. */
export type FactorChallenge = { challengeId: string; expiresAt: string } & (
  { kind: "passkey"; publicKey: PasskeyRequestOptions } | { kind: "app" }
);

export interface CustomerFactorChanged {
  /** False when an address could not be told: send your own notice. */
  noticed: boolean;
  /**
   * False when another device could not be signed out, or the platform could not write the change
   * down after the identity provider made it: call `signOutEverywhere`.
   */
  signedOut: boolean;
}
export interface CustomerFactorAdded extends CustomerFactorChanged {
  factor: CustomerFactor;
  /** Only with the first factor. Show it once and ask the person to keep it; it cannot be read again. */
  recoveryCode?: string;
}

/**
 * A request to remove every factor after they were lost: made by the person, confirmed by a
 * colleague (or, for somebody alone in an organisation, by two people of the platform), finished by
 * the person after the wait.
 */
export interface CustomerFactorReset {
  id: string;
  /**
   * Eight letters that only the screen of the device that asked shows, such as `KQTR-MXVB`. The person
   * reads them to whoever confirms, so that nobody confirms a request that a stranger made in their
   * place. The platform's adapters always give it.
   */
  code?: string;
  requestedAt: string;
  /** Set once it was confirmed. */
  confirmedAt?: string;
  /** When the person can finish it; set with `confirmedAt`. */
  opensAt?: string;
  expiresAt: string;
}

export const CUSTOMER_FACTOR_CHECK_METHODS = [
  "in_person",
  "video_call",
  "registered_address",
] as const;
/** How the person's identity was checked: never by a call or a message to a login alone. */
export type CustomerFactorCheckMethod = (typeof CUSTOMER_FACTOR_CHECK_METHODS)[number];

/** One open request, for the platform's console. */
export interface CustomerFactorDeskRequest {
  resetId: string;
  userId: string;
  requestedAt: string;
  expiresAt: string;
  check?: { by: string; at: string; method: CustomerFactorCheckMethod; reference: string };
  /** `noticed`: after the platform confirmed, the person was told at every address. */
  confirmed?: { at: string; opensAt: string; byPlatform: boolean; noticed: boolean };
}

/** What the factor calls look at in the request's verified customer claims. */
export type CustomerFactorClaims = CustomerLoginClaims;

/**
 * Customer sign-in through the IDENTITY port. Refusals: `IPB-IDN-001` (code, challenge, token or
 * proof; `meta.reason` says which), `IPB-SEC-019` (rate limit or lockout; `meta.retryAfterSeconds`),
 * `IPB-IDN-002` (IdP unavailable for new sessions).
 */
export interface CustomerIdentityPort extends Port {
  /** The target of the proofs sent with `startChallenge`, `verifyChallenge` and `refreshSession`. */
  readonly signInProofTarget: DpopTarget;
  /** Find or create the account for `login` in `tenantId`, then issue a code and deliver it. */
  startChallenge(req: {
    tenantId: string;
    channel: CustomerOtpChannel;
    login: string;
    dpopProof: string;
    locale?: string;
    /**
     * Who asks, for the limits: the client's address behind your trusted proxies, as
     * `clientLimitKey` of `@infrabyx/tenancy` gives it, never the header's own text.
     * One source can then use up only a part of an account's codes and tries. Kept as a hash.
     */
    source?: string;
  }): Promise<CustomerChallenge>;
  /** Check the code; the proof's key (the same as at `startChallenge`) becomes the device key. */
  verifyChallenge(req: {
    tenantId: string;
    challengeId: string;
    code: string;
    dpopProof: string;
    deviceLabel?: string;
  }): Promise<CustomerSession>;
  /** Rotate the refresh token; the proof must be by the device's key. */
  refreshSession(req: {
    tenantId: string;
    refreshToken: string;
    dpopProof: string;
  }): Promise<CustomerSession>;
  /**
   * Verify `Authorization: DPoP <token>` with the request's `DPoP` proof. `fresh` reads the
   * device past the adapter's short device cache (PR-UDF-056): use it on a route that checks a
   * step-up, so a step-up confirmed on another replica counts at once (and a revoked device is
   * refused at once).
   */
  verifyRequest(req: {
    authorization: string;
    dpopProof: string;
    method: string;
    url: string;
    fresh?: boolean;
  }): Promise<VerifiedCustomerClaims>;
  listDevices(tenantId: string, userId: string): Promise<CustomerDevice[]>;
  /**
   * The customer unbinds the device: it is signed out (its tokens are refused within 60 s and its
   * refresh token is dead) and deleted at once (owner answer #86). A device is its key: every
   * other live session on the same key, such as a second tab's, ends with it (PR-FBX-1013).
   */
  revokeDevice(tenantId: string, userId: string, deviceId: string): Promise<void>;
  /**
   * The ordinary sign-out of the calling session (Operations Hub PR-OH-40): its tokens are refused
   * and it leaves the list of devices, as with `revokeDevice`. The thumbprint of its key stays known
   * for `int.identity.customer.retention.signed_out_key_days`, so that the same browser is not
   * counted among strangers when it asks for the next code. Every live session on the same key
   * ends with it, a second tab's included (PR-FBX-1013). Signed out already: nothing happens. Use
   * `revokeDevice` for "remove this device". Optional: an adapter without it refuses with
   * IPB-PORT-001 `unsupported`.
   */
  signOut?(claims: CustomerLoginClaims): Promise<void>;
  /**
   * "Sign out everywhere": every device of the account is signed out, the calling one included, as
   * `revokeDevice` does for one, and the account stays open (EquatorCl PR-EQ-013). The person signs
   * in again with a new code. `signedOut` is how many devices were signed out; 0 when none was. If
   * one device fails, the others are still signed out and the call throws: call it again. Pass the
   * request's own verified `tid` and `sub`. Optional: an adapter without it refuses with
   * IPB-PORT-001 `unsupported`.
   */
  signOutEverywhere?(tenantId: string, userId: string): Promise<{ signedOut: number }>;
  /** The customer closed the account: every device is signed out and deleted at once. */
  forgetDevices(tenantId: string, userId: string): Promise<void>;
  /**
   * Start moving the account's login to a new one (Udofin PR-UDF-034; REQ-KYC-44): one code to
   * the current login and one to the new, which must belong to no account. Optional: an adapter
   * without it refuses with IPB-PORT-001 `unsupported`.
   */
  startLoginChange?(req: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    currentLogin: string;
    newLogin: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge>;
  /** Finish it with both codes from the same device key; the account keeps its id and devices. */
  confirmLoginChange?(req: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    challengeId: string;
    currentLogin: string;
    newLogin: string;
    oldCode: string;
    newCode: string;
    dpopProof: string;
  }): Promise<void>;
  /**
   * Add a second login to the signed-in customer's account (EquatorCl PR-EQ-013; R1-D-557): one code
   * to a login the account has, one to the new login. Off until
   * `int.identity.customer.second_login.enabled` (IPB-PORT-001 `disabled`). Optional: an adapter,
   * store or sender without it refuses with IPB-PORT-001 `unsupported`.
   */
  startLoginLink?(req: {
    claims: CustomerLoginClaims;
    current: CustomerLoginRef;
    added: CustomerLoginRef;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge>;
  /**
   * Finish it with both codes, on the device that started it. Refused with IPB-IDN-001
   * `login_taken` when the new login has an account of its own: nothing is merged. An adapter may
   * close such an account when nobody ever signed in to it and it holds no record of any kind.
   */
  confirmLoginLink?(req: {
    claims: CustomerLoginClaims;
    current: CustomerLoginRef;
    added: CustomerLoginRef;
    challengeId: string;
    currentCode: string;
    addedCode: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerLoginChanged>;
  /**
   * Remove one of an account's two logins: a code goes to the login that stays, which is the fresh
   * step-up. The last login cannot be removed (IPB-IDN-001 `last_login`). Works with linking off.
   */
  startLoginUnlink?(req: {
    claims: CustomerLoginClaims;
    removed: CustomerLoginRef;
    stays: CustomerLoginRef;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge>;
  /** Finish it with the code. The person's other devices are signed out. */
  confirmLoginUnlink?(req: {
    claims: CustomerLoginClaims;
    removed: CustomerLoginRef;
    stays: CustomerLoginRef;
    challengeId: string;
    code: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerLoginChanged>;
  /**
   * The person's own first login, in full, by their own claims (LawDocs PR-LD-48): what `startStepUp`,
   * `startLoginChange` and the calls for a second login ask for. After a sign-in by passkey the
   * product has seen no login, and need not keep one. `undefined` when the provider does not say.
   * Never to somebody who acts for the person (`acting`). Personal data: do not log it.
   */
  accountLogin?(claims: CustomerLoginClaims): Promise<CustomerLoginRef | undefined>;
  /** The account's second login, masked; `undefined` when it has one login. */
  secondLogin?(claims: CustomerLoginClaims): Promise<CustomerSecondLogin | undefined>;
  /**
   * Free a login for a new account (the account closed): devices forgotten, the verified email
   * deleted (ledgered, reason `account_closed`; R1-D-235), the account disabled, its id kept. Named
   * with the account's second login, it removes that login and signs every device out, and the
   * account stays open (R1-D-557).
   */
  retireLogin?(req: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    login: string;
  }): Promise<void>;
  /**
   * Start proving an email address for a signed-in customer (Udofin PR-UDF-055; R1-D-224): a
   * one-time code goes to `email` through NOTIFY, guarded like a sign-in code; the proof is by the
   * customer's device key. Optional: an adapter or a store without it refuses with IPB-PORT-001
   * `unsupported`; off until `int.identity.customer.email_capture.enabled` (IPB-PORT-001
   * `disabled`).
   */
  startEmailVerification?(req: {
    tenantId: string;
    userId: string;
    email: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge>;
  /** Finish it with the code, from the same device key; the address is recorded on the account. */
  confirmEmailVerification?(req: {
    tenantId: string;
    userId: string;
    challengeId: string;
    email: string;
    code: string;
    dpopProof: string;
  }): Promise<VerifiedCustomerEmail>;
  /** The account's verified email address and when it was verified, or null. */
  verifiedEmail?(tenantId: string, userId: string): Promise<VerifiedCustomerEmail | null>;
  /**
   * Delete the account's verified email on the borrower's erasure request (owner answer #161 (3);
   * R1-D-235): one ledgered transaction, reason `erasure_request` with `requestRef` (1 to 128 of
   * `[A-Za-z0-9_.:-]`), never the address; whether or not the capture is on. Idempotent: `erased`
   * is false when there was nothing to delete. Optional: an adapter or a store without it refuses
   * with IPB-PORT-001 `unsupported`.
   */
  eraseVerifiedEmail?(req: {
    tenantId: string;
    userId: string;
    requestRef: string;
  }): Promise<{ erased: boolean }>;
  /**
   * Start a step-up on one signed-in device session (Udofin PR-UDF-056; R1-D-244): a fresh
   * one-time code to the account's registered `login` (it must be this account's) through NOTIFY,
   * guarded like a sign-in code; the proof is by the key of the active device `deviceId`.
   * Optional: an adapter or a store without it refuses with IPB-PORT-001 `unsupported`.
   */
  startStepUp?(req: {
    tenantId: string;
    userId: string;
    deviceId: string;
    channel: CustomerOtpChannel;
    login: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge>;
  /**
   * Finish it with the code, from the same device key and for the same device: the session's
   * `acr` and `auth_time` become the step-up's (ledgered). Wrong code: IPB-IDN-001 `code`.
   */
  confirmStepUp?(req: {
    tenantId: string;
    userId: string;
    deviceId: string;
    challengeId: string;
    code: string;
    dpopProof: string;
  }): Promise<CustomerStepUp>;

  // The second factor (R1-D-636). All optional: an adapter, store or sender without it refuses with
  // IPB-PORT-001 `unsupported`. Signing in with a passkey and adding a factor are off until
  // `int.identity.customer.factors.enabled` (IPB-PORT-001 `disabled`); checking, removing and the ways
  // back work whatever it says. `claims` are the request's own, read with `fresh: true`. A
  // person who has to show something first gets IPB-SEC-001 in the step-up form
  // (`customerStepUpChallenge`): a code, or a factor for whoever has one.

  /** Before the person is known: nothing in the answer says whether any account exists. */
  startPasskeySignIn?(req: {
    tenantId: string;
    dpopProof: string;
    /** As at `startChallenge`. */
    source?: string;
  }): Promise<PasskeyChallenge>;
  /** Finish it from the same device key. The passkey names the account; every refusal is the same. */
  signInWithPasskey?(req: {
    tenantId: string;
    challengeId: string;
    answer: PasskeyAnswer;
    dpopProof: string;
    deviceLabel?: string;
  }): Promise<CustomerSession>;
  /** The person's factors, and whether a recovery code is kept for them. */
  listFactors?(
    claims: CustomerFactorClaims,
  ): Promise<{ factors: CustomerFactor[]; recoveryCode: boolean }>;
  /**
   * Start adding one. The first factor needs a code at most five minutes old; every further one
   * needs a factor the person has, as fresh. `name` is shown beside the passkey or in the app.
   */
  startAddFactor?(req: {
    claims: CustomerFactorClaims;
    kind: CustomerFactorAcr;
    name: string;
    dpopProof: string;
  }): Promise<NewFactorChallenge>;
  /** Finish it. The person is told at every address of the account; other devices are signed out. */
  addFactor?(req: {
    claims: CustomerFactorClaims;
    challengeId: string;
    /** The browser's answer for a passkey, or the app's first code. */
    answer: NewPasskeyAnswer | { code: string };
    label?: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerFactorAdded>;
  /** Ask the signed-in person for one of their factors: for a role, or for one step. */
  startFactorCheck?(req: {
    claims: CustomerFactorClaims;
    kind: CustomerFactorAcr;
    dpopProof: string;
  }): Promise<FactorChallenge>;
  /** Finish it: `factor`, `acr` and `auth_time` of the device session move to it (ledgered). */
  confirmFactorCheck?(req: {
    claims: CustomerFactorClaims;
    challengeId: string;
    answer: PasskeyAnswer | { code: string };
    dpopProof: string;
  }): Promise<CustomerStepUp>;
  /** Remove one, after a fresh factor. With the last one the recovery code goes too. */
  removeFactor?(req: {
    claims: CustomerFactorClaims;
    factorId: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerFactorChanged>;
  /** A new recovery code, after a fresh factor; the old one stops working. */
  newRecoveryCode?(req: {
    claims: CustomerFactorClaims;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerFactorChanged & { recoveryCode: string }>;
  /**
   * Every factor is lost, and the person has the recovery code: with it and a fresh code to the login
   * all factors are removed and the other devices signed out. Have them add a new factor at once.
   */
  useRecoveryCode?(req: {
    claims: CustomerFactorClaims;
    code: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerFactorChanged & { removed: number }>;
  /**
   * Every factor is lost, and so is the recovery code: ask a colleague, after a fresh code to the
   * login. The person is told at every address. A factor of the account shown meanwhile ends it.
   */
  requestFactorReset?(req: {
    claims: CustomerFactorClaims;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerFactorReset & CustomerFactorChanged>;
  /** The person's open request, if any. */
  factorReset?(claims: CustomerFactorClaims): Promise<CustomerFactorReset | undefined>;
  /**
   * A colleague confirms it: another customer of the same tenant, whom your product allows to
   * (`mayConfirmFactorReset`), with a fresh factor of their own. Staff have no customer account, so
   * they cannot. The wait starts now (`int.identity.customer.factors.reset_wait_hours`).
   */
  confirmFactorReset?(req: {
    claims: CustomerFactorClaims;
    resetId: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerFactorReset & CustomerFactorChanged>;
  /** End a request: the person themselves, or a colleague who may confirm it. */
  cancelFactorReset?(req: {
    claims: CustomerFactorClaims;
    resetId: string;
    dpopProof: string;
  }): Promise<void>;
  /** After the wait, the person finishes it with a fresh code: as `useRecoveryCode`. */
  finishFactorReset?(req: {
    claims: CustomerFactorClaims;
    resetId: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerFactorChanged & { removed: number }>;
}

/** An email address a customer proved with a one-time code (PR-UDF-055; R1-D-224). */
export interface VerifiedCustomerEmail {
  /** Lower case. */
  email: string;
  verifiedAt: string;
}

// ---- identity-provider brokers (LawDocsComply PR-LDC-09, R1-D-78) ------------------------------
// A tenant's own SSO: an OIDC or SAML identity provider brokered by the product's realm (Keycloak)
// or organisation (Zitadel), and the email domains that lead to it. The client secret is given by
// SECRETS reference only (`secret://<adapter>/<path>#<key>`) and resolved by the adapter; a literal
// secret is refused by the schema, and no secret is ever returned. Every change is an admin action
// the product puts behind maker-checker (R3); the adapter only executes the approved change.

/** Broker alias: lower case, unique in the realm or organisation, owned by one tenant. */
export const IdpAlias = z.string().regex(/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/);

/** An email domain, lower case (`example.in`, `mail.example.co.in`). */
export const EmailDomain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

/** A domain the product has verified the tenant controls (DNS or similar); only these route. */
export const VerifiedDomain = z.strictObject({
  domain: EmailDomain,
  verifiedAt: z.iso.datetime({ offset: true }),
});
export type VerifiedDomain = z.infer<typeof VerifiedDomain>;

/**
 * The IdP's discovery or metadata URL. Adapters require `https:` (a loopback `http:` URL only
 * with their test-only `allowLoopbackHttp`).
 */
const IdpUrl = z.url({ protocol: /^https?$/ }).max(2048);

const brokerBase = {
  tenantId: z.string().min(1).max(64),
  alias: IdpAlias,
  displayName: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(true),
  domains: z.array(VerifiedDomain).max(50).default([]),
};

export const IdentityProviderSpec = z.discriminatedUnion("protocol", [
  z.strictObject({
    ...brokerBase,
    protocol: z.literal("oidc"),
    /** `…/.well-known/openid-configuration` of the tenant's IdP. */
    discoveryUrl: IdpUrl.refine(
      (u) => new URL(u).pathname.endsWith("/.well-known/openid-configuration"),
      { message: "an OpenID discovery URL (…/.well-known/openid-configuration)" },
    ),
    clientId: z.string().min(1).max(255),
    /** `secret://<adapter>/<path>#<key>`; never the secret itself. */
    clientSecretRef: z.string().refine(isSecretRef, {
      message: "a SECRETS reference (secret://<adapter>/<path>#<key>)",
    }),
    scopes: z
      .array(z.string().regex(/^[\x21\x23-\x5b\x5d-\x7e]{1,64}$/))
      .min(1)
      .max(20)
      .default(["openid", "email", "profile"]),
    /**
     * A step-up may go through this provider (PR-LDC-86): the age your server asks for (`max_age`)
     * goes on to the provider, and an answer whose signed `auth_time` is missing or older is
     * refused. The second factor after it is always the platform's own; what the provider says of
     * its own never counts. A step-up is proved only by all of these: a request your server pushed
     * (`requirePushedRequests`), its `max_age`, the token's `acr`, and `assertRecentSignIn`. Like every
     * field it is as given in each call: left out later, it is off again. Refused (`IPB-PORT-001`, `not_supported`) where the adapter cannot.
     */
    freshSignIn: z.boolean().default(false),
  }),
  z.strictObject({
    ...brokerBase,
    protocol: z.literal("saml"),
    /** The IdP's SAML 2.0 metadata document. */
    metadataUrl: IdpUrl,
  }),
]);
/** What a product passes: defaults (`enabled`, `domains`, `scopes`) may be left out. */
export type IdentityProviderSpec = z.input<typeof IdentityProviderSpec>;
export type IdentityProviderConfig = z.output<typeof IdentityProviderSpec>;

/** A broker as the port reports it: never a secret. */
export interface IdentityProviderInfo {
  tenantId: string;
  alias: string;
  protocol: "oidc" | "saml";
  displayName: string;
  enabled: boolean;
  domains: VerifiedDomain[];
  discoveryUrl?: string;
  clientId?: string;
  metadataUrl?: string;
  /** Only where it is on. */
  freshSignIn?: true;
}

/**
 * Broker management and domain discovery (PR-LDC-09, R1-D-78). Refusals: a malformed spec before
 * any call (schema error); IPB-PORT-004 (`meta.reason` `alias_taken`: the alias belongs to another
 * tenant or was configured by hand; `domain_taken`: a domain already routes to another broker);
 * IPB-PORT-001 when the adapter has no SECRETS resolver or its admin credentials lack the right.
 */
export interface IdentityBrokerAdmin extends Port {
  /** Create or update the tenant's broker `alias`; `created` is false for an update. */
  upsertIdentityProvider(spec: IdentityProviderSpec): Promise<{ alias: string; created: boolean }>;
  /** Remove the tenant's broker; false when it does not exist or is another tenant's. */
  removeIdentityProvider(tenantId: string, alias: string): Promise<{ removed: boolean }>;
  listIdentityProviders(tenantId: string): Promise<IdentityProviderInfo[]>;
  /**
   * The enabled broker a sign-in email's domain routes to, by verified domain; null when none
   * (or the input is not an email address). The product then starts the login with that alias.
   */
  discoverIdentityProvider(email: string): Promise<{ tenantId: string; alias: string } | null>;
}

/** The domain part of an email address, normalised; null when the input is not one. */
export function emailDomainOf(email: string): string | null {
  const at = email.trim().lastIndexOf("@");
  if (at < 1) return null;
  const d = EmailDomain.safeParse(email.trim().slice(at + 1));
  return d.success ? d.data : null;
}

/** The adapters' URL rule: `https:`, or `http:` on a loopback host when tests allow it. */
export function idpUrlAllowed(url: string, allowLoopbackHttp = false): boolean {
  const u = new URL(url);
  if (u.protocol === "https:") return true;
  return allowLoopbackHttp && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}
