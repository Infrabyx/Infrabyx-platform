// Stored hashes under the tenant's key (PR-EQ-064, PR-OH-44; R1-D-656): every suite of customer
// sign-in once more with a key, and what a reader of the store can find out.
import { describe, expect, it } from "vitest";
import type { CustomerOtpMessage } from "@infrabyx/contracts";
import { MemoryReplayStore, sha256Hex, type ValueHasher } from "@infrabyx/crypto";
import { MemoryRevocationStore } from "../common.js";
import { ContactVerification } from "../contact-verification.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { FakeCustomerIdentity } from "../fake-customer.js";
import { testDevice, type TestDevice } from "./dpop-device.js";
import { firstStep, hashMode, nextKeyKnown, testHasher } from "./hash-mode.js";

hashMode.hasher = testHasher();
await import("./second-login.test.js");
await import("./contact-verification.test.js");
await import("./customer-factors.test.js");

const T = "tnt_a";
const PHONE = { channel: "sms" as const, login: "+919800000001" };
const NEW = { channel: "sms" as const, login: "+919800000002" };

type Ref = { channel: "sms"; login: string };

function world() {
  let now = Date.now();
  const sent: CustomerOtpMessage[] = [];
  const store = new MemoryCustomerAuthStore();
  /** Everything the store was given, as a reader of its tables would see it. */
  const seen: string[] = [];
  const watched = new Proxy(store, {
    get: (o, k) => {
      const v = Reflect.get(o, k) as unknown;
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        seen.push(JSON.stringify(a));
        return (v as (...x: unknown[]) => unknown).apply(o, a);
      };
    },
  });
  const base = {
    appEnv: "dev" as const,
    store: watched,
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
  /** A replica with these keys: the same accounts, so everything but its options is the first one's. */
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
  const signIn = async (p: FakeCustomerIdentity, r: Ref) => {
    now += 61_000;
    const d = testDevice();
    const c = await p.startChallenge({
      tenantId: T,
      ...r,
      source: "203.0.113.7",
      dpopProof: proof(d),
    });
    const s = await p.verifyChallenge({
      tenantId: T,
      challengeId: c.challengeId,
      code: code(r.login),
      dpopProof: proof(d),
    });
    const devices = (store as unknown as { devices: Map<string, { id: string; userId: string }> })
      .devices;
    const dev = [...devices.values()].find((x) => x.id === s.device.id)!;
    return { d, claims: { tid: T, sub: dev.userId, deviceId: dev.id } };
  };
  type Me = Awaited<ReturnType<typeof signIn>>;
  const link = async (p: FakeCustomerIdentity, me: Me, current: Ref, added: Ref) => {
    now += 61_000;
    const base = { claims: me.claims, current, added };
    const c = await p.startLoginLink({ ...base, dpopProof: proof(me.d) });
    const [currentCode, addedCode] = [code(current.login), code(added.login)];
    return () =>
      p.confirmLoginLink({
        ...base,
        challengeId: c.challengeId,
        currentCode,
        addedCode,
        dpopProof: proof(me.d),
      });
  };
  const unlink = async (p: FakeCustomerIdentity, me: Me, removed: Ref, stays: Ref) => {
    now += 61_000;
    const base = { claims: me.claims, removed, stays };
    const c = await p.startLoginUnlink({ ...base, dpopProof: proof(me.d) });
    return p.confirmLoginUnlink({
      ...base,
      challengeId: c.challengeId,
      code: code(stays.login),
      dpopProof: proof(me.d),
    });
  };
  return {
    make,
    watched,
    sent,
    seen,
    signIn,
    link,
    unlink,
    proof,
    code,
    now: () => now,
    wait: (ms: number) => void (now += ms),
  };
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { meta?: { reason?: string } }) => e.meta?.reason ?? String(e),
  );

describe("what the store is given", () => {
  /** What someone who tries every number computes: each plain hash used here, and each once more. */
  const guesses = (number: string) => [
    sha256Hex(`ipb-login:${T}:${number}`),
    sha256Hex(`ipb-code-to:${number}`),
    sha256Hex(`ipb-contact-address:${JSON.stringify([T, number])}`),
  ];
  const run = async (hasher?: ValueHasher) => {
    const w = world();
    const idp = w.make(hasher);
    const me = await w.signIn(idp, PHONE);
    await (
      await w.link(idp, me, PHONE, NEW)
    )();
    const v = new ContactVerification({
      store: w.watched,
      sender: { send: async (m) => void w.sent.push(m) },
      now: w.now,
      ...(hasher ? { hasher } : {}),
    });
    await v.start({
      tenantId: T,
      principalId: "usr_1",
      session: "s",
      ...PHONE,
      address: NEW.login,
    });
    return w.seen.join("\n");
  };

  it("holds no hash that a list of all numbers gives away", async () => {
    const all = [...guesses(PHONE.login), ...guesses(NEW.login)];
    // The guesses are the right ones: without a key they are found.
    const plain = await run();
    expect(all.filter((g) => plain.includes(g)).length).toBeGreaterThanOrEqual(5);
    const kept = await run(testHasher());
    expect(all.filter((g) => kept.includes(g))).toEqual([]);
    expect(kept).not.toContain("203.0.113.7");
  });
});

