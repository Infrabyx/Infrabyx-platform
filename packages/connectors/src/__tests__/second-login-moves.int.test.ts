// A second login whose row moves to a new key while something else happens (R1-D-656).
// what the ledger and the tables hold, and a retirement while the row moves.
import { afterAll, beforeAll, expect, it } from "vitest";
import type { CustomerOtpMessage } from "@infrabyx/contracts";
import { MemoryReplayStore, sha256Hex, type ValueHasher } from "@infrabyx/crypto";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { MemoryRevocationStore } from "../identity/common.js";
import { PgCustomerAuthStore } from "../identity/customer.js";
import { CustomerSignInRetention } from "../identity/customer-retention.js";
import { FakeCustomerIdentity } from "../identity/fake-customer.js";
import { testDevice, type TestDevice } from "../identity/__tests__/dpop-device.js";
import { testHasher } from "../identity/__tests__/hash-mode.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A')",
  );
});
afterAll(async () => db?.end());
const T = "tnt_a";
type Ref = { channel: "sms"; login: string };
const ref = (login: string): Ref => ({ channel: "sms", login });
const plainOf = (l: string) => sha256Hex(`ipb-login:${T}:${l}`);

function world() {
  let now = Date.now();
  const sent: CustomerOtpMessage[] = [];
  const store = new PgCustomerAuthStore({
    kernel: db.kernel,
    audit: db.audit,
    context: (t) => withTenant(t),
    now: () => now,
  });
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
  const make = (hasher?: ValueHasher) =>
    Object.create(first, {
      base: { value: { ...base, ...(hasher ? { hasher } : {}) } },
      n: {
        get: () => (first as unknown as { n: number }).n,
        set: (v: number) => void ((first as unknown as { n: number }).n = v),
      },
    }) as FakeCustomerIdentity;
  const t = first.signInProofTarget;
  const proof = (d: TestDevice) => d.proof(t.htm, t.htu, { iat: Math.floor(now / 1000) });
  const code = (l: string) => sent.findLast((m) => m.to === l)!.code;
  const ask = async (p: FakeCustomerIdentity, r: Ref) => {
    now += 61_000;
    const d = testDevice();
    const c = await p.startChallenge({
      tenantId: T,
      ...r,
      source: "203.0.113.7",
      dpopProof: proof(d),
    });
    const mine = code(r.login);
    return async () => {
      const s = await p.verifyChallenge({
        tenantId: T,
        challengeId: c.challengeId,
        code: mine,
        dpopProof: proof(d),
      });
      const q = await db.admin.query<{ user_id: string }>(
        "select user_id from connectors.customer_device where id = $1",
        [s.device.id],
      );
      return { d, claims: { tid: T, sub: q.rows[0]!.user_id, deviceId: s.device.id } };
    };
  };
  const signIn = async (p: FakeCustomerIdentity, r: Ref) => (await ask(p, r))();
  const link = async (
    p: FakeCustomerIdentity,
    me: Awaited<ReturnType<typeof signIn>>,
    current: Ref,
    added: Ref,
  ) => {
    now += 61_000;
    const b = { claims: me.claims, current, added };
    const c = await p.startLoginLink({ ...b, dpopProof: proof(me.d) });
    await p.confirmLoginLink({
      ...b,
      challengeId: c.challengeId,
      currentCode: code(current.login),
      addedCode: code(added.login),
      dpopProof: proof(me.d),
    });
  };
  return { store, make, ask, signIn, link };
}

it("two proofs at once move the row once, both sign in, and the guard of 0019 lets it", async () => {
  const w = world();
  const [A, B] = ["+919700000001", "+919700000002"];
  const me = await w.signIn(w.make(), ref(A));
  await w.link(w.make(), me, ref(A), ref(B));
  const keyed = w.make(testHasher());
  const [x, y] = [await w.ask(keyed, ref(B)), await w.ask(keyed, ref(B))];
  const both = await Promise.all([x(), y()]);
  expect(both.map((r) => r.claims.sub)).toEqual([me.claims.sub, me.claims.sub]);
  const row = await w.store.secondLogins.ofAccount(T, me.claims.sub);
  expect(row!.loginHash).toBe(testHasher().index(T, plainOf(B)).value);
  expect(row!.confirmedAt).toBeDefined();
});

it("a second login retired while its holder signs in is gone (PostgreSQL)", async () => {
  const w = world();
  const [A, B] = ["+919700000011", "+919700000012"];
  const me = await w.signIn(w.make(), ref(A));
  await w.link(w.make(), me, ref(A), ref(B));
  const keyed = w.make(testHasher());
  const prove = await w.ask(keyed, ref(B));
  const list = w.store.listDevices.bind(w.store);
  let once = true;
  w.store.listDevices = async (...a) => {
    const r = await list(...a);
    if (once) {
      once = false;
      await prove();
    }
    return r;
  };
  await keyed.retireLogin({ tenantId: T, userId: me.claims.sub, ...ref(B) });
  expect((await w.signIn(keyed, ref(B))).claims.sub).not.toBe(me.claims.sub);
});

it("with a key no table and no ledger entry holds a guessable hash, also after the clean-up", async () => {
  const w = world();
  const [A, B] = ["+919700000021", "+919700000022"];
  const keyed = w.make(testHasher());
  const me = await w.signIn(keyed, ref(A));
  await w.link(keyed, me, ref(A), ref(B));
  await w.signIn(keyed, ref(B));
  const guesses = [A, B].flatMap((n) => {
    const h = [plainOf(n), sha256Hex(`ipb-code-to:${n}`)];
    return [
      ...h,
      ...h.map((x) => sha256Hex(`customer:login-to:${x}`)),
      ...["login", "named"].map((u) => sha256Hex(`customer:code-to:${u}:${h[1]}`)),
    ];
  });
  guesses.push(sha256Hex(`customer-source:${me.claims.sub}:203.0.113.7`));
  const look = async () => {
    const hits: string[] = [];
    for (const t of [
      "audit.ledger",
      "connectors.customer_otp_guard",
      "connectors.customer_otp_challenge",
      "connectors.customer_second_login",
      "connectors.customer_device",
    ])
      for (const r of (
        await db.admin.query<{ j: string }>(`select row_to_json(x)::text as j from ${t} x`)
      ).rows)
        if (guesses.some((g) => r.j.includes(g))) hits.push(`${t}: ${r.j.slice(0, 200)}`);
    return hits;
  };
  expect(await look()).toEqual([]);
  await db.admin.query(
    "update connectors.customer_otp_guard set window_start = window_start - interval '2 days', last_send_at = last_send_at - interval '2 days'",
  );
  for (const t of [T, "tnt_platform"])
    await new CustomerSignInRetention({ store: w.store, now: () => Date.now() + 7_200_000 })
      .purgeTenant(t)
      .catch(() => undefined);
  expect(await look()).toEqual([]);
});
