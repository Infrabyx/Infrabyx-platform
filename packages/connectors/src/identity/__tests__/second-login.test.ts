// A second login on one customer account (PR-EQ-013; R1-D-557), on the in-memory IdP.
import { describe, expect, it } from "vitest";
import type { CustomerLoginNotice, CustomerOtpMessage } from "@infrabyx/contracts";
import { MemoryReplayStore } from "@infrabyx/crypto";
import { MemoryRevocationStore } from "../common.js";
import { loginHint, MemoryCustomerAuthStore } from "../customer.js";
import { FakeCustomerIdentity, type FakeCustomerIdentityOptions } from "../fake-customer.js";
import { testDevice, type TestDevice } from "./dpop-device.js";
import { hashMode } from "./hash-mode.js";

const T = "tnt_a";
const PHONE = { channel: "sms" as const, login: "+919800000001" };
const MAIL = { channel: "email" as const, login: "asha@example.test" };
const NEXT = { channel: "sms" as const, login: "+919800000003" };
type Ref = { channel: "sms" | "email"; login: string };

function setup(o: Partial<FakeCustomerIdentityOptions> = {}, noNotice = false) {
  let now = Date.now();
  const sent: CustomerOtpMessage[] = [];
  const notices: CustomerLoginNotice[] = [];
  const store = new MemoryCustomerAuthStore();
  const sender = {
    send: async (m: CustomerOtpMessage) => void sent.push(m),
    ...(noNotice ? {} : { notice: async (m: CustomerLoginNotice) => void notices.push(m) }),
  };
  const make = (more: Partial<FakeCustomerIdentityOptions> = {}) =>
    new FakeCustomerIdentity({
      appEnv: "dev",
      store,
      replay: new MemoryReplayStore(),
      revocations: new MemoryRevocationStore(),
      sender,
      secondLogin: true,
      now: () => now,
      ...hashMode,
      ...o,
      ...more,
    });
  const idp = make();
  const t = idp.signInProofTarget;
  const proof = (d: TestDevice) => d.proof(t.htm, t.htu, { iat: Math.floor(now / 1000) });
  const wait = () => void (now += 61_000);
  const code = (login: string) => sent.findLast((m) => m.to === login)!.code;
  const signIn = async (r: Ref, d = testDevice(), p = idp) => {
    wait();
    const c = await p.startChallenge({ tenantId: T, ...r, dpopProof: proof(d) });
    const s = await p.verifyChallenge({
      tenantId: T,
      challengeId: c.challengeId,
      code: code(r.login),
      dpopProof: proof(d),
    });
    const dev = allDevices().find((y) => y.id === s.device.id)!;
    return { d, claims: { tid: T, sub: dev.userId, deviceId: dev.id } };
  };
  const allDevices = () => [
    ...(
      store as unknown as { devices: Map<string, { id: string; userId: string }> }
    ).devices.values(),
  ];
  type Me = Awaited<ReturnType<typeof signIn>>;
  const link = async (me: Me, current: Ref, added: Ref, p = idp) => {
    wait();
    const base = { claims: me.claims, current, added };
    const c = await p.startLoginLink({ ...base, dpopProof: proof(me.d) });
    const codes = { currentCode: code(current.login), addedCode: code(added.login) };
    return (over: object = {}, d = me.d) =>
      p.confirmLoginLink({
        ...base,
        challengeId: c.challengeId,
        ...codes,
        dpopProof: proof(d),
        ...over,
      });
  };
  const unlink = async (me: Me, removed: Ref, stays: Ref) => {
    wait();
    const base = { claims: me.claims, removed, stays };
    const c = await idp.startLoginUnlink({ ...base, dpopProof: proof(me.d) });
    return () =>
      idp.confirmLoginUnlink({
        ...base,
        challengeId: c.challengeId,
        code: code(stays.login),
        dpopProof: proof(me.d),
      });
  };
  return { idp, make, store, sent, notices, proof, wait, code, signIn, link, unlink };
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { reason?: string } }) => e.meta?.reason ?? e.code ?? String(e),
  );

