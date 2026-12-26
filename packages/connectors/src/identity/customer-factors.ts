// A customer's second factor (LawDocs PR-LD-12 and PR-LD-28; R1-D-636): the rules around a passkey or
// an authenticator app, the same for every adapter. The checks themselves are the identity
// provider's (`FactorIdp`); nothing here verifies a signature or knows an app's secret.
//   * a code to the login is always enough to sign in, and never enough to add a further factor, to
//     remove one, or to make a new recovery code: that needs a factor of the account, five minutes old;
//   * wrong answers count on a guard of their own, stricter than the codes', which a right code to the
//     login does not clear;
//   * a passkey challenge is made here from random bytes, belongs to the tenant, the purpose, the
//     account and the device key, lives five minutes and takes one answer, right or wrong;
//   * lost factors come back in two ways: the recovery code, or a colleague and a wait. Both need a
//     fresh code to the login too. No call here is for staff: each acts for the customer whose
//     device signed the request.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import {
  CUSTOMER_FACTOR_LIMITS,
  CustomerFactorAcr as FactorKinds,
  customerLogin,
  NewPasskeyAnswer,
  PasskeyAnswer,
  type CustomerAcr,
  type CustomerFactor,
  type CustomerFactorAcr,
  type CustomerFactorAdded,
  type CustomerFactorChanged,
  type CustomerFactorClaims,
  type CustomerFactorEvent,
  type CustomerFactorReset,
  type CustomerIdentityPort,
  type CustomerLoginRef,
  type CustomerOtpChannel,
  type CustomerSession,
  type FactorChallenge,
  type NewFactorChallenge,
  type PasskeyChallenge,
} from "@infrabyx/contracts";
import { keptHash, randomBytes, sha256Hex, toBase64Url } from "@infrabyx/crypto";
import type {
  ChallengeRecord,
  CustomerIdentityBaseOptions,
  CustomerIdentitySettings,
  DeviceRecord,
  IdpTokens,
} from "./customer.js";

/** The setting that turns passkey sign-in and adding factors on (R1-D-636). */
export const CUSTOMER_FACTORS_SETTING = "int.identity.customer.factors.enabled";

/** Read it through a settings getter; anything but `true` is off. */
export async function readCustomerFactors(
  get: (key: string) => Promise<unknown>,
): Promise<boolean> {
  return (await get(CUSTOMER_FACTORS_SETTING)) === true;
}

/** How old the code or factor before a change of factors may be. */
export const FACTOR_FRESH_SECONDS = 300;
const CHALLENGE_MS = 300_000;
const DAY_MS = 86_400_000;
/** A reset request waits this long for a colleague, and as long for the person after its wait. */
export const FACTOR_RESET_OPEN_DAYS = 7;
/**
 * After every factor was removed as lost, only the device that did it may add the first new one or
 * move the login, for this long. Else whoever reads the codes could be quicker than the person.
 */
export const FACTOR_HOLD_DAYS = 7;
/** Longer than the calls to the identity provider can take together. */
const FIRST_FACTOR_MS = 2 * 60_000;
/** Until the identity provider has answered whether the factors are gone. */
const RECOVERING_MS = 60 * 60_000;
/** Pages ask for a passkey challenge when they open, so an office shares many. */
const PASSKEY_STARTS = 300;

const PASSKEY_SIGN_IN = "passkey_sign_in";
const FACTOR_ADD = "factor_add";
const FACTOR_CHECK = "factor_check";

/** Wrong factor answers: five in a row lock the account's factors, for an hour at least. */
export const factorLimits = (s: CustomerIdentitySettings): CustomerIdentitySettings => ({
  ...s,
  backoffAfterFailures: Math.min(s.backoffAfterFailures, 3),
  lockoutAfterFailures: Math.min(s.lockoutAfterFailures, 5),
  lockoutSeconds: Math.max(s.lockoutSeconds, 3_600),
});

/** What the identity provider does. Every answer that is not right is `null` or `false`. */
export interface FactorIdp {
  /** The site passkeys belong to. The provider checks it, and the origins, by its own settings. */
  readonly site: { rpId: string; name: string };
  /** The enabled account of the tenant, with its first login; `undefined` for any other. */
  account(tenantId: string, userId: string): Promise<{ login?: string } | undefined>;
  list(
    userId: string,
  ): Promise<{ factors: Array<CustomerFactor & { credentialId?: string }>; recoveryCode: boolean }>;
  passkeySignIn(
    userId: string,
    challenge: string,
    answer: PasskeyAnswer,
    dpopProof: string,
  ): Promise<IdpTokens | null>;
  passkeyCheck(
    userId: string,
    challenge: string,
    answer: PasskeyAnswer,
    dpopProof: string,
  ): Promise<boolean>;
  passkeyAdd(
    userId: string,
    challenge: string,
    answer: NewPasskeyAnswer,
    label: string | undefined,
    dpopProof: string,
  ): Promise<{ id: string; recoveryCode?: string } | null>;
  /** The provider makes and keeps the secret; `ref` finds it again. */
  appStart(userId: string, dpopProof: string): Promise<{ ref: string; secret: string } | null>;
  appAdd(
    userId: string,
    ref: string,
    code: string,
    label: string | undefined,
    dpopProof: string,
  ): Promise<{ id: string; recoveryCode?: string } | null>;
  appCheck(userId: string, code: string, dpopProof: string): Promise<boolean>;
  recoveryNew(userId: string, dpopProof: string): Promise<string | null>;
  /** Right: every factor and the code are gone, and the number of factors comes back. */
  recoveryUse(userId: string, code: string, dpopProof: string): Promise<number | null>;
  /** Remove one factor, or with `undefined` every factor; with the last one the recovery code. */
  remove(userId: string, factorId: string | undefined): Promise<number>;
}

