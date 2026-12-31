// Customer sign-in through the IDENTITY port (OWNER-QUESTIONS #84 (b), R1-D-19), the part shared by
// the Keycloak and Zitadel adapters:
//   * settings (`int.identity.customer.*`, registered in @infrabyx/config) with the IPB-02 bounds;
//   * the guard: per-account send limits, a resend interval, exponential back-off after
//     consecutive wrong codes and a timed lockout (IPB-02 §02.4.6.2 `auth.otp`), enforced before the
//     IdP is called, so a refused request costs the IdP nothing;
//   * challenges bound to the device key that asked for the code, with attempts per code;
//   * devices: the DPoP key of each signed-in device, its IdP session and a hash of its current
//     refresh token. A refresh is accepted only with a proof by the same key and the current
//     token; a request only with a proof by an active device key of the token's user (and, where
//     the IdP binds natively, by the key in the token's `cnf.jkt`);
//   * DPoP proofs verified by `verifyDpopProof` (R1-D-18) with a replay store shared by replicas.
// Codes are delivered by the `CustomerOtpSender` (NOTIFY) and never stored or logged here.
import {
  UnheldRecords,
  type LegalHoldCheck,
  type LegalHoldResource,
} from "@infrabyx/contracts/legal-hold";
import { Redis } from "ioredis";
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type { ErasureHandler } from "@infrabyx/contracts";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { HELD_AS, keptRecords, LOCK_BROWSERS, LOCKED_PLACE } from "./locked-records.js";
import {
  accountErasure,
  accountHashOf,
  unusedAccountErasure,
  unusedAccounts,
  type AccountErasureIdp,
  type CustomerAccountErasureOptions,
  type UnusedAccount,
  type WorkspaceAccounts,
} from "./account-erasure.js";
import {
  CUSTOMER_ACR_VALUES,
  CustomerAcr,
  customerLogin,
  CustomerStepUpPolicy,
  type CustomerStepUpPolicyInput,
  isPlatformRole,
  isTenantRole,
  SealedAddress,
  type AdapterDescriptor,
  type CustomerChallenge,
  type CustomerStepUp,
  type CustomerDevice,
  type CustomerFactorAcr,
  type CustomerFactorClaims,
  type CustomerIdentityPort,
  type CustomerOtpChannel,
  type CustomerLoginChanged,
  type CustomerLoginClaims,
  type CustomerLoginNotice,
  type CustomerLoginRef,
  type CustomerOtpSender,
  type CustomerSecondLogin,
  type CustomerSession,
  type DpopTarget,
  type PortHealth,
  type SealedContactResolver,
  type VerifiedClaims,
  type VerifiedCustomerClaims,
  type VerifiedCustomerEmail,
} from "@infrabyx/contracts";
import {
  keptHash,
  keptHashes,
  newId,
  randomBytes,
  randomInt,
  sha256Hex,
  toBase64Url,
  verifyDpopProof,
  type ReplayStore,
  type ValueHasher,
} from "@infrabyx/crypto";
import type { RevocationStore, TokenVerifier } from "./common.js";
import {
  CustomerFactorFlows,
  deviceCodeAt,
  FACTOR_FRESH_SECONDS,
  resetAccounts,
  type CustomerFactorStore,
  type FactorHold,
  type FactorIdp,
  type FactorResetEnd,
  type FactorResetRecord,
} from "./customer-factors.js";

// ---- settings -----------------------------------------------------------------------------------

export interface CustomerIdentitySettings {
  codeTtlSeconds: number;
  attemptsPerCode: number;
  maxSends: number;
  sendWindowSeconds: number;
  resendIntervalSeconds: number;
  backoffAfterFailures: number;
  backoffBaseSeconds: number;
  lockoutAfterFailures: number;
  lockoutSeconds: number;
  sessionIdleSeconds: number;
  sessionMaxSeconds: number;
  dpopMaxAgeSeconds: number;
  dpopMaxSkewSeconds: number;
  factorMfaHours: number;
  factorResetWaitHours: number;
  /** Days after an ordinary sign-out that the browser's key stays known; 0 keeps none. */
  signedOutKeyDays: number;
  /**
   * Days after an ordinary sign-out that the record of it stays (PR-UDF-181). It never makes the browser
   * count as known for longer than `signedOutKeyDays`; the longer of the two decides when the row goes.
   * 0, the default: the record goes with the known key.
   */
  signedOutRecordDays: number;
  /**
   * Hours after its end that the record of a code stays: the setting of `CustomerSignInRetention`. Above
   * 720 the erasure of an account locks these records instead of deleting them (R1-D-817).
   */
  codeRecordHours: number;
}

/** Setting key, default and bounds of each value (the registry in @infrabyx/config holds the same). */
export const CUSTOMER_IDENTITY_SETTINGS: Readonly<
  Record<keyof CustomerIdentitySettings, { key: string; default: number; min: number; max: number }>
> = Object.freeze({
  codeTtlSeconds: {
    key: "int.identity.customer.otp.code_ttl_seconds",
    default: 300,
    min: 60,
    max: 600,
  },
  attemptsPerCode: {
    key: "int.identity.customer.otp.attempts_per_code",
    default: 5,
    min: 1,
    max: 5,
  },
  maxSends: { key: "int.identity.customer.otp.max_sends", default: 10, min: 1, max: 10 },
  sendWindowSeconds: {
    key: "int.identity.customer.otp.send_window_seconds",
    default: 600,
    min: 600,
    max: 3600,
  },
  resendIntervalSeconds: {
    key: "int.identity.customer.otp.resend_interval_seconds",
    default: 30,
    min: 30,
    max: 300,
  },
  backoffAfterFailures: {
    key: "int.identity.customer.otp.backoff_after_failures",
    default: 5,
    min: 1,
    max: 5,
  },
  backoffBaseSeconds: {
    key: "int.identity.customer.otp.backoff_base_seconds",
    default: 30,
    min: 30,
    max: 300,
  },
  lockoutAfterFailures: {
    key: "int.identity.customer.otp.lockout_after_failures",
    default: 10,
    min: 3,
    max: 10,
  },
  lockoutSeconds: {
    key: "int.identity.customer.otp.lockout_seconds",
    default: 900,
    min: 900,
    max: 86_400,
  },
  sessionIdleSeconds: {
    key: "int.identity.customer.session.idle_seconds",
    default: 1800,
    min: 300,
    max: 1800,
  },
  sessionMaxSeconds: {
    key: "int.identity.customer.session.max_seconds",
    default: 43_200,
    min: 3600,
    max: 43_200,
  },
  dpopMaxAgeSeconds: {
    key: "int.identity.customer.dpop.max_age_seconds",
    default: 60,
    min: 10,
    max: 300,
  },
  dpopMaxSkewSeconds: {
    key: "int.identity.customer.dpop.max_skew_seconds",
    default: 30,
    min: 0,
    max: 60,
  },
  factorMfaHours: {
    key: "int.identity.customer.factors.mfa_hours",
    default: 12,
    min: 1,
    max: 12,
  },
  factorResetWaitHours: {
    key: "int.identity.customer.factors.reset_wait_hours",
    default: 24,
    min: 24,
    max: 168,
  },
  signedOutKeyDays: {
    key: "int.identity.customer.retention.signed_out_key_days",
    default: 30,
    min: 0,
    max: 30,
  },
  signedOutRecordDays: {
    key: "int.identity.customer.retention.signed_out_record_days",
    default: 0,
    min: 0,
    max: 400,
  },
  codeRecordHours: {
    key: "int.identity.customer.retention.challenge_hours",
    default: 24,
    min: 1,
    max: 9600,
  },
});

export const CUSTOMER_IDENTITY_DEFAULTS: Readonly<CustomerIdentitySettings> = Object.freeze(
  Object.fromEntries(
    Object.entries(CUSTOMER_IDENTITY_SETTINGS).map(([k, v]) => [k, v.default]),
  ) as unknown as CustomerIdentitySettings,
);

/** Complete and check settings; a value outside its bounds is a RangeError (never clamped). */
export function customerIdentitySettings(
  over: Partial<CustomerIdentitySettings> = {},
): CustomerIdentitySettings {
  const s = { ...CUSTOMER_IDENTITY_DEFAULTS, ...over };
  for (const [k, b] of Object.entries(CUSTOMER_IDENTITY_SETTINGS)) {
    const v = s[k as keyof CustomerIdentitySettings];
    if (!Number.isInteger(v) || v < b.min || v > b.max)
      throw new RangeError(`${b.key} must be an integer from ${b.min} to ${b.max}`);
  }
  if (s.lockoutAfterFailures <= s.backoffAfterFailures)
    throw new RangeError("the lockout comes after the back-off starts");
  return s;
}

/** Read the settings through a settings getter (e.g. `(k) => settings.get(ctx, k)`). */
export async function readCustomerIdentitySettings(
  get: (key: string) => Promise<unknown>,
): Promise<CustomerIdentitySettings> {
  const out: Partial<CustomerIdentitySettings> = {};
  for (const [k, b] of Object.entries(CUSTOMER_IDENTITY_SETTINGS)) {
    const v = await get(b.key);
    if (v === null || v === undefined) continue;
    if (typeof v !== "number") throw new RangeError(`${b.key} must be a number`);
    out[k as keyof CustomerIdentitySettings] = v;
  }
  return customerIdentitySettings(out);
}

// ---- errors -------------------------------------------------------------------------------------

export const customerRefused = (reason: string, detail: string): IpbError =>
  new IpbError("IPB-IDN-001", { detail, meta: { reason } });
const limited = (reason: string, retryAfterMs: number): IpbError =>
  new IpbError("IPB-SEC-019", {
    detail: "too many sign-in codes or wrong codes for this account; try again later",
    meta: { reason, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) },
  });

// ---- the step-up check (pure; PR-UDF-056, R1-D-244) ---------------------------------------------

/** What a level asks of the person. */
const STEP_UP_ASKS: Readonly<Record<CustomerAcr, string>> = {
  otp: "sign-in code",
  app: "second factor",
  passkey: "passkey",
};

/** An `auth_time` up to this far ahead of the clock is skew (age 0); further ahead fails closed. */
export const CUSTOMER_AUTH_TIME_SKEW_SECONDS = 30;

/**
 * Whether a customer session meets a sensitive action's policy: its `acr` at least the policy's
 * and its `auth_time` at most `maxAgeSeconds` old at `now` (epoch ms), or the same of the last
 * second factor it showed (`factor`), which a later code does not take away. Otherwise `IPB-SEC-001` in
 * the step-up form (`meta.step_up`, `customer`, `required_acr`, `max_age`) and nothing else: not
 * the session's level, its age or which test failed. `customerStepUpChallenge` turns it into the
 * RFC 9470 401. A malformed policy is a TypeError (a programming error, never a refusal).
 */
export function assertCustomerStepUp(
  claims: Pick<VerifiedCustomerClaims, "acr" | "auth_time" | "factor">,
  policy: CustomerStepUpPolicyInput,
  now: number = Date.now(),
): void {
  const p = CustomerStepUpPolicy.safeParse(policy);
  if (!p.success) throw new TypeError("assertCustomerStepUp: the policy is not a step-up policy");
  const { acr, maxAgeSeconds } = p.data;
  const rank = (a: unknown) => CUSTOMER_ACR_VALUES.indexOf(a as CustomerAcr);
  const meets = (proved: unknown, t: unknown) => {
    const age = typeof t === "number" && Number.isFinite(t) ? Math.floor(now / 1000) - t : NaN;
    return (
      rank(proved) >= 0 &&
      rank(proved) >= rank(acr) &&
      age >= -CUSTOMER_AUTH_TIME_SKEW_SECONDS &&
      age <= maxAgeSeconds
    );
  };
  if (meets(claims.acr, claims.auth_time)) return;
  if (claims.factor && meets(claims.factor.acr, claims.factor.auth_time)) return;
  throw new IpbError("IPB-SEC-001", {
    detail: `a fresh ${STEP_UP_ASKS[acr]} is needed for this action`,
    meta: { step_up: true, customer: true, required_acr: acr, max_age: maxAgeSeconds },
  });
}

/**
 * The RFC 9470 answer for a refusal from `assertCustomerStepUp`: status 401 and
 * `WWW-Authenticate: DPoP error="insufficient_user_authentication", …, acr_values="otp",
 * max_age=300, algs="ES256"` (the DPoP scheme of RFC 9449 §7.1, as the session's tokens are
 * DPoP-bound). Returns null for any other error, which keeps its own status.
 */
export function customerStepUpChallenge(e: unknown): {
  status: 401;
  headers: { "www-authenticate": string };
  requiredAcr: CustomerAcr;
  maxAge: number;
} | null {
  if (!(e instanceof IpbError) || e.code !== "IPB-SEC-001") return null;
  const m = e.meta;
  if (m?.step_up !== true || m.customer !== true) return null;
  const acr = CustomerAcr.safeParse(m.required_acr);
  const age = CustomerStepUpPolicy.shape.maxAgeSeconds.safeParse(m.max_age);
  if (typeof m.max_age !== "number" || !acr.success || !age.success) return null;
  return {
    status: 401,
    requiredAcr: acr.data,
    maxAge: age.data,
    headers: {
      "www-authenticate": `DPoP error="insufficient_user_authentication", error_description="A fresh ${STEP_UP_ASKS[acr.data]} is required", acr_values="${acr.data}", max_age=${age.data}, algs="ES256"`,
    },
  };
}

// ---- the guard (pure) ---------------------------------------------------------------------------

export interface GuardState {
  windowStart: number;
  sends: number;
  lastSendAt?: number;
  failures: number;
  lastFailureAt?: number;
  lockedUntil?: number;
}

export const freshGuard = (now: number): GuardState => ({
  windowStart: now,
  sends: 0,
  failures: 0,
});

/** Admit one more code for the account, or say how long to wait. */
export function admitSend(
  g: GuardState,
  s: CustomerIdentitySettings,
  now: number,
):
  | { ok: true; next: GuardState; resendAfter: number }
  | { ok: false; reason: string; retryAfterMs: number } {
  if (g.lockedUntil !== undefined && g.lockedUntil > now)
    return { ok: false, reason: "locked", retryAfterMs: g.lockedUntil - now };
  if (
    s.resendIntervalSeconds > 0 && // with none, a clock a little behind another's is no reason to wait
    g.lastSendAt !== undefined &&
    g.lastSendAt + s.resendIntervalSeconds * 1000 > now
  )
    return {
      ok: false,
      reason: "resend_interval",
      retryAfterMs: g.lastSendAt + s.resendIntervalSeconds * 1000 - now,
    };
  const windowOpen = now - g.windowStart < s.sendWindowSeconds * 1000;
  const base = windowOpen ? g : { ...g, windowStart: now, sends: 0 };
  if (base.sends >= s.maxSends)
    return {
      ok: false,
      reason: "max_sends",
      retryAfterMs: base.windowStart + s.sendWindowSeconds * 1000 - now,
    };
  const next = { ...base, sends: base.sends + 1, lastSendAt: now };
  return { ok: true, next, resendAfter: now + s.resendIntervalSeconds * 1000 };
}

/** Admit one more try at a code: refused while locked, or inside the back-off after failures. */
export function admitAttempt(
  g: GuardState,
  s: CustomerIdentitySettings,
  now: number,
): { ok: true } | { ok: false; reason: string; retryAfterMs: number } {
  if (g.lockedUntil !== undefined && g.lockedUntil > now)
    return { ok: false, reason: "locked", retryAfterMs: g.lockedUntil - now };
  if (g.failures >= s.backoffAfterFailures && g.lastFailureAt !== undefined) {
    const wait = s.backoffBaseSeconds * 1000 * 2 ** (g.failures - s.backoffAfterFailures);
    if (g.lastFailureAt + wait > now)
      return { ok: false, reason: "backoff", retryAfterMs: g.lastFailureAt + wait - now };
  }
  return { ok: true };
}

/** A wrong code: one more failure; at the lockout threshold the account locks and the count resets. */
export function afterFailure(g: GuardState, s: CustomerIdentitySettings, now: number): GuardState {
  const failures = g.failures + 1;
  if (failures >= s.lockoutAfterFailures)
    return { ...g, failures: 0, lastFailureAt: now, lockedUntil: now + s.lockoutSeconds * 1000 };
  return { ...g, failures, lastFailureAt: now };
}

export const afterSuccess = (g: GuardState): GuardState => {
  const { lastFailureAt: _l, ...rest } = g;
  return { ...rest, failures: 0 };
};

// ---- the guard by who asks (pure; PR-LD-18, R1-D-598) -------------------------------------------
//
// The limits of IPB-02 are per account, so whoever knows a login could use them all up and keep its
// owner out. The same numbers are therefore divided, never raised: a part is kept for a device that
// signed in to the account before (its key proves it), and one source may use only a part of what
// is left to the others.

/** Who asks for a code: the key of its proof, and the source the product names (never stored). */
export interface CodeAsker {
  jkt: string;
  source?: string;
}

/** The part kept back out of `n`: three tenths, and nothing of a limit too small to divide. */
const keptBack = (n: number): number => (n >= 4 ? Math.max(1, Math.floor(n * 0.3)) : 0);

/** The guard rows of one account. `others` is the account's own row, as before the division. */
interface GuardSet {
  others: GuardState;
  known?: GuardState;
  source?: GuardState;
}
type GuardPart = keyof GuardSet;
/** The names of the rows an asker's request reads, in the order they are locked. */
type GuardKeys = Partial<Record<GuardPart, string>> & { others: string };

const knownHash = (userId: string) => sha256Hex(`customer-known:${userId}`);
const sourceHash = (userId: string, source: string) =>
  sha256Hex(`customer-source:${userId}:${source}`);

/** What a challenge remembers of who asked, beside the IdP's own handle; absent before 1.61. */
const GUARD_REF = "ipb_guard";
const SOURCE_REF = "ipb_source";

function guardRef(userId: string, known: boolean, asker: CodeAsker): Record<string, string> {
  if (known) return { [GUARD_REF]: "known" };
  return {
    [GUARD_REF]: "others",
    ...(asker.source ? { [SOURCE_REF]: sourceHash(userId, asker.source) } : {}),
  };
}

function guardKeys(userId: string, ref: Record<string, string>): GuardKeys {
  const others = accountHash(userId);
  if (ref[GUARD_REF] === undefined) return { others };
  return {
    others,
    known: knownHash(userId),
    ...(ref[SOURCE_REF] ? { source: ref[SOURCE_REF] } : {}),
  };
}

const lockedAt = (g: GuardState, now: number) => g.lockedUntil !== undefined && g.lockedUntil > now;

/**
 * The parts this request counts on, each with its limits. The sum over the account never passes the
 * limit as it stands: what one side has used is taken off the other's.
 */
function guardParts(
  g: GuardSet,
  ref: Record<string, string>,
  s: CustomerIdentitySettings,
  now: number,
): Array<{ part: GuardPart; s: CustomerIdentitySettings }> {
  if (ref[GUARD_REF] === undefined || !g.known) return [{ part: "others", s }];
  const sent = (x: GuardState) => (now - x.windowStart < s.sendWindowSeconds * 1000 ? x.sends : 0);
  const sends = s.maxSends - keptBack(s.maxSends);
  const fails = s.lockoutAfterFailures - keptBack(s.lockoutAfterFailures);
  if (ref[GUARD_REF] === "known") {
    // Locking the others' part puts their count back to zero: it was all of it.
    const failed = lockedAt(g.others, now) ? fails : g.others.failures;
    return [
      {
        part: "known",
        s: {
          ...s,
          maxSends: s.maxSends - sent(g.others),
          lockoutAfterFailures: s.lockoutAfterFailures - failed,
        },
      },
    ];
  }
  const parts: Array<{ part: GuardPart; s: CustomerIdentitySettings }> = [
    {
      part: "others",
      s: {
        ...s,
        maxSends: Math.min(sends, s.maxSends - sent(g.known)),
        lockoutAfterFailures: Math.min(fails, s.lockoutAfterFailures - g.known.failures),
      },
    },
  ];
  if (g.source)
    parts.push({
      part: "source",
      s: { ...s, maxSends: sends - keptBack(sends), lockoutAfterFailures: fails - keptBack(fails) },
    });
  return parts;
}

/**
 * A lock on the known devices' part holds for everyone, as only the account's own devices can cause
 * it; so it does on both sides where the limit is too small to keep a part back.
 */
function heldBy(
  g: GuardSet,
  ref: Record<string, string>,
  s: CustomerIdentitySettings,
  now: number,
) {
  if (ref[GUARD_REF] === undefined || !g.known) return undefined;
  if (ref[GUARD_REF] !== "known") return lockedAt(g.known, now) ? g.known : undefined;
  return keptBack(s.lockoutAfterFailures) === 0 && lockedAt(g.others, now) ? g.others : undefined;
}

type GuardWrites = Partial<Record<GuardPart, GuardState>>;
type Refused = { ok: false; reason: string; retryAfterMs: number };

/** `admitSend` on every part; the gap between two codes counts for the account as a whole. */
function admitSendBy(
  g: GuardSet,
  ref: Record<string, string>,
  s: CustomerIdentitySettings,
  now: number,
): { ok: true; writes: GuardWrites; resendAfter: number } | Refused {
  const held = heldBy(g, ref, s, now);
  if (held) return { ok: false, reason: "locked", retryAfterMs: held.lockedUntil! - now };
  const last = Math.max(g.others.lastSendAt ?? 0, g.known?.lastSendAt ?? 0);
  const writes: GuardWrites = {};
  let resendAfter = now;
  for (const { part, s: own } of guardParts(g, ref, s, now)) {
    const state = g[part]!;
    const r = admitSend(last > 0 ? { ...state, lastSendAt: last } : state, own, now);
    if (!r.ok) return r;
    writes[part] = r.next;
    resendAfter = r.resendAfter;
  }
  return { ok: true, writes, resendAfter };
}

/** `admitAttempt` on every part. */
function admitAttemptBy(
  g: GuardSet,
  ref: Record<string, string>,
  s: CustomerIdentitySettings,
  now: number,
): { ok: true } | Refused {
  const held = heldBy(g, ref, s, now);
  if (held) return { ok: false, reason: "locked", retryAfterMs: held.lockedUntil! - now };
  for (const { part, s: own } of guardParts(g, ref, s, now)) {
    const r = admitAttempt(g[part]!, own, now);
    if (!r.ok) return r;
  }
  return { ok: true };
}

/**
 * What a challenge remembers of a part before its own last try: `<lock it caused>:<failures>:<last
 * failure>:<the try>`, each a number or empty.
 */
const tryRef = (part: GuardPart) => `ipb_try_${part}`;

/**
 * A try counts as a wrong one on every part when it is admitted, in the same transaction (PR-LD-30;
 * R1-D-626): counted after the answer, any number of tries at the same moment would all be admitted.
 * `settledBy` takes it back when the code was right.
 */
function countedBy(
  g: GuardSet,
  ref: Record<string, string>,
  s: CustomerIdentitySettings,
  now: number,
): { writes: GuardWrites; ref: Record<string, string> } {
  const writes: GuardWrites = {};
  const marks: Record<string, string> = {};
  for (const { part, s: own } of guardParts(g, ref, s, now)) {
    const next = afterFailure(g[part]!, own, now);
    writes[part] = next;
    const { lockedUntil, failures, lastFailureAt } = g[part]!;
    const lock = next.lockedUntil === lockedUntil ? "" : next.lockedUntil;
    marks[tryRef(part)] = `${lock}:${failures}:${lastFailureAt ?? ""}:${now}`;
  }
  return { writes, ref: { ...ref, ...marks } };
}

/**
 * The end of a counted try. Right: the failures are cleared, and a lock that this try caused ends.
 * `undefined`, nobody could say: only its own count is taken back. Wrong: it is counted already.
 */
function settledBy(
  g: GuardSet,
  ref: Record<string, string>,
  ok: boolean | undefined,
  s: CustomerIdentitySettings,
  now: number,
): GuardWrites {
  const writes: GuardWrites = {};
  if (ok === false) return writes;
  for (const { part } of guardParts(g, ref, s, now)) {
    const { lockedUntil, ...state } = g[part]!;
    const [until, before, last, at] = (ref[tryRef(part)] ?? "").split(":");
    const own = lockedUntil !== undefined && String(lockedUntil) === until;
    const held = own || lockedUntil === undefined ? state : { ...state, lockedUntil };
    if (ok) {
      writes[part] = afterSuccess(held);
      continue;
    }
    // The back-off counts from the failure before, unless another try has failed since.
    const { lastFailureAt, ...rest } = held;
    const newer = lastFailureAt !== undefined && String(lastFailureAt) !== at;
    const since = newer ? lastFailureAt : last ? Number(last) : undefined;
    writes[part] = {
      ...rest,
      failures: own ? Number(before) : Math.max(0, state.failures - 1),
      ...(since === undefined ? {} : { lastFailureAt: since }),
    };
  }
  return writes;
}

