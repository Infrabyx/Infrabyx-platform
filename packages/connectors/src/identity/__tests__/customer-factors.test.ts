// The rules around a customer's second factors (LawDocs PR-LD-12 and PR-LD-28; R1-D-636), on the
// in-memory IdP and with a clock the test moves. What Keycloak itself refuses is proved live
// (keycloak-factors.live.ts).
import { describe, expect, it } from "vitest";
import type {
  CustomerFactorNotice,
  CustomerOtpMessage,
  VerifiedCustomerClaims,
} from "@infrabyx/contracts";
import { MemoryReplayStore } from "@infrabyx/crypto";
import { MemoryRevocationStore } from "../common.js";
import {
  assertCustomerStepUp,
  customerStepUpChallenge,
  MemoryCustomerAuthStore,
} from "../customer.js";
import type { DeviceRecord } from "../customer.js";
import { type FactorIdp, readCustomerFactors } from "../customer-factors.js";
import { FakeCustomerIdentity, type FakeCustomerIdentityOptions } from "../fake-customer.js";
import { testDevice, type TestDevice } from "./dpop-device.js";
import { hashMode } from "./hash-mode.js";
import { PasskeyDevice, type Wrong } from "./passkey-device.js";

const T = "tnt_a";
const A = { channel: "sms" as const, login: "+919800000001" };
const B = { channel: "email" as const, login: "bina@example.test" };
const URL_ = "https://api.example.test/v1/me";
const MIN = 60_000;
const HOUR = 60 * MIN;

function setup(o: Partial<FakeCustomerIdentityOptions> = {}, noNotice = false) {
  let now = Date.now();
  const sent: CustomerOtpMessage[] = [];
  const notices: CustomerFactorNotice[] = [];
  const store = new MemoryCustomerAuthStore();
  const sender = {
    send: async (m: CustomerOtpMessage) => void sent.push(m),
    ...(noNotice ? {} : { factorNotice: async (m: CustomerFactorNotice) => void notices.push(m) }),
  };
  const make = (more: Partial<FakeCustomerIdentityOptions> = {}) =>
    new FakeCustomerIdentity({
      appEnv: "dev",
      store,
      replay: new MemoryReplayStore(),
      revocations: new MemoryRevocationStore(),
      sender,
      factors: true,
      tokenTtlSeconds: 3_600,
      emailCapture: true,
      factorSite: { rpId: "example.test", name: "Example" },
      mayConfirmFactorReset: async () => true,
      now: () => now,
      ...hashMode,
      ...o,
      ...more,
    });
  const idp = make();
  const t = idp.signInProofTarget;
  const proof = (d: TestDevice) => d.proof(t.htm, t.htu, { iat: Math.floor(now / 1000) });
  const wait = (ms: number) => void (now += ms);

  class Person {
    readonly d = testDevice();
    readonly key = new PasskeyDevice("https://example.test");
    token = "";
    constructor(readonly login: { channel: "sms" | "email"; login: string }) {}
    async signIn() {
      wait(61_000);
      const c = await idp.startChallenge({ tenantId: T, ...this.login, dpopProof: proof(this.d) });
      const s = await idp.verifyChallenge({
        tenantId: T,
        challengeId: c.challengeId,
        code: sent.findLast((m) => m.to === this.login.login)!.code,
        dpopProof: proof(this.d),
      });
      this.token = s.accessToken;
      return this;
    }
    claims(p = idp): Promise<VerifiedCustomerClaims> {
      return p.verifyRequest({
        authorization: `DPoP ${this.token}`,
        dpopProof: this.d.proof("GET", URL_, {
          accessToken: this.token,
          iat: Math.floor(now / 1000),
        }),
        method: "GET",
        url: URL_,
        fresh: true,
      });
    }
    async me() {
      return { claims: await this.claims(), dpopProof: proof(this.d) };
    }
    async startPasskey(p = idp) {
      const c = await p.startAddFactor({ ...(await this.me()), kind: "passkey", name: "Asha" });
      if (c.kind !== "passkey") throw new Error("another kind");
      return c;
    }
    async addPasskey(k = this.key) {
      const c = await this.startPasskey();
      return idp.addFactor({
        ...(await this.me()),
        challengeId: c.challengeId,
        answer: k.create(c.publicKey),
        label: "Laptop",
      });
    }
    async addApp() {
      const c = await idp.startAddFactor({ ...(await this.me()), kind: "app", name: "Asha" });
      if (c.kind !== "app") throw new Error("another kind");
      const done = await idp.addFactor({
        ...(await this.me()),
        challengeId: c.challengeId,
        answer: { code: idp.appCode(c.secret) },
      });
      return { secret: c.secret, done };
    }
    async show(w: Wrong = {}, k = this.key) {
      const c = await idp.startFactorCheck({ ...(await this.me()), kind: "passkey" });
      if (c.kind !== "passkey") throw new Error("another kind");
      return idp.confirmFactorCheck({
        ...(await this.me()),
        challengeId: c.challengeId,
        answer: k.get(c.publicKey, w),
      });
    }
  }
  const passkeyIn = async (k: PasskeyDevice, d = testDevice(), w: Wrong = {}, tenantId = T) => {
    const c = await idp.startPasskeySignIn({ tenantId, dpopProof: proof(d) });
    const s = await idp.signInWithPasskey({
      tenantId,
      challengeId: c.challengeId,
      answer: k.get(c.publicKey, w),
      dpopProof: proof(d),
    });
    return { d, s, c };
  };
  return {
    idp,
    make,
    store,
    sent,
    notices,
    proof,
    wait,
    passkeyIn,
    person: (l: { channel: "sms" | "email"; login: string }) => new Person(l).signIn(),
  };
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { reason?: string; required_acr?: string } }) =>
      e.meta?.required_acr ?? e.meta?.reason ?? e.code ?? String(e),
  );