export type FactorResetEnd = "done" | "cancelled" | "factor_shown" | "expired";

export interface FactorResetRecord {
  id: string;
  tenantId: string;
  userId: string;
  /** The key of the device that asked: only it finishes. */
  jkt: string;
  requestedAt: number;
  confirmedBy?: string;
  /** Two people of the platform confirmed it (`connectors/0026`). */
  confirmedVia?: "platform";
  confirmedAt?: number;
  opensAt?: number;
  expiresAt: number;
  endedAt?: number;
}

/**
 * `recovered`: the factors were removed as lost, by the device with the key `jkt`. `first`: a first
 * factor is being added on a code, so no other may be.
 */
export interface FactorHold {
  id: string;
  tenantId: string;
  userId: string;
  jkt: string;
  kind: "recovered" | "first";
  until: number;
}

/** The most accounts of one `openResetsOf`. */
export const RESETS_OF_MAX = 1000;
/** Refuses more accounts than one read takes; each account once. */
export function resetAccounts(userIds: readonly string[]): string[] {
  const ids = [...new Set(userIds)];
  if (ids.length > RESETS_OF_MAX) throw new RangeError(`at most ${RESETS_OF_MAX} accounts`);
  return ids;
}
/** `connectors/0022`. Every change is ledgered with hashes of the accounts. */
export interface CustomerFactorStore {
  hold(tenantId: string, h: FactorHold): Promise<void>;
  /** The account's holds that are neither ended nor over. Never from a cache. */
  holds(tenantId: string, userId: string, now: number): Promise<FactorHold[]>;
  endHold(tenantId: string, id: string, at: number): Promise<void>;
  /**
   * The factor just shown on an active device, or `null` when it no longer counts. Shown, it also
   * ends the account's open reset request, in the same transaction. False without such a device.
   */
  setFactor(
    tenantId: string,
    deviceId: string,
    shown: { acr: CustomerFactorAcr; at: number } | null,
    now: number,
  ): Promise<boolean>;
  /** False when the account has an open request. One that has expired is ended first. */
  openReset(tenantId: string, r: FactorResetRecord): Promise<boolean>;
  /** The account's request that is neither ended nor expired. */
  openResetOf(
    tenantId: string,
    userId: string,
    now: number,
  ): Promise<FactorResetRecord | undefined>;
  /**
   * The open requests of several accounts, such as the people of one company (PR-LD-53), by account
   * and in one read: at most `RESETS_OF_MAX` accounts. Whoever asks must be allowed to see each of them.
   */
  openResetsOf?(
    tenantId: string,
    userIds: readonly string[],
    now: number,
  ): Promise<FactorResetRecord[]>;
  /** By its id, whatever its state. */
  reset(tenantId: string, id: string): Promise<FactorResetRecord | undefined>;
  /** Only an open, unexpired and unconfirmed request; `undefined` otherwise. */
  confirmReset(
    tenantId: string,
    id: string,
    c: { by: string; at: number; opensAt: number; expiresAt: number },
  ): Promise<FactorResetRecord | undefined>;
  /** False when it had ended. */
  endReset(tenantId: string, id: string, why: FactorResetEnd, at: number): Promise<boolean>;
  /** The account closes or is erased: delete every request of it (#363). How many there were. */
  forgetResets?(tenantId: string, userId: string): Promise<number>;
}

/** What the flows need of the adapter around them. */
export interface FactorHost {
  base(): CustomerIdentityBaseOptions;
  settings(): CustomerIdentitySettings;
  now(): number;
  adapter(): string;
  idp(): FactorIdp | undefined;
  refused(reason: string, detail: string): IpbError;
  proof(dpopProof: string, jkt?: string): Promise<string>;
  /** The active device of the claims, read past any cache, for this key. */
  device(c: { tid: string; sub: string; deviceId: string }, jkt: string): Promise<DeviceRecord>;
  /** Check the tokens and write the device session. */
  openSession(
    tokens: IdpTokens,
    a: { tenantId: string; userId: string; jkt: string; label?: string; signedInWith: "passkey" },
    stillGood: () => Promise<boolean>,
  ): Promise<CustomerSession>;
  signOutOthers(tenantId: string, userId: string, keep: string): Promise<unknown[]>;
  isAccountLogin(tenantId: string, userId: string, l: CustomerLoginRef): Promise<boolean>;
}

const iso = (ms: number) => new Date(ms).toISOString();
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
/** What the person reads out so that nobody confirms another request than theirs. Made from the id. */
export function factorResetCode(resetId: string): string {
  const h = sha256Hex(`factor-reset-code:${resetId}`);
  const letters = Array.from(
    { length: 8 },
    (_x, i) => LETTERS[parseInt(h.slice(i * 6, i * 6 + 6), 16) % LETTERS.length],
  ).join("");
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}
const publicReset = (r: FactorResetRecord): CustomerFactorReset => ({
  id: r.id,
  code: factorResetCode(r.id),
  requestedAt: iso(r.requestedAt),
  ...(r.confirmedAt !== undefined ? { confirmedAt: iso(r.confirmedAt) } : {}),
  ...(r.opensAt !== undefined ? { opensAt: iso(r.opensAt) } : {}),
  expiresAt: iso(r.expiresAt),
});
/** The guard of an account's factors: not the one of the codes to its login. */
const factorGuard = (userId: string) => `factor:${userId}`;

/** The name the person gave, numbered when a factor of theirs has it already. */
function ownLabel(given: string | undefined, factors: readonly CustomerFactor[]) {
  const label = given
    ?.replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, 74)
    .trim();
  if (!label) return undefined;
  const taken = new Set(factors.map((f) => f.label));
  let own = label;
  for (let i = 2; taken.has(own); i++) own = `${label} (${i})`;
  return own;
}

