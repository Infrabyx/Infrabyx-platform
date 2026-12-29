// Proving a contact point (PR-EQ-012; R1-D-556).
import { describe, expect, it } from "vitest";
import { SealedAddress, type CustomerOtpMessage } from "@infrabyx/contracts";
import { ContactVerification } from "../contact-verification.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { hashMode } from "./hash-mode.js";

const me = {
  tenantId: "tnt_a",
  principalId: "usr_1",
  session: "s-1",
  channel: "email" as const,
  address: "Asha@Example.test ",
};
function setup() {
  let now = Date.UTC(2026, 11, 23);
  const sent: CustomerOtpMessage[] = [];
  const store = new MemoryCustomerAuthStore();
  const v = new ContactVerification({
    store,
    sender: { send: async (m) => void sent.push(m) },
    now: () => now,
    ...hashMode,
  });
  return { v, store, sent, pass: (s: number) => (now += s * 1000), at: () => now };
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { meta?: { reason?: string } }) => e.meta?.reason ?? String(e),
  );
const wrong = (code: string) => (code === "000000" ? "000001" : "000000");

describe("ContactVerification", () => {
  it("proves an address once and says what the code is for", async () => {
    const { v, sent, store, at } = setup();
    const c = await v.start(me);
    expect(sent[0]).toMatchObject({ to: "asha@example.test", purpose: "contact", userId: "usr_1" });
    // Neither the address nor the code is stored.
    const kept = JSON.stringify(await store.getChallenge("tnt_a", c.challengeId));
    expect(kept).not.toMatch(/asha|usr_1/i);
    expect(kept).not.toContain(sent[0]!.code);
    const done = { ...me, challengeId: c.challengeId, code: sent[0]!.code };
    expect(await v.confirm(done)).toEqual({
      channel: "email",
      address: "asha@example.test",
      verifiedAt: new Date(at()).toISOString(),
    });
    expect(await reason(v.confirm(done))).toBe("challenge");
  });

  it("refuses another person, session, address, tenant and an old code", async () => {
    const { v, sent, pass } = setup();
    const c = await v.start(me);
    const ok = { ...me, challengeId: c.challengeId, code: sent[0]!.code };
    for (const other of [
      { principalId: "usr_2" },
      { session: "s-2" },
      { tenantId: "tnt_b" },
      { channel: "sms" as const, address: "+919800000001" },
    ])
      expect(await reason(v.confirm({ ...ok, ...other }))).toBe("challenge");
    expect(await reason(v.confirm({ ...ok, address: "other@example.test" }))).toBe("code");
    pass(3600);
    expect(await reason(v.confirm(ok))).toBe("challenge");
  });

  it("limits codes per person and per address, apart from sign-in", async () => {
    const { v, sent, store } = setup();
    await v.start(me);
    expect(await reason(v.start({ ...me, address: "b@example.test" }))).toBe("resend_interval");
    expect(await reason(v.start({ ...me, principalId: "usr_2" }))).toBe("resend_interval");
    expect(sent).toHaveLength(1);
    // The sign-in guard of the same person is untouched.
    const { customerIdentitySettings } = await import("../customer.js");
    await store.reserveSend("tnt_a", "usr_1", customerIdentitySettings(), Date.UTC(2026, 11, 23));
  });

  it("wrong codes use the code up", async () => {
    const { v, sent } = setup();
    const c = await v.start(me);
    const bad = { ...me, challengeId: c.challengeId, code: wrong(sent[0]!.code) };
    const seen: Array<string | null> = [];
    for (let i = 0; i < 7; i++) seen.push(await reason(v.confirm(bad)));
    expect(seen[0]).toBe("code");
    expect(seen.at(-1)).not.toBe("code");
    expect(await reason(v.confirm({ ...bad, code: sent[0]!.code }))).not.toBeNull();
  });

  it("refuses what is not an address", async () => {
    const { v } = setup();
    expect(await reason(v.start({ ...me, address: "nobody" }))).toBe("address");
    expect(await reason(v.start({ ...me, channel: "sms", address: "98000" }))).toBe("address");
    await expect(v.start({ ...me, session: "" })).rejects.toThrow(RangeError);
  });

  it("PR-LD-30: one address gets no more codes because several workspaces ask", async () => {
    const { v, sent, pass } = setup();
    await v.start(me);
    // Another workspace need not wait for the first one's interval: only the number counts.
    await v.start({ ...me, tenantId: "tnt_b", principalId: "usr_9" });
    let sends = 2;
    for (let i = 0; i < 30; i++) {
      pass(31);
      const r = await reason(v.start({ ...me, tenantId: `tnt_${i}`, principalId: `usr_x${i}` }));
      if (r === "max_sends") break;
      expect(r).toBeNull();
      sends++;
    }
    expect(sends).toBe(10);
    // Another address is not affected, and an asker who is refused uses up nothing of the address.
    await v.start({ ...me, tenantId: "tnt_b", principalId: "usr_8", address: "c@example.test" });
    pass(601);
    await v.start(me);
    for (let i = 0; i < 20; i++) expect(await reason(v.start(me))).toBe("resend_interval");
    await v.start({ ...me, tenantId: "tnt_b", principalId: "usr_9" });
    expect(sent.filter((m) => m.to === "asha@example.test")).toHaveLength(12);
  });

  it("PR-LD-30: wrong codes at the same moment do not pass the back-off", async () => {
    const { v, sent, store } = setup();
    const tried: string[] = [];
    const attempt = store.attempt.bind(store);
    store.attempt = async (...a) => {
      const r = await attempt(...a);
      tried.push(a[1]);
      // Every try is admitted before the first one is answered.
      await new Promise((done) => setTimeout(done, 5));
      return r;
    };
    const s = { ...me, session: "s-1" };
    const c = await v.start(s);
    const bad = { ...s, challengeId: c.challengeId, code: wrong(sent[0]!.code) };
    const strict = new ContactVerification({
      store,
      sender: { send: async () => undefined },
      settings: { backoffAfterFailures: 1 },
      now: () => Date.UTC(2026, 11, 23),
    });
    const all = await Promise.all(Array.from({ length: 5 }, () => reason(strict.confirm(bad))));
    expect(all.filter((r) => r === "code")).toHaveLength(1);
    expect(all.filter((r) => r === "backoff")).toHaveLength(4);
    expect(tried).toHaveLength(1);
  });
});

