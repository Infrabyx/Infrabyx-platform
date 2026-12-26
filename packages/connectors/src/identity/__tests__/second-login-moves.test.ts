// A second login whose row moves to a new key while something else happens (R1-D-656).
import { describe, expect, it } from "vitest";
import type { CustomerOtpMessage } from "@infrabyx/contracts";
import { MemoryReplayStore, sha256Hex, type ValueHasher } from "@infrabyx/crypto";
import { MemoryRevocationStore } from "../common.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { FakeCustomerIdentity } from "../fake-customer.js";
import { testDevice, type TestDevice } from "./dpop-device.js";
import { firstStep, nextKeyKnown, testHasher } from "./hash-mode.js";

const T = "tnt_a";
const PHONE = { channel: "sms" as const, login: "+919800000001" };
const NEW = { channel: "sms" as const, login: "+919800000002" };
const NINE = { channel: "sms" as const, login: "+919800000009" };
const THREE = "+919800000003";
type Ref = { channel: "sms"; login: string };
const plainOf = (login: string) => sha256Hex(`ipb-login:${T}:${login}`);
const under = (v: string, login: string) => testHasher(v).index(T, plainOf(login)).value;

function world() {
  let now = Date.now();
  const sent: CustomerOtpMessage[] = [];
  const store = new MemoryCustomerAuthStore();
  const base = {
    appEnv: "dev" as const,
    store,
    replay: new MemoryReplayStore(),
    revocations: new MemoryRevocationStore(),
    sender: {
      send: async (m: CustomerOtpMessage) => void sent.push(m),
      notice: async () => undefined,
    },
    secondLogin: true,
    now: () => now,
  };
  const first = new FakeCustomerIdentity(base);
  const make = (hasher?: ValueHasher): FakeCustomerIdentity =>
    Object.create(first, {
      base: { value: { ...base, ...(hasher ? { hasher } : {}) } },
      n: {
        get: () => (first as unknown as { n: number }).n,
        set: (v: number) => void ((first as unknown as { n: number }).n = v),
      },
    }) as FakeCustomerIdentity;
  const t = first.signInProofTarget;
  const proof = (d: TestDevice) => d.proof(t.htm, t.htu, { iat: Math.floor(now / 1000) });
  const code = (login: string) => sent.findLast((m) => m.to === login)!.code;
  const accounts = (first as unknown as { accounts: Map<string, string> }).accounts;
  /** A code asked for now, and its proof whenever the caller wants. */
  const ask = async (p: FakeCustomerIdentity, r: Ref) => {
    now += 61_000;
    const d = testDevice();
    const c = await p.startChallenge({ tenantId: T, ...r, dpopProof: proof(d) });
    const mine = code(r.login);
    return async (q = p) => {
      const s = await q.verifyChallenge({
        tenantId: T,
        challengeId: c.challengeId,
        code: mine,
        dpopProof: proof(d),
      });
      const devices = (store as unknown as { devices: Map<string, { id: string; userId: string }> })
        .devices;
      const dev = [...devices.values()].find((x) => x.id === s.device.id)!;
      return { d, claims: { tid: T, sub: dev.userId, deviceId: dev.id } };
    };
  };
  const signIn = async (p: FakeCustomerIdentity, r: Ref) => (await ask(p, r))();
  type Me = Awaited<ReturnType<typeof signIn>>;
  const link = async (p: FakeCustomerIdentity, me: Me, current: Ref, added: Ref) => {
    now += 61_000;
    const b = { claims: me.claims, current, added };
    const c = await p.startLoginLink({ ...b, dpopProof: proof(me.d) });
    const [currentCode, addedCode] = [code(current.login), code(added.login)];
    await p.confirmLoginLink({
      ...b,
      challengeId: c.challengeId,
      currentCode,
      addedCode,
      dpopProof: proof(me.d),
    });
  };
  const change = async (p: FakeCustomerIdentity, me: Me, from: string, to: string) => {
    now += 61_000;
    const b = {
      tenantId: T,
      userId: me.claims.sub,
      channel: "sms" as const,
      currentLogin: from,
      newLogin: to,
    };
    const c = await p.startLoginChange({ ...b, dpopProof: proof(me.d) });
    const [oldCode, newCode] = [code(from), code(to)];
    return () =>
      p.confirmLoginChange({
        ...b,
        challengeId: c.challengeId,
        oldCode,
        newCode,
        dpopProof: proof(me.d),
      });
  };
  return {
    make,
    store,
    proof,
    ask,
    signIn,
    link,
    change,
    accounts,
    now: () => now,
    wait: (n: number) => void (now += n),
  };
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { meta?: { reason?: string } }) => e.meta?.reason ?? String(e),
  );