describe("@IPB-02-02 adding a factor (R1-D-636)", () => {
  it("the first on a fresh code, a further one only on a fresh factor; everybody is told", async () => {
    const f = setup();
    const a = await f.person(A);
    const other = await f.person(A);
    f.wait(6 * MIN);
    expect(await reason(a.startPasskey())).toBe("otp");
    await a.signIn();
    const first = await a.addPasskey();
    expect(first).toMatchObject({
      factor: { kind: "passkey", label: "Laptop" },
      noticed: true,
      signedOut: true,
    });
    expect(first.recoveryCode).toMatch(/^[A-Z0-9]{12}$/);
    expect(f.notices.map((n) => [n.to, n.event])).toEqual([[A.login, "factor_added"]]);
    // The other device is out.
    expect(await reason(other.claims())).not.toBeNull();
    // A fresh code is not enough any more.
    await a.signIn();
    expect(await reason(a.startPasskey())).toBe("app");
    await a.show();
    const second = await a.addPasskey(new PasskeyDevice("https://example.test"));
    expect(second.recoveryCode).toBeUndefined();
    expect(second.factor.label).toBe("Laptop (2)");
    expect(await f.idp.listFactors(await a.claims())).toMatchObject({
      factors: [{ label: "Laptop" }, { label: "Laptop (2)" }],
      recoveryCode: true,
    });
    expect(JSON.stringify(await f.idp.listFactors(await a.claims()))).not.toContain("credentialId");
  });

  it("a first factor started twice at once is added once: the second needs the first", async () => {
    const f = setup();
    const a = await f.person(A);
    const one = await a.startPasskey();
    const two = await a.startPasskey();
    // Somebody else at a second device of the account, with a code only.
    const thief = await f.person(A);
    const three = await thief.startPasskey();
    const add = async (p: typeof a, c: typeof one, k: PasskeyDevice) =>
      f.idp.addFactor({
        ...(await p.me()),
        challengeId: c.challengeId,
        answer: k.create(c.publicKey),
      });
    await add(a, one, a.key);
    expect(await reason(add(thief, three, thief.key))).not.toBeNull();
    // The same device showed it by adding it.
    expect((await add(a, two, new PasskeyDevice("https://example.test"))).recoveryCode).toBe(
      undefined,
    );
  });

  it("off: no adding and no passkey sign-in, but showing, removing and the ways back work", async () => {
    const f = setup();
    const a = await f.person(A);
    const { recoveryCode } = await a.addPasskey();
    const off = f.make({ factors: false });
    const none = f.make({ factors: undefined as never });
    for (const p of [off, none]) {
      expect(await reason(a.startPasskey(p as never))).not.toBeNull();
      expect(
        await reason(p.startPasskeySignIn({ tenantId: T, dpopProof: f.proof(testDevice()) })),
      ).toBe("disabled");
    }
    expect(recoveryCode).toBeDefined();
    expect(await readCustomerFactors(async () => "true")).toBe(false);
    expect(await readCustomerFactors(async () => true)).toBe(true);
    await a.show();
  });

  it("is unsupported without a site, a store or a notice", async () => {
    for (const f of [setup({ factorSite: undefined as never }), setup({}, true)]) {
      const a = await f.person(A);
      expect(await reason(a.startPasskey())).toBe("unsupported");
    }
    const f = setup();
    const a = await f.person(A);
    Object.defineProperty(f.store, "factors", { value: undefined });
    expect(await reason(a.startPasskey())).toBe("unsupported");
  });

  it("says so when an address could not be told", async () => {
    const f = setup({ secondLogin: true });
    const a = await f.person(A);
    const sub = (await a.claims()).sub;
    await f.store.saveVerifiedEmail(T, sub, "asha@example.test", Date.now());
    expect((await a.addPasskey()).noticed).toBe(true);
    expect(f.notices.map((n) => n.to)).toEqual([A.login, "asha@example.test"]);
    // A second login the product did not name: the platform has only its hash.
    Object.defineProperty(f.store, "secondLogins", {
      value: { ofAccount: async () => ({ confirmedAt: 1 }) },
    });
    const { factors } = await f.idp.listFactors(await a.claims());
    expect(await f.idp.removeFactor({ ...(await a.me()), factorId: factors[0]!.id })).toMatchObject(
      { noticed: false },
    );
  });
});