// ---- records and the store ----------------------------------------------------------------------

export interface ChallengeRecord {
  id: string;
  tenantId: string;
  userId: string;
  channel: CustomerOtpChannel;
  jkt: string;
  /** The IdP's handle on the code (Keycloak challenge id; Zitadel session). Never the code. */
  idpRef: Record<string, string>;
  attempts: number;
  expiresAt: number;
  consumedAt?: number;
}

export interface DeviceRecord {
  id: string;
  tenantId: string;
  userId: string;
  jkt: string;
  idpSession: string;
  refreshHash: string;
  label?: string;
  createdAt: number;
  lastUsedAt: number;
  revokedAt?: number;
  revokedReason?: DeviceRevocationReason;
  /** The device session's last step-up (PR-UDF-056; R1-D-244): when, and at which level. */
  stepUpAt?: number;
  stepUpAcr?: CustomerAcr;
  /** Set when this session began with a passkey and not with a code (R1-D-636). */
  signedInWith?: "passkey";
  /** The last passkey or app code shown on this session: when, and which. */
  factorAt?: number;
  factorAcr?: CustomerFactorAcr;
}

export type DeviceRevocationReason = "sign_out" | "revoked" | "key_mismatch" | "security";
/** Why a device is deleted at once, not by retention (owner answer #86, R1-D-23). */
export type DeviceDeletionReason = "unbound" | "account_closed";

/** What the retention job deletes (owner answer #86, R1-D-23); times in epoch milliseconds. */
export interface CustomerRetentionCutoffs {
  /** Challenges that expired before this. */
  challengesExpiredBefore: number;
  /** Devices last used before this. */
  devicesUnusedSince: number;
  /** Guard rows whose lock, send window and failure window all ended before this. */
  guardsEndedBefore: number;
  /** The guard's send window and lockout (`int.identity.customer.otp.*`), which end a guard row. */
  sendWindowMs: number;
  lockoutMs: number;
  /** Keys of ordinary sign-outs before this (PR-OH-40), and devices that such a sign-out left behind. */
  keysSignedOutBefore?: number;
  /** The keys alone, when their record stays longer than the browser counts as known (PR-UDF-181). */
  keyRecordsSignedOutBefore?: number;
  /**
   * Of challenges that expired before this, only the record stays: what the check of the code needed
   * (hashes of the code and the login, the provider's reference) is taken out (PR-UDF-181).
   */
  challengesClearedBefore?: number;
  /** Requests to reset the second factors that ended before this (#363, R1-D-659). */
  resetsEndedBefore?: number;
}
export interface CustomerPurgeCounts {
  challenges: number;
  guards: number;
  devices: number;
  /** Keys kept after an ordinary sign-out; absent from a store without them. */
  keys?: number;
  /** Requests to reset the second factors; absent from a store without them. */
  resets?: number;
  /** Challenges of which only the record was left (PR-UDF-181); absent when there were none. */
  cleared?: number;
  /** Locked records whose days are over (R1-D-817); absent when there were none. */
  locked?: number;
}

/** What stays of a challenge's `idpRef` in its record: what the code was for. */
const RECORD_PARTS = ["purpose", "kind"] as const;

/**
 * The keys of browsers that signed out in the ordinary way (`connectors/0024`, PR-OH-40): the
 * thumbprint, the account and the day. They only say that a code is asked for by a known browser.
 */
export interface CustomerKnownKeyStore {
  /** In one transaction: delete a device that was signed out, and keep its key. False if there was none. */
  keep(tenantId: string, deviceId: string, now: number): Promise<boolean>;
  /**
   * Forget this key of the account, or without one all of them; how many there were. `lockRecord`: their
   * record is locked until its days are over (R1-D-817); a store that ignores it deletes it, as before.
   */
  forget(
    tenantId: string,
    userId: string,
    jkt?: string,
    o?: { lockRecord?: boolean },
  ): Promise<number>;
}

/** A guard row is done once its lock, its send window and a lockout after its last failure ended. */
export const guardEnded = (g: GuardState, c: CustomerRetentionCutoffs): boolean =>
  (g.lockedUntil ?? 0) < c.guardsEndedBefore &&
  g.windowStart + c.sendWindowMs < c.guardsEndedBefore &&
  (g.lastFailureAt === undefined || g.lastFailureAt + c.lockoutMs < c.guardsEndedBefore);

export interface CustomerAuthStore {
  /**
   * Count one code for the account (guard), or throw IPB-SEC-019. With `asker` the account's limits
   * are divided between its known devices and everybody else (PR-LD-18); `guard` then goes into the
   * challenge's `idpRef`, so that its tries count on the same part. A store that ignores `asker`
   * counts on the account as a whole, as before.
   */
  reserveSend(
    tenantId: string,
    userId: string,
    s: CustomerIdentitySettings,
    now: number,
    asker?: CodeAsker,
  ): Promise<{ resendAfter: number; guard?: Record<string, string> }>;
  saveChallenge(c: ChallengeRecord): Promise<void>;
  getChallenge(tenantId: string, id: string): Promise<ChallengeRecord | undefined>;
  /**
   * Count one try at the challenge's code: refused (IPB-SEC-019) while the account is locked or
   * backing off, and (IPB-IDN-001) when the challenge is used, expired or out of tries. An admitted
   * try counts as a wrong one from here on, in the same transaction, so that tries at the same
   * moment cannot all be admitted (PR-LD-30); `settle` takes it back.
   */
  attempt(
    tenantId: string,
    id: string,
    s: CustomerIdentitySettings,
    now: number,
  ): Promise<ChallengeRecord>;
  /**
   * The answer to a counted try: a success consumes the challenge and clears the failures; a failure
   * stays counted.
   */
  settle(
    tenantId: string,
    id: string,
    ok: boolean,
    s: CustomerIdentitySettings,
    now: number,
  ): Promise<void>;
  /** The IdP gave no answer: take back this try's own count. Without it the try stays counted. */
  unanswered?(
    tenantId: string,
    id: string,
    s: CustomerIdentitySettings,
    now: number,
  ): Promise<void>;
  /**
   * A new session. The key that was kept for the same browser goes; `lockRecord` as in
   * `CustomerKnownKeyStore.forget` (#424 (1)).
   */
  createDevice(d: DeviceRecord, o?: { lockRecord?: boolean }): Promise<void>;
  deviceByRefresh(tenantId: string, refreshHash: string): Promise<DeviceRecord | undefined>;
  /** Compare-and-set of the refresh hash; false if another refresh won. */
  rotateRefresh(
    tenantId: string,
    deviceId: string,
    from: string,
    to: string,
    now: number,
  ): Promise<boolean>;
  /**
   * The active device of the user with this key. A store may cache the answer for at most 15 s;
   * `fresh` reads past any cache (a step-up check, PR-UDF-056). `tokenIssuedAt` is when the
   * identity provider made the request's token: an answer kept from before the sign-in that the
   * token comes from must not be given (PR-LD-52).
   */
  activeDevice(
    tenantId: string,
    userId: string,
    jkt: string,
    o?: { fresh?: boolean; tokenIssuedAt?: number },
  ): Promise<DeviceRecord | undefined>;
  listDevices(tenantId: string, userId: string): Promise<DeviceRecord[]>;
  revokeDevice(
    tenantId: string,
    deviceId: string,
    reason: DeviceRevocationReason,
    now: number,
  ): Promise<DeviceRecord | undefined>;
  /**
   * Delete a revoked device at once (unbound, or the account closed); false if none. Ledgered.
   * `lockRecord` as in `CustomerKnownKeyStore.forget`.
   */
  deleteDevice(
    tenantId: string,
    deviceId: string,
    reason: DeviceDeletionReason,
    o?: { lockRecord?: boolean },
  ): Promise<boolean>;
  /** Delete what the cut-offs make due, at most `limit` rows per table; each deletion ledgered. */
  purge(tenantId: string, c: CustomerRetentionCutoffs, limit: number): Promise<CustomerPurgeCounts>;
  /** Of these ids, the ones whose account was erased (`connectors/0027`; PR-LD-17). */
  erasedAccounts?(tenantId: string, ids: readonly string[]): Promise<string[]>;
  /**
   * Ledger an account event without personal data (PR-UDF-034: `identity.customer.login.change`,
   * `identity.customer.login.retire`; PR-EQ-013: `identity.customer.sign_out_everywhere`). Optional for stores written before 1.x of this method.
   */
  recordAccountEvent?(tenantId: string, userId: string, action: string): Promise<void>;
  /**
   * Record the account's verified email address (PR-UDF-055; R1-D-224), replacing an earlier
   * one, ledgered as `identity.customer.email.verify` without the address. Optional for stores
   * written before 1.x of this method; without it the capture is `unsupported`.
   */
  saveVerifiedEmail?(
    tenantId: string,
    userId: string,
    email: string,
    verifiedAt: number,
  ): Promise<void>;
  verifiedEmail?(
    tenantId: string,
    userId: string,
  ): Promise<{ email: string; verifiedAt: number } | undefined>;
  /**
   * Delete the account's verified email (owner answer #161 (3); R1-D-235), in one transaction
   * with its `identity.customer.verified_email.delete` ledger entry (the reason, whether a row was
   * found, the erasure request's reference; never the address). True if a row was deleted; a
   * second call deletes nothing, does not fail, and is ledgered with `found: false`. Optional for
   * stores written before 1.x of this method; a store that can save an address but not delete it
   * makes `retireLogin` and `eraseVerifiedEmail` refuse (IPB-PORT-001 `unsupported`).
   */
  deleteVerifiedEmail?(
    tenantId: string,
    userId: string,
    reason: VerifiedEmailDeletionReason,
    requestRef?: string,
  ): Promise<boolean>;
  /**
   * Record a step-up on an active (unrevoked) device (PR-UDF-056; R1-D-244), ledgered as
   * `identity.customer.device.step_up` in the same transaction; the time never moves back. False
   * when the device is revoked or gone. Optional for stores written before 1.x of this method;
   * without it the step-up is `unsupported`.
   */
  recordStepUp?(tenantId: string, deviceId: string, acr: CustomerAcr, at: number): Promise<boolean>;
  /**
   * The second logins of accounts (`connectors/0019`; PR-EQ-013, R1-D-557). Optional for stores
   * written before 1.x of these methods; without them linking is `unsupported`.
   */
  secondLogins?: SecondLoginStore;
  /** Accounts nobody ever signed in to (`connectors/0020`, R1-D-581); without it none is closed. */
  unusedAccounts?: UnusedAccountStore;
  /** Second factors shown and reset requests (`connectors/0022`, R1-D-636); without it `unsupported`. */
  factors?: CustomerFactorStore;
  /** Optional for stores written before PR-OH-40: `signOut` then forgets the browser at once. */
  knownKeys?: CustomerKnownKeyStore;
}

/**
 * Which accounts were opened by a request for a code and never signed in to. An account it does not
 * know counts as used. Every change is ledgered with the account's hash.
 */
export interface UnusedAccountStore {
  /** The account was just opened. Changes nothing once the account has a device. */
  opened(tenantId: string, userId: string, at: number): Promise<void>;
  /** Take the account for closing: from now on no device can be written for it. False if it was used. */
  claim(tenantId: string, userId: string, at: number): Promise<boolean>;
  /** End the claim: the account was closed, or stays as it was. */
  settle(tenantId: string, userId: string, closed: boolean): Promise<void>;
}

/** Every change is ledgered with the account's hash and the channel, never the login or its hash. */
export interface SecondLoginStore {
  byLogin(tenantId: string, loginHash: string): Promise<SecondLoginRecord | undefined>;
  ofAccount(tenantId: string, userId: string): Promise<SecondLoginRecord | undefined>;
  /**
   * Write a pending row, first removing pending ones that a stopped process left (older than three
   * minutes) for this login or account. False when either is taken.
   */
  link(tenantId: string, r: SecondLoginRecord): Promise<boolean>;
  /** Confirm a pending row no older than a minute; false when it is gone or too old. */
  confirm(tenantId: string, userId: string, loginHash: string, at: number): Promise<boolean>;
  /** Remove the account's row for this login; false when there is none. */
  unlink(tenantId: string, userId: string, loginHash: string, reason: string): Promise<boolean>;
  /**
   * Swap the account's second login `from` for `to`; false when `from` is gone or `to` is taken. With
   * `at` (now), a pending row for `to` that a stopped process left is removed first, as in `link`.
   */
  replace(
    tenantId: string,
    from: string,
    to: SecondLoginRecord,
    reason?: "new_key",
    at?: number,
  ): Promise<boolean>;
}

/** Ledgered actions on an account nobody signed in to (`connectors/0020`). */
const UNUSED_ACTION = "identity.customer.unused_account";
/** A claim lapses after this long; the trigger of `connectors/0020` has the same time. */
const UNUSED_CLAIM_MS = 180_000;

/** Ledgered actions on the second login (`connectors/0019`; the 0019 triggers name them). */
const LINK_ACTION = "identity.customer.login.link";
const CONFIRM_LINK_ACTION = "identity.customer.login.confirm";
const UNLINK_ACTION = "identity.customer.login.unlink";
const REPLACE_ACTION = "identity.customer.login.replace";

export interface SecondLoginRecord {
  loginHash: string;
  userId: string;
  channel: CustomerOtpChannel;
  hint: string;
  linkedAt: number;
  /** Unset while the link is being made: such a row leads nowhere yet. */
  confirmedAt?: number;
}
/** A pending row can be confirmed this long, and is respected a little longer (clock skew). */
const LINK_CONFIRM_MS = 60_000;
const LINK_PENDING_MS = 180_000;

/** The kernel action and ledger entry of a recorded step-up (`connectors/0017`). */
export const CUSTOMER_STEP_UP_ACTION = "identity.customer.device.step_up";

/** Ledgered actions on second factors (`connectors/0022`; its trigger names the reset ones). */
const FACTOR_ACTION = "identity.customer.device.factor";
const HOLD_END_ACTION = "identity.customer.factor.hold.end";
/** A hold is a row beside the challenges, so it is deleted with them, a day after it is over. */
const holdOwner = (userId: string) => `factor-hold:${userId}`;
const holdRow = (h: FactorHold): ChallengeRecord => ({
  id: h.id,
  tenantId: h.tenantId,
  userId: holdOwner(h.userId),
  channel: "email",
  jkt: h.jkt,
  idpRef: { purpose: "factor_hold", kind: h.kind },
  attempts: 0,
  expiresAt: h.until,
});
const toHold = (c: ChallengeRecord, userId: string): FactorHold => ({
  id: c.id,
  tenantId: c.tenantId,
  userId,
  jkt: c.jkt,
  kind: c.idpRef.kind === "first" ? "first" : "recovered",
  until: c.expiresAt,
});
const RESET_REQUEST_ACTION = "identity.customer.factor.reset.request";
const RESET_CONFIRM_ACTION = "identity.customer.factor.reset.confirm";
const RESET_END_ACTION = "identity.customer.factor.reset.end";
/** The delete policy of `connectors/0025` names it. */
const RESET_FORGET_ACTION = "identity.customer.factor.reset.forget";

/** Why a verified email is deleted (R1-D-235): the account was closed, or the borrower asked. */
export type VerifiedEmailDeletionReason = "account_closed" | "erasure_request";
/** The action of the deletion's kernel transaction and ledger entry (`connectors/0016`). */
export const VERIFIED_EMAIL_DELETE_ACTION = "identity.customer.verified_email.delete";
/** An erasure request's reference, as the product's erasure workflow names it (as config's). */
export const VERIFIED_EMAIL_ERASURE_REF = /^[A-Za-z0-9_.:-]{1,128}$/;

const accountHash = accountHashOf;
/** `connectors/0027` refuses a row for an account that is closed for erasure. */
const refuseClosed = (e: unknown): never => {
  const { code, detail } = e as { code?: unknown; detail?: unknown };
  if (code === "55006" && detail === "account_erasure")
    throw customerRefused("account_closed", "this account is closed and will be erased");
  throw e;
};
/** Thrown inside a purge transaction that found nothing due, so it rolls back unledgered. */
const NOTHING_DUE = Symbol("nothing due");
const LOGIN_TAKEN = Symbol("login taken");
const DAY_MS = 86_400_000;
/** The latest an ordinary sign-out may be for the browser to count as known (PR-OH-40). */
const signedOutSince = (s: CustomerIdentitySettings, now: number) =>
  now - s.signedOutKeyDays * DAY_MS;

function attemptChecks(
  c: ChallengeRecord | undefined,
  g: GuardSet,
  s: CustomerIdentitySettings,
  now: number,
): ChallengeRecord {
  if (!c || c.consumedAt !== undefined || c.expiresAt <= now)
    throw customerRefused(
      "challenge",
      "the sign-in code has expired or was used; ask for a new one",
    );
  const admit = admitAttemptBy(g, c.idpRef, s, now);
  if (!admit.ok) throw limited(admit.reason, admit.retryAfterMs);
  if (c.attempts >= s.attemptsPerCode)
    throw customerRefused("challenge", "too many tries for this code; ask for a new one");
  return { ...c, attempts: c.attempts + 1 };
}

// ---- codes to one address over all workspaces (PR-LD-30, OWNER-QUESTIONS #357; R1-D-629) ---------

/**
 * What one address gets in all workspaces together, whoever asks. `login`: codes to a login of the
 * account they are for (sign-in, step-up, the login that stays or is replaced), thirty in ten
 * minutes, so that nobody keeps a customer out of every workspace with ten requests. `named`: codes
 * to an address that an asker only names (a new login, an email address, a contact point), at most
 * ten in the workspace's own window.
 */
export const CODES_EVERYWHERE = Object.freeze({ login: 30, loginWindowSeconds: 600 });
const EVERYWHERE = "code-to:";
/** What the ledger says for a guard that counts something other than an account. */
const NOT_ACCOUNTS: ReadonlyArray<readonly [prefix: string, says: string]> = [
  [EVERYWHERE, "all_workspaces"],
  ["contact-to:", "named_address"],
  ["login-to:", "named_address"],
  ["passkey-from:", "passkey_start"],
];
const notAnAccount = (userId: string): string | undefined =>
  NOT_ACCOUNTS.find(([prefix]) => userId.startsWith(prefix))?.[1];

/**
 * Count one code for the address over all workspaces, in the platform's own tenant and under a hash.
 * Only the number counts: with the interval as well, one asker could keep the owner of the address
 * waiting for ever. A known device of the account is counted and never refused here: it proved the
 * login before, so it is no stranger, and strangers cannot use up its codes (PR-LD-18). The refusal
 * always names the whole window: when the first code of others went out is nobody's business.
 */
export async function reserveEverywhere(
  store: CustomerAuthStore,
  use: "login" | "named",
  address: string,
  s: CustomerIdentitySettings,
  now: number,
  guard?: Record<string, string>,
  hasher?: ValueHasher,
): Promise<void> {
  const own: CustomerIdentitySettings = {
    ...s,
    resendIntervalSeconds: 0,
    ...(use === "login"
      ? { maxSends: CODES_EVERYWHERE.login, sendWindowSeconds: CODES_EVERYWHERE.loginWindowSeconds }
      : {}),
  };
  try {
    await store.reserveSend(
      PLATFORM_TENANT_ID,
      `${EVERYWHERE}${use}:${keptHash(hasher, PLATFORM_TENANT_ID, sha256Hex(`ipb-code-to:${address}`))}`,
      own,
      now,
    );
  } catch (e) {
    if (!(e instanceof IpbError) || e.code !== "IPB-SEC-019") throw e;
    if (use === "login" && guard?.[GUARD_REF] === "known") return;
    throw limited("max_sends", own.sendWindowSeconds * 1000);
  }
}

/** Single-process store for tests and local development. */
export class MemoryCustomerAuthStore implements CustomerAuthStore {
  private readonly guards = new Map<string, GuardState>();
  private readonly challenges = new Map<string, ChallengeRecord>();
  private readonly devices = new Map<string, DeviceRecord>();
  /** Account events recorded (PR-UDF-034), for tests. */
  readonly events: Array<{ tenantId: string; userId: string; action: string }> = [];
  private readonly emails = new Map<string, { email: string; verifiedAt: number }>();

  async recordAccountEvent(tenantId: string, userId: string, action: string): Promise<void> {
    this.events.push({ tenantId, userId, action });
  }

  async saveVerifiedEmail(tenantId: string, userId: string, email: string, verifiedAt: number) {
    this.emails.set(`${tenantId}|${userId}`, { email, verifiedAt });
    this.events.push({ tenantId, userId, action: "identity.customer.email.verify" });
  }
  async verifiedEmail(tenantId: string, userId: string) {
    const e = this.emails.get(`${tenantId}|${userId}`);
    return e ? { ...e } : undefined;
  }
  async deleteVerifiedEmail(tenantId: string, userId: string) {
    const found = this.emails.delete(`${tenantId}|${userId}`);
    this.events.push({ tenantId, userId, action: VERIFIED_EMAIL_DELETE_ACTION });
    return found;
  }

  async recordStepUp(tenantId: string, deviceId: string, acr: CustomerAcr, at: number) {
    const d = this.devices.get(deviceId);
    const ok = d !== undefined && d.tenantId === tenantId && d.revokedAt === undefined;
    // The time never moves back (a late write of an older step-up changes nothing).
    if (ok && (d.stepUpAt === undefined || at >= d.stepUpAt))
      this.devices.set(deviceId, { ...d, stepUpAt: at, stepUpAcr: acr });
    this.events.push({ tenantId, userId: d?.userId ?? "", action: CUSTOMER_STEP_UP_ACTION });
    return ok;
  }

  /** The locked records of signed-out browsers: nothing but the clean-up asks for them. */
  private readonly locked: Array<{ tenantId: string; endedAt: number }> = [];
  /** Tenant, account and key: when it signed out. */
  private readonly keys = new Map<string, number>();
  readonly knownKeys: CustomerKnownKeyStore = {
    keep: async (tenantId, deviceId, now) => {
      const d = this.devices.get(deviceId);
      if (d?.tenantId !== tenantId || d.revokedReason !== "sign_out") return false;
      this.devices.delete(deviceId);
      this.keys.set(`${tenantId}|${d.userId}|${d.jkt}`, now);
      return true;
    },
    forget: async (tenantId, userId, jkt, o) => {
      const due = [...this.keys.keys()].filter((k) =>
        jkt ? k === `${tenantId}|${userId}|${jkt}` : k.startsWith(`${tenantId}|${userId}|`),
      );
      for (const k of due) {
        if (o?.lockRecord) this.locked.push({ tenantId, endedAt: this.keys.get(k)! });
        this.keys.delete(k);
      }
      return due.length;
    },
  };
  private readonly resets = new Map<string, FactorResetRecord & { why?: FactorResetEnd }>();
  readonly factors: CustomerFactorStore & Required<Pick<CustomerFactorStore, "openResetsOf">> = {
    hold: async (_tenantId, h) => this.saveChallenge(holdRow(h)),
    holds: async (tenantId, userId, now) =>
      [...this.challenges.values()]
        .filter(
          (c) =>
            c.tenantId === tenantId &&
            c.userId === holdOwner(userId) &&
            c.consumedAt === undefined &&
            c.expiresAt > now,
        )
        .map((c) => toHold(c, userId)),
    endHold: async (tenantId, id, at) => {
      const c = this.challenges.get(`${tenantId}|${id}`);
      if (c) this.challenges.set(`${tenantId}|${id}`, { ...c, consumedAt: at });
    },
    setFactor: async (tenantId, deviceId, shown, now) => {
      const d = this.devices.get(deviceId);
      const ok = d !== undefined && d.tenantId === tenantId && d.revokedAt === undefined;
      if (ok) {
        const { factorAt: _at, factorAcr: _acr, ...rest } = d;
        this.devices.set(
          deviceId,
          shown ? { ...rest, factorAt: shown.at, factorAcr: shown.acr } : rest,
        );
        const open = shown && (await this.factors.openResetOf(tenantId, d.userId, now));
        if (open) await this.factors.endReset(tenantId, open.id, "factor_shown", now);
      }
      this.events.push({ tenantId, userId: d?.userId ?? "", action: FACTOR_ACTION });
      return ok;
    },
    openReset: async (tenantId, r) => {
      if (await this.factors.openResetOf(tenantId, r.userId, r.requestedAt)) return false;
      this.resets.set(r.id, { ...r });
      this.events.push({ tenantId, userId: r.userId, action: RESET_REQUEST_ACTION });
      return true;
    },
    openResetOf: async (tenantId, userId, now) => {
      const r = [...this.resets.values()].find(
        (x) =>
          x.tenantId === tenantId &&
          x.userId === userId &&
          x.endedAt === undefined &&
          x.expiresAt > now,
      );
      return r && { ...r };
    },
    openResetsOf: async (tenantId, userIds, now) => {
      const found = await Promise.all(
        resetAccounts(userIds).map((id) => this.factors.openResetOf(tenantId, id, now)),
      );
      return found.filter((r) => r !== undefined);
    },
    reset: async (tenantId, id) => {
      const r = this.resets.get(id);
      return r?.tenantId === tenantId ? { ...r } : undefined;
    },
    confirmReset: async (tenantId, id, c) => {
      const r = await this.factors.reset(tenantId, id);
      if (!r || r.endedAt !== undefined || r.confirmedAt !== undefined || r.expiresAt <= c.at)
        return undefined;
      const next = {
        ...r,
        confirmedBy: c.by,
        confirmedAt: c.at,
        opensAt: c.opensAt,
        expiresAt: c.expiresAt,
      };
      this.resets.set(id, next);
      this.events.push({ tenantId, userId: r.userId, action: RESET_CONFIRM_ACTION });
      return { ...next };
    },
    endReset: async (tenantId, id, why, at) => {
      const r = await this.factors.reset(tenantId, id);
      if (!r || r.endedAt !== undefined) return false;
      this.resets.set(id, { ...r, endedAt: at, why });
      this.events.push({ tenantId, userId: r.userId, action: RESET_END_ACTION });
      return true;
    },
    forgetResets: async (tenantId, userId) => {
      const all = [...this.resets.values()].filter(
        (r) => r.tenantId === tenantId && r.userId === userId,
      );
      for (const r of all) this.resets.delete(r.id);
      if (all.length) this.events.push({ tenantId, userId, action: RESET_FORGET_ACTION });
      return all.length;
    },
  };

