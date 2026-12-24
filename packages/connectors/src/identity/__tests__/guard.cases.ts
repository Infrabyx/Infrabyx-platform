// PR-LD-18 (R1-D-598): a stranger who knows a login cannot use up the owner's codes and tries, and
// the account's limits of IPB-02 §02.4.6.2 are divided, never raised. Run on both stores.
import { expect, it } from "vitest";
import {
  type ChallengeRecord,
  type CodeAsker,
  type CustomerAuthStore,
  customerIdentitySettings,
} from "../customer.js";

const s = customerIdentitySettings();
const OWNER = "o".repeat(43);
const STRANGER = "x".repeat(43);
const MINUTE = 60_000;
let n = 0;
const next = (prefix: string, length: number) => `${prefix}${String(++n).padStart(length, "0")}`;

export function guardCases(
  store: () => CustomerAuthStore,
  newDevice: () => string,
  tenantId = "tnt_a",
): void {
  const setup = async (o: { device?: boolean; revoked?: "sign_out" | "security" } = {}) => {
    const st = store();
    const t0 = Date.now();
    const userId = next("kc-split-", 4);
    if (o.device !== false) {
      const id = newDevice();
      await st.createDevice({
        id,
        tenantId,
        userId,
        jkt: OWNER,
        idpSession: `s-${userId}`,
        refreshHash: (++n).toString(16).padStart(64, "b"),
        createdAt: t0,
        lastUsedAt: t0,
      });
      if (o.revoked) await st.revokeDevice(tenantId, id, o.revoked, t0);
    }
    const send = async (asker: CodeAsker | undefined, at: number) => {
      const r = await st.reserveSend(tenantId, userId, s, at, asker);
      const c: ChallengeRecord = {
        id: next("c", 21),
        tenantId,
        userId,
        channel: "sms",
        jkt: asker?.jkt ?? STRANGER,
        idpRef: { ...r.guard },
        attempts: 0,
        expiresAt: t0 + 3_600_000,
      };
      await st.saveChallenge(c);
      return c.id;
    };
    const answer = async (id: string, ok: boolean, at: number) => {
      await st.attempt(tenantId, id, s, at);
      await st.settle(tenantId, id, ok, s, at);
    };
    /** Wrong codes until the account refuses; back-offs waited out. How many were counted. */
    const wrongUntilLocked = async (asker: CodeAsker | undefined, from: number) => {
      let at = from;
      let count = 0;
      for (let guard = 0; guard < 60; guard++) {
        let id: string;
        try {
          id = await send(asker, at);
        } catch (e) {
          const m = (e as { meta: { reason: string; retryAfterSeconds: number } }).meta;
          if (m.reason === "locked") return { count, at };
          at += m.retryAfterSeconds * 1000;
          continue;
        }
        for (let i = 0; i < s.attemptsPerCode; i++) {
          try {
            await answer(id, false, at);
            count++;
          } catch (e) {
            const m = (e as { meta: { reason: string; retryAfterSeconds: number } }).meta;
            if (m.reason === "locked") return { count, at };
            at += (m.retryAfterSeconds ?? 0) * 1000;
          }
        }
      }
      throw new Error("never locked");
    };
    const sendsUntilRefused = async (asker: CodeAsker | undefined, from: number) => {
      let count = 0;
      for (let at = from; ; at += 31_000, count++) {
        try {
          await send(asker, at);
        } catch (e) {
          expect(e).toMatchObject({ code: "IPB-SEC-019", meta: { reason: "max_sends" } });
          return { count, at };
        }
      }
    };
    return { t0, send, answer, wrongUntilLocked, sendsUntilRefused };
  };

  it("PR-LD-18: wrong codes by a stranger lock out strangers, not the owner's device", async () => {
    const a = await setup();
    const { count, at } = await a.wrongUntilLocked({ jkt: STRANGER }, a.t0);
    expect(count).toBe(7);
    await expect(a.send({ jkt: "y".repeat(43) }, at + 31_000)).rejects.toMatchObject({
      code: "IPB-SEC-019",
      meta: { reason: "locked" },
    });
    const mine = await a.send({ jkt: OWNER }, at + 31_000);
    await a.answer(mine, true, at + 32_000);
  });

  it("PR-LD-18: the owner's device has what is left of the ten, never ten more", async () => {
    const a = await setup();
    const { at } = await a.wrongUntilLocked({ jkt: STRANGER }, a.t0);
    const mine = await a.send({ jkt: OWNER }, at + 31_000);
    for (let i = 0; i < 3; i++) await a.answer(mine, false, at + 32_000);
    await expect(a.answer(mine, true, at + 33_000)).rejects.toMatchObject({
      meta: { reason: "locked" },
    });
  });

  it("PR-LD-18: a lock by the account's own device holds for everyone", async () => {
    const a = await setup();
    const { count, at } = await a.wrongUntilLocked({ jkt: OWNER }, a.t0);
    expect(count).toBe(10);
    await expect(a.send({ jkt: STRANGER }, at + 31_000)).rejects.toMatchObject({
      meta: { reason: "locked" },
    });
  });

  it("PR-LD-18: codes sent: seven for strangers, the rest of the ten for the owner", async () => {
    const a = await setup();
    const { count, at } = await a.sendsUntilRefused({ jkt: STRANGER }, a.t0);
    expect(count).toBe(7);
    expect((await a.sendsUntilRefused({ jkt: OWNER }, at)).count).toBe(3);
  });

  it("PR-LD-18: one source uses a part of what strangers have; another still gets a code", async () => {
    const a = await setup({ device: false });
    const one = { jkt: STRANGER, source: "198.51.100.7" };
    const { count, at } = await a.sendsUntilRefused(one, a.t0);
    expect(count).toBe(5);
    // A new key does not help the same source.
    await expect(a.send({ ...one, jkt: "z".repeat(43) }, at)).rejects.toMatchObject({
      meta: { reason: "max_sends" },
    });
    const other = { jkt: "y".repeat(43), source: "198.51.100.8" };
    expect((await a.sendsUntilRefused(other, at)).count).toBe(2);
  });

  it("PR-LD-18: a device signed out by its owner is known; one revoked for security is not", async () => {
    const out = await setup({ revoked: "sign_out" });
    expect((await out.sendsUntilRefused({ jkt: OWNER }, out.t0)).count).toBe(10);
    const revoked = await setup({ revoked: "security" });
    expect((await revoked.sendsUntilRefused({ jkt: OWNER }, revoked.t0)).count).toBe(7);
  });

  it("PR-LD-18: the gap between two codes counts for the account as a whole", async () => {
    const a = await setup();
    await a.send({ jkt: STRANGER }, a.t0);
    await expect(a.send({ jkt: OWNER }, a.t0 + 1000)).rejects.toMatchObject({
      meta: { reason: "resend_interval" },
    });
    await a.send({ jkt: OWNER }, a.t0 + MINUTE);
  });

  it("PR-LD-18: a caller that names nobody counts on the account as before", async () => {
    const a = await setup();
    expect((await a.sendsUntilRefused(undefined, a.t0)).count).toBe(10);
    const b = await setup();
    expect((await b.wrongUntilLocked(undefined, b.t0)).count).toBe(10);
  });
}