describe("a code to an account whose address the product does not know (PR-LD-65)", () => {
  const letter = {
    tenantId: "tnt_a",
    ref: "acc_1",
    session: "let_1:b1",
    channel: "email" as const,
  };
  function account(address: string | null = "asha@example.test") {
    const at = { address };
    const sent: CustomerOtpMessage[] = [];
    const store = new MemoryCustomerAuthStore();
    const v = new ContactVerification({
      store,
      sender: { send: async (m) => void sent.push(m) },
      accounts: {
        resolve: async ({ ref }, channel, t) =>
          at.address && ref === "acc_1" && channel === "email" && t?.tenantId === "tnt_a"
            ? { address: new SealedAddress(at.address) }
            : null,
      },
      ...hashMode,
    });
    return { v, sent, store, at };
  }

  it("sends it, takes it once, and never names the address", async () => {
    const { v, sent } = account();
    const c = await v.startForAccount({ ...letter, locale: "hi" });
    expect(sent[0]).toMatchObject({ to: "asha@example.test", purpose: "letter", userId: "acc_1" });
    expect(sent[0]!.locale).toBe("hi");
    const done = { ...letter, challengeId: c.challengeId, code: sent[0]!.code };
    expect(await reason(v.confirmForAccount({ ...done, code: wrong(done.code) }))).toBe("code");
    expect(await reason(v.confirmForAccount({ ...done, session: "let_2:b1" }))).toBe("challenge");
    const ok = await v.confirmForAccount(done);
    expect(ok).toEqual({ channel: "email", verifiedAt: expect.any(String) });
    expect(JSON.stringify([c, ok])).not.toContain("asha");
    expect(await reason(v.confirmForAccount(done))).toBe("challenge");
  });

  it("is no code for a contact point, and the other way round", async () => {
    const { v, sent } = account();
    const c = await v.startForAccount(letter);
    const point = {
      ...me,
      principalId: letter.ref,
      session: letter.session,
      address: "asha@example.test",
    };
    const code = { challengeId: c.challengeId, code: sent[0]!.code };
    expect(await reason(v.confirm({ ...point, ...code }))).toBe("challenge");
    const b = account();
    const d = await b.v.start(point);
    expect(
      await reason(
        b.v.confirmForAccount({ ...letter, challengeId: d.challengeId, code: b.sent[0]!.code }),
      ),
    ).toBe("challenge");
  });

  it("refuses an account without an address, and a code whose address has changed", async () => {
    const none = account(null);
    expect(await reason(none.v.startForAccount(letter))).toBe("no_address");
    const { v, sent, at } = account();
    const c = await v.startForAccount(letter);
    const done = { ...letter, challengeId: c.challengeId, code: sent[0]!.code };
    at.address = "new@example.test";
    expect(await reason(v.confirmForAccount(done))).toBe("code");
    at.address = null;
    expect(await reason(v.confirmForAccount(done))).toBe("challenge");
    await expect(setup().v.startForAccount(letter)).rejects.toThrow(/accounts/);
  });

  it("counts for the account and for its address", async () => {
    const { v } = account();
    await v.startForAccount(letter);
    expect(await reason(v.startForAccount({ ...letter, session: "let_2:b2" }))).toBe(
      "resend_interval",
    );
  });
});