  private readonly unused = new Map<string, { claimedAt?: number }>();
  readonly unusedAccounts: UnusedAccountStore = {
    opened: async (tenantId, userId) => {
      if (![...this.devices.values()].some((d) => d.tenantId === tenantId && d.userId === userId))
        this.unused.set(`${tenantId}|${userId}`, {});
      this.events.push({ tenantId, userId, action: `${UNUSED_ACTION}.opened` });
    },
    claim: async (tenantId, userId, at) => {
      const u = this.unused.get(`${tenantId}|${userId}`);
      this.events.push({ tenantId, userId, action: `${UNUSED_ACTION}.claim` });
      if (!u || (u.claimedAt !== undefined && u.claimedAt > at - UNUSED_CLAIM_MS)) return false;
      u.claimedAt = at;
      return true;
    },
    settle: async (tenantId, userId, closed) => {
      const k = `${tenantId}|${userId}`;
      if (closed) this.unused.delete(k);
      else if (this.unused.has(k)) this.unused.set(k, {});
      this.events.push({ tenantId, userId, action: `${UNUSED_ACTION}.settle` });
    },
  };

  private readonly second = new Map<string, SecondLoginRecord>();
  readonly secondLogins: SecondLoginStore = {
    byLogin: async (tenantId, loginHash) => this.second.get(`${tenantId}|${loginHash}`),
    ofAccount: async (tenantId, userId) =>
      [...this.second].find(([k, r]) => k.startsWith(`${tenantId}|`) && r.userId === userId)?.[1],
    link: async (tenantId, r) => {
      for (const [k, x] of [...this.second])
        if (
          k.startsWith(`${tenantId}|`) &&
          x.confirmedAt === undefined &&
          x.linkedAt <= r.linkedAt - LINK_PENDING_MS &&
          (x.userId === r.userId || x.loginHash === r.loginHash)
        )
          this.second.delete(k);
      // Checked and set without a pause, as the database's two unique keys do it.
      const free =
        !this.second.has(`${tenantId}|${r.loginHash}`) &&
        ![...this.second].some(([k, x]) => k.startsWith(`${tenantId}|`) && x.userId === r.userId);
      if (free) this.second.set(`${tenantId}|${r.loginHash}`, r);
      this.events.push({ tenantId, userId: r.userId, action: LINK_ACTION });
      return free;
    },
    confirm: async (tenantId, userId, loginHash, at) => {
      const k = `${tenantId}|${loginHash}`;
      const r = this.second.get(k);
      this.events.push({ tenantId, userId, action: CONFIRM_LINK_ACTION });
      if (r?.userId !== userId || r.confirmedAt !== undefined || r.linkedAt < at - LINK_CONFIRM_MS)
        return false;
      this.second.set(k, { ...r, confirmedAt: at });
      return true;
    },
    unlink: async (tenantId, userId, loginHash) => {
      const k = `${tenantId}|${loginHash}`;
      this.events.push({ tenantId, userId, action: UNLINK_ACTION });
      return this.second.get(k)?.userId === userId && this.second.delete(k);
    },
    replace: async (tenantId, from, to, _reason, at) => {
      const k = `${tenantId}|${from}`;
      if (this.second.get(k)?.userId !== to.userId) return false;
      const there = this.second.get(`${tenantId}|${to.loginHash}`);
      const left = (x: SecondLoginRecord) =>
        at !== undefined && x.confirmedAt === undefined && x.linkedAt <= at - LINK_PENDING_MS;
      if (there && !left(there)) return false;
      this.second.delete(k);
      this.second.set(`${tenantId}|${to.loginHash}`, to);
      this.events.push({ tenantId, userId: to.userId, action: REPLACE_ACTION });
      return true;
    },
  };

  private guardSet(tenantId: string, keys: GuardKeys, now: number): GuardSet {
    const of = (hash: string) => this.guards.get(`${tenantId}|${hash}`) ?? freshGuard(now);
    return {
      others: of(keys.others),
      ...(keys.known ? { known: of(keys.known) } : {}),
      ...(keys.source ? { source: of(keys.source) } : {}),
    };
  }
  private setGuards(tenantId: string, keys: GuardKeys, w: GuardWrites): void {
    for (const [part, g] of Object.entries(w) as Array<[GuardPart, GuardState]>)
      this.guards.set(`${tenantId}|${keys[part]}`, g);
  }

  async reserveSend(
    tenantId: string,
    userId: string,
    s: CustomerIdentitySettings,
    now: number,
    asker?: CodeAsker,
  ) {
    const known = [...this.devices.values()].some(
      (d) =>
        d.tenantId === tenantId &&
        d.userId === userId &&
        d.jkt === asker?.jkt &&
        (d.revokedAt === undefined ||
          (d.revokedReason === "sign_out" && d.revokedAt > signedOutSince(s, now))),
    );
    const kept = this.keys.get(`${tenantId}|${userId}|${asker?.jkt}`);
    const guard = asker
      ? guardRef(userId, known || (kept ?? 0) > signedOutSince(s, now), asker)
      : undefined;
    const keys = guardKeys(userId, guard ?? {});
    const r = admitSendBy(this.guardSet(tenantId, keys, now), guard ?? {}, s, now);
    if (!r.ok) throw limited(r.reason, r.retryAfterMs);
    this.setGuards(tenantId, keys, r.writes);
    return { resendAfter: r.resendAfter, ...(guard ? { guard } : {}) };
  }
  async saveChallenge(c: ChallengeRecord) {
    this.challenges.set(`${c.tenantId}|${c.id}`, { ...c });
  }
  async getChallenge(tenantId: string, id: string) {
    const c = this.challenges.get(`${tenantId}|${id}`);
    return c ? { ...c } : undefined;
  }
  async attempt(tenantId: string, id: string, s: CustomerIdentitySettings, now: number) {
    const c = this.challenges.get(`${tenantId}|${id}`);
    const keys = guardKeys(c?.userId ?? "", c?.idpRef ?? {});
    const g = this.guardSet(tenantId, keys, now);
    const next = attemptChecks(c, g, s, now);
    const counted = countedBy(g, next.idpRef, s, now);
    this.setGuards(tenantId, keys, counted.writes);
    this.challenges.set(`${tenantId}|${id}`, { ...next, idpRef: counted.ref });
    return { ...next };
  }
  async settle(
    tenantId: string,
    id: string,
    ok: boolean,
    s: CustomerIdentitySettings,
    now: number,
  ) {
    return this.finish(tenantId, id, ok, s, now);
  }

  async unanswered(tenantId: string, id: string, s: CustomerIdentitySettings, now: number) {
    return this.finish(tenantId, id, undefined, s, now);
  }

  private async finish(
    tenantId: string,
    id: string,
    ok: boolean | undefined,
    s: CustomerIdentitySettings,
    now: number,
  ) {
    const c = this.challenges.get(`${tenantId}|${id}`);
    if (!c) return;
    const keys = guardKeys(c.userId, c.idpRef);
    const g = this.guardSet(tenantId, keys, now);
    this.setGuards(tenantId, keys, settledBy(g, c.idpRef, ok, s, now));
    if (ok) {
      this.challenges.set(`${tenantId}|${id}`, { ...c, consumedAt: now });
    } else {
      if (c.attempts >= s.attemptsPerCode)
        this.challenges.set(`${tenantId}|${id}`, { ...c, consumedAt: now });
    }
  }
  async createDevice(d: DeviceRecord, o?: { lockRecord?: boolean }) {
    const k = `${d.tenantId}|${d.userId}`;
    const claimedAt = this.unused.get(k)?.claimedAt;
    if (claimedAt !== undefined && claimedAt > d.createdAt - UNUSED_CLAIM_MS)
      throw new Error("the account is being closed");
    this.unused.delete(k);
    this.devices.set(d.id, { ...d });
    const endedAt = this.keys.get(`${k}|${d.jkt}`);
    if (o?.lockRecord && endedAt !== undefined) this.locked.push({ tenantId: d.tenantId, endedAt });
    this.keys.delete(`${k}|${d.jkt}`);
  }
  async deviceByRefresh(tenantId: string, refreshHash: string) {
    for (const d of this.devices.values())
      if (d.tenantId === tenantId && d.refreshHash === refreshHash) return { ...d };
    return undefined;
  }
  async rotateRefresh(tenantId: string, deviceId: string, from: string, to: string, now: number) {
    const d = this.devices.get(deviceId);
    if (!d || d.tenantId !== tenantId || d.refreshHash !== from || d.revokedAt !== undefined)
      return false;
    this.devices.set(deviceId, { ...d, refreshHash: to, lastUsedAt: now });
    return true;
  }
  async activeDevice(tenantId: string, userId: string, jkt: string) {
    // The newest: a key that signs in again has a row for each time, as in PostgreSQL.
    const d = [...this.devices.values()].findLast(
      (x) =>
        x.tenantId === tenantId &&
        x.userId === userId &&
        x.jkt === jkt &&
        x.revokedAt === undefined,
    );
    return d && { ...d };
  }
  async listDevices(tenantId: string, userId: string) {
    return [...this.devices.values()]
      .filter((d) => d.tenantId === tenantId && d.userId === userId)
      .map((d) => ({ ...d }));
  }
  async revokeDevice(
    tenantId: string,
    deviceId: string,
    reason: DeviceRevocationReason,
    now: number,
  ) {
    const d = this.devices.get(deviceId);
    if (!d || d.tenantId !== tenantId) return undefined;
    const next = d.revokedAt === undefined ? { ...d, revokedAt: now, revokedReason: reason } : d;
    this.devices.set(deviceId, next);
    return { ...next };
  }
  async deleteDevice(
    tenantId: string,
    deviceId: string,
    _reason?: DeviceDeletionReason,
    o?: { lockRecord?: boolean },
  ) {
    const d = this.devices.get(deviceId);
    if (!d || d.tenantId !== tenantId || d.revokedAt === undefined) return false;
    if (o?.lockRecord) this.locked.push({ tenantId, endedAt: d.revokedAt });
    return this.devices.delete(deviceId);
  }
  async purge(tenantId: string, c: CustomerRetentionCutoffs, limit: number) {
    const take = <V>(m: Map<string, V>, due: (k: string, v: V) => boolean): number => {
      let n = 0;
      for (const [k, v] of m)
        if (n < limit && due(k, v)) {
          m.delete(k);
          n++;
        }
      return n;
    };
    const challenges = take(
      this.challenges,
      (_k, x) => x.tenantId === tenantId && x.expiresAt < c.challengesExpiredBefore,
    );
    let cleared = 0;
    for (const [k, x] of this.challenges) {
      if (cleared === limit) break;
      if (x.tenantId !== tenantId || x.expiresAt >= (c.challengesClearedBefore ?? 0)) continue;
      const kept = Object.entries(x.idpRef).filter(([p]) => RECORD_PARTS.includes(p as never));
      if (kept.length === Object.keys(x.idpRef).length) continue;
      this.challenges.set(k, { ...x, idpRef: Object.fromEntries(kept) });
      cleared++;
    }
    let locked = 0;
    for (let i = this.locked.length - 1; i >= 0 && locked < limit; i--) {
      const x = this.locked[i]!;
      if (x.tenantId !== tenantId) continue;
      if (x.endedAt >= (c.keyRecordsSignedOutBefore ?? c.keysSignedOutBefore ?? 0)) continue;
      this.locked.splice(i, 1);
      locked++;
    }
    return {
      challenges,
      ...(cleared ? { cleared } : {}),
      ...(locked ? { locked } : {}),
      guards: take(this.guards, (k, g) => k.startsWith(`${tenantId}|`) && guardEnded(g, c)),
      devices: take(
        this.devices,
        (_k, d) =>
          d.tenantId === tenantId &&
          (d.lastUsedAt < c.devicesUnusedSince ||
            (d.revokedReason === "sign_out" && d.revokedAt! < (c.keysSignedOutBefore ?? 0))),
      ),
      keys: take(
        this.keys,
        (k, at) =>
          k.startsWith(`${tenantId}|`) &&
          at < (c.keyRecordsSignedOutBefore ?? c.keysSignedOutBefore ?? 0),
      ),
      resets: take(
        this.resets,
        (_k, r) =>
          r.tenantId === tenantId && (r.endedAt ?? r.expiresAt) < (c.resetsEndedBefore ?? 0),
      ),
    };
  }
}

export interface PgCustomerAuthStoreOptions {
  /**
   * Devices, their keys and lost-factor requests that a legal hold keeps (PR-FBX-919), and the records
   * of codes where a product keeps them longer than 720 hours (PR-UDF-181): the clean-up leaves them. The person is the account's id.
   */
  legalHoldCheck?: LegalHoldCheck;
  kernel: MutationKernel;
  audit: AuditSink;
  /** Service context for a tenant (every read and write runs under that tenant's RLS). */
  context(tenantId: string): KernelContext;
  /** Active-device cache; at most 15 s so a revoked device is refused within 60 s (default 15 s). */
  deviceCacheMs?: number;
  now?: () => number;
}

interface GuardRow {
  window_start: Date;
  sends: number;
  last_send_at: Date | null;
  failures: number;
  last_failure_at: Date | null;
  locked_until: Date | null;
}
interface ChallengeRow {
  id: string;
  tenant_id: string;
  user_id: string;
  channel: CustomerOtpChannel;
  jkt: string;
  idp_ref: Record<string, string>;
  attempts: number;
  expires_at: Date;
  consumed_at: Date | null;
}
interface DeviceRow {
  id: string;
  tenant_id: string;
  user_id: string;
  jkt: string;
  idp_session: string;
  refresh_hash: string;
  label: string | null;
  created_at: Date;
  last_used_at: Date;
  revoked_at: Date | null;
  revoked_reason: DeviceRevocationReason | null;
  /** `connectors/0017`; absent before that migration. */
  step_up_at?: Date | null;
  step_up_acr?: CustomerAcr | null;
  /** `connectors/0022`; absent before that migration. */
  signed_in_with?: "passkey" | null;
  factor_at?: Date | null;
  factor_acr?: CustomerFactorAcr | null;
}
interface FactorResetRow {
  id: string;
  tenant_id: string;
  user_id: string;
  jkt: string;
  requested_at: Date;
  confirmed_by: string | null;
  confirmed_at: Date | null;
  /** `connectors/0026`; absent before that migration. */
  confirmed_via?: "platform" | null;
  opens_at: Date | null;
  expires_at: Date;
  ended_at: Date | null;
}

const ms = (d: Date | null | undefined) => (d ? new Date(d).getTime() : undefined);
const iso = (n: number | undefined) => (n === undefined ? null : new Date(n).toISOString());
const toGuard = (r: GuardRow | undefined, now: number): GuardState =>
  r
    ? {
        windowStart: ms(r.window_start)!,
        sends: r.sends,
        failures: r.failures,
        ...(r.last_send_at ? { lastSendAt: ms(r.last_send_at)! } : {}),
        ...(r.last_failure_at ? { lastFailureAt: ms(r.last_failure_at)! } : {}),
        ...(r.locked_until ? { lockedUntil: ms(r.locked_until)! } : {}),
      }
    : freshGuard(now);
const toChallenge = (r: ChallengeRow): ChallengeRecord => ({
  id: r.id,
  tenantId: r.tenant_id,
  userId: r.user_id,
  channel: r.channel,
  jkt: r.jkt,
  idpRef: r.idp_ref,
  attempts: r.attempts,
  expiresAt: ms(r.expires_at)!,
  ...(r.consumed_at ? { consumedAt: ms(r.consumed_at)! } : {}),
});
const toDevice = (r: DeviceRow): DeviceRecord => ({
  id: r.id,
  tenantId: r.tenant_id,
  userId: r.user_id,
  jkt: r.jkt,
  idpSession: r.idp_session,
  refreshHash: r.refresh_hash,
  ...(r.label ? { label: r.label } : {}),
  createdAt: ms(r.created_at)!,
  lastUsedAt: ms(r.last_used_at)!,
  ...(r.revoked_at ? { revokedAt: ms(r.revoked_at)! } : {}),
  ...(r.revoked_reason ? { revokedReason: r.revoked_reason } : {}),
  ...(r.step_up_at && r.step_up_acr
    ? { stepUpAt: ms(r.step_up_at)!, stepUpAcr: r.step_up_acr }
    : {}),
  ...(r.signed_in_with ? { signedInWith: r.signed_in_with } : {}),
  ...(r.factor_at && r.factor_acr ? { factorAt: ms(r.factor_at)!, factorAcr: r.factor_acr } : {}),
});
const toReset = (r: FactorResetRow): FactorResetRecord => ({
  id: r.id,
  tenantId: r.tenant_id,
  userId: r.user_id,
  jkt: r.jkt,
  requestedAt: ms(r.requested_at)!,
  ...(r.confirmed_by ? { confirmedBy: r.confirmed_by } : {}),
  ...(r.confirmed_via ? { confirmedVia: r.confirmed_via } : {}),
  ...(r.confirmed_at ? { confirmedAt: ms(r.confirmed_at)! } : {}),
  ...(r.opens_at ? { opensAt: ms(r.opens_at)! } : {}),
  expiresAt: ms(r.expires_at)!,
  ...(r.ended_at ? { endedAt: ms(r.ended_at)! } : {}),
});

type Q = { query<T = unknown>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };

/**
 * From the making of a token to its session being stored, with room for an identity provider whose
 * clock is behind: the 60 seconds that `verifyJwt` allows, and 15 more. What was read earlier than
 * this after a token was made may still lack its session.
 */
const SIGN_IN_SETTLED_MS = 75_000;

/** PostgreSQL store on the `connectors/0004` tables; every mutation is ledgered (no codes, no logins). */
export class PgCustomerAuthStore implements CustomerAuthStore {
  private readonly cache = new Map<string, { at: number; d: DeviceRecord }>();
  /** Counts what `forget` dropped: a read that was under way then must not be kept. */
  private forgotten = 0;
  private readonly now: () => number;

  constructor(private readonly o: PgCustomerAuthStoreOptions) {
    if ((o.deviceCacheMs ?? 15_000) > 15_000)
      throw new RangeError("the device cache refreshes at least every 15 s");
    this.now = o.now ?? Date.now;
  }

  /** After a change is committed: the next request of this key reads the database. */
  private forget(key: string): void {
    this.forgotten++;
    this.cache.delete(key);
  }

  private mutate<T>(tenantId: string, action: string, fn: (tx: Q) => Promise<T>): Promise<T> {
    return this.o.kernel
      .mutate(this.o.context(tenantId), (tx) => fn(tx as unknown as Q), { action })
      .catch(refuseClosed);
  }