/** When this device session last proved a code to the login. */
export const deviceCodeAt = (d: DeviceRecord): number | undefined =>
  d.stepUpAt !== undefined && d.stepUpAt >= d.createdAt
    ? d.stepUpAt
    : d.signedInWith === "passkey"
      ? undefined
      : d.createdAt;

type Req<K extends keyof CustomerIdentityPort> = Parameters<
  Extract<NonNullable<CustomerIdentityPort[K]>, (...a: never[]) => unknown>
>[0];

export class CustomerFactorFlows {
  constructor(private readonly h: FactorHost) {}
  private get base() {
    return this.h.base();
  }
  private get s() {
    return this.h.settings();
  }

  private unsupported(detail: string): PortError {
    return new PortError("IPB-PORT-001", "IDENTITY", {
      adapter: this.h.adapter(),
      detail,
      meta: { reason: "unsupported" },
    });
  }

  private parts() {
    const idp = this.h.idp();
    const store = this.base.store.factors;
    const notice = this.base.sender.factorNotice?.bind(this.base.sender);
    if (!idp || !store || !notice)
      throw this.unsupported(
        !idp
          ? "this identity provider keeps no second factor for customers here"
          : !store
            ? "the customer store keeps no second factor"
            : "the code sender cannot send a notice about second factors",
      );
    return { idp, store, notice };
  }

  private on(): void {
    if (this.base.factors !== true)
      throw new PortError("IPB-PORT-001", "IDENTITY", {
        adapter: this.h.adapter(),
        detail: `second factors for customers are off (${CUSTOMER_FACTORS_SETTING})`,
        meta: { reason: "disabled" },
      });
  }

  /** The person themselves, on an active device of the account, proved by its key. */
  private async person(c: CustomerFactorClaims, dpopProof: string, expected?: string) {
    if (c.act) throw this.h.refused("acting", "only the person can change or show their factors");
    const jkt = await this.h.proof(dpopProof, expected);
    return { jkt, device: await this.h.device(c, jkt) };
  }

  private fresh(at: number | undefined, seconds: number): boolean {
    return at !== undefined && this.h.now() - at <= seconds * 1000;
  }

  private stepUp(acr: CustomerAcr): IpbError {
    return new IpbError("IPB-SEC-001", {
      detail: acr === "otp" ? "a fresh sign-in code is needed" : "a fresh second factor is needed",
      meta: { step_up: true, customer: true, required_acr: acr, max_age: FACTOR_FRESH_SECONDS },
    });
  }

  private needCode(d: DeviceRecord, seconds = FACTOR_FRESH_SECONDS): void {
    if (!this.fresh(deviceCodeAt(d), seconds)) throw this.stepUp("otp");
  }

  private needFactor(d: DeviceRecord, seconds = FACTOR_FRESH_SECONDS): void {
    if (!this.fresh(d.factorAt, seconds)) throw this.stepUp("app");
  }

  /**
   * Whoever has a factor shows it before the login or the address for notices moves: else the codes
   * alone would lead the account, and the notices about its factors, to somebody else.
   */
  async beforeLoginMoves(
    tenantId: string,
    userId: string,
    jkt: string,
    seconds = FACTOR_FRESH_SECONDS,
  ): Promise<void> {
    const idp = this.h.idp();
    const store = this.base.store.factors;
    if (!idp || !store) return;
    if (!(await idp.list(userId)).factors.length)
      return this.notHeld(await store.holds(tenantId, userId, this.h.now()), jkt);
    const d = await this.base.store.activeDevice(tenantId, userId, jkt, { fresh: true });
    if (!d) throw this.h.refused("device", "the proof is not by a signed-in device of the account");
    this.needFactor(d, seconds);
  }

  /** Right after a recovery the account belongs to the device that did it. */
  private notHeld(holds: readonly FactorHold[], jkt: string): void {
    if (holds.some((x) => x.kind === "recovered" && x.jkt !== jkt))
      throw this.h.refused(
        "recovering",
        "the factors were just removed on another device; go on there",
      );
  }

  private async hold(
    store: CustomerFactorStore,
    c: CustomerFactorClaims,
    jkt: string,
    kind: FactorHold["kind"],
    ms: number,
  ): Promise<string> {
    const id = toBase64Url(randomBytes(16));
    await store.hold(c.tid, {
      id,
      tenantId: c.tid,
      userId: c.sub,
      jkt,
      kind,
      until: this.h.now() + ms,
    });
    return id;
  }

  // ---- notices -----------------------------------------------------------------------------------

  /** Every address of the account the platform knows, and whether that is all of them. */
  private async addresses(idp: FactorIdp, tenantId: string, userId: string) {
    const to: CustomerLoginRef[] = [];
    const add = (l: CustomerLoginRef) => {
      if (!to.some((x) => x.login === l.login)) to.push(l);
    };
    const first = (await idp.account(tenantId, userId))?.login;
    if (first) add({ channel: first.includes("@") ? "email" : "sms", login: first });
    const mail = await this.base.store.verifiedEmail?.(tenantId, userId);
    if (mail) add({ channel: "email", login: mail.email });
    let all = to.length > 0;
    const second = await this.base.store.secondLogins?.ofAccount(tenantId, userId);
    if (second?.confirmedAt !== undefined) {
      const known = await this.base.secondLoginOf?.({ tenantId, userId });
      const l = known && {
        channel: known.channel,
        login: customerLogin(known.channel, known.login),
      };
      if (l && (await this.h.isAccountLogin(tenantId, userId, l))) add(l);
      else all = false;
    }
    return { to, all };
  }