describe("adding a second login (PR-EQ-013)", () => {
  it("needs both codes, tells both logins, and then both lead to the one account", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    const confirm = await f.link(me, PHONE, MAIL);
    expect(f.sent.slice(-2).map((m) => [m.to, m.purpose])).toEqual([
      [PHONE.login, "login_link"],
      [MAIL.login, "login_link"],
    ]);
    expect(await reason(confirm({ addedCode: "000000", currentCode: "x" }))).toBe("code");
    expect(await reason(confirm({ added: NEXT }))).toBe("code");
    expect(await confirm()).toEqual({ noticed: true });
    expect(f.notices.map((n) => [n.to, n.event, n.hint])).toEqual([
      [PHONE.login, "login_linked", "a•••@example.test"],
      [MAIL.login, "login_linked", "a•••@example.test"],
    ]);
    expect(await f.idp.secondLogin(me.claims)).toMatchObject({ hint: "a•••@example.test" });
    expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
    expect((await f.signIn(PHONE)).claims.sub).toBe(me.claims.sub);
    // Used once, and a third login is refused.
    expect(await reason(confirm())).toBe("challenge");
    expect(await reason(f.link(me, PHONE, NEXT))).toBe("two_logins");
  });

  it("only from the device that started it, by the person, with a login of the account", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    const other = await f.signIn(PHONE);
    const confirm = await f.link(me, PHONE, MAIL);
    expect(await reason(confirm({}, other.d))).toBe("dpop_jkt");
    expect(await reason(confirm({ claims: other.claims }, other.d))).toBe("challenge");
    const acting = { ...me, claims: { ...me.claims, act: { sub: "staff", sid: "s" } } };
    expect(await reason(f.link(acting, PHONE, MAIL))).toBe("acting");
    // A staff token has no device here, whatever it claims.
    const staff = { ...me, claims: { ...me.claims, deviceId: "dev_none" } };
    expect(await reason(f.link(staff, PHONE, MAIL))).toBe("device");
    expect(await reason(f.link(me, NEXT, MAIL))).toBe("login");
    expect(await reason(f.link(me, PHONE, PHONE))).toBe("login");
    await f.idp.revokeDevice(T, me.claims.sub, me.claims.deviceId);
    expect(await reason(confirm())).toBe("device");
  });

  it("refuses a login with an account of its own, only after its code was proved, and merges nothing", async () => {
    const f = setup();
    const her = await f.signIn(MAIL);
    const me = await f.signIn(PHONE);
    const confirm = await f.link(me, PHONE, MAIL); // starts without a word about it
    expect(await reason(confirm())).toBe("login_taken");
    expect(f.notices).toEqual([]);
    expect((await f.signIn(MAIL)).claims.sub).toBe(her.claims.sub);
    expect(await f.idp.secondLogin(me.claims)).toBeUndefined();
  });

  describe("a login whose account nobody ever signed in to (owner answer #340 (2))", () => {
    const withCheck = (empty = async () => true) => {
      const asked: string[] = [];
      const f = setup({
        holdsNoRecord: async (a) => {
          asked.push(a.userId);
          return empty();
        },
      });
      // Someone typed the address once and never entered the code.
      const typed = () =>
        f.idp.startChallenge({ tenantId: T, ...MAIL, dpopProof: f.proof(testDevice()) });
      return { ...f, typed, asked };
    };

    it("closes that account after both codes, and links the login", async () => {
      const f = withCheck();
      await f.typed();
      const me = await f.signIn(PHONE);
      const confirm = await f.link(me, PHONE, MAIL);
      expect(await reason(confirm({ addedCode: "x" }))).toBe("code");
      expect(f.asked).toEqual([]);
      expect(await confirm()).toEqual({ noticed: true });
      expect(f.asked).toHaveLength(1);
      expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
    });

    it("refuses an account someone signed in to, even once every device is signed out", async () => {
      const f = withCheck();
      const her = await f.signIn(MAIL);
      await f.idp.revokeDevice(T, her.claims.sub, her.claims.deviceId);
      const me = await f.signIn(PHONE);
      expect(await reason((await f.link(me, PHONE, MAIL))())).toBe("login_taken");
      expect(f.asked).toEqual([]);
      expect((await f.signIn(MAIL)).claims.sub).toBe(her.claims.sub);
    });

    it("refuses when the product holds a record, cannot say, or gives no check", async () => {
      for (const [f, why] of [
        [withCheck(async () => false), "login_taken"],
        [withCheck(async () => Promise.reject(new Error("no answer"))), "Error: no answer"],
      ] as const) {
        await f.typed();
        const me = await f.signIn(PHONE);
        expect(await reason((await f.link(me, PHONE, MAIL))())).toBe(why);
        expect(await f.idp.secondLogin(me.claims)).toBeUndefined();
        // The account is as it was: its owner can sign in.
        expect((await f.signIn(MAIL)).claims.sub).not.toBe(me.claims.sub);
      }
      const f = setup();
      await f.idp.startChallenge({ tenantId: T, ...MAIL, dpopProof: f.proof(testDevice()) });
      const me = await f.signIn(PHONE);
      expect(await reason((await f.link(me, PHONE, MAIL))())).toBe("login_taken");
    });

    it("a sign-in under way either wins or is refused, never both", async () => {
      const start = async (f: ReturnType<typeof withCheck>, d: TestDevice) => {
        f.wait();
        const c = await f.idp.startChallenge({ tenantId: T, ...MAIL, dpopProof: f.proof(d) });
        const code = f.code(MAIL.login);
        return () =>
          f.idp.verifyChallenge({
            tenantId: T,
            challengeId: c.challengeId,
            code,
            dpopProof: f.proof(d),
          });
      };
      // While the product is asked: the account is held, so the sign-in fails and the link stands.
      let during: () => Promise<unknown> = async () => undefined;
      let seen: string | null = null;
      const f = withCheck(async () => {
        seen = await reason(during());
        return true;
      });
      const me = await f.signIn(PHONE);
      during = await start(f, testDevice());
      expect(await (await f.link(me, PHONE, MAIL))()).toEqual({ noticed: true });
      expect(seen).toContain("being closed");
      // Just before the claim: the sign-in stands and the link is refused.
      const g = withCheck();
      const you = await g.signIn(PHONE);
      const go = await start(g, testDevice());
      const confirm = await g.link(you, PHONE, MAIL);
      const real = g.store.unusedAccounts.claim;
      g.store.unusedAccounts.claim = async (...a) => {
        await go();
        return real(...a);
      };
      expect(await reason(confirm())).toBe("login_taken");
    });
  });

  it("two accounts cannot link one login", async () => {
    const f = setup();
    const a = await f.signIn(PHONE);
    const b = await f.signIn(NEXT);
    const one = await f.link(a, PHONE, MAIL);
    const two = await f.link(b, NEXT, MAIL);
    const r = await Promise.all([reason(one()), reason(two())]);
    expect(r.sort()).toEqual([null, "login_taken"].sort());
  });

  it("an account opened while the login is linked wins, and the link is undone", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    const confirm = await f.link(me, PHONE, MAIL);
    const second = f.store.secondLogins;
    const real = second.link;
    second.link = async (t, r) => {
      // A sign-in found no link a moment ago and opens its account now.
      await (f.idp as unknown as { resolveUser(...a: string[]): Promise<string> }).resolveUser(
        T,
        "email",
        MAIL.login,
      );
      return real(t, r);
    };
    expect(await reason(confirm())).toBe("login_taken");
    expect(await second.ofAccount(T, me.claims.sub)).toBeUndefined();
  });

  it("a sign-in that opened an account just after the link still leads to the linked account", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    await (
      await f.link(me, PHONE, MAIL)
    )();
    const second = f.store.secondLogins;
    const real = second.byLogin;
    let first = true;
    second.byLogin = async (t, h) => {
      if (first) {
        first = false; // the sign-in looked before the link was written
        return undefined;
      }
      return real(t, h);
    };
    expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
  });

  it("that sign-in's own account is closed, so the login can still be removed or kept alone", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    const confirm = await f.link(me, PHONE, MAIL);
    const second = f.store.secondLogins;
    const real = second.confirm;
    second.confirm = async (...a) => {
      const done = await real(...a);
      await (f.idp as unknown as { resolveUser(...a: string[]): Promise<string> }).resolveUser(
        T,
        "email",
        MAIL.login,
      );
      return done;
    };
    await confirm();
    expect(await (await f.unlink(me, PHONE, MAIL))()).toEqual({ noticed: true });
    expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
  });

  it("while a link is being made the login waits; a link that stopped there leads nowhere", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    const confirm = await f.link(me, PHONE, MAIL);
    const second = f.store.secondLogins;
    const { confirm: real, unlink } = second;
    second.confirm = async () => {
      expect(
        await reason(
          f.idp.startChallenge({ tenantId: T, ...MAIL, dpopProof: f.proof(testDevice()) }),
        ),
      ).toBe("busy");
      throw new Error("stopped");
    };
    second.unlink = async () => Promise.reject(new Error("stopped"));
    expect(await reason(confirm())).toContain("stopped");
    expect(await f.idp.secondLogin(me.claims)).toBeUndefined();
    Object.assign(second, { confirm: real, unlink });
    for (let i = 0; i < 4; i++) f.wait();
    await (
      await f.link(me, PHONE, MAIL)
    )();
    expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
  });

  it("a link is refused when the account closes, or linking is turned off, meanwhile", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    const confirm = await f.link(me, PHONE, MAIL);
    const real = f.store.secondLogins.link;
    f.store.secondLogins.link = async (t, r) => {
      await f.idp.retireLogin({ tenantId: T, userId: me.claims.sub, ...PHONE });
      return real(t, r);
    };
    expect(await reason(confirm())).toBe("login");
    expect(await f.store.secondLogins.ofAccount(T, me.claims.sub)).toBeUndefined();
    const g = setup();
    const you = await g.signIn(PHONE);
    await g.link(you, PHONE, MAIL);
    const off = g.make({ secondLogin: false });
    expect(
      await reason(
        off.confirmLoginLink({
          claims: you.claims,
          current: PHONE,
          added: MAIL,
          challengeId: "x",
          currentCode: "1",
          addedCode: "2",
          dpopProof: g.proof(you.d),
        }),
      ),
    ).toBe("disabled");
  });

  it("is off by default; off keeps a linked login and lets it be removed", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    await (
      await f.link(me, PHONE, MAIL)
    )();
    const off = f.make({ secondLogin: false });
    expect(await reason(f.link(me, PHONE, NEXT, off))).toBe("disabled");
    f.wait();
    await off.startChallenge({ tenantId: T, ...MAIL, dpopProof: f.proof(testDevice()) });
    expect(f.sent.at(-1)!.userId).toBe(me.claims.sub);
    const bare = setup({}, true);
    const you = await bare.signIn(PHONE);
    expect(await reason(bare.link(you, PHONE, MAIL))).toBe("unsupported");
  });

  it("says when a notice failed; the login is linked", async () => {
    const f = setup({
      sender: {
        send: async (m) => void f.sent.push(m),
        notice: async (m) => {
          if (m.channel === "email") throw new Error("down");
        },
      },
    });
    const me = await f.signIn(PHONE);
    expect(await (await f.link(me, PHONE, MAIL))()).toEqual({ noticed: false });
    expect(await f.idp.secondLogin(me.claims)).toBeDefined();
  });
});