  async erasedAccounts(tenantId: string, ids: readonly string[]): Promise<string[]> {
    const { rows } = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      tx.query<{ account_hash: string }>(
        `select account_hash from connectors.customer_account_erasure
          where tenant_id = $1 and account_hash = any($2) and kept_at is null
            and (erased_at is not null or tenancy.erasure_started(erasure_id))`,
        [tenantId, ids.map(accountHash)],
      ),
    );
    return ids.filter((id) => rows.some((r) => r.account_hash === accountHash(id)));
  }

  private async lockGuard(tx: Q, tenantId: string, hash: string, now: number): Promise<GuardState> {
    await tx.query(
      `insert into connectors.customer_otp_guard (tenant_id, account_hash, window_start)
       values ($1, $2, $3) on conflict do nothing`,
      [tenantId, hash, iso(now)],
    );
    const r = await tx.query<GuardRow>(
      `select window_start, sends, last_send_at, failures, last_failure_at, locked_until
         from connectors.customer_otp_guard where tenant_id = $1 and account_hash = $2 for update`,
      [tenantId, hash],
    );
    return toGuard(r.rows[0], now);
  }

  /** Always in this order, so that two requests for one account cannot wait for each other. */
  private async lockGuards(tx: Q, tenantId: string, k: GuardKeys, now: number): Promise<GuardSet> {
    const others = await this.lockGuard(tx, tenantId, k.others, now);
    const known = k.known ? await this.lockGuard(tx, tenantId, k.known, now) : undefined;
    const source = k.source ? await this.lockGuard(tx, tenantId, k.source, now) : undefined;
    return { others, ...(known ? { known } : {}), ...(source ? { source } : {}) };
  }

  private async writeGuards(tx: Q, tenantId: string, k: GuardKeys, w: GuardWrites): Promise<void> {
    for (const [part, g] of Object.entries(w) as Array<[GuardPart, GuardState]>)
      await this.writeGuard(tx, tenantId, k[part]!, g);
  }

  private async writeGuard(tx: Q, tenantId: string, hash: string, g: GuardState): Promise<void> {
    await tx.query(
      `update connectors.customer_otp_guard
          set window_start = $3, sends = $4, last_send_at = $5, failures = $6, last_failure_at = $7,
              locked_until = $8, updated_at = now()
        where tenant_id = $1 and account_hash = $2`,
      [
        tenantId,
        hash,
        iso(g.windowStart),
        g.sends,
        iso(g.lastSendAt),
        g.failures,
        iso(g.lastFailureAt),
        iso(g.lockedUntil),
      ],
    );
  }

  /** `connectors/0020`. The table's trigger ends the evidence at the first sign-in, not this code. */
  readonly unusedAccounts: UnusedAccountStore = {
    opened: (tenantId, userId, at) =>
      this.unused(tenantId, "opened", userId, {}, async (tx) => {
        await tx.query(
          `insert into connectors.customer_unused_account (tenant_id, user_id, opened_at)
           select $1, $2, $3 where not exists (
             select 1 from connectors.customer_device where tenant_id = $1 and user_id = $2)
           on conflict do nothing`,
          [tenantId, userId, iso(at)],
        );
      }),
    claim: (tenantId, userId) =>
      // The database's clock, which the trigger reads too.
      this.unused(tenantId, "claim", userId, {}, async (tx) => {
        const x = await tx.query(
          `update connectors.customer_unused_account set claimed_at = clock_timestamp()
            where tenant_id = $1 and user_id = $2
              and (claimed_at is null or claimed_at <= clock_timestamp() - interval '3 minutes')
              and not exists (
                select 1 from connectors.customer_device where tenant_id = $1 and user_id = $2)
            returning user_id`,
          [tenantId, userId],
        );
        return x.rows.length === 1;
      }),
    settle: (tenantId, userId, closed) =>
      this.unused(tenantId, "settle", userId, { closed }, async (tx) => {
        await tx.query(
          closed
            ? "delete from connectors.customer_unused_account where tenant_id = $1 and user_id = $2"
            : `update connectors.customer_unused_account set claimed_at = null
                where tenant_id = $1 and user_id = $2`,
          [tenantId, userId],
        );
      }),
  };

  private unused<T>(
    tenantId: string,
    step: "opened" | "claim" | "settle",
    userId: string,
    detail: Record<string, unknown>,
    fn: (tx: Q) => Promise<T>,
  ): Promise<T> {
    const action = `${UNUSED_ACTION}.${step}`;
    return this.mutate(tenantId, action, async (tx) => {
      const out = await fn(tx);
      await this.o.audit.record(tx as never, {
        action,
        resourceType: "identity.customer_account",
        resourceId: accountHash(userId),
        after: { ...detail, ...(typeof out === "boolean" ? { done: out } : {}) },
      });
      return out;
    });
  }

  /** `connectors/0019`. Lookups run under the tenant's RLS, as every read here. */
  readonly secondLogins: SecondLoginStore = {
    byLogin: (tenantId, loginHash) => this.secondLogin(tenantId, "login_hash", loginHash),
    ofAccount: (tenantId, userId) => this.secondLogin(tenantId, "user_id", userId),
    link: (tenantId, r) =>
      this.changeSecond(tenantId, LINK_ACTION, r.userId, { channel: r.channel }, async (tx) => {
        await tx.query(
          `delete from connectors.customer_second_login
            where tenant_id = $1 and (login_hash = $2 or user_id = $3)
              and confirmed_at is null and linked_at <= $4`,
          [tenantId, r.loginHash, r.userId, iso(r.linkedAt - LINK_PENDING_MS)],
        );
        return this.insertSecond(tx, tenantId, r);
      }),
    confirm: (tenantId, userId, loginHash, at) =>
      this.changeSecond(tenantId, CONFIRM_LINK_ACTION, userId, {}, async (tx) => {
        const x = await tx.query(
          `update connectors.customer_second_login set confirmed_at = $4
            where tenant_id = $1 and user_id = $2 and login_hash = $3
              and confirmed_at is null and linked_at >= $5 returning user_id`,
          [tenantId, userId, loginHash, iso(at), iso(at - LINK_CONFIRM_MS)],
        );
        return x.rows.length === 1;
      }),
    unlink: (tenantId, userId, loginHash, reason) =>
      this.changeSecond(tenantId, UNLINK_ACTION, userId, { reason }, (tx) =>
        this.deleteSecond(tx, tenantId, userId, loginHash),
      ),
    replace: async (tenantId, from, to, reason, at) => {
      try {
        return await this.changeSecond(
          tenantId,
          REPLACE_ACTION,
          to.userId,
          { channel: to.channel, ...(reason ? { reason } : {}) },
          async (tx) => {
            if (!(await this.deleteSecond(tx, tenantId, to.userId, from))) return false;
            if (at !== undefined)
              await tx.query(
                `delete from connectors.customer_second_login where tenant_id = $1
                    and login_hash = $2 and confirmed_at is null and linked_at <= $3`,
                [tenantId, to.loginHash, iso(at - LINK_PENDING_MS)],
              );
            // Taken meanwhile: roll the removal back.
            if (!(await this.insertSecond(tx, tenantId, to))) throw LOGIN_TAKEN;
            return true;
          },
        );
      } catch (e) {
        if (e === LOGIN_TAKEN) return false;
        throw e;
      }
    },
  };

  private async secondLogin(
    tenantId: string,
    by: "login_hash" | "user_id",
    value: string,
  ): Promise<SecondLoginRecord | undefined> {
    const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      (tx as unknown as Q).query<{
        login_hash: string;
        user_id: string;
        channel: CustomerOtpChannel;
        hint: string;
        linked_at: Date;
        confirmed_at: Date | null;
      }>(
        `select login_hash, user_id, channel, hint, linked_at, confirmed_at
           from connectors.customer_second_login where tenant_id = $1 and ${by} = $2`,
        [tenantId, value],
      ),
    );
    const x = r.rows[0];
    return x
      ? {
          loginHash: x.login_hash,
          userId: x.user_id,
          channel: x.channel,
          hint: x.hint,
          linkedAt: ms(x.linked_at)!,
          ...(x.confirmed_at ? { confirmedAt: ms(x.confirmed_at)! } : {}),
        }
      : undefined;
  }

  private changeSecond(
    tenantId: string,
    action: string,
    userId: string,
    detail: Record<string, unknown>,
    fn: (tx: Q) => Promise<boolean>,
  ): Promise<boolean> {
    return this.mutate(tenantId, action, async (tx) => {
      const done = await fn(tx);
      await this.o.audit.record(tx as never, {
        action,
        resourceType: "identity.customer_account",
        resourceId: accountHash(userId),
        after: { ...detail, done },
      });
      return done;
    });
  }

  private async insertSecond(tx: Q, tenantId: string, r: SecondLoginRecord): Promise<boolean> {
    const x = await tx.query(
      `insert into connectors.customer_second_login
         (tenant_id, login_hash, user_id, channel, hint, linked_at, confirmed_at)
       values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning user_id`,
      [
        tenantId,
        r.loginHash,
        r.userId,
        r.channel,
        r.hint,
        iso(r.linkedAt),
        r.confirmedAt === undefined ? null : iso(r.confirmedAt),
      ],
    );
    return x.rows.length === 1;
  }

  private async deleteSecond(tx: Q, tenantId: string, userId: string, loginHash: string) {
    const x = await tx.query(
      `delete from connectors.customer_second_login
        where tenant_id = $1 and user_id = $2 and login_hash = $3 returning user_id`,
      [tenantId, userId, loginHash],
    );
    return x.rows.length === 1;
  }

  readonly factors: CustomerFactorStore & Required<Pick<CustomerFactorStore, "openResetsOf">> = {
    hold: (_tenantId, h) => this.saveChallenge(holdRow(h)),
    holds: async (tenantId, userId, now) => {
      const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
        (tx as unknown as Q).query<ChallengeRow>(
          `select * from connectors.customer_otp_challenge
            where user_id = $1 and user_id like 'factor-hold:%' and consumed_at is null
              and expires_at > $2`,
          [holdOwner(userId), iso(now)],
        ),
      );
      return r.rows.map((x) => toHold(toChallenge(x), userId));
    },
    endHold: (tenantId, id, at) =>
      this.mutate(tenantId, HOLD_END_ACTION, async (tx) => {
        const r = await tx.query(
          `update connectors.customer_otp_challenge set consumed_at = $2
            where id = $1 and user_id like 'factor-hold:%' and consumed_at is null returning id`,
          [id, iso(at)],
        );
        await this.o.audit.record(tx as never, {
          action: HOLD_END_ACTION,
          resourceType: "identity.customer_challenge",
          resourceId: id,
          after: { found: r.rows.length === 1 },
        });
      }),
    setFactor: async (tenantId, deviceId, shown, now) => {
      const d = await this.mutate(tenantId, FACTOR_ACTION, async (tx) => {
        const row = (
          await tx.query<{ user_id: string; jkt: string }>(
            `update connectors.customer_device set factor_at = $2, factor_acr = $3
              where id = $1 and revoked_at is null returning user_id, jkt`,
            [deviceId, shown ? iso(shown.at) : null, shown?.acr ?? null],
          )
        ).rows[0];
        const ended =
          row && shown
            ? (
                await tx.query(
                  `update connectors.customer_factor_reset set ended_at = $2, end_reason = 'factor_shown'
                    where user_id = $1 and ended_at is null returning id`,
                  [row.user_id, iso(now)],
                )
              ).rows.length
            : 0;
        await this.o.audit.record(tx as never, {
          action: FACTOR_ACTION,
          resourceType: "identity.customer_device",
          resourceId: deviceId,
          after: {
            factor: shown?.acr ?? null,
            at: shown ? iso(shown.at) : null,
            found: row !== undefined,
            ...(ended ? { reset_ended: true } : {}),
          },
        });
        return row;
      });
      if (d) this.forget(`${tenantId}|${d.user_id}|${d.jkt}`);
      return d !== undefined;
    },
    openReset: (tenantId, r) =>
      this.changeReset(tenantId, RESET_REQUEST_ACTION, r.id, r.userId, {}, async (tx) => {
        await tx.query(
          `update connectors.customer_factor_reset set ended_at = $2, end_reason = 'expired'
            where user_id = $1 and ended_at is null and expires_at <= $2`,
          [r.userId, iso(r.requestedAt)],
        );
        const made = await tx.query(
          `insert into connectors.customer_factor_reset (id, tenant_id, user_id, jkt, requested_at, expires_at)
           values ($1, $2, $3, $4, $5, $6)
           on conflict (tenant_id, user_id) where ended_at is null do nothing returning id`,
          [r.id, r.tenantId, r.userId, r.jkt, iso(r.requestedAt), iso(r.expiresAt)],
        );
        return made.rows.length === 1;
      }),
    openResetOf: async (tenantId, userId, now) =>
      (await this.factors.openResetsOf(tenantId, [userId], now))[0],
    openResetsOf: async (tenantId, userIds, now) => {
      const ids = resetAccounts(userIds);
      return ids.length
        ? this.readResets(
            tenantId,
            "user_id = any($1::text[]) and ended_at is null and expires_at > $2",
            [ids, iso(now)],
          )
        : [];
    },
    reset: async (tenantId, id) => (await this.readResets(tenantId, "id = $1", [id]))[0],
    confirmReset: async (tenantId, id, c) => {
      let row: FactorResetRow | undefined;
      await this.changeReset(
        tenantId,
        RESET_CONFIRM_ACTION,
        id,
        undefined,
        { by: accountHash(c.by), opens_at: iso(c.opensAt) },
        async (tx) => {
          row = (
            await tx.query<FactorResetRow>(
              `update connectors.customer_factor_reset
                  set confirmed_by = $2, confirmed_at = $3, opens_at = $4, expires_at = $5
                where id = $1 and ended_at is null and confirmed_at is null and expires_at > $3
                returning *`,
              [id, c.by, iso(c.at), iso(c.opensAt), iso(c.expiresAt)],
            )
          ).rows[0];
          return row !== undefined;
        },
      );
      return row && toReset(row);
    },
    endReset: (tenantId, id, why, at) =>
      this.changeReset(tenantId, RESET_END_ACTION, id, undefined, { why }, async (tx) => {
        const r = await tx.query(
          `update connectors.customer_factor_reset set ended_at = $2, end_reason = $3
            where id = $1 and ended_at is null returning id`,
          [id, iso(at), why],
        );
        return r.rows.length === 1;
      }),
    forgetResets: async (tenantId, userId) => {
      try {
        return await this.mutate(tenantId, RESET_FORGET_ACTION, async (tx) => {
          const gone = await tx.query(
            "delete from connectors.customer_factor_reset where user_id = $1 returning id",
            [userId],
          );
          if (!gone.rows.length) throw NOTHING_DUE;
          await this.o.audit.record(tx as never, {
            action: RESET_FORGET_ACTION,
            resourceType: "identity.customer_account",
            resourceId: accountHash(userId),
            after: { reason: "account_closed", count: gone.rows.length },
          });
          return gone.rows.length;
        });
      } catch (e) {
        if (e === NOTHING_DUE) return 0;
        throw e;
      }
    },
  };

  private async readResets(tenantId: string, where: string, values: unknown[]) {
    const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      (tx as unknown as Q).query<FactorResetRow>(
        `select * from connectors.customer_factor_reset where ${where}`,
        values,
      ),
    );
    return r.rows.map(toReset);
  }

  private changeReset(
    tenantId: string,
    action: string,
    id: string,
    userId: string | undefined,
    detail: Record<string, unknown>,
    fn: (tx: Q) => Promise<boolean>,
  ): Promise<boolean> {
    return this.mutate(tenantId, action, async (tx) => {
      const done = await fn(tx);
      await this.o.audit.record(tx as never, {
        action,
        resourceType: "identity.customer_factor_reset",
        resourceId: id,
        after: { ...(userId ? { account: accountHash(userId) } : {}), ...detail, done },
      });
      return done;
    });
  }

  async reserveSend(
    tenantId: string,
    userId: string,
    s: CustomerIdentitySettings,
    now: number,
    asker?: CodeAsker,
  ) {
    const hash = accountHash(userId);
    const r = await this.mutate(tenantId, "identity.customer.otp.reserve", async (tx) => {
      let guard: Record<string, string> | undefined;
      if (asker) {
        // Signed out by the customer is still the customer's device; revoked for another reason is not.
        const d = await tx.query(
          `select 1 from connectors.customer_device
            where tenant_id = $1 and user_id = $2 and jkt = $3
              and (revoked_at is null or (revoked_reason = 'sign_out' and revoked_at > $4))
           union all
           select 1 from connectors.customer_known_key
            where tenant_id = $1 and user_id = $2 and jkt = $3 and signed_out_at > $4 limit 1`,
          [tenantId, userId, asker.jkt, iso(signedOutSince(s, now))],
        );
        guard = guardRef(userId, d.rows.length > 0, asker);
      }
      const keys = guardKeys(userId, guard ?? {});
      const out = admitSendBy(await this.lockGuards(tx, tenantId, keys, now), guard ?? {}, s, now);
      if (out.ok) await this.writeGuards(tx, tenantId, keys, out.writes);
      await this.o.audit.record(tx as never, {
        action: "identity.customer.otp.reserve",
        resourceType: "identity.customer_account",
        // A count of an address or of a visitor is not of an account: no hash of it stays, because
        // the ledger is never deleted and all numbers can be tried (PR-EQ-064).
        resourceId: notAnAccount(userId) ?? hash,
        after: {
          ...(out.ok ? { admitted: true } : { admitted: false, reason: out.reason }),
          ...(guard ? { asker: guard[GUARD_REF] } : {}),
        },
      });
      return { out, guard };
    });
    const { out, guard } = r;
    if (!out.ok) throw limited(out.reason, out.retryAfterMs);
    return { resendAfter: out.resendAfter, ...(guard ? { guard } : {}) };
  }

  async saveChallenge(c: ChallengeRecord) {
    await this.mutate(c.tenantId, "identity.customer.challenge.create", async (tx) => {
      await tx.query(
        `insert into connectors.customer_otp_challenge (id, tenant_id, user_id, channel, jkt, idp_ref, attempts, expires_at)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
        [
          c.id,
          c.tenantId,
          c.userId,
          c.channel,
          c.jkt,
          JSON.stringify(c.idpRef),
          c.attempts,
          iso(c.expiresAt),
        ],
      );
      await this.o.audit.record(tx as never, {
        action: "identity.customer.challenge.create",
        resourceType: "identity.customer_challenge",
        resourceId: c.id,
        after: { channel: c.channel, account: accountHash(c.userId) },
      });
    });
  }

  async getChallenge(tenantId: string, id: string) {
    const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      (tx as unknown as Q).query<ChallengeRow>(
        "select * from connectors.customer_otp_challenge where id = $1",
        [id],
      ),
    );
    return r.rows[0] ? toChallenge(r.rows[0]) : undefined;
  }

  async attempt(tenantId: string, id: string, s: CustomerIdentitySettings, now: number) {
    // The refusals are decided inside the transaction and thrown after it, so the ledger keeps them.
    const out = await this.mutate(tenantId, "identity.customer.challenge.attempt", async (tx) => {
      const row = (
        await tx.query<ChallengeRow>(
          "select * from connectors.customer_otp_challenge where id = $1 for update",
          [id],
        )
      ).rows[0];
      const c = row ? toChallenge(row) : undefined;
      const keys = guardKeys(c?.userId ?? "", c?.idpRef ?? {});
      const g = c ? await this.lockGuards(tx, tenantId, keys, now) : { others: freshGuard(now) };
      let result: { ok: true; c: ChallengeRecord } | { ok: false; e: unknown };
      try {
        result = { ok: true, c: attemptChecks(c, g, s, now) };
      } catch (e) {
        result = { ok: false, e };
      }
      if (result.ok) {
        const counted = countedBy(g, result.c.idpRef, s, now);
        await this.writeGuards(tx, tenantId, keys, counted.writes);
        await tx.query(
          "update connectors.customer_otp_challenge set attempts = $2, idp_ref = $3::jsonb where id = $1",
          [id, result.c.attempts, JSON.stringify(counted.ref)],
        );
      }
      await this.o.audit.record(tx as never, {
        action: "identity.customer.challenge.attempt",
        resourceType: "identity.customer_challenge",
        resourceId: id,
        after: result.ok
          ? { attempts: result.c.attempts }
          : { refused: (result.e as IpbError).code, reason: (result.e as IpbError).meta?.reason },
      });
      return result;
    });
    if (!out.ok) throw out.e;
    return out.c;
  }

  async settle(
    tenantId: string,
    id: string,
    ok: boolean,
    s: CustomerIdentitySettings,
    now: number,
  ) {
    return this.finish(tenantId, id, ok, s, now);
  }

  async unanswered(tenantId: string, id: string, s: CustomerIdentitySettings, now: number) {
    return this.finish(tenantId, id, undefined, s, now);
  }

  private async finish(
    tenantId: string,
    id: string,
    ok: boolean | undefined,
    s: CustomerIdentitySettings,
    now: number,
  ) {
    const outcome = ok === undefined ? "unanswered" : ok ? "verified" : "failed";
    await this.mutate(tenantId, `identity.customer.challenge.${outcome}`, async (tx) => {
      const row = (
        await tx.query<ChallengeRow>(
          "select * from connectors.customer_otp_challenge where id = $1 for update",
          [id],
        )
      ).rows[0];
      if (!row) return;
      const keys = guardKeys(row.user_id, row.idp_ref);
      const g = await this.lockGuards(tx, tenantId, keys, now);
      const writes = settledBy(g, row.idp_ref, ok, s, now);
      await this.writeGuards(tx, tenantId, keys, writes);
      const after = { ...g, ...writes };
      const next = row.idp_ref[GUARD_REF] === "known" ? after.known! : after.others;
      if (ok || row.attempts >= s.attemptsPerCode)
        await tx.query(
          "update connectors.customer_otp_challenge set consumed_at = $2 where id = $1 and consumed_at is null",
          [id, iso(now)],
        );
      await this.o.audit.record(tx as never, {
        action: `identity.customer.challenge.${outcome}`,
        resourceType: "identity.customer_challenge",
        resourceId: id,
        after: ok
          ? { verified: true }
          : {
              failures: next.failures,
              locked: next.lockedUntil !== undefined && next.lockedUntil > now,
            },
      });
    });
  }

  async createDevice(d: DeviceRecord, o?: { lockRecord?: boolean }) {
    await this.mutate(d.tenantId, "identity.customer.device.create", async (tx) => {
      await tx.query(
        `insert into connectors.customer_device (id, tenant_id, user_id, jkt, idp_session, refresh_hash, label, created_at, last_used_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [
          d.id,
          d.tenantId,
          d.userId,
          d.jkt,
          d.idpSession,
          d.refreshHash,
          d.label ?? null,
          iso(d.createdAt),
        ],
      );
      // An active device again: the kept key has done its work. Its record stays where the product keeps it.
      const forget =
        "delete from connectors.customer_known_key where tenant_id = $1 and user_id = $2 and jkt = $3";
      await tx.query(
        o?.lockRecord
          ? `with gone as (${forget} returning tenant_id, user_id, jkt, signed_out_at as ended_at) ${LOCK_BROWSERS}`
          : forget,
        [d.tenantId, d.userId, d.jkt],
      );
      // Only a passkey session needs the column of 0022.
      if (d.signedInWith)
        await tx.query("update connectors.customer_device set signed_in_with = $2 where id = $1", [
          d.id,
          d.signedInWith,
        ]);
      await this.o.audit.record(tx as never, {
        action: "identity.customer.device.create",
        resourceType: "identity.customer_device",
        resourceId: d.id,
        after: {
          jkt: d.jkt,
          account: accountHash(d.userId),
          ...(d.signedInWith ? { signed_in_with: d.signedInWith } : {}),
        },
      });
    });
    // The key's newest session is this one from now on (PR-LD-52).
    this.forget(`${d.tenantId}|${d.userId}|${d.jkt}`);
  }

  async deviceByRefresh(tenantId: string, refreshHash: string) {
    const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      (tx as unknown as Q).query<DeviceRow>(
        "select * from connectors.customer_device where refresh_hash = $1",
        [refreshHash],
      ),
    );
    return r.rows[0] ? toDevice(r.rows[0]) : undefined;
  }

  async rotateRefresh(tenantId: string, deviceId: string, from: string, to: string, now: number) {
    return this.mutate(tenantId, "identity.customer.device.refresh", async (tx) => {
      const r = await tx.query<{ id: string }>(
        `update connectors.customer_device set refresh_hash = $3, last_used_at = $4
          where id = $1 and refresh_hash = $2 and revoked_at is null returning id`,
        [deviceId, from, to, iso(now)],
      );
      await this.o.audit.record(tx as never, {
        action: "identity.customer.device.refresh",
        resourceType: "identity.customer_device",
        resourceId: deviceId,
        after: { rotated: r.rows.length === 1 },
      });
      return r.rows.length === 1;
    });
  }

  async activeDevice(
    tenantId: string,
    userId: string,
    jkt: string,
    o: { fresh?: boolean; tokenIssuedAt?: number } = {},
  ) {
    const k = `${tenantId}|${userId}|${jkt}`;
    const c = this.cache.get(k);
    // A new sign-in on another replica clears nothing here, but its token is new (PR-LD-52).
    const outdated =
      c !== undefined &&
      o.tokenIssuedAt !== undefined &&
      c.at < o.tokenIssuedAt + SIGN_IN_SETTLED_MS;
    if (!o.fresh && c && !outdated && this.now() - c.at < (this.o.deviceCacheMs ?? 15_000))
      return { ...c.d };
    const before = this.forgotten;
    const at = this.now();
    const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      (tx as unknown as Q).query<DeviceRow>(
        `select * from connectors.customer_device
          where user_id = $1 and jkt = $2 and revoked_at is null order by created_at desc limit 1`,
        [userId, jkt],
      ),
    );
    const d = r.rows[0] ? toDevice(r.rows[0]) : undefined;
    // What changed while this was read may not be in it: then it answers once and is not kept.
    if (d && before === this.forgotten) this.cache.set(k, { at, d });
    else this.cache.delete(k);
    return d;
  }

  async listDevices(tenantId: string, userId: string) {
    const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      (tx as unknown as Q).query<DeviceRow>(
        "select * from connectors.customer_device where user_id = $1 order by created_at",
        [userId],
      ),
    );
    return r.rows.map(toDevice);
  }

  async revokeDevice(
    tenantId: string,
    deviceId: string,
    reason: DeviceRevocationReason,
    now: number,
  ) {
    const d = await this.mutate(tenantId, "identity.customer.device.revoke", async (tx) => {
      const r = await tx.query<DeviceRow>(
        `update connectors.customer_device set revoked_at = coalesce(revoked_at, $2),
                revoked_reason = coalesce(revoked_reason, $3)
          where id = $1 returning *`,
        [deviceId, iso(now), reason],
      );
      await this.o.audit.record(tx as never, {
        action: "identity.customer.device.revoke",
        resourceType: "identity.customer_device",
        resourceId: deviceId,
        after: { reason, found: r.rows.length === 1 },
      });
      return r.rows[0] ? toDevice(r.rows[0]) : undefined;
    });
    if (d) this.forget(`${tenantId}|${d.userId}|${d.jkt}`);
    return d;
  }

  async deleteDevice(
    tenantId: string,
    deviceId: string,
    reason: DeviceDeletionReason,
    o?: { lockRecord?: boolean },
  ) {
    const lock = o?.lockRecord === true;
    const gone = await this.mutate(tenantId, "identity.customer.device.delete", async (tx) => {
      // Only a revoked device (connectors/0005's policy refuses any other before 30 days unused).
      const r = await tx.query<{ user_id: string; jkt: string }>(
        `with gone as (
           delete from connectors.customer_device where id = $1 and revoked_at is not null
           returning tenant_id, user_id, jkt, revoked_at as ended_at)
         ${lock ? `, locked as (${LOCK_BROWSERS})` : ""}
         select user_id, jkt from gone`,
        [deviceId],
      );
      await this.o.audit.record(tx as never, {
        action: "identity.customer.device.delete",
        resourceType: "identity.customer_device",
        resourceId: deviceId,
        after: {
          reason,
          found: r.rows.length === 1,
          ...(lock && r.rows.length ? { record_locked: true } : {}),
        },
      });
      return r.rows[0];
    });
    if (gone) this.forget(`${tenantId}|${gone.user_id}|${gone.jkt}`);
    return gone !== undefined;
  }

  readonly knownKeys: CustomerKnownKeyStore = {
    keep: async (tenantId, deviceId, now) => {
      const gone = await this.mutate(tenantId, "identity.customer.device.delete", async (tx) => {
        const r = await tx.query<{ user_id: string; jkt: string }>(
          `delete from connectors.customer_device where id = $1 and revoked_reason = 'sign_out'
           returning user_id, jkt`,
          [deviceId],
        );
        const d = r.rows[0];
        if (d)
          await tx.query(
            `insert into connectors.customer_known_key (tenant_id, user_id, jkt, signed_out_at)
             values ($1, $2, $3, $4)
             on conflict (tenant_id, user_id, jkt) do update set signed_out_at = excluded.signed_out_at`,
            [tenantId, d.user_id, d.jkt, iso(now)],
          );
        await this.o.audit.record(tx as never, {
          action: "identity.customer.device.delete",
          resourceType: "identity.customer_device",
          resourceId: deviceId,
          after: { reason: "signed_out", found: d !== undefined, key_kept: d !== undefined },
        });
        return d;
      });
      if (gone) this.forget(`${tenantId}|${gone.user_id}|${gone.jkt}`);
      return gone !== undefined;
    },
    forget: async (tenantId, userId, jkt, o) => {
      const lock = o?.lockRecord === true;
      const action = "identity.customer.known_key.delete";
      try {
        return await this.mutate(tenantId, action, async (tx) => {
          const r = await tx.query(
            `with gone as (
               delete from connectors.customer_known_key
                where tenant_id = $1 and user_id = $2 and ($3::text is null or jkt = $3)
               returning tenant_id, user_id, jkt, signed_out_at as ended_at)
             ${lock ? `, locked as (${LOCK_BROWSERS})` : ""}
             select 1 from gone`,
            [tenantId, userId, jkt ?? null],
          );
          if (!r.rows.length) throw NOTHING_DUE;
          await this.o.audit.record(tx as never, {
            action,
            resourceType: "identity.customer_known_key",
            resourceId: accountHash(userId),
            after: { deleted: r.rows.length, ...(lock ? { record_locked: true } : {}) },
          });
          return r.rows.length;
        });
      } catch (e) {
        if (e === NOTHING_DUE) return 0;
        throw e;
      }
    },
  };

  /** A login change or retirement in the ledger, by the account's hash (no login, PR-UDF-034). */
  async recordAccountEvent(tenantId: string, userId: string, action: string): Promise<void> {
    await this.mutate(tenantId, action, async (tx) => {
      await this.o.audit.record(tx as never, {
        action,
        resourceType: "identity.customer_account",
        resourceId: accountHash(userId),
      });
    });
    // Devices may now belong to another login's story; drop any cached answers for the account.
    this.forgotten++;
    for (const k of [...this.cache.keys()])
      if (k.startsWith(`${tenantId}|${userId}|`)) this.forget(k);
  }

  /** PR-UDF-055: one row per account (`connectors/0015`); the ledger entry has no address. */
  async saveVerifiedEmail(
    tenantId: string,
    userId: string,
    email: string,
    verifiedAt: number,
  ): Promise<void> {
    await this.mutate(tenantId, "identity.customer.email.verify", async (tx) => {
      const prior = await tx.query<{ verified_at: Date }>(
        `select verified_at from connectors.customer_verified_email
          where tenant_id = $1 and user_id = $2 for update`,
        [tenantId, userId],
      );
      await tx.query(
        `insert into connectors.customer_verified_email (tenant_id, user_id, email, verified_at)
         values ($1, $2, $3, $4)
         on conflict (tenant_id, user_id)
         do update set email = excluded.email, verified_at = excluded.verified_at, updated_at = now()`,
        [tenantId, userId, email, iso(verifiedAt)],
      );
      await this.o.audit.record(tx as never, {
        action: "identity.customer.email.verify",
        resourceType: "identity.customer_account",
        resourceId: accountHash(userId),
        ...(prior.rows[0] ? { before: { verified_at: iso(ms(prior.rows[0].verified_at)) } } : {}),
        after: { verified_at: iso(verifiedAt), replaced: prior.rows.length > 0 },
      });
    });
  }

  async verifiedEmail(
    tenantId: string,
    userId: string,
  ): Promise<{ email: string; verifiedAt: number } | undefined> {
    const r = await this.o.kernel.read(this.o.context(tenantId), (tx) =>
      (tx as unknown as Q).query<{ email: string; verified_at: Date }>(
        `select email, verified_at from connectors.customer_verified_email
          where tenant_id = $1 and user_id = $2`,
        [tenantId, userId],
      ),
    );
    const row = r.rows[0];
    return row ? { email: row.email, verifiedAt: ms(row.verified_at)! } : undefined;
  }

  /**
   * R1-D-235: the only delete of `connectors/0015` (0016's trigger refuses a delete under any other
   * kernel action); the tenant policy scopes it. Ledgered even when nothing was there.
   */
  async deleteVerifiedEmail(
    tenantId: string,
    userId: string,
    reason: VerifiedEmailDeletionReason,
    requestRef?: string,
  ): Promise<boolean> {
    return this.mutate(tenantId, VERIFIED_EMAIL_DELETE_ACTION, async (tx) => {
      const r = await tx.query<{ verified_at: Date }>(
        `delete from connectors.customer_verified_email where tenant_id = $1 and user_id = $2
         returning verified_at`,
        [tenantId, userId],
      );
      const gone = r.rows[0];
      await this.o.audit.record(tx as never, {
        action: VERIFIED_EMAIL_DELETE_ACTION,
        resourceType: "identity.customer_account",
        resourceId: accountHash(userId),
        ...(gone ? { before: { verified_at: iso(ms(gone.verified_at)) } } : {}),
        after: {
          reason,
          found: gone !== undefined,
          ...(requestRef !== undefined ? { request_ref: requestRef } : {}),
        },
      });
      return gone !== undefined;
    });
  }

  /**
   * PR-UDF-056 (`connectors/0017`): the step-up on an unrevoked device, ledgered in the same
   * transaction (the device id, the level, the time; no login, no code). The time never moves
   * back. Ledgered even when the device is revoked or gone (`found: false`).
   */
  async recordStepUp(
    tenantId: string,
    deviceId: string,
    acr: CustomerAcr,
    at: number,
  ): Promise<boolean> {
    const d = await this.mutate(tenantId, CUSTOMER_STEP_UP_ACTION, async (tx) => {
      const r = await tx.query<{ user_id: string; jkt: string; step_up_at: Date }>(
        `update connectors.customer_device
            set step_up_acr = case when step_up_at is null or step_up_at <= $2 then $3 else step_up_acr end,
                step_up_at = greatest(coalesce(step_up_at, $2), $2)
          where id = $1 and revoked_at is null
          returning user_id, jkt, step_up_at`,
        [deviceId, iso(at), acr],
      );
      const row = r.rows[0];
      await this.o.audit.record(tx as never, {
        action: CUSTOMER_STEP_UP_ACTION,
        resourceType: "identity.customer_device",
        resourceId: deviceId,
        after: { acr, step_up_at: iso(at), found: row !== undefined },
      });
      return row;
    });
    if (d) this.forget(`${tenantId}|${d.user_id}|${d.jkt}`);
    return d !== undefined;
  }

  async purge(tenantId: string, c: CustomerRetentionCutoffs, limit: number) {
    try {
      return await this.mutate(tenantId, "identity.customer.purge", async (tx) => {
        const check = this.o.legalHoldCheck;
        // Counters are the state of a lock, and no record: no hold keeps them. A code is one only where
        // a product keeps its record for longer (PR-UDF-181, #423): then a hold keeps that record.
        const free = async (
          resourceType: LegalHoldResource,
          due: (
            exclude: readonly string[],
            n: number,
          ) => Promise<Array<{ id: string; user_id: string }>>,
        ): Promise<string[] | null> =>
          check
            ? new UnheldRecords(check, { tenantId, resourceType }).pick(
                tx as unknown as Tx,
                limit,
                async (exclude, n) =>
                  (await due(exclude, n)).map((x) => ({ id: x.id, subjectRefs: [x.user_id] })),
              )
            : null;
        const freeChallenges =
          c.challengesClearedBefore === undefined
            ? null
            : await free(
                "connectors.customer_otp_challenge",
                async (exclude, n) =>
                  (
                    await tx.query<{ id: string; user_id: string }>(
                      `select id, regexp_replace(user_id, '^factor(-hold)?:', '') as user_id
                         from connectors.customer_otp_challenge
                        where expires_at < $1 and id <> all($3::text[])
                        order by expires_at, id limit $2`,
                      [iso(c.challengesExpiredBefore), n, exclude],
                    )
                  ).rows,
              );
        const challenges = await tx.query<{ id: string }>(
          `delete from connectors.customer_otp_challenge where id in (
             select id from connectors.customer_otp_challenge where expires_at < $1
                and ($3::text[] is null or id = any($3::text[]))
              order by expires_at, id limit $2)
           returning id`,
          [iso(c.challengesExpiredBefore), limit, freeChallenges],
        );
        // The condition of the index of connectors/0036, word for word.
        const cleared =
          c.challengesClearedBefore === undefined
            ? 0
            : (
                await tx.query(
                  `update connectors.customer_otp_challenge set idp_ref = jsonb_strip_nulls(
                     jsonb_build_object('purpose', idp_ref->'purpose', 'kind', idp_ref->'kind'))
                    where id in (
                      select id from connectors.customer_otp_challenge
                       where tenant_id = $3 and expires_at < $1
                         and (idp_ref - '{purpose,kind}'::text[]) <> '{}'::jsonb
                       order by expires_at, id limit $2)
                   returning 1`,
                  [iso(c.challengesClearedBefore), limit, tenantId],
                )
              ).rows.length;
        const guards = await tx.query<{ id: string }>(
          `delete from connectors.customer_otp_guard where account_hash in (
             select account_hash from connectors.customer_otp_guard
              where (locked_until is null or locked_until < $1)
                and window_start + make_interval(secs => $2) < $1
                and (last_failure_at is null or last_failure_at + make_interval(secs => $3) < $1)
              order by window_start, account_hash limit $4)
           returning account_hash as id`,
          [iso(c.guardsEndedBefore), c.sendWindowMs / 1000, c.lockoutMs / 1000, limit],
        );
        const deviceDue =
          "(last_used_at < $1 or (revoked_reason = 'sign_out' and revoked_at < $3))";
        const freeDevices = await free(
          "connectors.customer_device",
          async (exclude, n) =>
            (
              await tx.query<{ id: string; user_id: string }>(
                `select id, user_id from connectors.customer_device
                where ${deviceDue} and id <> all($4::text[]) order by last_used_at, id limit $2`,
                [iso(c.devicesUnusedSince), n, iso(c.keysSignedOutBefore ?? 0), exclude],
              )
            ).rows,
        );
        const devices = await tx.query<{ id: string; user_id: string; jkt: string }>(
          `delete from connectors.customer_device where id in (
             select id from connectors.customer_device
              where ${deviceDue} and ($4::text[] is null or id = any($4::text[]))
              order by last_used_at, id limit $2)
           returning id, user_id, jkt`,
          [iso(c.devicesUnusedSince), limit, iso(c.keysSignedOutBefore ?? 0), freeDevices],
        );
        const keysBefore = iso(c.keyRecordsSignedOutBefore ?? c.keysSignedOutBefore ?? 0);
        const freeKeys = await free(
          "connectors.customer_known_key",
          async (exclude, n) =>
            (
              await tx.query<{ id: string; user_id: string }>(
                `select user_id || '|' || jkt as id, user_id from connectors.customer_known_key
                where signed_out_at < $1 and user_id || '|' || jkt <> all($3::text[])
                order by signed_out_at, user_id, jkt limit $2`,
                [keysBefore, n, exclude],
              )
            ).rows,
        );
        const keys = await tx.query<{ user_id: string; jkt: string }>(
          `delete from connectors.customer_known_key where (user_id, jkt) in (
             select user_id, jkt from connectors.customer_known_key where signed_out_at < $1
                and ($3::text[] is null or user_id || '|' || jkt = any($3::text[]))
              order by signed_out_at, user_id, jkt limit $2)
           returning user_id, jkt`,
          [keysBefore, limit, freeKeys],
        );
        const freeResets = await free(
          "connectors.customer_factor_reset",
          async (exclude, n) =>
            (
              await tx.query<{ id: string; user_id: string }>(
                `select id, user_id from connectors.customer_factor_reset
                where coalesce(ended_at, expires_at) < $1 and id <> all($3::text[])
                order by requested_at, id limit $2`,
                [iso(c.resetsEndedBefore ?? 0), n, exclude],
              )
            ).rows,
        );
        const resets = await tx.query<{ id: string }>(
          `delete from connectors.customer_factor_reset where id in (
             select id from connectors.customer_factor_reset
              where coalesce(ended_at, expires_at) < $1
                and ($3::text[] is null or id = any($3::text[]))
              order by requested_at, id limit $2)
           returning id`,
          [iso(c.resetsEndedBefore ?? 0), limit, freeResets],
        );
        // The locked ones last (R1-D-817), each kind with the days of its own; a hold keeps them too.
        let locked = 0;
        for (const [what, before] of [
          ["code", iso(c.challengesExpiredBefore)],
          ["browser", keysBefore],
        ] as const) {
          const freeLocked = await free(
            HELD_AS[what],
            async (exclude, n) =>
              (
                await tx.query<{ id: string; user_id: string }>(
                  `select id, user_id from ${LOCKED_PLACE}
                    where tenant_id = $1 and what = $2 and ended_at < $3 and id <> all($5::uuid[])
                    order by ended_at, id limit $4`,
                  [tenantId, what, before, n, exclude],
                )
              ).rows,
          );
          locked += (
            await tx.query(
              `delete from ${LOCKED_PLACE} where id in (
                 select id from ${LOCKED_PLACE} where tenant_id = $1 and what = $2 and ended_at < $3
                    and ($5::uuid[] is null or id = any($5::uuid[]))
                  order by ended_at, id limit $4)
               returning 1`,
              [tenantId, what, before, limit, freeLocked],
            )
          ).rows.length;
        }
        const all = [
          ...resets.rows.map((x) => ["identity.customer_factor_reset", x.id] as const),
          ...challenges.rows.map((x) => ["identity.customer_otp_challenge", x.id] as const),
          ...devices.rows.map((x) => ["identity.customer_device", x.id] as const),
          ...keys.rows.map((x) => ["identity.customer_known_key", accountHash(x.user_id)] as const),
        ];
        // Nothing due: roll back and ledger nothing.
        if (!all.length && !guards.rows.length && !cleared && !locked) throw NOTHING_DUE;
        if (locked)
          await this.o.audit.record(tx as never, {
            action: "identity.customer.purge",
            resourceType: "identity.customer_sign_in_locked",
            resourceId: "over",
            after: { reason: "retention", count: locked },
          });
        if (cleared)
          await this.o.audit.record(tx as never, {
            action: "identity.customer.purge",
            resourceType: "identity.customer_otp_challenge",
            resourceId: "cleared",
            after: { reason: "record_only", count: cleared },
          });
        // A guard's key can be the plain hash of an address: the ledger gets their number only.
        if (guards.rows.length)
          await this.o.audit.record(tx as never, {
            action: "identity.customer.purge",
            resourceType: "identity.customer_otp_guard",
            resourceId: "ended",
            after: { reason: "retention", count: guards.rows.length },
          });
        for (const [resourceType, resourceId] of all)
          await this.o.audit.record(tx as never, {
            action: "identity.customer.purge",
            resourceType,
            resourceId,
            after: { reason: "retention" },
          });
        for (const d of devices.rows) this.forget(`${tenantId}|${d.user_id}|${d.jkt}`);
        return {
          challenges: challenges.rows.length,
          guards: guards.rows.length,
          devices: devices.rows.length,
          keys: keys.rows.length,
          resets: resets.rows.length,
          ...(cleared ? { cleared } : {}),
          ...(locked ? { locked } : {}),
        };
      });
    } catch (e) {
      if (e === NOTHING_DUE) return { challenges: 0, guards: 0, devices: 0, keys: 0, resets: 0 };
      throw e;
    }
  }
}