  /** Never throws: the change is done by now, so a failure is reported. */
  private async tell(
    tenantId: string,
    userId: string,
    event: CustomerFactorEvent,
    key: string,
    o: { locale?: string; opensAt?: number; byPlatform?: true } = {},
  ): Promise<boolean> {
    try {
      const { idp, notice } = this.parts();
      const { to, all } = await this.addresses(idp, tenantId, userId);
      const one = (l: CustomerLoginRef, channel: CustomerOtpChannel, i: number) =>
        notice({
          tenantId,
          userId,
          event,
          channel,
          to: l.login,
          ...(o.opensAt !== undefined ? { opensAt: new Date(o.opensAt) } : {}),
          ...(o.byPlatform ? { byPlatform: true } : {}),
          ...(o.locale ? { locale: o.locale } : {}),
          idempotencyKey: `factor:${key}:${event}:${i}:${channel}`,
        });
      const sent = await Promise.allSettled(
        // A phone number may have its class for WhatsApp only.
        to.map((l, i) =>
          one(l, l.channel, i).catch((e: unknown) => {
            if (l.channel !== "sms") throw e;
            return one(l, "whatsapp", i);
          }),
        ),
      );
      return all && sent.every((x) => x.status === "fulfilled");
    } catch {
      return false;
    }
  }

  /**
   * After a change at the identity provider: what the platform keeps of it, the other devices out,
   * and every address told. Never throws, because the change is made: what failed is in the answer.
   */
  private async changed(
    c: CustomerFactorClaims,
    event: CustomerFactorEvent,
    key: string,
    locale: string | undefined,
    keep: ReadonlyArray<() => Promise<unknown>>,
  ): Promise<CustomerFactorChanged> {
    let kept = true;
    for (const k of keep)
      await k().catch(() => {
        kept = false;
      });
    const [errors, noticed] = await Promise.all([
      this.h.signOutOthers(c.tid, c.sub, c.deviceId).catch((e: unknown) => [e]),
      this.tell(c.tid, c.sub, event, key, locale ? { locale } : {}),
    ]);
    return { noticed, signedOut: kept && errors.length === 0 };
  }

  // ---- challenges --------------------------------------------------------------------------------

  private async save(
    c: { tenantId: string; userId: string; jkt: string },
    ref: Record<string, string>,
  ): Promise<{ challengeId: string; expiresAt: string }> {
    const id = toBase64Url(randomBytes(16));
    const expiresAt = this.h.now() + CHALLENGE_MS;
    await this.base.store.saveChallenge({
      id,
      ...c,
      // The table wants a channel; nothing is sent for these.
      channel: "email",
      idpRef: ref,
      attempts: 0,
      expiresAt,
    });
    return { challengeId: id, expiresAt: iso(expiresAt) };
  }

  private async pending(
    tenantId: string,
    id: string,
    purpose: string,
    of?: { sub: string; deviceId: string },
  ): Promise<ChallengeRecord> {
    const p = await this.base.store.getChallenge(tenantId, id);
    if (
      !p ||
      p.idpRef.purpose !== purpose ||
      (of && (p.userId !== factorGuard(of.sub) || p.idpRef.device !== of.deviceId)) ||
      p.consumedAt !== undefined ||
      p.expiresAt <= this.h.now()
    )
      throw this.h.refused("challenge", "this has expired or was used; start again");
    return p;
  }

  /**
   * One counted try. A passkey challenge takes one answer. When the provider gives no answer the try
   * is taken back from the guard, but a passkey challenge stays used. With `made`, a right answer has
   * changed the account, so it comes back even when the try could not be written down.
   */
  private async tried<T>(
    tenantId: string,
    id: string,
    kind: CustomerFactorAcr,
    run: () => Promise<T | null | false>,
    made = false,
  ): Promise<T | null> {
    const st = this.base.store;
    const limits = {
      ...factorLimits(this.s),
      attemptsPerCode: kind === "passkey" ? 1 : this.s.attemptsPerCode,
    };
    await st.attempt(tenantId, id, limits, this.h.now());
    let r: T | null | false;
    try {
      r = await run();
    } catch (e) {
      await st.unanswered?.(tenantId, id, limits, this.h.now()).catch(() => undefined);
      throw e;
    }
    const ok = r !== null && r !== false;
    await st.settle(tenantId, id, ok, limits, this.h.now()).catch((e: unknown) => {
      if (!ok || !made) throw e;
    });
    return ok ? (r as T) : null;
  }

  private parsed<T>(
    schema: { safeParse(v: unknown): { success: boolean; data?: T } },
    v: unknown,
  ): T {
    const r = schema.safeParse(v);
    if (!r.success) throw this.h.refused("factor", "the answer has another shape");
    return r.data as T;
  }

  private appCode(v: unknown): string {
    const code = (v as { code?: unknown } | null)?.code;
    if (typeof code !== "string" || !/^[0-9]{6}$/.test(code))
      throw this.h.refused("factor", "a code of six digits is needed");
    return code;
  }

  // ---- signing in with a passkey -----------------------------------------------------------------

  async startSignIn(req: Req<"startPasskeySignIn">): Promise<PasskeyChallenge> {
    const { idp } = this.parts();
    this.on();
    const jkt = await this.h.proof(req.dpopProof);
    const from = req.source
      ? keptHash(this.base.hasher, req.tenantId, sha256Hex(`ipb-passkey-from:${req.source}`))
      : jkt;
    await this.base.store.reserveSend(
      req.tenantId,
      `passkey-from:${from}`,
      { ...this.s, maxSends: PASSKEY_STARTS, resendIntervalSeconds: 0 },
      this.h.now(),
    );
    const challenge = toBase64Url(randomBytes(32));
    const saved = await this.save(
      { tenantId: req.tenantId, userId: `passkey:${jkt}`, jkt },
      { purpose: PASSKEY_SIGN_IN, challenge },
    );
    return { ...saved, publicKey: this.request(idp, challenge, []) };
  }