describe("@IPB-02-02 what a factor gives", () => {
  it("MFA is a code and a factor, and ends with the factor's time", async () => {
    const f = setup();
    const a = await f.person(A);
    expect(await a.claims()).toMatchObject({ acr: "otp" });
    expect((await a.claims()).mfa).toBe(false);
    await a.addPasskey();
    expect(await a.claims()).toMatchObject({ acr: "passkey", mfa: true, amr: ["passkey"] });
    f.wait(4 * MIN);
    const soon = await a.claims();
    expect(() =>
      assertCustomerStepUp(soon, { acr: "passkey", maxAgeSeconds: 300 }, Date.now() + 1e9),
    ).toThrow();

    const { d, s } = await f.passkeyIn(a.key);
    const p = await f.idp.verifyRequest({
      authorization: `DPoP ${s.accessToken}`,
      dpopProof: d.proof("GET", URL_, {
        accessToken: s.accessToken,
        iat: (await a.claims()).auth_time! + 240,
      }),
      method: "GET",
      url: URL_,
      fresh: true,
    });
    expect(p.acr).toBe("passkey");
    expect(p.factor?.acr).toBe("passkey");
    // The device and the person: two factors in one step (owner answer #361).
    expect(p.mfa).toBe(true);
    expect(p.amr).toEqual(["passkey"]);
  });

  it("a passkey sign-in lapses as MFA too, and not one second is counted without its passkey", async () => {
    const f = setup({ settings: { factorMfaHours: 1 } });
    const a = await f.person(A);
    await a.addPasskey();
    const { d, s } = await f.passkeyIn(a.key);
    const rows = (f.store as unknown as { devices: Map<string, DeviceRecord> }).devices;
    const row = [...rows.values()].find((r) => r.signedInWith === "passkey")!;
    const iat = Math.floor(row.factorAt! / 1000) + 5;
    const mfa = async () =>
      (
        await f.idp.verifyRequest({
          authorization: `DPoP ${s.accessToken}`,
          dpopProof: d.proof("GET", URL_, { accessToken: s.accessToken, iat }),
          method: "GET",
          url: URL_,
          fresh: true,
        })
      ).mfa;
    expect(await mfa()).toBe(true);
    const at = row.factorAt!;
    row.factorAt = at - HOUR - 1000;
    expect(await mfa()).toBe(false);
    // An app code after a passkey sign-in: two things as well.
    Object.assign(row, { factorAt: at, factorAcr: "app" });
    expect(await mfa()).toBe(true);
    // The factor was removed: nothing on the session is proved.
    delete row.factorAt;
    delete row.factorAcr;
    expect(await mfa()).toBe(false);
  });

  it("MFA lapses after the hours of the setting", async () => {
    const f = setup({ settings: { factorMfaHours: 1 } });
    const a = await f.person(A);
    await a.addPasskey();
    // The access token lives five minutes: ask with a device record of an hour ago.
    const rows = (f.store as unknown as { devices: Map<string, { factorAt?: number }> }).devices;
    const row = [...rows.values()].findLast((r) => r.factorAt !== undefined)!;
    row.factorAt = row.factorAt! - HOUR + 5_000;
    expect((await a.claims()).mfa).toBe(true);
    row.factorAt = row.factorAt! - 5_000;
    const late = await a.claims();
    expect(late.mfa).toBe(false);
    expect(late.factor).toMatchObject({ acr: "passkey" });
  });

  it("a step-up takes a fresh factor even after a later code, and asks for the right thing", () => {
    const now = 1_000_000_000;
    const at = now / 1000;
    const claims = {
      acr: "otp",
      auth_time: at,
      factor: { acr: "passkey" as const, auth_time: at - 100 },
    };
    expect(() =>
      assertCustomerStepUp(claims, { acr: "passkey", maxAgeSeconds: 300 }, now),
    ).not.toThrow();
    expect(() =>
      assertCustomerStepUp(claims, { acr: "passkey", maxAgeSeconds: 60 }, now),
    ).toThrow();
    expect(() =>
      assertCustomerStepUp(
        { ...claims, factor: { acr: "app", auth_time: at } },
        { acr: "passkey", maxAgeSeconds: 300 },
        now,
      ),
    ).toThrow();
    try {
      assertCustomerStepUp({ acr: "otp", auth_time: at }, { acr: "app", maxAgeSeconds: 300 }, now);
      expect.unreachable();
    } catch (e) {
      expect(JSON.stringify(customerStepUpChallenge(e))).toMatch(/second factor/);
    }
  });
});