// ---- replay store shared by replicas ------------------------------------------------------------

/** The slice of an ioredis client the replay store uses (`SET key value PX ms NX`). */
export interface RedisSetNx {
  set(key: string, value: string, px: "PX", ttlMs: number, nx: "NX"): Promise<"OK" | null>;
}

/** Options of `RedisReplayStore.fromUrl` (Udofin PR-UDF-032). */
export interface RedisReplayStoreUrlOptions {
  /** Key prefix, so several products or ports can share one cluster (default `ipb:dpop:`). */
  prefix?: string;
  /** The AUTH token from SECRETS; keep it out of the URL above development. */
  password?: string;
  /** Connect and command timeout in ms (default 2000); a slow Redis fails the claim, never allows it. */
  timeoutMs?: number;
}

/** DPoP `jti`s claimed in Redis, so a proof replayed to another replica is refused too. */
export class RedisReplayStore implements ReplayStore {
  private closer: (() => Promise<void>) | undefined;

  constructor(
    private readonly redis: RedisSetNx,
    private readonly prefix = "ipb:dpop:",
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * A store on its own Redis or Valkey connection, so a product needs no Redis client of its own
   * (PR-UDF-032; IPB-01-14). `url` is `redis://` or `rediss://` (TLS); the connection does not
   * queue commands while it is down, so a claim then throws and the proof is refused (fail closed).
   * Call `close()` on shutdown.
   */
  static fromUrl(url: string, o: RedisReplayStoreUrlOptions = {}): RedisReplayStore {
    const u = new URL(url);
    if (u.protocol !== "redis:" && u.protocol !== "rediss:")
      throw new PortError("IPB-PORT-005", "IDENTITY", {
        adapter: "redis-replay",
        detail: "the replay store URL must be redis:// or rediss://",
      });
    const timeout = o.timeoutMs ?? 2000;
    const client = new Redis(url, {
      ...(o.password ? { password: o.password } : {}),
      ...(u.protocol === "rediss:" ? { tls: {} } : {}),
      connectTimeout: timeout,
      commandTimeout: timeout,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      lazyConnect: false,
    });
    // Connection errors surface on the next claim; without a listener they would crash the process.
    client.on("error", () => undefined);
    // Commands are not queued while disconnected, so the first claim waits (up to the timeout)
    // for the connection to be ready; a Redis that never answers fails the claim.
    const ready = (): Promise<void> =>
      client.status === "ready"
        ? Promise.resolve()
        : new Promise((resolve, reject) => {
            const t = setTimeout(() => {
              client.off("ready", onReady);
              reject(new Error("the replay store's Redis is not reachable"));
            }, timeout);
            const onReady = () => {
              clearTimeout(t);
              resolve();
            };
            client.once("ready", onReady);
          });
    const store = new RedisReplayStore(
      {
        set: async (k, v, px, ttl, nx) => {
          await ready();
          return client.set(k, v, px, ttl, nx);
        },
      },
      o.prefix ?? "ipb:dpop:",
    );
    store.closer = async () => {
      await client.quit().catch(() => client.disconnect());
    };
    return store;
  }

  async claim(jti: string, expiresAt: Date): Promise<boolean> {
    const ttl = Math.max(1000, expiresAt.getTime() - this.now());
    return (await this.redis.set(`${this.prefix}${sha256Hex(jti)}`, "1", "PX", ttl, "NX")) === "OK";
  }

  /** Close the connection `fromUrl` opened (no-op for a store built on a caller's client). */
  async close(): Promise<void> {
    await this.closer?.();
  }
}

// ---- the IdP-neutral flow -----------------------------------------------------------------------

/** What an IdP returns for a verified code or a refresh. */
export interface IdpTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  /** The IdP's session for this sign-in, when the token does not name it (`sid`). */
  session?: string;
}

export interface CustomerIdentityBaseOptions {
  settings?: Partial<CustomerIdentitySettings>;
  store: CustomerAuthStore;
  sender: CustomerOtpSender;
  /** Shared by the API's replicas (`RedisReplayStore`); `MemoryReplayStore` on one process only. */
  replay: ReplayStore;
  revocations: RevocationStore;
  /** Roles a new customer account receives: product roles only (e.g. `UDF_BORROWER`). */
  customerRoles?: readonly string[];
  /**
   * The verified-email capture (PR-UDF-055; R1-D-224): the value of
   * `int.identity.customer.email_capture.enabled` (default off; `readCustomerEmailCapture`).
   */
  emailCapture?: boolean;
  /**
   * Adding a second login (PR-EQ-013; R1-D-557): the value of
   * `int.identity.customer.second_login.enabled` (default off; `readCustomerSecondLogin`). Off stops
   * new links only: a linked login keeps leading to its account, and can be removed.
   */
  secondLogin?: boolean;
  /**
   * Whether your product holds no record of any kind for this account (owner answer #340 (2),
   * R1-D-581). When given, adding a second login may close an account that has that login, that
   * nobody ever signed in to and for which this answers `true`; in every other case the login is
   * refused as `login_taken`. It is asked only after both codes were right. Look in every table that
   * names an account, and answer `false` when in doubt. Run migration `connectors` 0020 first.
   */
  holdsNoRecord?: (account: { tenantId: string; userId: string }) => Promise<boolean>;
  /**
   * Second factors (PR-LD-12, PR-LD-28; R1-D-636): the value of `int.identity.customer.factors.enabled`
   * (default off; `readCustomerFactors`). Off stops signing in with a passkey and adding factors;
   * a factor a person has can still be shown, removed and reset.
   */
  factors?: boolean;
  /**
   * Whether `byUserId` may confirm that `forUserId` lost their factors: answer `true` only for an
   * owner or administrator of the same organisation who knows them. Both are customers of the tenant; a
   * member of your staff has no customer account and never appears here. Without it nobody can.
   */
  mayConfirmFactorReset?: (r: {
    tenantId: string;
    byUserId: string;
    forUserId: string;
    resetId: string;
  }) => Promise<boolean>;
  /**
   * Whether the two people of the platform may stand in for a colleague (`CustomerFactorDesk`; owner
   * answer #362): answer `true` only for somebody in whose organisation nobody else could confirm.
   * Asked when the person requests it, and at each of the platform's two steps.
   */
  factorResetByPlatform?: (r: {
    tenantId: string;
    userId: string;
    resetId?: string;
  }) => Promise<boolean>;
  /**
   * The account's second login in clear, when your product keeps it: the platform has only its hash.
   * Without it a notice about factors cannot reach that login, and says so (`noticed: false`).
   */
  secondLoginOf?: (account: {
    tenantId: string;
    userId: string;
  }) => Promise<CustomerLoginRef | undefined>;
  /**
   * Keeps the hashes of logins, addresses and visitors under the tenant's key (R1-D-656); the
   * platform's own tenant needs a key as well. Rows from before are still found. Give it only once
   * every replica runs a release that knows it: an older one does not find a second login kept so.
   */
  hasher?: ValueHasher;
  now?: () => number;
}

/** The setting that turns the verified-email capture on (PR-UDF-055; R1-D-224). */
export const CUSTOMER_EMAIL_CAPTURE_SETTING = "int.identity.customer.email_capture.enabled";

/** Read the capture setting through a settings getter; anything but `true` is off. */
export async function readCustomerEmailCapture(
  get: (key: string) => Promise<unknown>,
): Promise<boolean> {
  return (await get(CUSTOMER_EMAIL_CAPTURE_SETTING)) === true;
}

/** The setting that lets customers add a second login (PR-EQ-013; R1-D-557). */
export const CUSTOMER_SECOND_LOGIN_SETTING = "int.identity.customer.second_login.enabled";

/** Read it through a settings getter; anything but `true` is off. */
export async function readCustomerSecondLogin(
  get: (key: string) => Promise<unknown>,
): Promise<boolean> {
  return (await get(CUSTOMER_SECOND_LOGIN_SETTING)) === true;
}

const DPOP_SCHEME = /^DPoP\s+([A-Za-z0-9._~+/-]+=*)$/i;
/** `idpRef.purpose` of a login-change challenge (PR-UDF-034); sign-in challenges have none. */
const LOGIN_CHANGE = "login_change";
/** `idpRef.purpose` of an email-verification challenge (PR-UDF-055). */
const EMAIL_VERIFY = "email_verify";
/** `idpRef.purpose` of a step-up challenge (PR-UDF-056); `idpRef.device` names its device. */
const STEP_UP = "step_up";
/** `idpRef.purpose` of the codes that add and remove a login (PR-EQ-013). */
const LOGIN_LINK = "login_link";
const LOGIN_UNLINK = "login_unlink";
const linkCodeHash = (salt: string, part: string, code: string) =>
  sha256Hex(`ipb-login-link:${salt}:${part}:${code}`);
/** Enough for the person to know which login is meant, and no more. */
export const loginHint = (channel: CustomerOtpChannel, login: string): string => {
  if (channel !== "email") return `•••• ${login.slice(-4)}`;
  const at = login.lastIndexOf("@");
  return `${login.slice(0, 1)}•••${login.slice(at)}`.slice(0, 80);
};
const stepUpCodeHash = (salt: string, code: string) => sha256Hex(`ipb-step-up:${salt}:${code}`);
const sixDigits = () => String(randomInt(1_000_000)).padStart(6, "0");
const codeHash = (salt: string, code: string) => sha256Hex(`ipb-login-change:${salt}:${code}`);
const loginHash = (tenantId: string, login: string) => sha256Hex(`ipb-login:${tenantId}:${login}`);
const emailCodeHash = (salt: string, code: string) => sha256Hex(`ipb-email-verify:${salt}:${code}`);
const emailHash = (tenantId: string, email: string) => sha256Hex(`ipb-email:${tenantId}:${email}`);
const loginChangeUnsupported = (adapter: string): PortError =>
  new PortError("IPB-PORT-001", "IDENTITY", {
    adapter,
    detail: `${adapter} cannot change or retire a customer login`,
    meta: { reason: "unsupported" },
  });

type NoticeSender = (m: CustomerLoginNotice) => Promise<void>;

type FactorReq<K extends keyof CustomerIdentityPort> = Parameters<
  Extract<NonNullable<CustomerIdentityPort[K]>, (...a: never[]) => unknown>
>[0];

/** Kept here and not on the adapter, so that a product finds no method that gives an address back. */
const addressBooks = new WeakMap<
  object,
  (tenantId: string, userId: string, channel: CustomerOtpChannel) => Promise<string | undefined>