describe("rows from before the key", () => {
  it("lead to their account, cannot be taken by another one, and can be removed", async () => {
    const w = world();
    const before = w.make();
    const me = await w.signIn(before, PHONE);
    await (
      await w.link(before, me, PHONE, NEW)
    )();

    for (const p of [w.make(testHasher()), w.make(testHasher("2", "1"))])
      expect((await w.signIn(p, NEW)).claims.sub).toBe(me.claims.sub);
    // The row moved to key 2 with that sign-in, so the replicas know key 2 from here on.
    const now = w.make(testHasher("2", "1"));
    const other = await w.signIn(now, { channel: "sms", login: "+919800000009" });
    const take = await w.link(now, other, { channel: "sms", login: "+919800000009" }, NEW);
    expect(await reason(take())).toBe("login_taken");
    await w.unlink(now, me, NEW, PHONE);
    expect((await w.signIn(now, NEW)).claims.sub).not.toBe(me.claims.sub);
  });

  it("a login kept under the previous key is found after a rotation, and retired", async () => {
    const w = world();
    const one = w.make(testHasher("1"));
    const me = await w.signIn(one, PHONE);
    await (
      await w.link(one, me, PHONE, NEW)
    )();
    const two = w.make(testHasher("2", "1"));
    expect((await w.signIn(two, NEW)).claims.sub).toBe(me.claims.sub);
    await two.retireLogin({ tenantId: T, userId: me.claims.sub, ...NEW });
    expect((await w.signIn(two, NEW)).claims.sub).not.toBe(me.claims.sub);
  });

  it("a link made at the same moment as one of a replica that still writes plain hashes is undone", async () => {
    const w = world();
    const keyed = w.make(testHasher());
    const plain = w.make(firstStep());
    const a = await w.signIn(plain, PHONE);
    const b = await w.signIn(keyed, { channel: "sms", login: "+919800000009" });
    const linkA = await w.link(plain, a, PHONE, NEW);
    const linkB = await w.link(keyed, b, { channel: "sms", login: "+919800000009" }, NEW);
    // The other replica's row is written after this one looked and before it writes its own.
    const second = w.watched.secondLogins!;
    const link = second.link.bind(second);
    second.link = async (t, r) => {
      second.link = link;
      await linkA();
      return link(t, r);
    };
    expect(await reason(linkB())).toBe("login_taken");
    for (const p of [keyed, plain]) expect((await w.signIn(p, NEW)).claims.sub).toBe(a.claims.sub);
  });
});