describe("removing a login (PR-EQ-013)", () => {
  const linked = async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    await (
      await f.link(me, PHONE, MAIL)
    )();
    f.notices.length = 0;
    return { f, me };
  };

  it("the second: one code to the login that stays; other devices end; the login is free", async () => {
    const { f, me } = await linked();
    const other = await f.signIn(MAIL);
    const confirm = await f.unlink(me, MAIL, PHONE);
    expect(f.sent.at(-1)).toMatchObject({ to: PHONE.login, purpose: "login_unlink" });
    expect(await confirm()).toEqual({ noticed: true });
    expect(f.notices.map((n) => [n.to, n.event])).toEqual([
      [PHONE.login, "login_unlinked"],
      [MAIL.login, "login_unlinked"],
    ]);
    const left = await f.store.listDevices(T, me.claims.sub);
    expect(left.map((d) => d.id)).toEqual([me.claims.deviceId]);
    expect(left.map((d) => d.id)).not.toContain(other.claims.deviceId);
    expect((await f.signIn(MAIL)).claims.sub).not.toBe(me.claims.sub);
  });

  it("the first: the second takes its place, and the account keeps its id", async () => {
    const { f, me } = await linked();
    expect(await (await f.unlink(me, PHONE, MAIL))()).toEqual({ noticed: true });
    expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
    expect((await f.signIn(PHONE)).claims.sub).not.toBe(me.claims.sub);
    expect(await reason(f.unlink(me, MAIL, NEXT))).toBe("last_login");
  });

  it("a removal of the first that stopped half-way can be finished", async () => {
    const { f, me } = await linked();
    const second = f.store.secondLogins;
    const real = second.unlink;
    second.unlink = async () => Promise.reject(new Error("the database went away"));
    expect(await reason((await f.unlink(me, PHONE, MAIL))())).toContain("went away");
    second.unlink = real;
    expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
    expect(await (await f.unlink(me, PHONE, MAIL))()).toEqual({ noticed: true });
    expect(await second.ofAccount(T, me.claims.sub)).toBeUndefined();
    expect((await f.signIn(MAIL)).claims.sub).toBe(me.claims.sub);
  });

  it("a sign-in code asked for before the removal does not open the account after it", async () => {
    for (const how of ["unlink", "retire"] as const) {
      const { f, me } = await linked();
      const theirs = testDevice();
      const confirm = await f.unlink(me, MAIL, PHONE);
      f.wait();
      const ch = await f.idp.startChallenge({ tenantId: T, ...MAIL, dpopProof: f.proof(theirs) });
      const code = f.code(MAIL.login);
      if (how === "unlink") await confirm();
      else await f.idp.retireLogin({ tenantId: T, userId: me.claims.sub, ...MAIL });
      expect(
        await reason(
          f.idp.verifyChallenge({
            tenantId: T,
            challengeId: ch.challengeId,
            code,
            dpopProof: f.proof(theirs),
          }),
        ),
      ).toBe("challenge");
      const left = (await f.store.listDevices(T, me.claims.sub)).filter((d) => !d.revokedAt);
      expect(left.map((d) => d.id)).toEqual(how === "unlink" ? [me.claims.deviceId] : []);
    }
  });

  it("a device that cannot be signed out stops the removal first, and never hides a done one", async () => {
    const { f, me } = await linked();
    await f.signIn(MAIL);
    const real = f.store.deleteDevice.bind(f.store);
    f.store.deleteDevice = async () => Promise.reject(new Error("no database"));
    expect(await reason((await f.unlink(me, MAIL, PHONE))())).toContain("not signed out");
    expect(await f.idp.secondLogin(me.claims)).toBeDefined();
    await expect(
      f.idp.retireLogin({ tenantId: T, userId: me.claims.sub, ...MAIL }),
    ).rejects.toThrow();
    expect(await f.idp.secondLogin(me.claims)).toBeDefined();
    f.store.deleteDevice = real;
    const now = await f.signIn(PHONE);
    // Fails only after the row is gone: both logins are still told.
    const { listDevices } = f.store;
    let n = 0;
    f.store.listDevices = async (...a) => {
      if (++n === 2) f.store.deleteDevice = async () => Promise.reject(new Error("no database"));
      const l = await listDevices.apply(f.store, a);
      return n === 2 ? [...l, { ...l[0]!, id: "dev_late" }] : l;
    };
    expect(await reason((await f.unlink(now, MAIL, PHONE))())).toContain("not signed out");
    expect(f.notices).toHaveLength(2);
  });

  it("retiring the login of a half-done removal closes the account", async () => {
    const { f, me } = await linked();
    const real = f.store.secondLogins.unlink;
    f.store.secondLogins.unlink = async () => Promise.reject(new Error("gone"));
    await reason((await f.unlink(me, PHONE, MAIL))());
    f.store.secondLogins.unlink = real;
    await f.idp.retireLogin({ tenantId: T, userId: me.claims.sub, ...MAIL });
    expect((await f.signIn(MAIL)).claims.sub).not.toBe(me.claims.sub);
  });

  it("the login that stays, retired meanwhile, does not become the account's", async () => {
    const { f, me } = await linked();
    const confirm = await f.unlink(me, PHONE, MAIL);
    const real = f.store.secondLogins.unlink;
    f.store.secondLogins.unlink = async (...a) => {
      await real(...a);
      return false;
    };
    expect(await reason(confirm())).toBe("login");
    expect((await f.signIn(PHONE)).claims.sub).toBe(me.claims.sub);
  });

  it("the last login stays, and other people's logins cannot be named", async () => {
    const f = setup();
    const me = await f.signIn(PHONE);
    expect(await reason(f.unlink(me, PHONE, MAIL))).toBe("last_login");
    const { f: g, me: you } = await linked();
    expect(await reason(g.unlink(you, MAIL, NEXT))).toBe("login");
    expect(await reason(g.unlink(you, NEXT, PHONE))).toBe("login");
    expect(await reason(g.unlink(you, MAIL, MAIL))).toBe("login");
  });
});