>();

/**
 * The `contacts` of a `NotifyService` for customer accounts (LawDocs PR-LD-56; guide §7oa): a
 * notice weeks later, from a worker, to somebody who is signed out. NOTIFY asks with the id in the
 * notification; the address goes to the channel and is never given to the product.
 */
export function customerContacts(o: {
  /** One of the platform's customer adapters. */
  identity: CustomerIdentityPort;
  /**
   * The account behind a recipient, when `ref` is an id of the product's own or the accounts live in
   * another tenant than the notification. Without it, `ref` is the account's id (`sub`) in the
   * tenant of the notification. `undefined`: nobody, and the delivery fails with `no_address`.
   */
  accountOf?: (at: {
    tenantId: string;
    ref: string;
  }) => Promise<{ tenantId: string; userId: string } | undefined>;
}): SealedContactResolver {
  const book = addressBooks.get(o.identity);
  if (!book) throw new TypeError("customerContacts needs a customer adapter of the platform");
  return {
    async resolve({ ref }, channel, at) {
      if (!at) throw new TypeError("customerContacts needs the tenant of the notification");
      // A phone that takes an SMS is not known to take WhatsApp.
      if (channel === "whatsapp") return null;
      const a = o.accountOf
        ? await o.accountOf({ tenantId: at.tenantId, ref })
        : { tenantId: at.tenantId, userId: ref };
      const address = a && (await book(a.tenantId, a.userId, channel));
      return address ? { address: new SealedAddress(address) } : null;
    },
  };
}

export abstract class CustomerIdentityBase implements CustomerIdentityPort {
  abstract readonly descriptor: AdapterDescriptor;
  abstract readonly signInProofTarget: DpopTarget;
  abstract health(): Promise<PortHealth>;
  protected readonly s: CustomerIdentitySettings;
  /** True when the IdP itself binds access tokens to the proof key (`cnf.jkt`). */
  protected abstract readonly nativeBinding: boolean;
  protected abstract readonly verifier: TokenVerifier;

  constructor(protected readonly base: CustomerIdentityBaseOptions) {
    this.s = customerIdentitySettings(base.settings);
    for (const r of base.customerRoles ?? [])
      if (isPlatformRole(r) || isTenantRole(r) || !/^[A-Z]{2,4}_[A-Z][A-Z0-9_]*$/.test(r))
        throw new RangeError(`customer accounts get product roles only, not ${r}`);
    addressBooks.set(this, (t, u, c) => this.addressOf(t, u, c));
  }

  /**
   * Where to write to an account on one channel, for NOTIFY alone (PR-LD-56): its login, or the
   * email it verified. Nothing for an account that is closed, switched off or another tenant's.
   */
  private async addressOf(
    tenantId: string,
    userId: string,
    channel: CustomerOtpChannel,
  ): Promise<string | undefined> {
    const login = await this.idpAccountLogin(tenantId, userId);
    if (login === undefined || (await this.erasedIds(tenantId, [userId])).size) return undefined;
    if (login !== null && (login.includes("@") ? "email" : "sms") === channel) return login;
    if (channel !== "email") return undefined;
    return (await this.base.store.verifiedEmail?.(tenantId, userId))?.email;
  }

  protected get now(): number {
    return this.base.now?.() ?? Date.now();
  }

  /** Find or create the account; returns the IdP user id. */
  protected abstract resolveUser(
    tenantId: string,
    channel: CustomerOtpChannel,
    login: string,
  ): Promise<string>;
  /** Have the IdP issue a code for the user; returns its handle and the code (to deliver, once). */
  protected abstract idpSend(
    a: { tenantId: string; userId: string; login: string; channel: CustomerOtpChannel },
    dpopProof: string,
  ): Promise<{ ref: Record<string, string>; code: string }>;
  /** Have the IdP check the code; `null` when it refused the code. */
  protected abstract idpVerify(
    c: ChallengeRecord,
    code: string,
    dpopProof: string,
  ): Promise<IdpTokens | null>;
  /** Refresh at the IdP; `null` when it refused the refresh token. */
  protected abstract idpRefresh(refreshToken: string, dpopProof: string): Promise<IdpTokens | null>;
  /** End the IdP session of a device (best effort; the platform refusal does not depend on it). */
  protected abstract idpEndSession(userId: string, session: string): Promise<void>;
  /** True where the IdP can send a code for an account to a login it does not know (PR-EQ-013). */
  protected readonly secondLoginSupported: boolean = false;
  /** An adapter whose IdP keeps second factors for customers returns it here (R1-D-636). */
  protected factorIdp(): FactorIdp | undefined {
    return undefined;
  }
  /** An adapter that can delete an account at its IdP returns it here (PR-LD-17, R1-D-672). */
  protected erasureIdp(): AccountErasureIdp | undefined {
    return undefined;
  }
  private erasing(): AccountErasureIdp {
    const idp = this.erasureIdp();
    if (!idp) throw new TypeError(`${this.descriptor.adapter} cannot erase an account`);
    return idp;
  }
  private emptyAccount(): (tenantId: string, userId: string) => Promise<boolean> {
    const empty = this.base.holdsNoRecord;
    if (!empty) throw new TypeError("give `holdsNoRecord`: your product answers for its records");
    return (tenantId, userId) => empty({ tenantId, userId });
  }
  /**
   * The handler for `account` in `Erasures` of @infrabyx/tenancy: one customer's account, here and
   * at the IdP (guide §7nh). Off until the owner's yes for your product. Needs `connectors/0027`.
   */
  accountErasure(o: CustomerAccountErasureOptions): ErasureHandler {
    return accountErasure(this.erasing(), o, keptRecords(this.s));
  }
  /**
   * The part `accounts` of `workspaceErasure` (PR-LD-20; guide §7nj). `next` gives the ids of the
   * workspace's customers in ascending order, after the one named.
   */
  workspaceAccounts(next: WorkspaceAccounts["next"]): WorkspaceAccounts {
    return { idp: this.erasing(), next };
  }
  /** The handler for `account_list`: accounts nobody ever signed in to. Needs `holdsNoRecord`. */
  unusedAccountErasure(): ErasureHandler {
    return unusedAccountErasure(this.erasing(), this.emptyAccount(), keptRecords(this.s));
  }
  /** Accounts that such a list may name: 30 days old, never used, and without a record of yours. */
  unusedAccounts(
    kernel: MutationKernel,
    ctx: KernelContext,
    o?: { limit?: number; after?: string },
  ): Promise<{ accounts: UnusedAccount[]; next?: string }> {
    return unusedAccounts(kernel, ctx, this.emptyAccount(), o);
  }
  /**
   * Which of these ids belong to an account that is erased, or whose purge has begun: none is given
   * again, also not in the time between the removal at the IdP and its note here.
   */
  protected async erasedIds(tenantId: string, ids: readonly string[]): Promise<Set<string>> {
    return new Set((await this.base.store.erasedAccounts?.(tenantId, ids)) ?? []);
  }
  private readonly factorFlows: CustomerFactorFlows = new CustomerFactorFlows(this.factorHost());

  /** The account a login leads to: its second login's first, then the IdP's. Creates nothing. */
  private async accountOf(
    tenantId: string,
    channel: CustomerOtpChannel,
    login: string,
  ): Promise<string | undefined> {
    return (
      (await this.linkedTo(tenantId, login)) ?? (await this.idpFindUser(tenantId, channel, login))
    );
  }

  private async linkedTo(tenantId: string, login: string): Promise<string | undefined> {
    return this.settled(await this.secondLoginRow(tenantId, login))?.userId;
  }

  /** The hash as it is stored: under the tenant's key when there is one (R1-D-656). */
  private storedHash(tenantId: string, plainHash: string): string {
    return keptHash(this.base.hasher, tenantId, plainHash);
  }
  /** Is there a key, and are new hashes written under it? */
  protected get keyed(): boolean {
    return this.base.hasher !== undefined && !this.base.hasher.readOnly;
  }
  /**
   * What the id of an account made for this login may be derived from, the one for a new account
   * first. An id is in our tables and in the ledger, so it must not give the login away.
   */
  protected loginSeeds(tenantId: string, login: string): string[] {
    const plain = loginHash(tenantId, login);
    return keptHashes(this.base.hasher, tenantId, plain).map((h) => (h === plain ? login : h));
  }
  private isStoredHash(tenantId: string, stored: string | undefined, plainHash: string): boolean {
    return (
      stored !== undefined && keptHashes(this.base.hasher, tenantId, plainHash).includes(stored)
    );
  }

  /** The row of a second login, in whichever form its hash was stored. */
  private async secondLoginRow(
    tenantId: string,
    login: string,
  ): Promise<SecondLoginRecord | undefined> {
    const store = this.base.store.secondLogins;
    if (!store) return undefined;
    let abandoned: SecondLoginRecord | undefined;
    const forms = keptHashes(this.base.hasher, tenantId, loginHash(tenantId, login));
    // The first form once more at the end: a sign-in may move the row between two of the questions.
    for (const h of forms.length > 1 ? [...forms, forms[0]!] : forms) {
      const r = await store.byLogin(tenantId, h);
      // A row that was never confirmed must not hide the real one under another form.
      if (r && !this.lapsed(r)) return r;
      abandoned ??= r;
    }
    return abandoned;
  }
  /**
   * Remove the account's second login that `find` names. A sign-in may move the row to another form
   * at this moment, so it is looked up again until it is gone; false when the account has none.
   */
  private async dropSecond(
    tenantId: string,
    userId: string,
    find: () => Promise<SecondLoginRecord | undefined>,
    reason: string,
  ): Promise<boolean> {
    for (let n = 0; n < 5; n++) {
      const r = await find();
      if (r?.userId !== userId) return false;
      if (await this.base.store.secondLogins!.unlink(tenantId, userId, r.loginHash, reason))
        return true;
    }
    throw customerRefused("busy", "this login is being used to sign in; try again shortly");
  }
  /**
   * What a code's row keeps of its login: the hash of a second login's row, the one it should move to
   * (`ipb_login_new`), and those another replica may move it to meanwhile. Never the plain hash while
   * there is a key, except where the row itself still has it.
   */
  private async sentToRef(tenantId: string, login: string): Promise<Record<string, string>> {
    const row = await this.secondLoginRow(tenantId, login);
    const plain = loginHash(tenantId, login);
    const now = this.storedHash(tenantId, plain);
    const others = keptHashes(this.base.hasher, tenantId, plain).filter(
      (h) => h !== plain && h !== now && h !== row?.loginHash,
    );
    return {
      ipb_login: row?.loginHash ?? now,
      ...(this.keyed && row && row.loginHash !== now ? { ipb_login_new: now } : {}),
      ...(row && others.length ? { ipb_login_also: others.join(" ") } : {}),
    };
  }
  /**
   * Is the login also held under another form of its hash? The table's own uniqueness does not
   * see that, so it is asked after a row was written.
   */
  private async heldInOtherForm(tenantId: string, login: string): Promise<boolean> {
    const [, ...others] = keptHashes(this.base.hasher, tenantId, loginHash(tenantId, login));
    for (const h of others)
      if (this.settled(await this.base.store.secondLogins?.byLogin(tenantId, h))) return true;
    return false;
  }

  /** Where a request came from, for its guard row: there are few enough addresses to try them all. */
  private source(tenantId: string, source: string): string {
    return this.keyed ? this.storedHash(tenantId, sha256Hex(`ipb-source:${source}`)) : source;
  }

  private everywhere(use: "login" | "named", address: string, guard?: Record<string, string>) {
    return reserveEverywhere(
      this.base.store,
      use,
      address,
      this.s,
      this.now,
      guard,
      this.base.hasher,
    );
  }

  /** A row that was never confirmed in its time. */
  private lapsed(r: SecondLoginRecord): boolean {
    return r.confirmedAt === undefined && r.linkedAt <= this.now - LINK_PENDING_MS;
  }

  /** The row once it counts. One being made refuses for a moment; an abandoned one is nothing. */
  private settled(r: SecondLoginRecord | undefined): SecondLoginRecord | undefined {
    if (!r || r.confirmedAt !== undefined) return r;
    if (this.lapsed(r)) return undefined;
    throw customerRefused("busy", "this login is being added to an account; try again shortly");
  }

  /** The login an account has at the IdP (`null`: this adapter cannot say). */
  protected idpAccountLogin(
    _tenantId: string,
    _userId: string,
  ): Promise<string | null | undefined> {
    return Promise.resolve(null);
  }

  /** Does the login a code was sent to still lead to the account? (It may have been removed.) */
  private async stillLeads(
    tenantId: string,
    ref: Record<string, string>,
    userId: string,
  ): Promise<boolean> {
    const { ipb_login: hash, ipb_login_new: moveTo, ipb_login_also: also } = ref;
    if (hash === undefined) return true;
    const store = this.base.store.secondLogins;
    const r = await store?.byLogin(tenantId, hash);
    if (r?.confirmedAt !== undefined) {
      if (r.userId !== userId) return false;
      // Proven just now, so the row moves to today's key: one under an old key is lost with it. A
      // failure changes nothing; the next sign-in tries again.
      if (moveTo !== undefined)
        await store!
          .replace(tenantId, hash, { ...r, loginHash: moveTo }, "new_key", this.now)
          .catch(() => false);
      return true;
    }
    // Another sign-in moved it since the code was sent.
    for (const h of [moveTo, ...(also?.split(" ") ?? [])]) {
      const moved = h === undefined ? undefined : await store?.byLogin(tenantId, h);
      if (moved?.confirmedAt !== undefined) return moved.userId === userId;
    }
    const own = await this.idpAccountLogin(tenantId, userId);
    return (
      own === null ||
      (own !== undefined && this.isStoredHash(tenantId, hash, loginHash(tenantId, own)))
    );
  }

  /** Sign devices out, every one tried; the failures are returned, not thrown. */
  private async signOutDevices(tenantId: string, userId: string, keep?: string) {
    const errors: unknown[] = [];
    for (const d of await this.base.store.listDevices(tenantId, userId))
      if (d.id !== keep)
        try {
          await this.unbind(d);
        } catch (e) {
          errors.push(e);
        }
    // Every other browser, so the ones that signed out before too.
    await this.base.store.knownKeys
      ?.forget(tenantId, userId, undefined, this.lockRecord)
      .catch((e: unknown) => void errors.push(e));
    return errors;
  }

  /** An adapter calls this when it has just opened an account for a login. */
  protected async accountOpened(tenantId: string, userId: string): Promise<void> {
    if (this.base.holdsNoRecord)
      await this.base.store.unusedAccounts?.opened(tenantId, userId, this.now);
  }

  /** Whether the IdP too shows an account that was only opened: no sign-in method, session or data. */
  protected idpUntouched(_tenantId: string, _userId: string): Promise<boolean> {
    return Promise.resolve(false);
  }

  /**
   * Close the account that has the login being added, if nobody ever signed in to it and it holds
   * nothing (owner answer #340 (2)). The claim comes first: it keeps every sign-in out while the
   * IdP and the product are asked, so their answers still hold when the account is closed.
   */
  private async closeUnused(tenantId: string, userId: string, l: CustomerLoginRef) {
    const unused = this.base.store.unusedAccounts;
    const empty = this.base.holdsNoRecord;
    if (!unused || !empty || !(await unused.claim(tenantId, userId, this.now))) return false;
    let closed = false;
    try {
      if (
        (await this.idpUntouched(tenantId, userId)) &&
        (await empty({ tenantId, userId })) === true
      ) {
        await this.idpRetireLogin({ tenantId, userId, ...l });
        closed = true;
      }
    } finally {
      // A claim that cannot be ended lapses by itself.
      await unused.settle(tenantId, userId, closed).catch(() => undefined);
    }
    return closed;
  }