  private request(idp: FactorIdp, challenge: string, ids: string[]) {
    return {
      challenge,
      rpId: idp.site.rpId,
      timeout: CHALLENGE_MS,
      userVerification: "required" as const,
      allowCredentials: ids.map((id) => ({ type: "public-key" as const, id })),
    };
  }

  /** The account a passkey names, when it is one of the tenant and has this passkey. */
  private async named(idp: FactorIdp, tenantId: string, answer: PasskeyAnswer) {
    const handle = answer.response.userHandle;
    const userId = handle ? Buffer.from(handle, "base64url").toString("utf8") : "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) return undefined;
    if (!(await idp.account(tenantId, userId))) return undefined;
    const { factors } = await idp.list(userId);
    return factors.some((f) => f.credentialId === answer.id) ? userId : undefined;
  }

  async signIn(req: Req<"signInWithPasskey">): Promise<CustomerSession> {
    const { idp, store } = this.parts();
    this.on();
    const answer = this.parsed(PasskeyAnswer, req.answer);
    const p = await this.pending(req.tenantId, req.challengeId, PASSKEY_SIGN_IN);
    const jkt = await this.h.proof(req.dpopProof, p.jkt);
    const found = await this.tried(req.tenantId, p.id, "passkey", async () => {
      const userId = await this.named(idp, req.tenantId, answer);
      if (userId === undefined) return null;
      const tokens = await idp.passkeySignIn(userId, p.idpRef.challenge!, answer, req.dpopProof);
      return tokens && { userId, tokens };
    });
    if (!found) throw this.h.refused("passkey", "this passkey was not accepted; ask for a code");
    const { userId, tokens } = found;
    const session = await this.h.openSession(
      tokens,
      {
        tenantId: req.tenantId,
        userId,
        jkt,
        ...(req.deviceLabel ? { label: req.deviceLabel } : {}),
        signedInWith: "passkey",
      },
      // Asked after the device exists: a removal of the passkey signs it out, or is seen here.
      async () => (await this.named(idp, req.tenantId, answer)) === userId,
    );
    const now = this.h.now();
    await store.setFactor(req.tenantId, session.device.id, { acr: "passkey", at: now }, now);
    return session;
  }

  // ---- the person's factors ----------------------------------------------------------------------

  async list(c: CustomerFactorClaims) {
    const { idp } = this.parts();
    const { factors, recoveryCode } = await idp.list(c.sub);
    return { factors: factors.map(({ credentialId: _c, ...f }) => f), recoveryCode };
  }

  /** The first factor on a fresh code, every further one on a fresh factor. */
  private async mayAdd(
    store: CustomerFactorStore,
    d: DeviceRecord,
    factors: readonly CustomerFactor[],
    kind: CustomerFactorAcr,
    seconds: number,
  ): Promise<void> {
    if (factors.length) this.needFactor(d, seconds);
    else {
      this.needCode(d, seconds);
      this.notHeld(await store.holds(d.tenantId, d.userId, this.h.now()), d.jkt);
    }
    if (factors.filter((f) => f.kind === kind).length >= CUSTOMER_FACTOR_LIMITS[kind])
      throw this.h.refused(
        "factor_limit",
        "the account has as many as it can have; remove one first",
      );
  }

  async startAdd(req: Req<"startAddFactor">): Promise<NewFactorChallenge> {
    const { idp, store } = this.parts();
    this.on();
    const kind = this.parsed(FactorKinds, req.kind);
    const c = req.claims;
    const name = req.name.trim();
    if (!/^[^\p{Cc}]{1,64}$/u.test(name))
      throw this.h.refused("name", "a name of 1 to 64 characters is needed");
    const { jkt, device } = await this.person(c, req.dpopProof);
    const { factors } = await idp.list(c.sub);
    await this.mayAdd(store, device, factors, kind, FACTOR_FRESH_SECONDS);
    // Each start costs the provider a kept secret or us a row: as many as codes, on the factors' guard.
    await this.base.store.reserveSend(
      c.tid,
      factorGuard(c.sub),
      { ...factorLimits(this.s), resendIntervalSeconds: 0 },
      this.h.now(),
    );
    const ref = { purpose: FACTOR_ADD, kind, device: c.deviceId };
    const at = { tenantId: c.tid, userId: factorGuard(c.sub), jkt };
    if (kind === "app") {
      const app = await idp.appStart(c.sub, req.dpopProof);
      if (!app) throw this.h.refused("factor", "the identity provider refused a new app now");
      const issuer = encodeURIComponent(idp.site.name);
      return {
        kind,
        ...(await this.save(at, { ...ref, app: app.ref })),
        secret: app.secret,
        uri:
          `otpauth://totp/${issuer}:${encodeURIComponent(name)}?secret=${app.secret}` +
          `&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`,
      };
    }
    const challenge = toBase64Url(randomBytes(32));
    return {
      kind,
      ...(await this.save(at, { ...ref, challenge })),
      publicKey: {
        challenge,
        rp: { id: idp.site.rpId, name: idp.site.name },
        user: { id: toBase64Url(new TextEncoder().encode(c.sub)), name, displayName: name },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        timeout: CHALLENGE_MS,
        attestation: "none",
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials: factors
          .filter((f) => f.credentialId)
          .map((f) => ({ type: "public-key", id: f.credentialId! })),
      },
    };
  }