describe("the steps of a deployment", () => {
  const NINE = { channel: "sms" as const, login: "+919800000009" };
  const plainOf = (login: string) => sha256Hex(`ipb-login:${T}:${login}`);
  /** `me` signed in with PHONE at `p` and added NEW. */
  const linked = async (w: ReturnType<typeof world>, p: FakeCustomerIdentity) => {
    const me = await w.signIn(p, PHONE);
    await (
      await w.link(p, me, PHONE, NEW)
    )();
    return me;
  };
  const rowOf = async (w: ReturnType<typeof world>, sub: string) =>
    (await w.watched.secondLogins!.ofAccount(T, sub))!.loginHash;

  it("a replica of the first step finds what one of the second step wrote", async () => {
    const w = world();
    const me = await linked(w, w.make(testHasher()));
    expect((await w.signIn(w.make(firstStep()), NEW)).claims.sub).toBe(me.claims.sub);
  });

  it("the first step still writes the plain hash, which the release before finds", async () => {
    const w = world();
    const me = await linked(w, w.make(firstStep()));
    expect(await rowOf(w, me.claims.sub)).toBe(plainOf(NEW.login));
    expect((await w.signIn(w.make(), NEW)).claims.sub).toBe(me.claims.sub);
  });

  it("a replica that knows the next key finds what the next one wrote", async () => {
    const w = world();
    const me = await linked(w, w.make(testHasher("2", "1")));
    expect((await w.signIn(w.make(nextKeyKnown("1", "2")), NEW)).claims.sub).toBe(me.claims.sub);
  });

  it("one login is never confirmed on two accounts, whichever step confirms first", async () => {
    for (const [first, second] of [
      [testHasher(), firstStep()],
      [firstStep(), testHasher()],
      [testHasher("2", "1"), nextKeyKnown("1", "2")],
      [nextKeyKnown("1", "2"), testHasher("2", "1")],
    ] as const) {
      const w = world();
      const [p, q] = [w.make(first), w.make(second)];
      const a = await w.signIn(p, PHONE);
      const b = await w.signIn(q, NINE);
      const linkA = await w.link(p, a, PHONE, NEW);
      const linkB = await w.link(q, b, NINE, NEW);
      await linkA();
      expect(await reason(linkB())).toBe("login_taken");
    }
  });

  it("a proven sign-in moves the row to today's key, so it outlives every later key", async () => {
    const w = world();
    const me = await linked(w, w.make());
    for (const keys of [["1"], ["2", "1"], ["3", "2"], ["4", "3"]] as const) {
      const p = w.make(testHasher(...keys));
      expect((await w.signIn(p, NEW)).claims.sub).toBe(me.claims.sub);
      expect(await rowOf(w, me.claims.sub)).toBe(
        testHasher(keys[0]).index(T, plainOf(NEW.login)).value,
      );
    }
  });

  it("a sign-in is good when another one moved the row between its code and its proof", async () => {
    const w = world();
    const me = await linked(w, w.make());
    const p = w.make(testHasher());
    const second = w.watched.secondLogins!;
    const byLogin = second.byLogin.bind(second);
    let calls = 0;
    // The row moves just before the proof is checked (the last look-up under the old hash).
    second.byLogin = async (t, h) => {
      const row = await byLogin(t, h);
      if (row && h === plainOf(NEW.login) && ++calls === 3) {
        await second.replace(t, h, {
          ...row,
          loginHash: testHasher().index(t, plainOf(NEW.login)).value,
        });
        return undefined;
      }
      return row;
    };
    expect((await w.signIn(p, NEW)).claims.sub).toBe(me.claims.sub);
    expect(calls).toBe(3);
  });

  it("a link that stopped half-way does not hide the account's row under another form", async () => {
    const w = world();
    const me = await linked(w, w.make());
    await w.watched.secondLogins!.link(T, {
      loginHash: testHasher().index(T, plainOf(NEW.login)).value,
      userId: "other",
      channel: "sms",
      hint: "x",
      linkedAt: w.now() - 200_000,
    });
    expect((await w.signIn(w.make(testHasher()), NEW)).claims.sub).toBe(me.claims.sub);
  });

  it("no code can be found from its row by trying all of them", async () => {
    const w = world();
    const v = new ContactVerification({
      store: w.watched,
      sender: { send: async (m) => void w.sent.push(m) },
      now: w.now,
      hasher: testHasher(),
    });
    const to = { tenantId: T, principalId: "usr_1", session: "s", ...PHONE, address: NEW.login };
    const c = await v.start(to);
    const { salt, code } = (await w.watched.getChallenge(T, c.challengeId))!.idpRef;
    const sent = w.sent.at(-1)!.code;
    expect(code).not.toBe(sha256Hex(`ipb-contact-code:${JSON.stringify([salt, sent])}`));
    expect(await v.confirm({ ...to, challengeId: c.challengeId, code: sent })).toMatchObject({
      address: NEW.login,
    });
  });

  it("a change of the second login that cannot be checked to the end changes nothing", async () => {
    const w = world();
    const p = w.make(testHasher());
    const me = await linked(w, p);
    const to = "+919800000003";
    const ids = { tenantId: T, userId: me.claims.sub, channel: "sms" as const };
    const logins = { currentLogin: NEW.login, newLogin: to };
    w.wait(61_000);
    const c = await p.startLoginChange({ ...ids, ...logins, dpopProof: w.proof(me.d) });
    const second = w.watched.secondLogins!;
    const replace = second.replace.bind(second);
    // Another account begins to add the same login under the plain form just after the row changed.
    second.replace = async (...a) => {
      second.replace = replace;
      const done = await replace(...a);
      const row = { userId: "other", channel: "sms" as const, hint: "x", linkedAt: w.now() };
      await second.link(T, { ...row, loginHash: plainOf(to) });
      return done;
    };
    const confirm = p.confirmLoginChange({
      ...ids,
      ...logins,
      challengeId: c.challengeId,
      oldCode: w.code(NEW.login),
      newCode: w.code(to),
      dpopProof: w.proof(me.d),
    });
    expect(await reason(confirm)).toBe("busy");
    expect((await w.signIn(p, NEW)).claims.sub).toBe(me.claims.sub);
  });
});