describe("@IPB-02-02 signing in with a passkey", () => {
  it("one refusal for every wrong answer, one try for each challenge, bound to the device key", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    const { sub } = await a.claims();
    const said = new Set<string>();
    const no = (p: Promise<unknown>) =>
      p.then(
        () => said.add("accepted"),
        (e: Error & { meta?: object }) => said.add(`${e.message} ${JSON.stringify(e.meta)}`),
      );
    const unknown = new PasskeyDevice("https://example.test");
    await no(f.passkeyIn(unknown, testDevice(), { userHandle: "bm9ib2R5" }));
    await no(f.passkeyIn(a.key, testDevice(), { challenge: "x".repeat(43) }));
    await no(f.passkeyIn(a.key, testDevice(), { userHandle: "bm9ib2R5" }));
    await no(f.passkeyIn(a.key, testDevice(), {}, "tnt_other"));
    expect([...said]).toEqual([expect.stringContaining('"reason":"passkey"')]);

    const d = testDevice();
    const c = await f.idp.startPasskeySignIn({ tenantId: T, dpopProof: f.proof(d) });
    expect(c.publicKey).toMatchObject({ allowCredentials: [], userVerification: "required" });
    const go = (answer: unknown, by = d) =>
      f.idp.signInWithPasskey({
        tenantId: T,
        challengeId: c.challengeId,
        answer: answer as never,
        dpopProof: f.proof(by),
      });
    const right = a.key.get(c.publicKey);
    expect(await reason(go(right, testDevice()))).toBe("dpop_jkt");
    expect(await reason(go(a.key.get(c.publicKey, { challenge: "y".repeat(43) })))).toBe("passkey");
    expect(await reason(go(right))).toBe("challenge");
    const done = await f.passkeyIn(a.key);
    const rows = await f.store.listDevices(T, sub);
    expect(rows.map((r) => r.id)).toContain(done.s.device.id);
  });

  it("two answers at once give one session", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    const d = testDevice();
    const c = await f.idp.startPasskeySignIn({ tenantId: T, dpopProof: f.proof(d) });
    const go = () =>
      f.idp.signInWithPasskey({
        tenantId: T,
        challengeId: c.challengeId,
        answer: a.key.get(c.publicKey),
        dpopProof: f.proof(d),
      });
    const r = await Promise.allSettled([go(), go(), go()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("a passkey removed during the sign-in gives no session", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    const claims = await a.claims();
    const { factors } = await f.idp.listFactors(claims);
    const create = f.store.createDevice.bind(f.store);
    f.store.createDevice = async (x) => {
      f.store.createDevice = create;
      await f.idp.removeFactor({ ...(await a.me()), factorId: factors[0]!.id });
      return create(x);
    };
    expect(await reason(f.passkeyIn(a.key).then(() => undefined))).toBe("challenge");
    const active = (await f.store.listDevices(T, claims.sub)).filter((x) => !x.revokedAt);
    expect(active.map((x) => x.id)).toEqual([claims.deviceId]);
  });

  it("a wrong passkey never locks the codes, and wrong factors never clear by a code", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    // A right code to the login between them clears nothing.
    for (let i = 0; i < 5; i++) {
      await a.signIn();
      f.wait(5 * MIN);
      expect(await reason(a.show({ challenge: "z".repeat(43) }))).toBe("factor");
    }
    await a.signIn();
    f.wait(50 * MIN);
    expect(await reason(a.show())).toBe("locked");
    f.wait(2 * HOUR);
    await a.signIn();
    await a.show();
  });
});

describe("@IPB-02-02 moving a login with a factor on the account", () => {
  it("needs the factor, so that codes alone cannot lead the account or its notices away", async () => {
    const f = setup({ secondLogin: true });
    const a = await f.person(A);
    await a.addPasskey();
    await a.signIn();
    const { sub } = await a.claims();
    const move = async () =>
      f.idp.startLoginChange({
        tenantId: T,
        userId: sub,
        channel: "sms",
        currentLogin: A.login,
        newLogin: "+919800000009",
        dpopProof: f.proof(a.d),
      });
    const mail = async () =>
      f.idp.startEmailVerification({
        tenantId: T,
        userId: sub,
        email: "new@example.test",
        dpopProof: f.proof(a.d),
      });
    expect(await reason(move())).toBe("app");
    expect(await reason(mail())).toBe("app");
    await a.show();
    f.wait(61_000);
    await move();
  });
});