  async add(req: Req<"addFactor">): Promise<CustomerFactorAdded> {
    const { idp, store } = this.parts();
    this.on();
    const c = req.claims;
    const p = await this.pending(c.tid, req.challengeId, FACTOR_ADD, c);
    const kind = p.idpRef.kind as CustomerFactorAcr;
    const passkey = kind === "passkey" ? this.parsed(NewPasskeyAnswer, req.answer) : undefined;
    const code = passkey ? "" : this.appCode(req.answer);
    const { device } = await this.person(c, req.dpopProof, p.jkt);
    const now = this.h.now();
    // A first factor is added alone: of two at once, each sees the other's hold and stops, or comes
    // after it and sees its factor.
    let alone: string | undefined;
    if (!(await idp.list(c.sub)).factors.length) {
      alone = await this.hold(store, c, p.jkt, "first", FIRST_FACTOR_MS);
      const holds = await store.holds(c.tid, c.sub, now);
      if (holds.some((x) => x.kind === "first" && x.id !== alone)) {
        await store.endHold(c.tid, alone, now);
        throw this.h.refused("busy", "another device is adding a factor; try again in two minutes");
      }
    }
    const release = async () => {
      if (alone) await store.endHold(c.tid, alone, this.h.now());
    };
    let added: { id: string; recoveryCode?: string } | null;
    let label: string | undefined;
    let sent = false;
    try {
      // Asked again: a factor added meanwhile makes this one a further one.
      const { factors } = await idp.list(c.sub);
      await this.mayAdd(store, device, factors, kind, FACTOR_FRESH_SECONDS * 2);
      label = ownLabel(req.label, factors);
      added = await this.tried(
        c.tid,
        p.id,
        kind,
        async () => {
          sent = true;
          const r = await (passkey
            ? idp.passkeyAdd(c.sub, p.idpRef.challenge!, passkey, label, req.dpopProof)
            : idp.appAdd(c.sub, p.idpRef.app!, code, label, req.dpopProof));
          sent = false;
          return r;
        },
        true,
      );
      if (!added) throw this.h.refused("factor", "this was not accepted; try again");
    } catch (e) {
      // Without an answer the factor may still come: then the hold stays and ends by itself.
      if (!sent) await release().catch(() => undefined);
      throw e;
    }
    // From here on the answer always goes out: it carries the only copy of the recovery code.
    const done = await this.changed(c, "factor_added", p.id, req.locale, [
      () => store.setFactor(c.tid, c.deviceId, { acr: kind, at: now }, now),
      release,
      async () => {
        for (const x of await store.holds(c.tid, c.sub, now))
          if (x.kind === "recovered") await store.endHold(c.tid, x.id, now);
      },
    ]);
    return {
      ...done,
      factor: { id: added.id, kind, ...(label ? { label } : {}), addedAt: iso(now) },
      ...(added.recoveryCode ? { recoveryCode: added.recoveryCode } : {}),
    };
  }

  // ---- showing one -------------------------------------------------------------------------------

  async startCheck(req: Req<"startFactorCheck">): Promise<FactorChallenge> {
    const { idp } = this.parts();
    const kind = this.parsed(FactorKinds, req.kind);
    const c = req.claims;
    const { jkt } = await this.person(c, req.dpopProof);
    const mine = (await idp.list(c.sub)).factors.filter((f) => f.kind === kind);
    if (!mine.length) throw this.h.refused("no_factor", "the account has no such factor");
    await this.base.store.reserveSend(
      c.tid,
      `factor-start:${c.sub}`,
      { ...this.s, maxSends: 30, resendIntervalSeconds: 0 },
      this.h.now(),
    );
    const challenge = kind === "passkey" ? toBase64Url(randomBytes(32)) : undefined;
    const saved = await this.save(
      { tenantId: c.tid, userId: factorGuard(c.sub), jkt },
      { purpose: FACTOR_CHECK, kind, device: c.deviceId, ...(challenge ? { challenge } : {}) },
    );
    return challenge
      ? {
          kind: "passkey",
          ...saved,
          publicKey: this.request(
            idp,
            challenge,
            mine.map((f) => f.credentialId!),
          ),
        }
      : { kind: "app", ...saved };
  }

  async confirmCheck(req: Req<"confirmFactorCheck">) {
    const { idp, store } = this.parts();
    const c = req.claims;
    const p = await this.pending(c.tid, req.challengeId, FACTOR_CHECK, c);
    const kind = p.idpRef.kind as CustomerFactorAcr;
    const passkey = kind === "passkey" ? this.parsed(PasskeyAnswer, req.answer) : undefined;
    const code = passkey ? "" : this.appCode(req.answer);
    await this.person(c, req.dpopProof, p.jkt);
    const ok = await this.tried(c.tid, p.id, kind, () =>
      passkey
        ? idp.passkeyCheck(c.sub, p.idpRef.challenge!, passkey, req.dpopProof)
        : idp.appCheck(c.sub, code, req.dpopProof),
    );
    if (!ok) throw this.h.refused("factor", "this was not accepted; try again");
    const at = this.h.now();
    if (!(await store.setFactor(c.tid, c.deviceId, { acr: kind, at }, at)))
      throw this.h.refused("device", "the device was signed out");
    return { deviceId: c.deviceId, acr: kind, authTime: iso(at) };
  }

  // ---- removing ----------------------------------------------------------------------------------

