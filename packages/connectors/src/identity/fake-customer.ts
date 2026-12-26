// A customer IdP held in memory, for dev and test stacks (Finbyx PR-FBX-906; R1-D-454). It is a
// `CustomerIdentityBase`, so every platform rule of customer sign-in runs unchanged: the auth.otp
// guard, DPoP on sign-in and refresh, the device binding, revocations and product roles only. Only
// the IdP's part is in memory: accounts, one-time codes (random, six digits, kept for the test to
// read with `lastCode`) and tokens. Tokens are opaque random strings the fake alone knows, never a
// JWT anyone could forge, and they die with the process. Refused in prod, dr and pre-prod
// (`PROD_GUARD_ENVS`): an in-memory IdP is never a production identity provider.
import { IpbError } from "@infrabyx/contracts/errors";
import { PROD_GUARD_ENVS, type AppEnv } from "@infrabyx/contracts/env";
import type {
  AdapterDescriptor,
  CustomerFactor,
  CustomerOtpChannel,
  DpopTarget,
  PortHealth,
  VerifiedClaims,
} from "@infrabyx/contracts";
import { randomBytes, randomInt, sha256Hex, toBase64Url } from "@infrabyx/crypto";
import type { AccountErasureIdp, IdpAccountState } from "./account-erasure.js";
import { toVerifiedClaims, type TokenVerifier } from "./common.js";
import {
  CustomerIdentityBase,
  type ChallengeRecord,
  type CustomerIdentityBaseOptions,
  type IdpTokens,
} from "./customer.js";
import type { FactorIdp } from "./customer-factors.js";

export interface FakeCustomerIdentityOptions extends CustomerIdentityBaseOptions {
  /** The stack's `APP_ENV`; `prod`, `dr` and `pre-prod` are refused. */
  appEnv: AppEnv;
  /** The target a sign-in proof names; default `POST https://id.fake.invalid/token`. */
  signInProofTarget?: DpopTarget;
  /** Access-token life, 60 to 3,600 seconds; default 300. */
  tokenTtlSeconds?: number;
  /**
   * The site of passkeys, for a stack that tries second factors (R1-D-636); without it they are
   * `unsupported`. The fake takes any answer to its own challenge by a passkey it knows and checks
   * neither the signature nor the origin: Keycloak does, and the contract tests prove it there.
   */
  factorSite?: { rpId: string; name: string };
}

interface FakeFactors {
  factors: Array<CustomerFactor & { credentialId?: string; secret?: string }>;
  recovery?: string;
}
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const letters = (alphabet: string, n: number) =>
  Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join("");

interface Issued {
  raw: Record<string, unknown>;
  expiresAt: number;
}

const refused = (reason: string, detail: string): never => {
  throw new IpbError("IPB-IDN-001", { detail, meta: { reason } });
};
const token = () => toBase64Url(randomBytes(32));

export class FakeCustomerIdentity extends CustomerIdentityBase {
  readonly descriptor: AdapterDescriptor = {
    port: "IDENTITY",
    adapter: "fake-customer",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  readonly signInProofTarget: DpopTarget;
  protected readonly nativeBinding = false;
  protected override readonly secondLoginSupported = true;
  private readonly ttl: number;
  private readonly accounts = new Map<string, string>();
  private readonly made = new Map<string, IdpAccountState & { tenantId: string }>();
  private readonly codes = new Map<string, string>();
  private readonly lastCodes = new Map<string, string>();
  private readonly access = new Map<string, Issued>();
  private readonly refresh = new Map<
    string,
    { userId: string; tenantId: string; session: string }
  >();
  private n = 0;

  private readonly kept = new Map<string, FakeFactors>();
  private readonly apps = new Map<string, { userId: string; secret: string }>();
  private readonly appCodes = new Map<string, number>();
  private readonly site: { rpId: string; name: string } | undefined;

  protected readonly verifier: TokenVerifier;

  constructor(o: FakeCustomerIdentityOptions) {
    if (PROD_GUARD_ENVS.includes(o.appEnv))
      throw new RangeError(`the fake customer IdP never runs in ${o.appEnv}`);
    super(o);
    const ttl = o.tokenTtlSeconds ?? 300;
    if (!Number.isInteger(ttl) || ttl < 60 || ttl > 3600)
      throw new RangeError("tokenTtlSeconds must be an integer from 60 to 3600");
    this.ttl = ttl;
    this.site = o.factorSite;
    this.signInProofTarget = o.signInProofTarget ?? {
      htm: "POST",
      htu: "https://id.fake.invalid/token",
    };
    const revocations = o.revocations;
    const now = () => this.now;
    this.verifier = {
      verifyWithRaw: async (t: string) => {
        const i = this.access.get(t);
        if (!i) return refused("signature", "unknown token");
        if (i.expiresAt <= now()) return refused("expired", "the token has expired");
        const claims: VerifiedClaims = toVerifiedClaims(i.raw);
        if (await revocations.isRevoked(claims))
          return refused("revoked", "session or user has been revoked");
        return { claims, raw: { ...i.raw } };
      },
    } as unknown as TokenVerifier;
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date(this.now).toISOString() };
  }