describe("@IPB-02-02 somebody who reads the codes, against the person (second reader, R1-D-636)", () => {
  type Setup = ReturnType<typeof setup>;
  type Who = Awaited<ReturnType<Setup["person"]>>;
  const login = (f: Setup, who: Who, sub: string) => {
    const at = { tenantId: T, userId: sub, channel: "sms" as const };
    const to = { currentLogin: A.login, newLogin: "+919800000009" };
    return {
      start: () => f.idp.startLoginChange({ ...at, ...to, dpopProof: f.proof(who.d) }),
      confirm: (challengeId: string) =>
        f.idp.confirmLoginChange({
          ...at,
          ...to,
          challengeId,
          oldCode: f.sent.findLast((m) => m.to === A.login)!.code,
          newCode: f.sent.findLast((m) => m.to === to.newLogin)!.code,
          dpopProof: f.proof(who.d),
        }),
    };
  };

  it("after a recovery only the device that did it adds the first factor or moves the login", async () => {
    const f = setup();
    const a = await f.person(A);
    const { recoveryCode } = await a.addPasskey();
    await a.signIn();
    await f.idp.useRecoveryCode({ ...(await a.me()), code: recoveryCode! });
    const thief = await f.person(A);
    const { sub } = await thief.claims();
    expect(await reason(thief.addPasskey())).toBe("recovering");
    expect(await reason(login(f, thief, sub).start())).toBe("recovering");
    // Signing everybody out does not free it: the key of the browser counts, not its session.
    await f.idp.signOutEverywhere(T, sub);
    await thief.signIn();
    expect(await reason(thief.addPasskey())).toBe("recovering");
    // Nor does a wrong recovery code of their own.
    expect(
      await reason(f.idp.useRecoveryCode({ ...(await thief.me()), code: "AAAAAAAAAAAA" })),
    ).toBe("no_factor");
    await a.signIn();
    expect((await a.addPasskey()).recoveryCode).toBeDefined();
    expect(await f.store.factors.holds(T, sub, Date.now())).toEqual([]);
  });

  it("wrong recovery codes, or none taken, leave no hold behind", async () => {
    const f = setup();
    const a = await f.person(A);
    const { recoveryCode, factor } = await a.addPasskey();
    const thief = await f.person(A);
    const { sub } = await thief.claims();
    const guess = async () =>
      f.idp.useRecoveryCode({ ...(await thief.me()), code: "AAAAAAAAAAAA" });
    for (let i = 0; i < 5; i++) {
      await thief.signIn();
      f.wait(4 * MIN);
      expect(await reason(guess())).toBe("recovery_code");
    }
    await thief.signIn();
    expect(await reason(guess())).toBe("locked");
    expect(await f.store.factors.holds(T, sub, 0)).toEqual([]);
    // The person renews their only passkey, or recovers: nothing of the stranger's is in the way.
    f.wait(2 * HOUR);
    await a.signIn();
    await a.show();
    await f.idp.removeFactor({ ...(await a.me()), factorId: factor.id });
    await a.signIn();
    const again = await a.addPasskey(new PasskeyDevice("https://example.test"));
    expect(again.recoveryCode).not.toBe(recoveryCode);
    await a.signIn();
    await f.idp.useRecoveryCode({ ...(await a.me()), code: again.recoveryCode! });
    await a.addPasskey(new PasskeyDevice("https://example.test"));
  });

  it("a provider that does not answer: what is left there decides, and two holds never stay", async () => {
    const f = setup();
    const a = await f.person(A);
    const { recoveryCode } = await a.addPasskey();
    const { sub } = await a.claims();
    const idp = f.idp as unknown as { factorIdp(): FactorIdp };
    const real = idp.factorIdp.bind(f.idp);
    const silent = (after: boolean) => () => ({
      ...real(),
      recoveryUse: async (...x: Parameters<FactorIdp["recoveryUse"]>) => {
        if (after) await real().recoveryUse(...x);
        throw new Error("no answer");
      },
    });
    const use = async () => f.idp.useRecoveryCode({ ...(await a.me()), code: recoveryCode! });
    await a.signIn();
    idp.factorIdp = silent(false);
    expect(await reason(use())).toContain("no answer");
    // The change may still come, so this device keeps the account for an hour.
    expect(await f.store.factors.holds(T, sub, Date.now() + HOUR / 2)).toHaveLength(1);
    f.wait(2 * HOUR);
    expect(await f.store.factors.holds(T, sub, Date.now() + 2 * HOUR)).toEqual([]);
    await a.signIn();
    idp.factorIdp = silent(true);
    expect(await use()).toEqual({ removed: 1, noticed: true, signedOut: true });
    idp.factorIdp = real;
    const holds = await f.store.factors.holds(T, sub, Date.now());
    expect(new Set(holds.map((x) => x.jkt)).size).toBe(1);
    expect(await reason((await f.person(A)).addPasskey())).toBe("recovering");
    await a.signIn();
    await a.addPasskey(new PasskeyDevice("https://example.test"));
  });

  it("a wrong code without an answer never calls the person's own removal its own", async () => {
    const f = setup();
    const a = await f.person(A);
    const { factor } = await a.addPasskey();
    const thief = await f.person(A);
    await a.signIn();
    await a.show();
    await thief.signIn();
    const idp = f.idp as unknown as { factorIdp(): FactorIdp };
    const real = idp.factorIdp.bind(f.idp);
    idp.factorIdp = () => ({
      ...real(),
      recoveryUse: async () => {
        await f.idp.removeFactor({ ...(await a.me()), factorId: factor.id });
        throw new Error("no answer");
      },
    });
    expect(
      await reason(f.idp.useRecoveryCode({ ...(await thief.me()), code: "AAAAAAAAAAAA" })),
    ).toContain("no answer");
    idp.factorIdp = real;
    const { sub } = await a.claims();
    const holds = await f.store.factors.holds(T, sub, Date.now());
    expect(new Set(holds.map((x) => x.jkt)).size).toBe(1);
    await thief.signIn();
    expect(await reason(thief.addPasskey())).toBe("recovering");
    await a.signIn();
    await a.addPasskey(new PasskeyDevice("https://example.test"));
  });

  it("finishing twice at once keeps the account for the person", async () => {
    const f = setup();
    const b = await f.person(B);
    await b.addPasskey();
    const a = await f.person(A);
    await a.addPasskey();
    const thief = await f.person(A);
    const theirs = await f.idp.requestFactorReset(await thief.me());
    // The person sees that somebody else asked, cancels it and asks on their own device.
    await a.signIn();
    expect(await reason(f.idp.requestFactorReset(await a.me()))).toBe("reset_open_elsewhere");
    await f.idp.cancelFactorReset({ ...(await a.me()), resetId: theirs.id });
    const r = await f.idp.requestFactorReset(await a.me());
    await b.signIn();
    await b.show();
    await f.idp.confirmFactorReset({ ...(await b.me()), resetId: r.id });
    f.wait(25 * HOUR);
    await a.signIn();
    const twice = [await a.me(), await a.me()];
    await Promise.allSettled(twice.map((me) => f.idp.finishFactorReset({ ...me, resetId: r.id })));
    await thief.signIn();
    expect(await reason(thief.addPasskey())).toBe("recovering");
    await a.signIn();
    await a.addPasskey();
  });

  it("a first factor without an answer keeps the others out until its time is over", async () => {
    const f = setup();
    const a = await f.person(A);
    const b = await f.person(A);
    const idp = f.idp as unknown as { factorIdp(): FactorIdp };
    const real = idp.factorIdp.bind(f.idp);
    idp.factorIdp = () => ({
      ...real(),
      passkeyAdd: async () => {
        throw new Error("no answer");
      },
    });
    expect(await reason(a.addPasskey())).toContain("no answer");
    idp.factorIdp = real;
    expect(await reason(b.addPasskey())).toBe("busy");
    f.wait(2 * MIN + 1);
    await b.signIn();
    await b.addPasskey();
  });

  it("the same after a reset by a colleague; the hold is over after a week", async () => {
    const f = setup();
    const b = await f.person(B);
    await b.addPasskey();
    const a = await f.person(A);
    await a.addPasskey();
    await a.signIn();
    const r = await f.idp.requestFactorReset(await a.me());
    await b.signIn();
    await b.show();
    await f.idp.confirmFactorReset({ ...(await b.me()), resetId: r.id });
    f.wait(25 * HOUR);
    await a.signIn();
    const other = await f.person(A);
    // Whoever reads the codes does not finish what the person asked for on their own device.
    expect(await reason(f.idp.finishFactorReset({ ...(await other.me()), resetId: r.id }))).toBe(
      "reset_device",
    );
    await f.idp.finishFactorReset({ ...(await a.me()), resetId: r.id });
    await other.signIn();
    expect(await reason(other.addPasskey())).toBe("recovering");
    f.wait(8 * 24 * HOUR);
    await other.signIn();
    await other.addPasskey();
  });

  it("of two first factors at once at most one is added", async () => {
    const f = setup();
    const a = await f.person(A);
    const thief = await f.person(A);
    const both = [
      { p: a, c: await a.startPasskey() },
      { p: thief, c: await thief.startPasskey() },
    ];
    const ready = await Promise.all(
      both.map(async ({ p, c }) => ({
        ...(await p.me()),
        challengeId: c.challengeId,
        answer: p.key.create(c.publicKey),
      })),
    );
    const done = await Promise.all(
      ready.map((x) =>
        f.idp.addFactor(x).then(
          () => "added",
          (e: { meta?: { reason?: string } }) => e.meta?.reason,
        ),
      ),
    );
    expect(done.filter((x) => x === "added").length).toBeLessThanOrEqual(1);
    expect(done).toContain("busy");
    const { factors } = await f.idp.listFactors(await a.signIn().then((x) => x.claims()));
    expect(factors).toHaveLength(done.filter((x) => x === "added").length);
  });

  it("a login change and an email check begun before the factor do not end after it", async () => {
    const f = setup();
    const thief = await f.person(A);
    const { sub } = await thief.claims();
    f.wait(61_000);
    const move = login(f, thief, sub);
    const c = await move.start();
    f.wait(61_000);
    const mail = { tenantId: T, userId: sub, email: "thief@example.test" };
    const m = await f.idp.startEmailVerification({ ...mail, dpopProof: f.proof(thief.d) });
    const mailCode = f.sent.findLast((x) => x.to === mail.email)!.code;
    const changeCodes = [...f.sent];
    const a = await f.person(A);
    await a.addPasskey();
    f.sent.splice(0, f.sent.length, ...changeCodes);
    expect(await reason(move.confirm(c.challengeId))).toBe("device");
    expect(
      await reason(
        f.idp.confirmEmailVerification({
          ...mail,
          challengeId: m.challengeId,
          code: mailCode,
          dpopProof: f.proof(thief.d),
        }),
      ),
    ).toBe("device");
  });

  it("when the platform cannot write it down, the change is still told and answered", async () => {
    const f = setup();
    const a = await f.person(A);
    const fail = async () => {
      throw new Error("the database is away");
    };
    const { setFactor } = f.store.factors;
    const settle = f.store.settle.bind(f.store);
    f.store.factors.setFactor = fail;
    f.store.settle = fail;
    const added = await a.addPasskey();
    expect(added).toMatchObject({ noticed: true, signedOut: false });
    expect(added.recoveryCode).toMatch(/^[A-Z0-9]{12}$/);
    f.store.settle = settle;
    await a.signIn();
    f.store.settle = fail;
    const used = await f.idp.useRecoveryCode({ ...(await a.me()), code: added.recoveryCode! });
    expect(used).toEqual({ removed: 1, noticed: true, signedOut: false });
    expect(f.notices.at(-1)?.event).toBe("recovery_code_used");
    f.store.settle = settle;
    f.store.factors.setFactor = setFactor;
  });

  it("a colleague whose first factor is newer than the request cannot confirm it", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    await a.signIn();
    const r = await f.idp.requestFactorReset(await a.me());
    const b = await f.person(B);
    await b.addPasskey();
    expect(await reason(f.idp.confirmFactorReset({ ...(await b.me()), resetId: r.id }))).toBe(
      "not_allowed",
    );
  });
});