  /** The account that holds `login` in the tenant, without creating one (PR-UDF-034). */
  protected idpFindUser(
    _tenantId: string,
    _channel: CustomerOtpChannel,
    _login: string,
  ): Promise<string | undefined> {
    return Promise.reject(loginChangeUnsupported(this.descriptor.adapter));
  }
  /** Move the account's login from `from` to `to`, keeping its id, devices and subject. */
  protected idpChangeLogin(_a: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    from: string;
    to: string;
  }): Promise<void> {
    return Promise.reject(loginChangeUnsupported(this.descriptor.adapter));
  }
  /** Free the account's login for a new account and disable the old one. */
  protected idpRetireLogin(_a: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    login: string;
  }): Promise<void> {
    return Promise.reject(loginChangeUnsupported(this.descriptor.adapter));
  }

  private async proof(
    proof: string,
    o: { method: string; url: string; accessToken?: string; jkt?: string },
  ): Promise<string> {
    const r = await verifyDpopProof(proof, {
      ...o,
      replay: this.base.replay,
      now: new Date(this.now),
      maxAgeSeconds: this.s.dpopMaxAgeSeconds,
      maxSkewSeconds: this.s.dpopMaxSkewSeconds,
    });
    if (!r.ok) throw customerRefused(`dpop_${r.reason}`, "the DPoP proof was refused");
    return r.jkt;
  }

  private signInProof(proof: string, jkt?: string): Promise<string> {
    return this.proof(proof, {
      method: this.signInProofTarget.htm,
      url: this.signInProofTarget.htu,
      ...(jkt ? { jkt } : {}),
    });
  }

  /** Verify an IdP token as a customer token: the IdP's signature and claims, product roles only. */
  private async customerToken(
    accessToken: string,
  ): Promise<{ claims: VerifiedClaims; raw: Record<string, unknown> }> {
    const v = await this.verifier.verifyWithRaw(accessToken);
    if (v.claims.roles.some((r) => isPlatformRole(r) || isTenantRole(r)))
      throw customerRefused("claims", "a customer token carries staff roles");
    if (v.claims.typ !== "user") throw customerRefused("claims", "not a customer principal");
    // A one-time code is a single factor (IPB-02-02): a customer session never counts as MFA.
    return { claims: { ...v.claims, mfa: false }, raw: v.raw };
  }

  private boundJkt(raw: Record<string, unknown>): string | undefined {
    const cnf = raw.cnf as { jkt?: unknown } | undefined;
    return cnf && typeof cnf.jkt === "string" ? cnf.jkt : undefined;
  }

  async startChallenge(req: {
    tenantId: string;
    channel: CustomerOtpChannel;
    login: string;
    dpopProof: string;
    locale?: string;
    source?: string;
  }): Promise<CustomerChallenge> {
    let login: string;
    try {
      login = customerLogin(req.channel, req.login);
    } catch {
      throw customerRefused(
        "login",
        req.channel === "email" ? "an email address is needed" : "an E.164 mobile number is needed",
      );
    }
    const jkt = await this.signInProof(req.dpopProof);
    // Linking writes a pending row, asks the IdP, confirms, and asks again. So an account opened
    // here meanwhile is seen by the link, or this second look sees the row (R1-D-557).
    let userId = await this.linkedTo(req.tenantId, login);
    if (userId === undefined) {
      const own = await this.resolveUser(req.tenantId, req.channel, login);
      userId = (await this.linkedTo(req.tenantId, login)) ?? own;
      // The login belongs to the linked account: the one just opened for it is closed, unused.
      if (userId !== own)
        await this.idpRetireLogin({
          tenantId: req.tenantId,
          userId: own,
          channel: req.channel,
          login,
        });
    }
    const { resendAfter, guard } = await this.base.store.reserveSend(
      req.tenantId,
      userId,
      this.s,
      this.now,
      {
        jkt,
        ...(req.source ? { source: this.source(req.tenantId, req.source) } : {}),
      },
    );
    await this.everywhere("login", login, guard);
    const { ref, code } = await this.idpSend(
      { tenantId: req.tenantId, userId, login, channel: req.channel },
      req.dpopProof,
    );
    const id = toBase64Url(randomBytes(16));
    const expiresAt = this.now + this.s.codeTtlSeconds * 1000;
    await this.base.store.saveChallenge({
      id,
      tenantId: req.tenantId,
      userId,
      channel: req.channel,
      jkt,
      idpRef: { ...ref, ...(await this.sentToRef(req.tenantId, login)), ...guard },
      attempts: 0,
      expiresAt,
    });
    await this.base.sender.send({
      tenantId: req.tenantId,
      userId,
      channel: req.channel,
      to: login,
      code,
      expiresAt: new Date(expiresAt),
      ...(req.locale ? { locale: req.locale } : {}),
      idempotencyKey: `otp:${id}`,
    });
    return {
      challengeId: id,
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfter: new Date(resendAfter).toISOString(),
    };
  }

  async verifyChallenge(req: {
    tenantId: string;
    challengeId: string;
    code: string;
    dpopProof: string;
    deviceLabel?: string;
  }): Promise<CustomerSession> {
    const pending = await this.base.store.getChallenge(req.tenantId, req.challengeId);
    if (
      !pending ||
      pending.consumedAt !== undefined ||
      pending.expiresAt <= this.now ||
      // A login-change or email-verification code is never a sign-in code.
      pending.idpRef.purpose !== undefined
    )
      throw customerRefused(
        "challenge",
        "the sign-in code has expired or was used; ask for a new one",
      );
    // The key that asked for the code is the only one that may use it.
    const jkt = await this.signInProof(req.dpopProof, pending.jkt);
    const c = await this.base.store.attempt(req.tenantId, req.challengeId, this.s, this.now);
    let tokens: IdpTokens | null = null;
    try {
      if (/^[0-9]{6}$/.test(req.code)) tokens = await this.idpVerify(c, req.code, req.dpopProof);
    } catch (e) {
      // No answer is no wrong code. If this fails too, the try stays counted.
      await this.base.store
        .unanswered?.(req.tenantId, c.id, this.s, this.now)
        .catch(() => undefined);
      throw e;
    }
    await this.base.store.settle(req.tenantId, c.id, tokens !== null, this.s, this.now);
    if (!tokens) throw customerRefused("code", "the sign-in code is wrong");
    // Asked after the device exists, so a removal of the login either signs it out or is seen here.
    return this.openSession(
      tokens,
      {
        tenantId: req.tenantId,
        userId: c.userId,
        jkt,
        ...(req.deviceLabel ? { label: req.deviceLabel } : {}),
      },
      () => this.stillLeads(req.tenantId, c.idpRef, c.userId),
    );
  }

  /** Check the tokens, write the device session, and take it back unless `stillGood` says yes. */
  private async openSession(
    tokens: IdpTokens,
    a: { tenantId: string; userId: string; jkt: string; label?: string; signedInWith?: "passkey" },
    stillGood: () => Promise<boolean>,
  ): Promise<CustomerSession> {
    const { claims, raw } = await this.customerToken(tokens.accessToken);
    if (claims.sub !== a.userId || claims.tid !== a.tenantId)
      throw customerRefused("claims", "the token names another account");
    if (this.nativeBinding && this.boundJkt(raw) !== a.jkt)
      throw customerRefused("dpop_jkt", "the token is not bound to the device key");
    const session = tokens.session ?? claims.sid;
    if (!session) throw customerRefused("claims", "the IdP named no session");
    const device: DeviceRecord = {
      id: newId("dev"),
      tenantId: a.tenantId,
      userId: a.userId,
      jkt: a.jkt,
      idpSession: session,
      refreshHash: sha256Hex(tokens.refreshToken),
      ...(a.label ? { label: a.label.slice(0, 80) } : {}),
      createdAt: this.now,
      lastUsedAt: this.now,
      ...(a.signedInWith ? { signedInWith: a.signedInWith } : {}),
    };
    try {
      await this.base.store.createDevice(device, this.lockRecord);
    } catch (e) {
      // Nobody will use this session: the account is closed, or the write failed.
      await this.idpEndSession(a.userId, session).catch(() => undefined);
      throw e;
    }
    const good = await stillGood().catch(async (e) => {
      await this.unbind(device);
      throw e;
    });
    if (!good) {
      await this.unbind(device);
      throw customerRefused("challenge", "this login no longer leads to the account");
    }
    return this.session(tokens, device);
  }

  async refreshSession(req: {
    tenantId: string;
    refreshToken: string;
    dpopProof: string;
  }): Promise<CustomerSession> {
    const jkt = await this.signInProof(req.dpopProof);
    const from = sha256Hex(req.refreshToken);
    const device = await this.base.store.deviceByRefresh(req.tenantId, from);
    if (!device || device.revokedAt !== undefined)
      throw customerRefused("refresh", "the refresh token is not current");
    if (device.jkt !== jkt) {
      // A current refresh token with another key: the token has left its device.
      await this.revoke(device, "key_mismatch");
      throw customerRefused("dpop_jkt", "the proof is not by the device key");
    }
    const tokens = await this.idpRefresh(req.refreshToken, req.dpopProof);
    if (!tokens) throw customerRefused("refresh", "the identity provider refused the refresh");
    const { claims, raw } = await this.customerToken(tokens.accessToken);
    if (claims.sub !== device.userId || claims.tid !== req.tenantId)
      throw customerRefused("claims", "the token names another account");
    if (this.nativeBinding && this.boundJkt(raw) !== jkt)
      throw customerRefused("dpop_jkt", "the token is not bound to the device key");
    const to = sha256Hex(tokens.refreshToken);
    if (!(await this.base.store.rotateRefresh(req.tenantId, device.id, from, to, this.now)))
      throw customerRefused("refresh", "the refresh token is not current");
    return this.session(tokens, { ...device, refreshHash: to, lastUsedAt: this.now });
  }

  async verifyRequest(req: {
    authorization: string;
    dpopProof: string;
    method: string;
    url: string;
    fresh?: boolean;
  }): Promise<VerifiedCustomerClaims> {
    const m = DPOP_SCHEME.exec(req.authorization ?? "");
    if (!m) throw customerRefused("scheme", "a customer request carries Authorization: DPoP");
    const token = m[1]!;
    const { claims, raw } = await this.customerToken(token);
    const bound = this.boundJkt(raw);
    if (this.nativeBinding && !bound)
      throw customerRefused("dpop_jkt", "the token is not DPoP-bound");
    const jkt = await this.proof(req.dpopProof, {
      method: req.method,
      url: req.url,
      accessToken: token,
      ...(bound ? { jkt: bound } : {}),
    });
    const device = await this.base.store.activeDevice(claims.tid, claims.sub, jkt, {
      ...(req.fresh === true ? { fresh: true } : {}),
      ...(typeof raw.iat === "number" ? { tokenIssuedAt: raw.iat * 1000 } : {}),
    });
    if (!device) throw customerRefused("device", "the device is signed out");
    // The assurance is the platform's: whatever the IdP writes about it into its token is dropped.
    const { mfa: _mfa, acr: _acr, ...rest } = claims;
    return { ...rest, mfa: false, ...this.assurance(device), jkt, deviceId: device.id };
  }

  /**
   * The session's assurance (PR-UDF-056; R1-D-244): its latest proof, a code to the login or a second
   * factor, and when. `mfa` needs both on this session (#354, R1-D-636), or a passkey alone: it is
   * the device and the person, whom the platform always has it check (owner answer #361, R1-D-659).
   */
  private assurance(
    d: DeviceRecord,
  ): Pick<VerifiedCustomerClaims, "acr" | "factor" | "mfa" | "amr"> & { auth_time: number } {
    const code = deviceCodeAt(d);
    const seconds = (at: number) => Math.floor(at / 1000);
    if (d.factorAt === undefined || d.factorAcr === undefined)
      return code !== undefined
        ? { acr: "otp", auth_time: seconds(code) }
        : // A passkey session whose factor no longer counts: nothing on it is proved.
          { auth_time: 0 };
    const factor = { acr: d.factorAcr, auth_time: seconds(d.factorAt) };
    const latest =
      code !== undefined && code > d.factorAt
        ? { acr: "otp" as const, auth_time: seconds(code) }
        : factor;
    const both =
      (code !== undefined || d.factorAcr === "passkey" || d.signedInWith === "passkey") &&
      this.now - d.factorAt < this.s.factorMfaHours * 3_600_000;
    return {
      ...latest,
      factor,
      ...(both ? { mfa: true, amr: [d.factorAcr === "passkey" ? "passkey" : "totp"] } : {}),
    };
  }

  async listDevices(tenantId: string, userId: string): Promise<CustomerDevice[]> {
    return (await this.base.store.listDevices(tenantId, userId)).map((d) => this.publicDevice(d));
  }

  async revokeDevice(tenantId: string, userId: string, deviceId: string): Promise<void> {
    const d = (await this.base.store.listDevices(tenantId, userId)).find((x) => x.id === deviceId);
    if (!d)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.descriptor.adapter,
        detail: "no such device for this customer",
        meta: { reason: "not_found", definite: true },
      });
    await this.endAll([...(await this.sameKey(d)), d], (x) => this.unbind(x));
  }

  /**
   * The other live sessions on a device's key (PR-FBX-1013). A key that signs in again, as in a
   * second tab, has a row for each time, and a request is matched by its key: a row left live would
   * let the signed-out browser go on.
   */
  private async sameKey(d: DeviceRecord): Promise<DeviceRecord[]> {
    return (await this.base.store.listDevices(d.tenantId, d.userId)).filter(
      (x) => x.id !== d.id && x.jkt === d.jkt && x.revokedAt === undefined,
    );
  }

  /** Every one tried, in order; then what failed is thrown. */
  private async endAll(
    devices: readonly DeviceRecord[],
    end: (d: DeviceRecord) => Promise<void>,
  ): Promise<void> {
    const errors: unknown[] = [];
    for (const d of devices)
      try {
        await end(d);
      } catch (e) {
        errors.push(e);
      }
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, "some sessions were not signed out");
  }

  async signOutEverywhere(tenantId: string, userId: string): Promise<{ signedOut: number }> {
    let signedOut = 0;
    const errors: unknown[] = [];
    for (const d of await this.base.store.listDevices(tenantId, userId))
      try {
        await this.unbind(d);
        if (d.revokedAt === undefined) signedOut++;
      } catch (e) {
        // One device that fails never keeps the others signed in.
        errors.push(e);
      }
    // After the devices: a sign-out that ran at the same moment may just have kept a key.
    await this.base.store.knownKeys
      ?.forget(tenantId, userId, undefined, this.lockRecord)
      .catch((e: unknown) => void errors.push(e));
    await this.base.store.recordAccountEvent?.(
      tenantId,
      userId,
      "identity.customer.sign_out_everywhere",
    );
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, "some devices were not signed out");
    return { signedOut };
  }

  /**
   * The ordinary sign-out (PR-OH-40; OWNER-QUESTIONS #358, R1-D-637). What is kept is the key's
   * thumbprint, so that the same browser is not a stranger's when it asks for the next code. Every
   * live session on that key ends with it (PR-FBX-1013).
   */
  async signOut(c: CustomerLoginClaims): Promise<void> {
    const { store } = this.base;
    const d = (await store.listDevices(c.tid, c.sub)).find((x) => x.id === c.deviceId);
    if (!d) return;
    const { knownKeys } = store;
    const keepsNone = this.s.signedOutKeyDays === 0 && this.s.signedOutRecordDays === 0;
    // The calling session last, so that its key is kept after the others forgot it.
    await this.endAll([...(await this.sameKey(d)), d], async (x) => {
      if (x.id !== d.id || !knownKeys || keepsNone) return this.unbind(x);
      await this.revoke(x, "sign_out");
      try {
        await knownKeys.keep(c.tid, x.id, this.now);
      } catch {
        // Signed out it is; rather forget the browser than keep its whole row.
        await store.deleteDevice(c.tid, x.id, "unbound", this.lockRecord);
      }
    });
  }

  /** Forgotten at once; its record stays, locked, where the product keeps it (R1-D-817). */
  private get lockRecord(): { lockRecord: boolean } {
    return { lockRecord: keptRecords(this.s).browsers };
  }

  private async unbind(d: DeviceRecord): Promise<void> {
    await this.revoke(d, "sign_out");
    // Unbinding forgets the device at once (owner answer #86, R1-D-23), and a key kept before.
    await this.base.store.deleteDevice(d.tenantId, d.id, "unbound", this.lockRecord);
    await this.base.store.knownKeys?.forget(d.tenantId, d.userId, d.jkt, this.lockRecord);
  }

  /**
   * Start moving a signed-in customer's login to a new one (Udofin PR-UDF-034; REQ-KYC-44: both
   * numbers verified). The current login must be this account's and the new one nobody's. One
   * code goes to each; the platform makes them (CSPRNG) and keeps only salted SHA-256 hashes and
   * the new login's hash, never the codes or the new login. Guarded like a sign-in code.
   */
  async startLoginChange(req: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    currentLogin: string;
    newLogin: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge> {
    const { from, to } = this.loginPair(req);
    const jkt = await this.signInProof(req.dpopProof);
    if ((await this.accountOf(req.tenantId, req.channel, from)) !== req.userId)
      throw customerRefused("login", "the current login is not this account's");
    if ((await this.accountOf(req.tenantId, req.channel, to)) !== undefined)
      throw customerRefused("login_taken", "the new login belongs to another account");
    await this.factorFlows.beforeLoginMoves(req.tenantId, req.userId, jkt);
    const { resendAfter, guard } = await this.base.store.reserveSend(
      req.tenantId,
      req.userId,
      this.s,
      this.now,
      { jkt },
    );
    // The new address last: a request that the current login refuses uses up none of its codes.
    await this.everywhere("login", from, guard);
    await this.everywhere("named", to);
    const salt = toBase64Url(randomBytes(16));
    const oldCode = sixDigits();
    const newCode = sixDigits();
    const id = toBase64Url(randomBytes(16));
    const expiresAt = this.now + this.s.codeTtlSeconds * 1000;
    await this.base.store.saveChallenge({
      id,
      tenantId: req.tenantId,
      userId: req.userId,
      channel: req.channel,
      jkt,
      idpRef: {
        purpose: LOGIN_CHANGE,
        salt,
        old: this.storedHash(req.tenantId, codeHash(salt, oldCode)),
        new: this.storedHash(req.tenantId, codeHash(salt, newCode)),
        to: this.storedHash(req.tenantId, loginHash(req.tenantId, to)),
        ...guard,
      },
      attempts: 0,
      expiresAt,
    });
    for (const [where, code, part] of [
      [from, oldCode, "old"],
      [to, newCode, "new"],
    ] as const)
      await this.base.sender.send({
        tenantId: req.tenantId,
        userId: req.userId,
        channel: req.channel,
        to: where,
        code,
        expiresAt: new Date(expiresAt),
        ...(req.locale ? { locale: req.locale } : {}),
        idempotencyKey: `otp:${id}:${part}`,
      });
    return {
      challengeId: id,
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfter: new Date(resendAfter).toISOString(),
    };
  }

  /**
   * Finish the change with both codes, from the device key that started it. The account keeps
   * its id, devices and subject; the old login no longer signs in to it and is free for a new
   * account. Ledgered without the logins.
   */
  async confirmLoginChange(req: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    challengeId: string;
    currentLogin: string;
    newLogin: string;
    oldCode: string;
    newCode: string;
    dpopProof: string;
  }): Promise<void> {
    const { from, to } = this.loginPair(req);
    const pending = await this.base.store.getChallenge(req.tenantId, req.challengeId);
    if (
      !pending ||
      pending.idpRef.purpose !== LOGIN_CHANGE ||
      pending.userId !== req.userId ||
      pending.consumedAt !== undefined ||
      pending.expiresAt <= this.now
    )
      throw customerRefused("challenge", "the codes have expired or were used; ask for new ones");
    const jkt = await this.signInProof(req.dpopProof, pending.jkt);
    // Asked again: a factor may have been added since the codes were sent.
    await this.factorFlows.beforeLoginMoves(
      req.tenantId,
      req.userId,
      jkt,
      FACTOR_FRESH_SECONDS * 2,
    );
    const c = await this.base.store.attempt(req.tenantId, req.challengeId, this.s, this.now);
    const ref = c.idpRef;
    const ok =
      /^[0-9]{6}$/.test(req.oldCode) &&
      /^[0-9]{6}$/.test(req.newCode) &&
      this.isStoredHash(req.tenantId, ref.old, codeHash(ref.salt ?? "", req.oldCode)) &&
      this.isStoredHash(req.tenantId, ref.new, codeHash(ref.salt ?? "", req.newCode)) &&
      this.isStoredHash(req.tenantId, ref.to, loginHash(req.tenantId, to));
    await this.base.store.settle(req.tenantId, c.id, ok, this.s, this.now);
    if (!ok) throw customerRefused("code", "a code is wrong");
    // Still this account's: a login removed since the codes were sent changes nothing.
    if ((await this.accountOf(req.tenantId, req.channel, from)) !== req.userId)
      throw customerRefused("login", "the current login is not this account's");
    const taken = () => customerRefused("login_taken", "the new login belongs to another account");
    if ((await this.accountOf(req.tenantId, req.channel, to)) !== undefined) throw taken();
    const move = (a: string, b: string) =>
      this.idpChangeLogin({
        tenantId: req.tenantId,
        userId: req.userId,
        channel: req.channel,
        from: a,
        to: b,
      });
    const second = this.base.store.secondLogins;
    if (second && (await this.linkedTo(req.tenantId, from)) === req.userId) {
      // The second login changes; the first one, at the IdP, stays as it is.
      const row = (login: string, loginHash: string): SecondLoginRecord => ({
        loginHash,
        userId: req.userId,
        channel: req.channel,
        hint: loginHint(req.channel, login),
        linkedAt: this.now,
        confirmedAt: this.now,
      });
      const b = row(to, this.storedHash(req.tenantId, loginHash(req.tenantId, to)));
      let a: SecondLoginRecord | undefined;
      // A sign-in may move the row from one form to another between the look-up and the change.
      for (let n = 0; ; n++) {
        const held = await this.secondLoginRow(req.tenantId, from);
        if (held?.userId !== req.userId)
          throw customerRefused("login", "the current login is not this account's");
        if (held.loginHash === a?.loginHash || n === 5) throw taken();
        a = row(from, held.loginHash);
        if (await second.replace(req.tenantId, a.loginHash, b, undefined, this.now)) break;
      }
      try {
        if (
          (await this.idpFindUser(req.tenantId, req.channel, to)) !== undefined ||
          (await this.heldInOtherForm(req.tenantId, to))
        )
          throw taken();
      } catch (e) {
        // Also when the question itself failed: a change that is refused changes nothing.
        await second.replace(req.tenantId, b.loginHash, a);
        throw e;
      }
    } else {
      // The first login changes, so the IdP must know it as this account's: it is never replaced in
      // place of a second login whose row was not found.
      if ((await this.idpFindUser(req.tenantId, req.channel, from)) !== req.userId)
        throw customerRefused("login", "the current login is not this account's");
      await move(from, to);
      try {
        if ((await this.linkedTo(req.tenantId, to)) !== undefined) throw taken();
      } catch (e) {
        await move(to, from); // linked to an account meanwhile, or nobody can say
        throw e;
      }
    }
    await this.base.store.recordAccountEvent?.(
      req.tenantId,
      req.userId,
      "identity.customer.login.change",
    );
  }

  /**
   * Retire an account's login (account closed, or a number the operator reports recycled): every
   * device is signed out and forgotten, the account's verified email is deleted (ledgered, reason
   * `account_closed`; R1-D-235), the account is disabled, and the login is free for a new account.
   * The account's id and its other records stay.
   */
  async retireLogin(req: {
    tenantId: string;
    userId: string;
    channel: CustomerOtpChannel;
    login: string;
  }): Promise<void> {
    let login: string;
    try {
      login = customerLogin(req.channel, req.login);
    } catch {
      throw customerRefused("login", "a valid login is needed");
    }
    const second = this.base.store.secondLogins;
    const held = await this.secondLoginRow(req.tenantId, login);
    if (second && held?.userId === req.userId) {
      // The second login only (a recycled number, say). Whoever holds it now may be signed in, so
      // every device is signed out; the account and its first login stay.
      // Before the row goes, so that a failure can be retried; and after it, for a late sign-in.
      const signOut = async () => {
        const errors = await this.signOutDevices(req.tenantId, req.userId);
        if (errors.length) throw new AggregateError(errors, "some devices were not signed out");
      };
      await signOut();
      await this.dropSecond(
        req.tenantId,
        req.userId,
        () => this.secondLoginRow(req.tenantId, login),
        "retired",
      );
      await signOut();
      // After a removal of the first login that stopped half-way, this login is the IdP's as well:
      // then it is the account's only one, and the account closes.
      if ((await this.idpFindUser(req.tenantId, req.channel, login)) !== req.userId) return;
    }
    if ((await this.idpFindUser(req.tenantId, req.channel, login)) !== req.userId)
      throw customerRefused("login", "the login is not this account's");
    const deleteEmail = this.emailDeletion();
    await this.forgetDevices(req.tenantId, req.userId);
    // R1-D-235 (owner answer #161 (3)): the verified email goes with the account, before the IdP
    // frees the login, so a retry after an IdP failure still finds the account (and the second
    // deletion finds nothing and does not fail).
    await deleteEmail?.(req.tenantId, req.userId, "account_closed");
    const dropOther = async () => {
      if (second)
        await this.dropSecond(
          req.tenantId,
          req.userId,
          () => second.ofAccount(req.tenantId, req.userId),
          "account_closed",
        );
    };
    await dropOther();
    await this.idpRetireLogin({
      tenantId: req.tenantId,
      userId: req.userId,
      channel: req.channel,
      login,
    });
    await dropOther(); // one linked meanwhile
    await this.base.store.recordAccountEvent?.(
      req.tenantId,
      req.userId,
      "identity.customer.login.retire",
    );
  }

  /** The store's email methods; `capture` also needs the setting on (reading does not). */
  private emailCapture(
    capture = true,
  ): Required<Pick<CustomerAuthStore, "saveVerifiedEmail" | "verifiedEmail">> {
    const st = this.base.store;
    if (!st.saveVerifiedEmail || !st.verifiedEmail)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.descriptor.adapter,
        detail: "the customer store cannot record a verified email",
        meta: { reason: "unsupported" },
      });
    if (capture && this.base.emailCapture !== true)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.descriptor.adapter,
        detail: `the verified-email capture is off (${CUSTOMER_EMAIL_CAPTURE_SETTING})`,
        meta: { reason: "disabled" },
      });
    return {
      saveVerifiedEmail: st.saveVerifiedEmail.bind(st),
      verifiedEmail: st.verifiedEmail.bind(st),
    };
  }

  /**
   * The store's deletion of a verified email; undefined for a store that keeps no address. A store
   * that can save an address but not delete it is refused, so no closure or erasure leaves one.
   */
  private emailDeletion(): CustomerAuthStore["deleteVerifiedEmail"] {
    const st = this.base.store;
    if (st.deleteVerifiedEmail) return st.deleteVerifiedEmail.bind(st);
    if (!st.saveVerifiedEmail) return undefined;
    throw new PortError("IPB-PORT-001", "IDENTITY", {
      adapter: this.descriptor.adapter,
      detail: "the customer store can record a verified email but cannot delete it",
      meta: { reason: "unsupported" },
    });
  }

  /**
   * Delete the account's verified email on the borrower's erasure request (owner answer #161 (3);
   * R1-D-235), ledgered with reason `erasure_request` and the request's reference, never the
   * address. Works whether or not the capture is on. Idempotent: `erased` is false when there was
   * nothing to delete (still ledgered, so the request's handling is on the record).
   */
  async eraseVerifiedEmail(req: {
    tenantId: string;
    userId: string;
    requestRef: string;
  }): Promise<{ erased: boolean }> {
    if (typeof req.userId !== "string" || req.userId.length < 1 || req.userId.length > 200)
      throw new RangeError("a user id of 1 to 200 characters");
    if (typeof req.requestRef !== "string" || !VERIFIED_EMAIL_ERASURE_REF.test(req.requestRef))
      throw new RangeError("an erasure request reference of 1 to 128 of [A-Za-z0-9_.:-]");
    const del = this.emailDeletion();
    if (!del)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.descriptor.adapter,
        detail: "the customer store keeps no verified email",
        meta: { reason: "unsupported" },
      });
    return { erased: await del(req.tenantId, req.userId, "erasure_request", req.requestRef) };
  }

  private email(raw: string): string {
    try {
      return customerLogin("email", raw);
    } catch {
      throw customerRefused("email", "an email address is needed");
    }
  }

  /**
   * Start proving an email address for a signed-in customer (Udofin PR-UDF-055; R1-D-224). The
   * platform makes a six-digit code (CSPRNG) and keeps only its salted SHA-256 and a hash of the
   * address on the challenge, bound to the device key; the code goes to the address through the
   * `CustomerOtpSender` (NOTIFY) and is never stored or logged. Guarded like a sign-in code.
   */
  async startEmailVerification(req: {
    tenantId: string;
    userId: string;
    email: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge> {
    this.emailCapture();
    const email = this.email(req.email);
    const jkt = await this.signInProof(req.dpopProof);
    // Only a signed-in device of this account may start it (its key is an active device's).
    if (!(await this.base.store.activeDevice(req.tenantId, req.userId, jkt)))
      throw customerRefused("device", "the proof is not by a signed-in device of this account");
    await this.factorFlows.beforeLoginMoves(req.tenantId, req.userId, jkt);
    const { resendAfter, guard } = await this.base.store.reserveSend(
      req.tenantId,
      req.userId,
      this.s,
      this.now,
      { jkt },
    );
    await this.everywhere("named", email);
    const salt = toBase64Url(randomBytes(16));
    const code = sixDigits();
    const id = toBase64Url(randomBytes(16));
    const expiresAt = this.now + this.s.codeTtlSeconds * 1000;
    await this.base.store.saveChallenge({
      id,
      tenantId: req.tenantId,
      userId: req.userId,
      channel: "email",
      jkt,
      idpRef: {
        purpose: EMAIL_VERIFY,
        salt,
        code: this.storedHash(req.tenantId, emailCodeHash(salt, code)),
        email: this.storedHash(req.tenantId, emailHash(req.tenantId, email)),
        ...guard,
      },
      attempts: 0,
      expiresAt,
    });
    await this.base.sender.send({
      tenantId: req.tenantId,
      userId: req.userId,
      channel: "email",
      to: email,
      code,
      expiresAt: new Date(expiresAt),
      ...(req.locale ? { locale: req.locale } : {}),
      idempotencyKey: `otp:${id}:email`,
    });
    return {
      challengeId: id,
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfter: new Date(resendAfter).toISOString(),
    };
  }

  /**
   * Finish it with the code from the device key that started it: the try counts against the
   * code's tries and the account's back-off and lockout; on success the address is recorded on
   * the account with the time, replacing an earlier one (ledgered without the address).
   */
  async confirmEmailVerification(req: {
    tenantId: string;
    userId: string;
    challengeId: string;
    email: string;
    code: string;
    dpopProof: string;
  }): Promise<VerifiedCustomerEmail> {
    const store = this.emailCapture();
    const email = this.email(req.email);
    const pending = await this.base.store.getChallenge(req.tenantId, req.challengeId);
    if (
      !pending ||
      pending.idpRef.purpose !== EMAIL_VERIFY ||
      pending.userId !== req.userId ||
      pending.consumedAt !== undefined ||
      pending.expiresAt <= this.now
    )
      throw customerRefused("challenge", "the code has expired or was used; ask for a new one");
    const jkt = await this.signInProof(req.dpopProof, pending.jkt);
    // Asked again: a factor may have been added since the codes were sent.
    await this.factorFlows.beforeLoginMoves(
      req.tenantId,
      req.userId,
      jkt,
      FACTOR_FRESH_SECONDS * 2,
    );
    const c = await this.base.store.attempt(req.tenantId, req.challengeId, this.s, this.now);
    const ref = c.idpRef;
    const ok =
      /^[0-9]{6}$/.test(req.code) &&
      this.isStoredHash(req.tenantId, ref.code, emailCodeHash(ref.salt ?? "", req.code)) &&
      this.isStoredHash(req.tenantId, ref.email, emailHash(req.tenantId, email));
    await this.base.store.settle(req.tenantId, c.id, ok, this.s, this.now);
    if (!ok) throw customerRefused("code", "the code is wrong");
    const verifiedAt = this.now;
    await store.saveVerifiedEmail(req.tenantId, req.userId, email, verifiedAt);
    return { email, verifiedAt: new Date(verifiedAt).toISOString() };
  }

  /** The account's verified email address and when it was verified, or null. */
  async verifiedEmail(tenantId: string, userId: string): Promise<VerifiedCustomerEmail | null> {
    const e = await this.emailCapture(false).verifiedEmail(tenantId, userId);
    return e ? { email: e.email, verifiedAt: new Date(e.verifiedAt).toISOString() } : null;
  }

  /** The store's step-up record, or `unsupported` for a store written before it. */
  private stepUpStore(): NonNullable<CustomerAuthStore["recordStepUp"]> {
    const st = this.base.store;
    if (!st.recordStepUp)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.descriptor.adapter,
        detail: "the customer store cannot record a step-up",
        meta: { reason: "unsupported" },
      });
    return st.recordStepUp.bind(st);
  }

  /** The active device `deviceId` of the account whose key is `jkt`, read past any cache. */
  private async stepUpDevice(
    tenantId: string,
    userId: string,
    deviceId: string,
    jkt: string,
  ): Promise<DeviceRecord> {
    const d = await this.base.store.activeDevice(tenantId, userId, jkt, { fresh: true });
    if (!d || d.id !== deviceId)
      throw customerRefused("device", "the proof is not by this signed-in device of the account");
    return d;
  }

  /**
   * Start a step-up on one signed-in device session (Udofin PR-UDF-056; R1-D-244). The proof must
   * be by the key of the active device `deviceId` of the account, and `login` the account's own,
   * so the code goes to the registered login only. The platform makes a six-digit code (CSPRNG)
   * and keeps only its salted SHA-256 and the device's id on the challenge, bound to the key; the
   * code goes out through the `CustomerOtpSender` (NOTIFY) and is never stored or logged. Guarded
   * like a sign-in code (the account's send limit, window and resend interval).
   */
  async startStepUp(req: {
    tenantId: string;
    userId: string;
    deviceId: string;
    channel: CustomerOtpChannel;
    login: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge> {
    this.stepUpStore();
    let login: string;
    try {
      login = customerLogin(req.channel, req.login);
    } catch {
      throw customerRefused(
        "login",
        req.channel === "email" ? "an email address is needed" : "an E.164 mobile number is needed",
      );
    }
    const jkt = await this.signInProof(req.dpopProof);
    await this.stepUpDevice(req.tenantId, req.userId, req.deviceId, jkt);
    if ((await this.accountOf(req.tenantId, req.channel, login)) !== req.userId)
      throw customerRefused("login", "the login is not this account's");
    const { resendAfter, guard } = await this.base.store.reserveSend(
      req.tenantId,
      req.userId,
      this.s,
      this.now,
      { jkt },
    );
    await this.everywhere("login", login, guard);
    const salt = toBase64Url(randomBytes(16));
    const code = sixDigits();
    const id = toBase64Url(randomBytes(16));
    const expiresAt = this.now + this.s.codeTtlSeconds * 1000;
    await this.base.store.saveChallenge({
      id,
      tenantId: req.tenantId,
      userId: req.userId,
      channel: req.channel,
      jkt,
      idpRef: {
        purpose: STEP_UP,
        salt,
        code: this.storedHash(req.tenantId, stepUpCodeHash(salt, code)),
        device: req.deviceId,
        ...guard,
      },
      attempts: 0,
      expiresAt,
    });
    await this.base.sender.send({
      tenantId: req.tenantId,
      userId: req.userId,
      channel: req.channel,
      to: login,
      code,
      expiresAt: new Date(expiresAt),
      ...(req.locale ? { locale: req.locale } : {}),
      idempotencyKey: `otp:${id}:step_up`,
    });
    return {
      challengeId: id,
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfter: new Date(resendAfter).toISOString(),
    };
  }

  /**
   * Finish a step-up with the code, from the key and for the device that started it: the try
   * counts against the code's tries and the account's back-off and lockout; on success the device
   * session's `acr` and `auth_time` become the step-up's (ledgered by the store).
   */
  async confirmStepUp(req: {
    tenantId: string;
    userId: string;
    deviceId: string;
    challengeId: string;
    code: string;
    dpopProof: string;
  }): Promise<CustomerStepUp> {
    const record = this.stepUpStore();
    const pending = await this.base.store.getChallenge(req.tenantId, req.challengeId);
    if (
      !pending ||
      pending.idpRef.purpose !== STEP_UP ||
      pending.userId !== req.userId ||
      pending.idpRef.device !== req.deviceId ||
      pending.consumedAt !== undefined ||
      pending.expiresAt <= this.now
    )
      throw customerRefused("challenge", "the code has expired or was used; ask for a new one");
    const jkt = await this.signInProof(req.dpopProof, pending.jkt);
    // A device signed out since the code was sent cannot use it (and no try is counted).
    await this.stepUpDevice(req.tenantId, req.userId, req.deviceId, jkt);
    const c = await this.base.store.attempt(req.tenantId, req.challengeId, this.s, this.now);
    const ref = c.idpRef;
    const ok =
      /^[0-9]{6}$/.test(req.code) &&
      this.isStoredHash(req.tenantId, ref.code, stepUpCodeHash(ref.salt ?? "", req.code));
    await this.base.store.settle(req.tenantId, c.id, ok, this.s, this.now);
    if (!ok) throw customerRefused("code", "the code is wrong");
    const at = this.now;
    if (!(await record(req.tenantId, req.deviceId, "otp", at)))
      throw customerRefused("device", "the device was signed out");
    return { deviceId: req.deviceId, acr: "otp", authTime: new Date(at).toISOString() };
  }

  // ---- the second factor (PR-LD-12, PR-LD-28; R1-D-636): the rules are in customer-factors.ts ------

  private factorHost() {
    // Functions: this runs before the adapter's own fields are set.
    return {
      base: () => this.base,
      settings: () => this.s,
      now: () => this.now,
      adapter: () => this.descriptor.adapter,
      idp: () => this.factorIdp(),
      refused: customerRefused,
      proof: (p: string, jkt?: string) => this.signInProof(p, jkt),
      device: (c: { tid: string; sub: string; deviceId: string }, jkt: string) =>
        this.stepUpDevice(c.tid, c.sub, c.deviceId, jkt),
      openSession: (...a: Parameters<CustomerIdentityBase["openSession"]>) =>
        this.openSession(...a),
      signOutOthers: (t: string, u: string, keep: string) => this.signOutDevices(t, u, keep),
      isAccountLogin: async (t: string, u: string, l: CustomerLoginRef) =>
        (await this.accountOf(t, l.channel, l.login)) === u,
    };
  }

  startPasskeySignIn(req: FactorReq<"startPasskeySignIn">) {
    return this.factorFlows.startSignIn(req);
  }
  signInWithPasskey(req: FactorReq<"signInWithPasskey">) {
    return this.factorFlows.signIn(req);
  }
  listFactors(claims: CustomerFactorClaims) {
    return this.factorFlows.list(claims);
  }
  startAddFactor(req: FactorReq<"startAddFactor">) {
    return this.factorFlows.startAdd(req);
  }
  addFactor(req: FactorReq<"addFactor">) {
    return this.factorFlows.add(req);
  }
  startFactorCheck(req: FactorReq<"startFactorCheck">) {
    return this.factorFlows.startCheck(req);
  }
  confirmFactorCheck(req: FactorReq<"confirmFactorCheck">) {
    return this.factorFlows.confirmCheck(req);
  }
  removeFactor(req: FactorReq<"removeFactor">) {
    return this.factorFlows.remove(req);
  }
  newRecoveryCode(req: FactorReq<"newRecoveryCode">) {
    return this.factorFlows.newRecoveryCode(req);
  }
  useRecoveryCode(req: FactorReq<"useRecoveryCode">) {
    return this.factorFlows.useRecoveryCode(req);
  }
  requestFactorReset(req: FactorReq<"requestFactorReset">) {
    return this.factorFlows.requestReset(req);
  }
  factorReset(claims: CustomerFactorClaims) {
    return this.factorFlows.resetOf(claims);
  }
  confirmFactorReset(req: FactorReq<"confirmFactorReset">) {
    return this.factorFlows.confirmReset(req);
  }
  cancelFactorReset(req: FactorReq<"cancelFactorReset">) {
    return this.factorFlows.cancelReset(req);
  }
  finishFactorReset(req: FactorReq<"finishFactorReset">) {
    return this.factorFlows.finishReset(req);
  }

  /** For `CustomerFactorDesk`. */
  factorResetAlone(r: { tenantId: string; userId: string; resetId?: string }) {
    return this.factorFlows.alone(r);
  }
  /** For `CustomerFactorDesk`: tells the person of a reset that the platform confirmed. */
  tellFactorReset(tenantId: string, resetId: string) {
    return this.factorFlows.tellReset(tenantId, resetId);
  }

  // ---- a second login (PR-EQ-013; R1-D-557) -------------------------------------------------------

  private secondLoginParts(): { second: SecondLoginStore; notice: NoticeSender } {
    const second = this.base.store.secondLogins;
    const notice = this.base.sender.notice?.bind(this.base.sender);
    if (!this.secondLoginSupported || !second || !notice)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.descriptor.adapter,
        detail: !this.secondLoginSupported
          ? "this identity provider cannot give an account a second login"
          : !second
            ? "the customer store keeps no second login"
            : "the code sender cannot send a notice about logins",
        meta: { reason: "unsupported" },
      });
    return { second, notice };
  }

  private linkingOn(): void {
    if (this.base.secondLogin !== true)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.descriptor.adapter,
        detail: `adding a second login is off (${CUSTOMER_SECOND_LOGIN_SETTING})`,
        meta: { reason: "disabled" },
      });
  }

  /** The person themselves, on an active device of the account, proved by its key. */
  private async loginDevice(
    c: CustomerLoginClaims,
    dpopProof: string,
    expected?: string,
  ): Promise<string> {
    if (c.act) throw customerRefused("acting", "only the person can change their logins");
    const jkt = await this.signInProof(dpopProof, expected);
    await this.stepUpDevice(c.tid, c.sub, c.deviceId, jkt);
    return jkt;
  }

  private loginRef(r: CustomerLoginRef): CustomerLoginRef {
    try {
      return { channel: r.channel, login: customerLogin(r.channel, r.login) };
    } catch {
      throw customerRefused(
        "login",
        r.channel === "email" ? "an email address is needed" : "an E.164 mobile number is needed",
      );
    }
  }

  /** Save one challenge bound to the device and both logins, then send its codes. */
  private async loginCodes(
    c: CustomerLoginClaims,
    jkt: string,
    purpose: typeof LOGIN_LINK | typeof LOGIN_UNLINK,
    logins: { one: CustomerLoginRef; two: CustomerLoginRef },
    to: ReadonlyArray<"one" | "two">,
    { resendAfter, guard }: { resendAfter: number; guard?: Record<string, string> },
    locale?: string,
  ): Promise<CustomerChallenge> {
    const salt = toBase64Url(randomBytes(16));
    const id = toBase64Url(randomBytes(16));
    // A step-up for this is at most five minutes old, whatever the sign-in codes' life is.
    const expiresAt = this.now + Math.min(this.s.codeTtlSeconds, 300) * 1000;
    const codes = to.map((part) => ({ part, code: sixDigits(), ...logins[part] }));
    await this.base.store.saveChallenge({
      id,
      tenantId: c.tid,
      userId: c.sub,
      channel: logins.one.channel,
      jkt,
      idpRef: {
        purpose,
        salt,
        device: c.deviceId,
        oneLogin: this.storedHash(c.tid, loginHash(c.tid, logins.one.login)),
        twoLogin: this.storedHash(c.tid, loginHash(c.tid, logins.two.login)),
        ...Object.fromEntries(
          codes.map((x) => [x.part, this.storedHash(c.tid, linkCodeHash(salt, x.part, x.code))]),
        ),
        ...guard,
      },
      attempts: 0,
      expiresAt,
    });
    for (const x of codes)
      await this.base.sender.send({
        tenantId: c.tid,
        userId: c.sub,
        channel: x.channel,
        to: x.login,
        code: x.code,
        purpose,
        expiresAt: new Date(expiresAt),
        ...(locale ? { locale } : {}),
        idempotencyKey: `otp:${id}:${x.part}`,
      });
    return {
      challengeId: id,
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfter: new Date(resendAfter).toISOString(),
    };
  }

  /** Check the codes on the device that asked for them; every wrong try counts for the account. */
  private async checkLoginCodes(
    c: CustomerLoginClaims,
    dpopProof: string,
    challengeId: string,
    purpose: string,
    logins: { one: CustomerLoginRef; two: CustomerLoginRef },
    codes: Partial<Record<"one" | "two", string>>,
  ): Promise<void> {
    const pending = await this.base.store.getChallenge(c.tid, challengeId);
    if (
      !pending ||
      pending.idpRef.purpose !== purpose ||
      pending.userId !== c.sub ||
      pending.idpRef.device !== c.deviceId ||
      pending.consumedAt !== undefined ||
      pending.expiresAt <= this.now
    )
      throw customerRefused("challenge", "the codes have expired or were used; ask for new ones");
    await this.loginDevice(c, dpopProof, pending.jkt);
    const { idpRef: ref } = await this.base.store.attempt(c.tid, challengeId, this.s, this.now);
    const ok =
      this.isStoredHash(c.tid, ref.oneLogin, loginHash(c.tid, logins.one.login)) &&
      this.isStoredHash(c.tid, ref.twoLogin, loginHash(c.tid, logins.two.login)) &&
      Object.entries(codes).every(
        ([part, code]) =>
          /^[0-9]{6}$/.test(code) &&
          this.isStoredHash(c.tid, ref[part], linkCodeHash(ref.salt ?? "", part, code)),
      );
    await this.base.store.settle(c.tid, challengeId, ok, this.s, this.now);
    if (!ok) throw customerRefused("code", "a code is wrong");
  }

  /** Tell both logins. The change is done by now, so a failure is reported, not thrown. */
  private async tellBoth(
    c: CustomerLoginClaims,
    notice: NoticeSender,
    event: CustomerLoginNotice["event"],
    about: CustomerLoginRef,
    logins: readonly CustomerLoginRef[],
    key: string,
    locale?: string,
  ): Promise<CustomerLoginChanged> {
    const r = await Promise.allSettled(
      logins.map(async (l, i) =>
        notice({
          tenantId: c.tid,
          userId: c.sub,
          event,
          channel: l.channel,
          to: l.login,
          hint: loginHint(about.channel, about.login),
          ...(locale ? { locale } : {}),
          idempotencyKey: `notice:${key}:${i}`,
        }),
      ),
    );
    return { noticed: r.every((x) => x.status === "fulfilled") };
  }

  async accountLogin(claims: CustomerLoginClaims): Promise<CustomerLoginRef | undefined> {
    if (claims.act) throw customerRefused("acting", "only the person can read their login");
    const login = await this.idpAccountLogin(claims.tid, claims.sub);
    return login ? { channel: login.includes("@") ? "email" : "sms", login } : undefined;
  }

  async secondLogin(claims: CustomerLoginClaims): Promise<CustomerSecondLogin | undefined> {
    const r = await this.base.store.secondLogins?.ofAccount(claims.tid, claims.sub);
    if (r?.confirmedAt === undefined) return undefined;
    return {
      channel: r.channel,
      hint: r.hint,
      linkedAt: new Date(r.linkedAt).toISOString(),
    };
  }

  async startLoginLink(req: {
    claims: CustomerLoginClaims;
    current: CustomerLoginRef;
    added: CustomerLoginRef;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge> {
    const { second } = this.secondLoginParts();
    this.linkingOn();
    const c = req.claims;
    const one = this.loginRef(req.current);
    const two = this.loginRef(req.added);
    if (one.login === two.login) throw customerRefused("login", "the new login is the current one");
    const jkt = await this.loginDevice(c, req.dpopProof);
    if ((await this.accountOf(c.tid, one.channel, one.login)) !== c.sub)
      throw customerRefused("login", "the current login is not this account's");
    if (this.settled(await second.ofAccount(c.tid, c.sub)))
      throw customerRefused("two_logins", "the account has two logins; remove one first");
    await this.factorFlows.beforeLoginMoves(c.tid, c.sub, jkt);
    // Nothing is said here about the new login: whether it has an account is told only to
    // someone who proved it.
    const a = await this.base.store.reserveSend(c.tid, c.sub, this.s, this.now, { jkt });
    const to = `login-to:${this.storedHash(c.tid, loginHash(c.tid, two.login))}`;
    const b = await this.base.store.reserveSend(c.tid, to, this.s, this.now);
    await this.everywhere("login", one.login, a.guard);
    await this.everywhere("named", two.login);
    const sent = { ...a, resendAfter: Math.max(a.resendAfter, b.resendAfter) };
    return this.loginCodes(c, jkt, LOGIN_LINK, { one, two }, ["one", "two"], sent, req.locale);
  }

  async confirmLoginLink(req: {
    claims: CustomerLoginClaims;
    current: CustomerLoginRef;
    added: CustomerLoginRef;
    challengeId: string;
    currentCode: string;
    addedCode: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerLoginChanged> {
    const { second, notice } = this.secondLoginParts();
    this.linkingOn();
    const c = req.claims;
    const one = this.loginRef(req.current);
    const two = this.loginRef(req.added);
    const codes = { one: req.currentCode, two: req.addedCode };
    await this.checkLoginCodes(c, req.dpopProof, req.challengeId, LOGIN_LINK, { one, two }, codes);
    const taken = () =>
      customerRefused("login_taken", "the new login has an account of its own; it is not merged");
    if ((await this.accountOf(c.tid, one.channel, one.login)) !== c.sub)
      throw customerRefused("login", "the current login is not this account's");
    // An account that may be closed is looked at once the login is held by the pending row.
    if (this.base.holdsNoRecord && this.base.store.unusedAccounts) {
      if ((await this.linkedTo(c.tid, two.login)) !== undefined) throw taken();
    } else if ((await this.accountOf(c.tid, two.channel, two.login)) !== undefined) throw taken();
    const hash = this.storedHash(c.tid, loginHash(c.tid, two.login));
    const linked = await second.link(c.tid, {
      loginHash: hash,
      userId: c.sub,
      channel: two.channel,
      hint: loginHint(two.channel, two.login),
      linkedAt: this.now,
    });
    if (!linked)
      throw (await second.ofAccount(c.tid, c.sub))
        ? customerRefused("two_logins", "the account has two logins; remove one first")
        : taken();
    // The row is pending: it leads nowhere until this login is known to have no account.
    const undo = (reason: string) => second.unlink(c.tid, c.sub, hash, reason);
    const holder = () => this.idpFindUser(c.tid, two.channel, two.login);
    try {
      if (await this.heldInOtherForm(c.tid, two.login)) throw taken();
      if ((await this.idpFindUser(c.tid, one.channel, one.login)) !== c.sub)
        throw customerRefused("login", "the current login is not this account's");
      const has = await holder();
      if (has !== undefined && (has === c.sub || !(await this.closeUnused(c.tid, has, two))))
        throw taken();
      if (has !== undefined && (await holder()) !== undefined) throw taken();
      if (!(await second.confirm(c.tid, c.sub, hash, this.now)))
        throw customerRefused("busy", "this took too long; ask for new codes");
    } catch (e) {
      await undo("not_linked").catch(() => undefined); // a pending row lapses by itself
      throw e;
    }
    // An account that a sign-in opened since the first look was never used: every sign-in saw the
    // row. It is closed. If that fails the link stands; removing a login then says `login_taken`.
    const opened = await holder().catch(() => undefined);
    if (opened !== undefined && opened !== c.sub)
      await this.idpRetireLogin({
        tenantId: c.tid,
        userId: opened,
        channel: two.channel,
        login: two.login,
      }).catch(() => undefined);
    return this.tellBoth(c, notice, "login_linked", two, [one, two], req.challengeId, req.locale);
  }

  /** The account's two logins as named, or a refusal. `first` is the one at the IdP. */
  private async unlinkable(
    c: CustomerLoginClaims,
    second: SecondLoginStore,
    removed: CustomerLoginRef,
    stays: CustomerLoginRef,
  ): Promise<"first" | "second"> {
    const row = this.settled(await second.ofAccount(c.tid, c.sub));
    if (!row) throw customerRefused("last_login", "the account's only login cannot be removed");
    const isRow = (login: string) =>
      this.isStoredHash(c.tid, row.loginHash, loginHash(c.tid, login));
    const first = isRow(removed.login) ? stays : isRow(stays.login) ? removed : undefined;
    if (!first || (await this.idpFindUser(c.tid, first.channel, first.login)) !== c.sub) {
      // The removal of the first login stopped after the IdP moved: only the row is left to delete.
      if (
        isRow(stays.login) &&
        (await this.idpFindUser(c.tid, stays.channel, stays.login)) === c.sub
      )
        return "first";
      throw customerRefused("login", "these are not the two logins of this account");
    }
    return first === removed ? "first" : "second";
  }

  async startLoginUnlink(req: {
    claims: CustomerLoginClaims;
    removed: CustomerLoginRef;
    stays: CustomerLoginRef;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerChallenge> {
    const { second } = this.secondLoginParts();
    const c = req.claims;
    const one = this.loginRef(req.stays);
    const two = this.loginRef(req.removed);
    const jkt = await this.loginDevice(c, req.dpopProof);
    await this.unlinkable(c, second, two, one);
    await this.factorFlows.beforeLoginMoves(c.tid, c.sub, jkt);
    const sent = await this.base.store.reserveSend(c.tid, c.sub, this.s, this.now, { jkt });
    await this.everywhere("login", one.login, sent.guard);
    // The code goes to the login that stays: whoever holds only the other one cannot do this.
    return this.loginCodes(c, jkt, LOGIN_UNLINK, { one, two }, ["one"], sent, req.locale);
  }

  async confirmLoginUnlink(req: {
    claims: CustomerLoginClaims;
    removed: CustomerLoginRef;
    stays: CustomerLoginRef;
    challengeId: string;
    code: string;
    dpopProof: string;
    locale?: string;
  }): Promise<CustomerLoginChanged> {
    const { second, notice } = this.secondLoginParts();
    const c = req.claims;
    const one = this.loginRef(req.stays);
    const two = this.loginRef(req.removed);
    const codes = { one: req.code };
    await this.checkLoginCodes(
      c,
      req.dpopProof,
      req.challengeId,
      LOGIN_UNLINK,
      { one, two },
      codes,
    );
    const which = await this.unlinkable(c, second, two, one);
    // Other devices go first, while a failure still changes nothing and can be tried again.
    const before = await this.signOutDevices(c.tid, c.sub, c.deviceId);
    if (before.length) throw new AggregateError(before, "some devices were not signed out");
    if (which === "first") {
      const holder = await this.idpFindUser(c.tid, one.channel, one.login);
      if (holder !== undefined && holder !== c.sub)
        throw customerRefused("login_taken", "the login that stays has an account of its own");
      const move = (from: string, to: string) =>
        this.idpChangeLogin({ tenantId: c.tid, userId: c.sub, channel: one.channel, from, to });
      // The IdP takes the second login first; until the row goes, both lead to this account.
      if (holder === undefined) await move(two.login, one.login);
      if (
        !(await this.dropSecond(
          c.tid,
          c.sub,
          () => this.secondLoginRow(c.tid, one.login),
          "first_removed",
        ))
      ) {
        // The login that stays was retired meanwhile: the first one stays instead.
        if (holder === undefined) await move(one.login, two.login);
        throw customerRefused("login", "these are not the two logins of this account");
      }
    } else if (
      !(await this.dropSecond(c.tid, c.sub, () => this.secondLoginRow(c.tid, two.login), "removed"))
    )
      throw customerRefused("login", "these are not the two logins of this account");
    // Again, for a sign-in that was under way. The notices go out whatever happens here.
    const late = await this.signOutDevices(c.tid, c.sub, c.deviceId);
    const told = await this.tellBoth(
      c,
      notice,
      "login_unlinked",
      two,
      [one, two],
      req.challengeId,
      req.locale,
    );
    if (late.length) throw new AggregateError(late, "some devices were not signed out");
    return told;
  }

  private loginPair(req: { channel: CustomerOtpChannel; currentLogin: string; newLogin: string }): {
    from: string;
    to: string;
  } {
    let from: string;
    let to: string;
    try {
      from = customerLogin(req.channel, req.currentLogin);
      to = customerLogin(req.channel, req.newLogin);
    } catch {
      throw customerRefused(
        "login",
        req.channel === "email" ? "an email address is needed" : "an E.164 mobile number is needed",
      );
    }
    if (from === to) throw customerRefused("login", "the new login is the current one");
    return { from, to };
  }

  async forgetDevices(tenantId: string, userId: string): Promise<void> {
    for (const d of await this.base.store.listDevices(tenantId, userId)) {
      if (d.revokedAt === undefined) await this.revoke(d, "revoked");
      await this.base.store.deleteDevice(tenantId, d.id, "account_closed", this.lockRecord);
    }
    await this.base.store.knownKeys?.forget(tenantId, userId, undefined, this.lockRecord);
    await this.base.store.factors?.forgetResets?.(tenantId, userId);
  }

  private async revoke(d: DeviceRecord, reason: DeviceRevocationReason): Promise<void> {
    await this.base.store.revokeDevice(d.tenantId, d.id, reason, this.now);
    // Tokens naming the session are refused by the verifier as well (IPB-02-05).
    await this.base.revocations.revoke(
      d.tenantId,
      "session",
      d.idpSession,
      new Date(this.now),
      reason === "key_mismatch" ? "security" : "logout",
    );
    await this.idpEndSession(d.userId, d.idpSession).catch(() => undefined);
    if (reason !== "sign_out")
      await this.base.store.knownKeys?.forget(d.tenantId, d.userId, d.jkt, this.lockRecord);
  }

  private publicDevice(d: DeviceRecord): CustomerDevice {
    return {
      id: d.id,
      jkt: d.jkt,
      ...(d.label ? { label: d.label } : {}),
      createdAt: new Date(d.createdAt).toISOString(),
      lastUsedAt: new Date(d.lastUsedAt).toISOString(),
      ...(d.revokedAt !== undefined ? { revokedAt: new Date(d.revokedAt).toISOString() } : {}),
    };
  }

  private session(t: IdpTokens, d: DeviceRecord): CustomerSession {
    return {
      tokenType: "DPoP",
      accessToken: t.accessToken,
      refreshToken: t.refreshToken,
      expiresIn: t.expiresIn,
      device: this.publicDevice(d),
    };
  }
}