  /** The last code sent to `login` in the tenant, as the customer's phone or inbox would show it. */
  lastCode(tenantId: string, login: string): string | undefined {
    return this.lastCodes.get(`${tenantId}|${login}`);
  }

  /**
   * The code the authenticator app with this secret (from `startAddFactor`) shows now. Each is
   * right once; afterwards ask again. Not a real app's code.
   */
  appCode(secret: string): string {
    return this.codeOf(secret, this.appCodes.get(secret) ?? 0);
  }
  private codeOf(secret: string, n: number): string {
    const n32 = parseInt(sha256Hex(`fake-app:${secret}:${n}`).slice(0, 8), 16);
    return String(n32 % 1_000_000).padStart(6, "0");
  }
  private takeAppCode(secret: string, code: string): boolean {
    if (this.appCode(secret) !== code) return false;
    this.appCodes.set(secret, (this.appCodes.get(secret) ?? 0) + 1);
    return true;
  }

  protected override factorIdp(): FactorIdp | undefined {
    const { site } = this;
    if (!site) return undefined;
    const of = (userId: string): FakeFactors => {
      const k = this.kept.get(userId) ?? { factors: [] };
      this.kept.set(userId, k);
      return k;
    };
    const answers = (clientData: string, type: string, challenge: string) => {
      try {
        const c = JSON.parse(Buffer.from(clientData, "base64url").toString("utf8")) as {
          type?: string;
          challenge?: string;
        };
        return c.type === type && c.challenge === challenge;
      } catch {
        return false;
      }
    };
    const known: FactorIdp["passkeyCheck"] = async (userId, challenge, a) =>
      answers(a.response.clientDataJSON, "webauthn.get", challenge) &&
      of(userId).factors.some((f) => f.credentialId === a.id);
    const added = (userId: string, f: FakeFactors["factors"][number]) => {
      const k = of(userId);
      const first = k.factors.length === 0;
      k.factors.push(f);
      if (first) k.recovery = letters("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 12);
      return { id: f.id, ...(first ? { recoveryCode: k.recovery! } : {}) };
    };
    const made = (kind: CustomerFactor["kind"], label: string | undefined) => ({
      id: `ff-${toBase64Url(randomBytes(9))}`,
      kind,
      ...(label ? { label } : {}),
      addedAt: new Date(this.now).toISOString(),
    });
    return {
      site,
      account: async (tenantId, userId) => {
        const login = await this.idpAccountLogin(tenantId, userId);
        return login === undefined ? undefined : { login };
      },
      list: async (userId) => ({
        factors: of(userId).factors.map(({ secret: _s, ...f }) => f),
        recoveryCode: of(userId).recovery !== undefined,
      }),
      passkeyCheck: known,
      passkeySignIn: async (userId, challenge, a, proof) => {
        if (!(await known(userId, challenge, a, proof))) return null;
        const tenant = [...this.accounts].find(([, u]) => u === userId)?.[0].split("|")[0];
        return tenant === undefined
          ? null
          : this.issue(userId, tenant, `fs-${toBase64Url(randomBytes(9))}`);
      },
      passkeyAdd: async (userId, challenge, a, label) =>
        answers(a.response.clientDataJSON, "webauthn.create", challenge) &&
        !of(userId).factors.some((f) => f.credentialId === a.id)
          ? added(userId, { ...made("passkey", label), credentialId: a.id })
          : null,
      appStart: async (userId) => {
        const ref = toBase64Url(randomBytes(16));
        const secret = letters(BASE32, 32);
        this.apps.set(ref, { userId, secret });
        return { ref, secret };
      },
      appAdd: async (userId, ref, code, label) => {
        const a = this.apps.get(ref);
        if (a?.userId !== userId || !this.takeAppCode(a.secret, code)) return null;
        this.apps.delete(ref);
        return added(userId, { ...made("app", label), secret: a.secret });
      },
      appCheck: async (userId, code) =>
        of(userId).factors.some((f) => f.secret !== undefined && this.takeAppCode(f.secret, code)),
      recoveryNew: async (userId) =>
        (of(userId).recovery = letters("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 12)),
      recoveryUse: async (userId, code) => {
        const k = of(userId);
        if (k.recovery === undefined || k.recovery !== code) return null;
        this.kept.delete(userId);
        return k.factors.length;
      },
      remove: async (userId, id) => {
        const k = of(userId);
        const n = k.factors.length;
        k.factors = id === undefined ? [] : k.factors.filter((f) => f.id !== id);
        if (!k.factors.length) delete k.recovery;
        return n - k.factors.length;
      },
    };
  }

  protected async resolveUser(tenantId: string, _c: CustomerOtpChannel, login: string) {
    const k = `${tenantId}|${login}`;
    let id = this.accounts.get(k);
    if (!id) {
      id = `fake-${toBase64Url(randomBytes(12))}`;
      this.accounts.set(k, id);
      this.made.set(id, { tenantId, enabled: true, createdAt: new Date(this.now) });
      await this.accountOpened(tenantId, id);
    }
    return id;
  }
  protected override async idpFindUser(tenantId: string, _c: CustomerOtpChannel, login: string) {
    return this.accounts.get(`${tenantId}|${login}`);
  }
  protected override async idpAccountLogin(tenantId: string, userId: string) {
    const k = [...this.accounts].find(
      ([k, u]) => u === userId && k.startsWith(`${tenantId}|`),
    )?.[0];
    return k?.slice(tenantId.length + 1);
  }
  protected override async idpChangeLogin(a: {
    tenantId: string;
    userId: string;
    from: string;
    to: string;
  }) {
    this.accounts.delete(`${a.tenantId}|${a.from}`);
    this.accounts.set(`${a.tenantId}|${a.to}`, a.userId);
  }
  protected override async idpUntouched() {
    return true;
  }
  protected override async idpRetireLogin(a: { tenantId: string; login: string }) {
    this.accounts.delete(`${a.tenantId}|${a.login}`);
  }
  protected override erasureIdp(): AccountErasureIdp {
    const of = (tenantId: string, userId: string) => {
      const u = this.made.get(userId);
      if (u && u.tenantId !== tenantId) throw new TypeError("an account of another tenant");
      return u;
    };
    return {
      account: async (tenantId, userId) => {
        const u = of(tenantId, userId);
        return u && { enabled: u.enabled, createdAt: u.createdAt };
      },
      disable: async (tenantId, userId) => {
        const u = of(tenantId, userId);
        if (u) u.enabled = false;
        for (const [k, r] of this.refresh) if (r.userId === userId) this.refresh.delete(k);
        for (const [k, i] of this.access) if (i.raw.sub === userId) this.access.delete(k);
      },
      remove: async (tenantId, userId) => {
        if (!of(tenantId, userId)) return;
        this.made.delete(userId);
        this.kept.delete(userId);
        for (const [k, u] of this.accounts) if (u === userId) this.accounts.delete(k);
      },
      endSession: (userId, session) => this.idpEndSession(userId, session),
      untouched: () => this.idpUntouched(),
    };
  }
  protected async idpSend(a: { tenantId: string; userId: string; login: string }) {
    const ref = String(++this.n);
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    this.codes.set(ref, code);
    this.lastCodes.set(`${a.tenantId}|${a.login}`, code);
    return { ref: { k: ref }, code };
  }
  private issue(userId: string, tenantId: string, session: string): IdpTokens {
    const iat = Math.floor(this.now / 1000);
    const at = token();
    this.access.set(at, {
      raw: {
        sub: userId,
        tid: tenantId,
        ptyp: "user",
        roles: [...(this.base.customerRoles ?? [])],
        sid: session,
        iat,
        exp: iat + this.ttl,
      },
      expiresAt: this.now + this.ttl * 1000,
    });
    const rt = token();
    this.refresh.set(rt, { userId, tenantId, session });
    return { accessToken: at, refreshToken: rt, expiresIn: this.ttl, session };
  }
  protected async idpVerify(c: ChallengeRecord, code: string) {
    const ref = c.idpRef.k;
    const want = ref === undefined ? undefined : this.codes.get(ref);
    if (want === undefined || want !== code) return null;
    this.codes.delete(ref!);
    return this.issue(c.userId, c.tenantId, `fs-${toBase64Url(randomBytes(9))}`);
  }
  protected async idpRefresh(rt: string) {
    const r = this.refresh.get(rt);
    if (!r) return null;
    // Refresh tokens rotate: the old one is spent.
    this.refresh.delete(rt);
    return this.issue(r.userId, r.tenantId, r.session);
  }
  protected async idpEndSession(userId: string, session: string) {
    for (const [k, r] of this.refresh)
      if (r.userId === userId && r.session === session) this.refresh.delete(k);
    for (const [k, i] of this.access)
      if (i.raw.sub === userId && i.raw.sid === session) this.access.delete(k);
  }
}
