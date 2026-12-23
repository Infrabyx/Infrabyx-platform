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
  CustomerOtpChannel,
  DpopTarget,
  PortHealth,
  VerifiedClaims,
} from "@infrabyx/contracts";
import { randomBytes, randomInt, toBase64Url } from "@infrabyx/crypto";
import { toVerifiedClaims, type TokenVerifier } from "./common.js";
import {
  CustomerIdentityBase,
  type ChallengeRecord,
  type CustomerIdentityBaseOptions,
  type IdpTokens,
} from "./customer.js";

export interface FakeCustomerIdentityOptions extends CustomerIdentityBaseOptions {
  /** The stack's `APP_ENV`; `prod`, `dr` and `pre-prod` are refused. */
  appEnv: AppEnv;
  /** The target a sign-in proof names; default `POST https://id.fake.invalid/token`. */
  signInProofTarget?: DpopTarget;
  /** Access-token life, 60 to 3,600 seconds; default 300. */
  tokenTtlSeconds?: number;
}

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
  private readonly codes = new Map<string, string>();
  private readonly lastCodes = new Map<string, string>();
  private readonly access = new Map<string, Issued>();
  private readonly refresh = new Map<
    string,
    { userId: string; tenantId: string; session: string }
  >();
  private n = 0;

  protected readonly verifier: TokenVerifier;

  constructor(o: FakeCustomerIdentityOptions) {
    if (PROD_GUARD_ENVS.includes(o.appEnv))
      throw new RangeError(`the fake customer IdP never runs in ${o.appEnv}`);
    super(o);
    const ttl = o.tokenTtlSeconds ?? 300;
    if (!Number.isInteger(ttl) || ttl < 60 || ttl > 3600)
      throw new RangeError("tokenTtlSeconds must be an integer from 60 to 3600");
    this.ttl = ttl;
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

  protected async resolveUser(tenantId: string, _c: CustomerOtpChannel, login: string) {
    const k = `${tenantId}|${login}`;
    let id = this.accounts.get(k);
    if (!id) {
      id = `fake-${toBase64Url(randomBytes(12))}`;
      this.accounts.set(k, id);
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