describe("the calls of before, on an account with two logins", () => {
  const two = async (added: Ref = NEXT) => {
    const f = setup();
    const me = await f.signIn(PHONE);
    await (
      await f.link(me, PHONE, added)
    )();
    return { f, me };
  };
  const change = async (
    f: Awaited<ReturnType<typeof two>>["f"],
    me: { d: TestDevice; claims: { sub: string } },
    from: Ref,
    to: Ref,
  ) => {
    f.wait();
    const base = {
      tenantId: T,
      userId: me.claims.sub,
      channel: from.channel,
      currentLogin: from.login,
      newLogin: to.login,
    };
    const c = await f.idp.startLoginChange({ ...base, dpopProof: f.proof(me.d) });
    const codes = { oldCode: f.code(from.login), newCode: f.code(to.login) };
    return () =>
      f.idp.confirmLoginChange({
        ...base,
        ...codes,
        challengeId: c.challengeId,
        dpopProof: f.proof(me.d),
      });
  };
  const FOURTH = { channel: "sms" as const, login: "+919800000004" };

  it("changing the second login leaves the first alone", async () => {
    const { f, me } = await two();
    await (
      await change(f, me, NEXT, FOURTH)
    )();
    expect((await f.signIn(PHONE)).claims.sub).toBe(me.claims.sub);
    expect((await f.signIn(FOURTH)).claims.sub).toBe(me.claims.sub);
    expect((await f.signIn(NEXT)).claims.sub).not.toBe(me.claims.sub);
  });

  it("changing the first login leaves the second alone; a login cannot become the other one", async () => {
    const { f, me } = await two();
    await (
      await change(f, me, PHONE, FOURTH)
    )();
    expect((await f.signIn(FOURTH)).claims.sub).toBe(me.claims.sub);
    expect((await f.signIn(NEXT)).claims.sub).toBe(me.claims.sub);
    expect(await reason(change(f, me, FOURTH, NEXT))).toBe("login_taken");
  });

  it("a change of a login that was removed meanwhile touches nothing", async () => {
    const { f, me } = await two();
    const confirm = await change(f, me, NEXT, FOURTH);
    await (
      await f.unlink(me, NEXT, PHONE)
    )();
    expect(await reason(confirm())).toMatch(/login|challenge/);
    expect((await f.signIn(PHONE)).claims.sub).toBe(me.claims.sub);
  });

  it("retiring the second login removes only that one; retiring the first closes both", async () => {
    const { f, me } = await two();
    const ref = { tenantId: T, userId: me.claims.sub };
    await f.idp.retireLogin({ ...ref, ...NEXT });
    expect(await f.store.listDevices(T, me.claims.sub)).toEqual([]);
    expect((await f.signIn(PHONE)).claims.sub).toBe(me.claims.sub);
    const { f: g, me: you } = await two();
    await g.idp.retireLogin({ tenantId: T, userId: you.claims.sub, ...PHONE });
    expect(await g.store.secondLogins.ofAccount(T, you.claims.sub)).toBeUndefined();
    expect((await g.signIn(NEXT)).claims.sub).not.toBe(you.claims.sub);
  });

  it("a step-up may use either login", async () => {
    const { f, me } = await two();
    f.wait();
    await f.idp.startStepUp({
      ...NEXT,
      tenantId: T,
      userId: me.claims.sub,
      deviceId: me.claims.deviceId,
      dpopProof: f.proof(me.d),
    });
    expect(f.sent.at(-1)!.to).toBe(NEXT.login);
  });

  it("hints say little", () => {
    expect(loginHint("sms", "+919800000042")).toBe("•••• 0042");
    expect(loginHint("email", "asha@example.test")).toBe("a•••@example.test");
  });
});