describe("@IPB-02-02 removing a factor and losing them all", () => {
  it("removing needs a fresh factor; with the last one the recovery code goes", async () => {
    const f = setup();
    const a = await f.person(A);
    const { factor } = await a.addPasskey();
    await a.signIn();
    const remove = async () => f.idp.removeFactor({ ...(await a.me()), factorId: factor.id });
    expect(await reason(remove())).toBe("app");
    await a.show();
    expect(await reason(f.idp.removeFactor({ ...(await a.me()), factorId: "another" }))).toBe(
      "no_factor",
    );
    expect(await remove()).toEqual({ noticed: true, signedOut: true });
    expect(await f.idp.listFactors(await a.claims())).toEqual({ factors: [], recoveryCode: false });
    expect((await a.claims()).mfa).toBe(false);
    expect((await a.claims()).factor).toBeUndefined();
  });

  it("the recovery code works once, with a fresh code, and five wrong ones lock it", async () => {
    const f = setup();
    const a = await f.person(A);
    const { recoveryCode } = await a.addPasskey();
    const use = async (code: string) => f.idp.useRecoveryCode({ ...(await a.me()), code });
    await a.signIn();
    f.wait(6 * MIN);
    expect(await reason(a.signIn().then(() => use("short")))).toBe("recovery_code");
    for (let i = 0; i < 5; i++) {
      await a.signIn();
      f.wait(4 * MIN);
      expect(await reason(use("AAAAAAAAAAAA"))).toBe("recovery_code");
    }
    await a.signIn();
    expect(await reason(use(recoveryCode!))).toBe("locked");
    f.wait(2 * HOUR);
    await a.signIn();
    expect(await use(recoveryCode!)).toEqual({ removed: 1, noticed: true, signedOut: true });
    expect(await reason(use(recoveryCode!))).toBe("no_factor");
    expect(f.notices.at(-1)?.event).toBe("recovery_code_used");
  });

  it("a reset: asked by the person, confirmed by a colleague, open after a day, closed after a week", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    const b = await f.person(B);
    await b.addPasskey();
    await a.signIn();
    const r = await f.idp.requestFactorReset(await a.me());
    expect(r).toMatchObject({ noticed: true });
    expect(await reason(f.idp.requestFactorReset(await a.me()))).toBe("reset_open");
    const finish = async () => f.idp.finishFactorReset({ ...(await a.me()), resetId: r.id });
    expect(await reason(finish())).toBe("reset_unconfirmed");
    // Nobody confirms their own.
    await a.show().catch(() => undefined);
    const confirm = async (p: typeof b) =>
      f.idp.confirmFactorReset({ ...(await p.me()), resetId: r.id });
    // Showing a factor of the account ended it: whoever has one has not lost them.
    expect(await f.idp.factorReset(await a.claims())).toBeUndefined();
    expect(await reason(confirm(b))).toBe("reset");

    await a.signIn();
    const r2 = await f.idp.requestFactorReset(await a.me());
    const confirm2 = async (p: typeof b) =>
      f.idp.confirmFactorReset({ ...(await p.me()), resetId: r2.id });
    await b.signIn();
    expect(await reason(confirm2(b))).toBe("app");
    await b.show();
    const done = await confirm2(b);
    expect(Date.parse(done.opensAt!) - Date.parse(done.confirmedAt!)).toBe(24 * HOUR);
    expect(f.notices.at(-1)).toMatchObject({ to: A.login, event: "factor_reset_confirmed" });
    expect(await reason(confirm2(b))).toBe("reset");
    const finish2 = async () => f.idp.finishFactorReset({ ...(await a.me()), resetId: r2.id });
    await a.signIn();
    expect(await reason(finish2())).toBe("reset_wait");
    f.wait(24 * HOUR);
    await a.signIn();
    f.wait(4 * MIN);
    expect(await finish2()).toEqual({ removed: 1, noticed: true, signedOut: true });
    expect(await f.idp.factorReset(await a.claims())).toBeUndefined();
    expect(await f.idp.listFactors(await a.claims())).toEqual({ factors: [], recoveryCode: false });
  });

  it("a reset nobody finishes in its week is over", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    const b = await f.person(B);
    await b.addPasskey();
    await a.signIn();
    const r = await f.idp.requestFactorReset(await a.me());
    await b.signIn();
    await b.show();
    await f.idp.confirmFactorReset({ ...(await b.me()), resetId: r.id });
    f.wait(8 * 24 * HOUR);
    await a.signIn();
    expect(await reason(f.idp.finishFactorReset({ ...(await a.me()), resetId: r.id }))).toBe(
      "reset",
    );
    await f.idp.requestFactorReset(await a.me());
  });

  it("nobody but an allowed colleague confirms or cancels: not the person, not the refused, not without the hook", async () => {
    let allow: unknown = false;
    const f = setup({ mayConfirmFactorReset: async () => allow as boolean });
    const a = await f.person(A);
    await a.addPasskey();
    const b = await f.person(B);
    await b.addPasskey();
    await a.signIn();
    const r = await f.idp.requestFactorReset(await a.me());
    await b.signIn();
    await b.show();
    const by = async (p: typeof b, q = f.idp) =>
      q.confirmFactorReset({ ...(await p.me()), resetId: r.id });
    expect(await reason(by(b))).toBe("not_allowed");
    allow = "yes";
    expect(await reason(by(b))).toBe("not_allowed");
    expect(await reason(f.idp.cancelFactorReset({ ...(await b.me()), resetId: r.id }))).toBe(
      "not_allowed",
    );
    const none = f.make({ mayConfirmFactorReset: undefined as never });
    expect(await reason(none.requestFactorReset(await a.me()))).not.toBeNull();
    allow = true;
    // A delegate acting for the person is not the person.
    const me = await a.me();
    expect(
      await reason(
        f.idp.cancelFactorReset({
          ...me,
          claims: { ...me.claims, act: { sub: "staff" } } as never,
          resetId: r.id,
        }),
      ),
    ).toBe("acting");
    await f.idp.cancelFactorReset({ ...(await a.me()), resetId: r.id });
    expect(await reason(by(b))).toBe("reset");
  });

  it("the person who confirms is never the person who asked, even with a fresh factor", async () => {
    const f = setup();
    const a = await f.person(A);
    await a.addPasskey();
    // The request is open while the same session still counts its factor as fresh.
    const r = await f.idp.requestFactorReset(await a.me());
    expect(await reason(f.idp.confirmFactorReset({ ...(await a.me()), resetId: r.id }))).toBe(
      "not_allowed",
    );
  });
});