  async remove(req: Req<"removeFactor">): Promise<CustomerFactorChanged> {
    const { idp, store } = this.parts();
    const c = req.claims;
    const { jkt, device } = await this.person(c, req.dpopProof);
    this.needFactor(device);
    const { factors } = await idp.list(c.sub);
    if (!factors.some((f) => f.id === req.factorId))
      throw this.h.refused("no_factor", "the account has no such factor");
    // Whoever takes the last one off has shown it, so for the next hour the account is theirs to go on
    // with, and no recovery that ran at the same moment can call this removal its own.
    const last = factors.length === 1;
    if (last) await this.hold(store, c, jkt, "recovered", RECOVERING_MS);
    await idp.remove(c.sub, req.factorId);
    return this.changed(c, "factor_removed", req.factorId, req.locale, [
      ...(last ? [() => this.onlyMine(store, c, jkt)] : []),
      // What was shown may be the one that is gone: the next step asks for one that is left.
      () => store.setFactor(c.tid, c.deviceId, null, this.h.now()),
    ]);
  }

  async newRecoveryCode(req: Req<"newRecoveryCode">) {
    const { idp } = this.parts();
    const c = req.claims;
    const { jkt, device } = await this.person(c, req.dpopProof);
    this.needFactor(device);
    if (!(await idp.list(c.sub)).factors.length)
      throw this.h.refused("no_factor", "the account has no factor to recover");
    const recoveryCode = await idp.recoveryNew(c.sub, req.dpopProof);
    if (!recoveryCode)
      throw this.h.refused("factor", "the identity provider refused a new code now");
    const key = sha256Hex(`${jkt}:${this.h.now()}`).slice(0, 22);
    const noticed = await this.tell(
      c.tid,
      c.sub,
      "recovery_code_new",
      key,
      req.locale ? { locale: req.locale } : {},
    );
    return { recoveryCode, noticed, signedOut: true };
  }

  // ---- lost factors ------------------------------------------------------------------------------

  async useRecoveryCode(req: Req<"useRecoveryCode">) {
    const { idp, store } = this.parts();
    const c = req.claims;
    const code = req.code.toUpperCase().replace(/[\s-]/g, "");
    const { jkt, device } = await this.person(c, req.dpopProof);
    this.needCode(device);
    if (!/^[A-Z0-9]{12}$/.test(code))
      throw this.h.refused("recovery_code", "the recovery code has twelve letters and digits");
    if (!(await idp.list(c.sub)).factors.length)
      throw this.h.refused("no_factor", "the account has no factor to recover");
    // Its try counts on the factors' guard, through a challenge of its own.
    const { challengeId } = await this.save(
      { tenantId: c.tid, userId: factorGuard(c.sub), jkt },
      { purpose: "recovery", device: c.deviceId },
    );
    const removed = await this.tried(
      c.tid,
      challengeId,
      "passkey",
      () => this.recover(store, c, jkt, () => idp.recoveryUse(c.sub, code, req.dpopProof)),
      true,
    );
    if (!removed) throw this.h.refused("recovery_code", "this recovery code is not right");
    const done = await this.changed(
      c,
      "recovery_code_used",
      challengeId,
      req.locale,
      this.cleared(c, store, jkt),
    );
    return { ...done, removed: removed.n };
  }

  /**
   * Take the factors off, with the account held for this device from just before: somebody who reads
   * the codes could else be quicker. A hold that recovered nothing ends, so none can be planted.
   */
  private async recover(
    store: CustomerFactorStore,
    c: CustomerFactorClaims,
    jkt: string,
    run: () => Promise<number | null>,
  ): Promise<{ n: number } | null> {
    const held = await this.hold(store, c, jkt, "recovered", RECOVERING_MS);
    const none = () => store.endHold(c.tid, held, this.h.now());
    const left = async () => (await this.parts().idp.list(c.sub)).factors.length;
    const before = await left();
    let n: number | null;
    try {
      n = await run();
    } catch (e) {
      // No answer: ask what is left. If the factors are still there, or that fails too, the change may
      // still come: the hold stays and ends within the hour.
      if (await left()) throw e;
      const others = (await store.holds(c.tid, c.sub, this.h.now())).some(
        (x) => x.kind === "recovered" && x.jkt !== jkt,
      );
      // Another device recovering at the same moment may be the one that did it.
      if (!others) return { n: before };
      await none();
      throw e;
    }
    if (n === null) await none();
    return n === null ? null : { n };
  }

  private async onlyMine(store: CustomerFactorStore, c: CustomerFactorClaims, jkt: string) {
    const now = this.h.now();
    for (const x of await store.holds(c.tid, c.sub, now))
      if (x.kind === "recovered" && x.jkt !== jkt) await store.endHold(c.tid, x.id, now);
  }

  /** Nothing is left to show: no session keeps `mfa`, and an open request has nothing to do. */
  private cleared(c: CustomerFactorClaims, store: CustomerFactorStore, jkt: string) {
    const now = this.h.now();
    return [
      // This device's hold, and no other: two would lock everybody out.
      async () => {
        await this.hold(store, c, jkt, "recovered", FACTOR_HOLD_DAYS * DAY_MS);
        await this.onlyMine(store, c, jkt);
      },
      () => store.setFactor(c.tid, c.deviceId, null, now),
      async () => {
        const open = await store.openResetOf(c.tid, c.sub, now);
        if (open) await store.endReset(c.tid, open.id, "done", now);
      },
    ];
  }