describe("a second login under a new key", () => {
  it("a retired second login stays gone when its new holder signs in while it is being retired", async () => {
    const w = world();
    const plain = w.make();
    const me = await w.signIn(plain, PHONE);
    await w.link(plain, me, PHONE, NEW);
    const keyed = w.make(testHasher());
    const prove = await w.ask(keyed, NEW); // whoever holds the recycled number has a code
    // They prove it while retireLogin signs the first device out (calls to the IdP).
    const list = w.store.listDevices.bind(w.store);
    let once = true;
    w.store.listDevices = async (...a) => {
      if (once) {
        once = false;
        const r = await list(...a);
        await prove();
        return r;
      }
      return list(...a);
    };
    await keyed.retireLogin({ tenantId: T, userId: me.claims.sub, ...NEW }); // reports success
    expect(await w.store.secondLogins.ofAccount(T, me.claims.sub)).toBeUndefined();
    expect((await w.signIn(keyed, NEW)).claims.sub).not.toBe(me.claims.sub);
  });

  it("the same moment without a move (one key all along) is safe", async () => {
    const w = world();
    const keyed = w.make(testHasher());
    const me = await w.signIn(keyed, PHONE);
    await w.link(keyed, me, PHONE, NEW);
    const prove = await w.ask(keyed, NEW);
    const list = w.store.listDevices.bind(w.store);
    let once = true;
    w.store.listDevices = async (...a) => {
      if (once) {
        once = false;
        const r = await list(...a);
        await prove();
        return r;
      }
      return list(...a);
    };
    await keyed.retireLogin({ tenantId: T, userId: me.claims.sub, ...NEW });
    expect((await w.signIn(keyed, NEW)).claims.sub).not.toBe(me.claims.sub);
  });

  it("a code from a first-step replica still signs in after another sign-in moved the row", async () => {
    const w = world();
    const plain = w.make();
    const me = await w.signIn(plain, PHONE);
    await w.link(plain, me, PHONE, NEW);
    const step1 = w.make(firstStep());
    const step2 = w.make(testHasher());
    const prove = await w.ask(step1, NEW);
    await w.signIn(step2, NEW);
    expect((await prove()).claims.sub).toBe(me.claims.sub);
  });

  it("changing the second login while the row moves never touches the first login", async () => {
    const w = world();
    const plain = w.make();
    const me = await w.signIn(plain, PHONE);
    await w.link(plain, me, PHONE, NEW);
    const keyed = w.make(testHasher());
    const confirm = await w.change(keyed, me, NEW.login, THREE);
    const second = w.store.secondLogins;
    const byLogin = second.byLogin.bind(second);
    let n = 0;
    // Between the look-up under the key and the one under the plain hash (the 2nd look at `from`).
    second.byLogin = async (t, h) => {
      const row = await byLogin(t, h);
      if (h === under("1", NEW.login) && ++n === 2) {
        const r = (await byLogin(t, plainOf(NEW.login)))!;
        await second.replace(t, r.loginHash, { ...r, loginHash: h }, "new_key");
      }
      return row;
    };
    await reason(confirm());
    second.byLogin = byLogin;
    // Either it is refused, or the row is the new login; never the account's login at the IdP.
    expect(w.accounts.get(`${T}|${THREE}`)).toBeUndefined();
  });

  it("a change of the FIRST login that ends in `busy` changes nothing", async () => {
    const w = world();
    const keyed = w.make(testHasher());
    const me = await w.signIn(keyed, PHONE);
    const confirm = await w.change(keyed, me, PHONE.login, THREE);
    const second = w.store.secondLogins;
    const idp = keyed as unknown as { idpChangeLogin(a: unknown): Promise<void> };
    const real = idp.idpChangeLogin.bind(keyed);
    idp.idpChangeLogin = async (a) => {
      idp.idpChangeLogin = real;
      await second.link(T, {
        loginHash: under("1", THREE),
        userId: "other",
        channel: "sms",
        hint: "x",
        linkedAt: w.now(),
      });
      return real(a);
    };
    expect(await reason(confirm())).toBe("busy");
    expect(w.accounts.get(`${T}|${PHONE.login}`)).toBe(me.claims.sub);
  });

  it("an abandoned row under another form does not keep a login from everyone for ever", async () => {
    const w = world();
    const keyed = w.make(testHasher());
    const me = await w.signIn(keyed, PHONE);
    await w.link(keyed, me, PHONE, NEW);
    // A replica of the first step stopped half-way through a link of THREE.
    await w.store.secondLogins.link(T, {
      loginHash: plainOf(THREE),
      userId: "other",
      channel: "sms",
      hint: "x",
      linkedAt: w.now(),
    });
    w.wait(3_600_000);
    const confirm = await w.change(keyed, me, NEW.login, THREE);
    expect(await reason(confirm())).toBeNull();
  });

  it("an abandoned row under the new key does not stop the move for ever", async () => {
    const w = world();
    const two = w.make(testHasher("2", "1"));
    const one = w.make(nextKeyKnown("1", "2"));
    const me = await w.signIn(one, PHONE);
    await w.store.secondLogins.link(T, {
      loginHash: under("2", NEW.login),
      userId: "other",
      channel: "sms",
      hint: "x",
      linkedAt: w.now() - 200_000,
    });
    await w.link(one, me, PHONE, NEW);
    expect((await w.signIn(two, NEW)).claims.sub).toBe(me.claims.sub);
    expect((await w.signIn(two, NEW)).claims.sub).toBe(me.claims.sub);
    expect((await w.signIn(w.make(testHasher("3", "2")), NEW)).claims.sub).toBe(me.claims.sub);
  });

  it("going back to the first step: everything written under the key still works", async () => {
    const w = world();
    const keyed = w.make(testHasher());
    const back = w.make(firstStep());
    const me = await w.signIn(keyed, PHONE);
    await w.link(keyed, me, PHONE, NEW);
    expect((await w.signIn(back, NEW)).claims.sub).toBe(me.claims.sub);
    const other = await w.signIn(back, NINE);
    expect(await reason(w.link(back, other, NINE, NEW))).toBe("login_taken");
    await (
      await w.change(back, me, NEW.login, THREE)
    )();
    expect((await w.store.secondLogins.ofAccount(T, me.claims.sub))!.loginHash).toBe(
      plainOf(THREE),
    );
    expect((await w.signIn(keyed, { channel: "sms", login: THREE })).claims.sub).toBe(
      me.claims.sub,
    );
    await keyed.retireLogin({ tenantId: T, userId: me.claims.sub, channel: "sms", login: THREE });
    expect((await w.signIn(back, { channel: "sms", login: THREE })).claims.sub).not.toBe(
      me.claims.sub,
    );
  });

  it("a move that fails leaves the sign-in and the row as they were", async () => {
    const w = world();
    const plain = w.make();
    const me = await w.signIn(plain, PHONE);
    await w.link(plain, me, PHONE, NEW);
    const keyed = w.make(testHasher());
    const second = w.store.secondLogins;
    const real = second.replace;
    second.replace = async () => {
      throw new Error("down");
    };
    expect((await w.signIn(keyed, NEW)).claims.sub).toBe(me.claims.sub);
    second.replace = real;
    expect((await second.ofAccount(T, me.claims.sub))!.loginHash).toBe(plainOf(NEW.login));
  });

  it("with one form only (as before this change) the next link clears the abandoned row", async () => {
    for (const mode of ["plain", "keyed"] as const) {
      const w = world();
      const p = mode === "plain" ? w.make() : w.make(testHasher());
      const me = await w.signIn(p, PHONE);
      await w.link(p, me, PHONE, NEW);
      await w.store.secondLogins.link(T, {
        loginHash: plainOf(THREE),
        userId: "other",
        channel: "sms",
        hint: "x",
        linkedAt: w.now(),
      });
      w.wait(3_600_000);
      // Somebody adds THREE and removes it again; before, that also removed the abandoned row.
      const nine = await w.signIn(p, NINE);
      await w.link(p, nine, NINE, { channel: "sms", login: THREE });
      const row = (await w.store.secondLogins.ofAccount(T, nine.claims.sub))!;
      await w.store.secondLogins.unlink(T, nine.claims.sub, row.loginHash, "removed");
      const confirm = await w.change(p, me, NEW.login, THREE);
      expect([mode, await reason(confirm())]).toEqual([mode, null]);
    }
  });

  it("a removal and a change of the second login say what is true when the row moves under them", async () => {
    const w = world();
    const plain = w.make();
    const me = await w.signIn(plain, PHONE);
    await w.link(plain, me, PHONE, NEW);
    const keyed = w.make(testHasher());
    const confirm = await w.change(keyed, me, NEW.login, THREE);
    const second = w.store.secondLogins;
    const replace = second.replace.bind(second);
    second.replace = async (t, from, to, why) => {
      second.replace = replace;
      const r = (await second.byLogin(t, from))!;
      await replace(t, from, { ...r, loginHash: under("1", NEW.login) }, "new_key");
      return replace(t, from, to, why);
    };
    expect(await reason(confirm())).not.toBe("login_taken"); // nobody has the new login
  });
});