  async requestReset(req: Req<"requestFactorReset">) {
    const { idp, store } = this.parts();
    const c = req.claims;
    if (!this.base.mayConfirmFactorReset && !(await this.alone({ tenantId: c.tid, userId: c.sub })))
      throw this.unsupported(
        "nobody can confirm a reset here (mayConfirmFactorReset, factorResetByPlatform)",
      );
    const { jkt, device } = await this.person(c, req.dpopProof);
    this.needCode(device);
    if (!(await idp.list(c.sub)).factors.length)
      throw this.h.refused("no_factor", "the account has no factor to reset");
    const now = this.h.now();
    // Each request tells the person at every address: a few a day, whoever makes them.
    await this.base.store.reserveSend(
      c.tid,
      `factor-reset:${c.sub}`,
      { ...this.s, maxSends: 3, sendWindowSeconds: 86_400, resendIntervalSeconds: 0 },
      now,
    );
    const r: FactorResetRecord = {
      id: toBase64Url(randomBytes(16)),
      tenantId: c.tid,
      userId: c.sub,
      jkt,
      requestedAt: now,
      expiresAt: now + FACTOR_RESET_OPEN_DAYS * DAY_MS,
    };
    if (!(await store.openReset(c.tid, r)))
      throw (await store.openResetOf(c.tid, c.sub, now))?.jkt === jkt
        ? this.h.refused("reset_open", "a request is open already")
        : this.h.refused(
            "reset_open_elsewhere",
            "another device asked already; if that was not you, cancel it and ask again",
          );
    const noticed = await this.tell(
      c.tid,
      c.sub,
      "factor_reset_requested",
      r.id,
      req.locale ? { locale: req.locale } : {},
    );
    return { ...publicReset(r), noticed, signedOut: true };
  }

  /** Whether the platform's people may stand in: nobody in the organisation could confirm. */
  async alone(r: { tenantId: string; userId: string; resetId?: string }): Promise<boolean> {
    return (await this.base.factorResetByPlatform?.(r)) === true;
  }

  /** After the platform confirmed: say so, and from when the person can finish. */
  async tellReset(tenantId: string, resetId: string): Promise<boolean> {
    const { store } = this.parts();
    const r = await this.openById(store, tenantId, resetId);
    if (r.confirmedVia !== "platform" || r.opensAt === undefined) return false;
    return this.tell(tenantId, r.userId, "factor_reset_confirmed", r.id, {
      opensAt: r.opensAt,
      byPlatform: true,
    });
  }

  async resetOf(c: CustomerFactorClaims): Promise<CustomerFactorReset | undefined> {
    const { store } = this.parts();
    const r = await store.openResetOf(c.tid, c.sub, this.h.now());
    return r && publicReset(r);
  }

  private async openById(store: CustomerFactorStore, tenantId: string, id: string) {
    const r = await store.reset(tenantId, id);
    if (!r || r.endedAt !== undefined || r.expiresAt <= this.h.now())
      throw this.h.refused("reset", "the request is no longer open");
    return r;
  }

  /**
   * A colleague: another customer of the tenant, whom the product allows to, with a fresh factor. They
   * had a factor before the request: whoever reads the codes of both could else add their first one.
   */
  private async colleague(c: CustomerFactorClaims, device: DeviceRecord, r: FactorResetRecord) {
    this.needFactor(device);
    const { factors } = await this.parts().idp.list(c.sub);
    if (!factors.some((f) => Date.parse(f.addedAt) <= r.requestedAt))
      throw this.h.refused("not_allowed", "a factor from before the request is needed");
    const may = await this.base.mayConfirmFactorReset?.({
      tenantId: c.tid,
      byUserId: c.sub,
      forUserId: r.userId,
      resetId: r.id,
    });
    if (r.userId === c.sub || may !== true)
      throw this.h.refused("not_allowed", "another person of the organisation has to confirm this");
  }

  async confirmReset(req: Req<"confirmFactorReset">) {
    const { store } = this.parts();
    const c = req.claims;
    const { device } = await this.person(c, req.dpopProof);
    const r = await this.openById(store, c.tid, req.resetId);
    await this.colleague(c, device, r);
    const at = this.h.now();
    const opensAt = at + this.s.factorResetWaitHours * 3_600_000;
    const next = await store.confirmReset(c.tid, r.id, {
      by: c.sub,
      at,
      opensAt,
      expiresAt: opensAt + FACTOR_RESET_OPEN_DAYS * DAY_MS,
    });
    if (!next) throw this.h.refused("reset", "the request is confirmed already, or no longer open");
    const noticed = await this.tell(c.tid, r.userId, "factor_reset_confirmed", r.id, {
      opensAt,
      ...(req.locale ? { locale: req.locale } : {}),
    });
    return { ...publicReset(next), noticed, signedOut: true };
  }

  async cancelReset(req: Req<"cancelFactorReset">): Promise<void> {
    const { store } = this.parts();
    const c = req.claims;
    const { device } = await this.person(c, req.dpopProof);
    const r = await this.openById(store, c.tid, req.resetId);
    if (r.userId !== c.sub) await this.colleague(c, device, r);
    await store.endReset(c.tid, r.id, "cancelled", this.h.now());
  }

  async finishReset(req: Req<"finishFactorReset">) {
    const { idp, store } = this.parts();
    const c = req.claims;
    const { jkt, device } = await this.person(c, req.dpopProof);
    const r = await this.openById(store, c.tid, req.resetId);
    if (r.userId !== c.sub) throw this.h.refused("reset", "the request is no longer open");
    // A colleague spoke for the person on that device, not for whoever reads the codes.
    if (r.jkt !== jkt)
      throw this.h.refused("reset_device", "finish this on the device on which it was asked");
    this.needCode(device);
    if (r.opensAt === undefined)
      throw this.h.refused("reset_unconfirmed", "a colleague has not confirmed this yet");
    if (r.opensAt > this.h.now())
      throw new IpbError("IPB-IDN-001", {
        detail: "the wait is not over",
        meta: { reason: "reset_wait", opensAt: iso(r.opensAt) },
      });
    // A failure leaves the request open: try again.
    const removed = await this.recover(store, c, jkt, () => idp.remove(c.sub, undefined));
    const keep = this.cleared(c, store, jkt);
    const done = await this.changed(c, "factor_reset_done", r.id, req.locale, keep);
    return { ...done, removed: removed?.n ?? 0 };
  }
}
