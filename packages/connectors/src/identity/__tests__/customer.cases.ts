// The customer sign-in contract (R1-D-19), one list of cases run on Keycloak (with the extension)
// and on Zitadel: a code by SMS or email, a DPoP-bound session on the device key, requests proved
// by that key only, refresh rotation, sign-out, the resend interval, and one account per tenant.
import { inspect } from "node:util";
import { expect } from "vitest";
import type { CustomerIdentityPort } from "@infrabyx/contracts/ports";
import { jwkThumbprint, randomInt } from "@infrabyx/crypto";
import type { ContractCase } from "@infrabyx/testing";
import { assertCustomerStepUp, customerContacts, customerStepUpChallenge } from "../customer.js";
import type { AccountErasureIdp } from "../account-erasure.js";
import { testDevice, type TestDevice } from "./dpop-device.js";

export interface CustomerCaseContext {
  /** Codes as the customer's phone or mailbox received them, by login. */
  inbox: Map<string, string>;
  /** The IdP binds the access token to the key itself (`cnf.jkt`). */
  nativeBinding: boolean;
  /** Roles a new customer receives in this realm or organisation. */
  roles: readonly string[];
  /** Wait between a wrong and a right code (Keycloak locks a second try within 1 s). */
  pauseMs: number;
}

const API = "https://api.example.test/v1/me";
const phone = () => `+9198${String(randomInt(100_000_000)).padStart(8, "0")}`;
const payload = (jwt: string) =>
  JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;

async function signIn(
  p: CustomerIdentityPort,
  ctx: CustomerCaseContext,
  o: { tenantId?: string; login?: string; channel?: "sms" | "email"; device?: TestDevice } = {},
) {
  const tenantId = o.tenantId ?? "tnt_a";
  const login = o.login ?? phone();
  const channel = o.channel ?? "sms";
  const device = o.device ?? testDevice();
  const t = p.signInProofTarget;
  const ch = await p.startChallenge({
    tenantId,
    channel,
    login,
    dpopProof: device.proof(t.htm, t.htu),
  });
  const code = ctx.inbox.get(login.toLowerCase());
  expect(code).toMatch(/^[0-9]{6}$/);
  const session = await p.verifyChallenge({
    tenantId,
    challengeId: ch.challengeId,
    code: code!,
    dpopProof: device.proof(t.htm, t.htu),
    deviceLabel: "contract phone",
  });
  return { tenantId, login, device, session, challenge: ch };
}

const call = (
  p: CustomerIdentityPort,
  device: TestDevice,
  token: string,
  o: { method?: string; url?: string } = {},
) =>
  p.verifyRequest({
    authorization: `DPoP ${token}`,
    dpopProof: device.proof(o.method ?? "GET", o.url ?? API, { accessToken: token }),
    method: o.method ?? "GET",
    url: o.url ?? API,
  });

/** Run `fn`; if the account's resend interval refuses it, wait the interval out once and retry. */
async function afterResendInterval<T>(fn: () => Promise<T>): Promise<T> {
  return fn().catch(async (e: unknown) => {
    if ((e as { code?: string }).code !== "IPB-SEC-019") throw e;
    const wait = Number(
      (e as { meta?: { retryAfterSeconds?: number } }).meta?.retryAfterSeconds ?? 30,
    );
    await new Promise((r) => setTimeout(r, wait * 1000 + 200));
    return fn();
  });
}

export function customerCases(ctx: CustomerCaseContext): Array<ContractCase<CustomerIdentityPort>> {
  return [
    {
      name: "PR-LD-17 an account is closed and deleted at the IdP, for its own tenant only; the login then opens a new account with a new id",
      async run(p) {
        const { erasureIdp, base } = p as unknown as {
          erasureIdp(): AccountErasureIdp;
          base: {
            store: { erasedAccounts?(tenantId: string, ids: readonly string[]): Promise<string[]> };
          };
        };
        const idp = erasureIdp.call(p);
        const a = await signIn(p, ctx);
        const b = await signIn(p, ctx);
        const id = async (s: typeof a) => (await call(p, s.device, s.session.accessToken)).sub;
        const [mine, other] = [await id(a), await id(b)];
        const seen = await idp.account("tnt_a", mine);
        expect(seen).toMatchObject({ enabled: true });
        expect(Math.abs(seen!.createdAt.getTime() - Date.now())).toBeLessThan(10 * 60_000);
        expect(await idp.account("tnt_a", "11111111-1111-4111-8111-111111111111")).toBeUndefined();
        // A gateway, or a realm that is not there, answers 404 too. That is no "gone".
        const host = p as unknown as { egress?: (...a: unknown[]) => Promise<unknown> };
        if (host.egress) {
          const real = host.egress;
          for (const text of ["<html>404</html>", "", '{"error":"Realm not found."}'])
            try {
              host.egress = async (url, ...rest) =>
                /\/users/.test(String(url))
                  ? {
                      status: 404,
                      headers: new Headers(),
                      body: new TextEncoder().encode(text),
                      text: () => text,
                      json: () => JSON.parse(text) as unknown,
                    }
                  : real.call(p, url, ...rest);
              await expect(idp.account("tnt_a", mine)).rejects.toThrow();
            } finally {
              host.egress = real;
            }
        }
        // Never one of another tenant: not read, not closed, not deleted.
        for (const act of ["account", "disable", "remove"] as const)
          await expect(idp[act]("tnt_b", mine)).rejects.toMatchObject({
            code: expect.stringMatching(/^IPB-/),
          });
        await idp.disable("tnt_a", mine);
        expect(await idp.account("tnt_a", mine)).toMatchObject({ enabled: false });
        await idp.disable("tnt_a", mine);
        await idp.remove("tnt_a", mine);
        expect(await idp.account("tnt_a", mine)).toBeUndefined();
        await idp.disable("tnt_a", mine);
        await idp.remove("tnt_a", mine);
        expect(await idp.account("tnt_a", other)).toMatchObject({ enabled: true });
        expect(await id(b)).toBe(other);
        base.store.erasedAccounts = async (_t, ids) => ids.filter((x) => x === mine);
        try {
          const again = await afterResendInterval(() => signIn(p, ctx, { login: a.login }));
          expect(await id(again)).not.toBe(mine);
        } finally {
          delete base.store.erasedAccounts;
        }
      },
    },
    {
      name: "PR-UDF-034 a login moves with both codes and keeps the account and its devices; the old login, and a retired one, open new accounts",
      async run(p) {
        if (!p.startLoginChange || !p.confirmLoginChange || !p.retireLogin) return;
        const t = p.signInProofTarget;
        const a = await signIn(p, ctx);
        const userId = (await call(p, a.device, a.session.accessToken)).sub;
        const to = phone();
        const change = {
          tenantId: "tnt_a",
          userId,
          channel: "sms" as const,
          currentLogin: a.login,
          newLogin: to,
        };
        const ch = await afterResendInterval(() =>
          p.startLoginChange!({ ...change, dpopProof: a.device.proof(t.htm, t.htu) }),
        );
        const oldCode = ctx.inbox.get(a.login)!;
        const newCode = ctx.inbox.get(to)!;
        expect(oldCode).toMatch(/^[0-9]{6}$/);
        expect(newCode).toMatch(/^[0-9]{6}$/);
        const confirm = (o: { oldCode: string; newCode: string }, device = a.device) =>
          p.confirmLoginChange!({
            ...change,
            ...o,
            challengeId: ch.challengeId,
            dpopProof: device.proof(t.htm, t.htu),
          });
        // Another device key, or one wrong code, is refused; the code is not a sign-in code.
        await expect(confirm({ oldCode, newCode }, testDevice())).rejects.toMatchObject({
          code: "IPB-IDN-001",
        });
        const wrong = newCode === "000000" ? "000001" : "000000";
        await expect(confirm({ oldCode, newCode: wrong })).rejects.toMatchObject({
          meta: { reason: "code" },
        });
        await expect(
          p.verifyChallenge({
            tenantId: "tnt_a",
            challengeId: ch.challengeId,
            code: newCode,
            dpopProof: a.device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ meta: { reason: "challenge" } });
        await confirm({ oldCode, newCode });
        // The device stays signed in to the same account.
        expect((await call(p, a.device, a.session.accessToken)).sub).toBe(userId);
        // The new login now belongs to it: nobody else can move to it.
        const b = await signIn(p, ctx);
        const bId = (await call(p, b.device, b.session.accessToken)).sub;
        await expect(
          afterResendInterval(() =>
            p.startLoginChange!({
              tenantId: "tnt_a",
              userId: bId,
              channel: "sms",
              currentLogin: b.login,
              newLogin: to,
              dpopProof: b.device.proof(t.htm, t.htu),
            }),
          ),
        ).rejects.toMatchObject({ meta: { reason: "login_taken" } });
        // The old login opens a new account.
        const c = await signIn(p, ctx, { login: a.login });
        const cId = (await call(p, c.device, c.session.accessToken)).sub;
        expect(cId).not.toBe(userId);
        // NOTIFY finds each account's own address by its id, and nobody sees it (PR-LD-56).
        const book = customerContacts({ identity: p });
        const find = (ref: string, channel: "sms" | "email" | "whatsapp" = "sms", tid = "tnt_a") =>
          book.resolve({ ref }, channel, { tenantId: tid });
        expect((await find(userId))?.address.open()).toBe(to);
        const found = await find(cId);
        expect(found?.address.open()).toBe(a.login);
        expect(`${inspect(found)}${JSON.stringify(found)}${found!.address}`).not.toContain(a.login);
        expect(await find(cId, "email")).toBeNull();
        expect(await find(cId, "whatsapp")).toBeNull();
        expect(await find(cId, "sms", "tnt_b")).toBeNull();
        expect(await find("00000000-0000-4000-8000-000000000000")).toBeNull();
        // Retiring it signs that account out and frees the login again.
        await p.retireLogin!({ tenantId: "tnt_a", userId: cId, channel: "sms", login: a.login });
        expect(await find(cId)).toBeNull();
        await expect(call(p, c.device, c.session.accessToken)).rejects.toMatchObject({
          code: "IPB-IDN-001",
        });
        const d = await signIn(p, ctx, { login: a.login });
        const dId = (await call(p, d.device, d.session.accessToken)).sub;
        expect([userId, cId]).not.toContain(dId);
      },
    },
    {
      name: "@IPB-02-01 a one-time code by SMS gives a DPoP session bound to the device key",
      async run(p) {
        const { session, device } = await signIn(p, ctx);
        expect(session.tokenType).toBe("DPoP");
        expect(session.device.jkt).toBe(jwkThumbprint(device.jwk));
        expect(session.expiresIn).toBeLessThanOrEqual(300);
        if (ctx.nativeBinding)
          expect((payload(session.accessToken).cnf as { jkt?: string }).jkt).toBe(
            session.device.jkt,
          );
        const claims = await call(p, device, session.accessToken);
        expect(claims).toMatchObject({
          tid: "tnt_a",
          typ: "user",
          mfa: false,
          jkt: session.device.jkt,
          deviceId: session.device.id,
        });
        expect(claims.roles).toEqual([...ctx.roles]);
      },
    },
    {
      name: "a request is refused without DPoP, with another key, a replayed proof or another target",
      async run(p) {
        const { session, device } = await signIn(p, ctx);
        const token = session.accessToken;
        await expect(
          p.verifyRequest({
            authorization: `Bearer ${token}`,
            dpopProof: device.proof("GET", API, { accessToken: token }),
            method: "GET",
            url: API,
          }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "scheme" } });
        await expect(call(p, testDevice(), token)).rejects.toMatchObject({
          code: "IPB-IDN-001",
          meta: { reason: ctx.nativeBinding ? "dpop_jkt" : "device" },
        });
        const proof = device.proof("GET", API, { accessToken: token });
        await p.verifyRequest({
          authorization: `DPoP ${token}`,
          dpopProof: proof,
          method: "GET",
          url: API,
        });
        await expect(
          p.verifyRequest({
            authorization: `DPoP ${token}`,
            dpopProof: proof,
            method: "GET",
            url: API,
          }),
        ).rejects.toMatchObject({ meta: { reason: "dpop_replay" } });
        await expect(
          p.verifyRequest({
            authorization: `DPoP ${token}`,
            dpopProof: device.proof("GET", API, { accessToken: token }),
            method: "POST",
            url: API,
          }),
        ).rejects.toMatchObject({ meta: { reason: "dpop_htm" } });
        await expect(
          p.verifyRequest({
            authorization: `DPoP ${token}`,
            dpopProof: device.proof("GET", API),
            method: "GET",
            url: API,
          }),
        ).rejects.toMatchObject({ meta: { reason: "dpop_ath" } });
      },
    },
    {
      name: "a wrong code is refused, the right one then works; a code is for the key that asked and is used once",
      async run(p) {
        const tenantId = "tnt_a";
        const login = phone();
        const device = testDevice();
        const t = p.signInProofTarget;
        const ch = await p.startChallenge({
          tenantId,
          channel: "sms",
          login,
          dpopProof: device.proof(t.htm, t.htu),
        });
        const code = ctx.inbox.get(login)!;
        const wrong = code === "000000" ? "111111" : "000000";
        await expect(
          p.verifyChallenge({
            tenantId,
            challengeId: ch.challengeId,
            code: wrong,
            dpopProof: device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "code" } });
        await expect(
          p.verifyChallenge({
            tenantId,
            challengeId: ch.challengeId,
            code,
            dpopProof: testDevice().proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "dpop_jkt" } });
        await new Promise((r) => setTimeout(r, ctx.pauseMs));
        const s = await p.verifyChallenge({
          tenantId,
          challengeId: ch.challengeId,
          code,
          dpopProof: device.proof(t.htm, t.htu),
        });
        expect(s.tokenType).toBe("DPoP");
        await expect(
          p.verifyChallenge({
            tenantId,
            challengeId: ch.challengeId,
            code,
            dpopProof: device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "challenge" } });
      },
    },
    {
      name: "@IPB-02-03 refresh rotates the token; the old one is dead; another key revokes the device",
      async run(p) {
        const { tenantId, session, device } = await signIn(p, ctx);
        const t = p.signInProofTarget;
        const next = await p.refreshSession({
          tenantId,
          refreshToken: session.refreshToken,
          dpopProof: device.proof(t.htm, t.htu),
        });
        expect(next.refreshToken).not.toBe(session.refreshToken);
        expect(next.device.id).toBe(session.device.id);
        await call(p, device, next.accessToken);
        await expect(
          p.refreshSession({
            tenantId,
            refreshToken: session.refreshToken,
            dpopProof: device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "refresh" } });
        // The current refresh token with another key: it has left the device, so the device goes.
        await expect(
          p.refreshSession({
            tenantId,
            refreshToken: next.refreshToken,
            dpopProof: testDevice().proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ meta: { reason: "dpop_jkt" } });
        await expect(call(p, device, next.accessToken)).rejects.toMatchObject({
          code: "IPB-IDN-001",
        });
        await expect(
          p.refreshSession({
            tenantId,
            refreshToken: next.refreshToken,
            dpopProof: device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ meta: { reason: "refresh" } });
      },
    },
    {
      name: "@IPB-02-05 unbinding a device refuses its tokens and its refresh and forgets it; closing the account forgets every device",
      async run(p) {
        const a = await signIn(p, ctx);
        const sub = (await call(p, a.device, a.session.accessToken)).sub;
        const signInAgain = () =>
          signIn(p, ctx, { login: a.login, device: testDevice() }).catch(async (e: unknown) => {
            // The resend interval applies per account: wait it out once.
            if ((e as { code?: string }).code !== "IPB-SEC-019") throw e;
            const wait = Number(
              (e as { meta?: { retryAfterSeconds?: number } }).meta?.retryAfterSeconds ?? 30,
            );
            await new Promise((r) => setTimeout(r, wait * 1000 + 200));
            return signIn(p, ctx, { login: a.login, device: testDevice() });
          });
        const b = await signInAgain();
        expect(b.session.device.id).not.toBe(a.session.device.id);
        await p.revokeDevice("tnt_a", sub, a.session.device.id);
        await expect(call(p, a.device, a.session.accessToken)).rejects.toMatchObject({
          code: "IPB-IDN-001",
        });
        const t = p.signInProofTarget;
        await expect(
          p.refreshSession({
            tenantId: "tnt_a",
            refreshToken: a.session.refreshToken,
            dpopProof: a.device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ meta: { reason: "refresh" } });
        await call(p, b.device, b.session.accessToken);
        // Deleted at once (owner answer #86): only the other device is left.
        const list = await p.listDevices("tnt_a", sub);
        expect(list.map((d) => d.id)).toEqual([b.session.device.id]);
        expect(list[0]?.revokedAt).toBeUndefined();
        // PR-EQ-013: signed out everywhere, and the account is the same one at the next sign-in.
        expect(await p.signOutEverywhere!("tnt_a", sub)).toEqual({ signedOut: 1 });
        await expect(call(p, b.device, b.session.accessToken)).rejects.toMatchObject({
          code: "IPB-IDN-001",
        });
        await expect(
          p.refreshSession({
            tenantId: "tnt_a",
            refreshToken: b.session.refreshToken,
            dpopProof: b.device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ meta: { reason: "refresh" } });
        expect(await p.listDevices("tnt_a", sub)).toEqual([]);
        expect(await p.signOutEverywhere!("tnt_a", sub)).toEqual({ signedOut: 0 });
        const c = await signInAgain();
        const mine = await call(p, c.device, c.session.accessToken);
        expect(mine.sub).toBe(sub);
        // PR-OH-40: the ordinary sign-out ends this session as well.
        await p.signOut!(mine);
        await expect(call(p, c.device, c.session.accessToken)).rejects.toMatchObject({
          code: "IPB-IDN-001",
        });
        expect(await p.listDevices("tnt_a", sub)).toEqual([]);
        await p.forgetDevices("tnt_a", sub);
        await expect(call(p, c.device, c.session.accessToken)).rejects.toMatchObject({
          code: "IPB-IDN-001",
        });
        expect(await p.listDevices("tnt_a", sub)).toEqual([]);
      },
    },
    {
      name: "@IPB-02 auth.otp a second code inside the resend interval is IPB-SEC-019 before the IdP is asked",
      async run(p) {
        const login = phone();
        const device = testDevice();
        const t = p.signInProofTarget;
        await p.startChallenge({
          tenantId: "tnt_a",
          channel: "sms",
          login,
          dpopProof: device.proof(t.htm, t.htu),
        });
        const first = ctx.inbox.get(login);
        await expect(
          p.startChallenge({
            tenantId: "tnt_a",
            channel: "sms",
            login,
            dpopProof: device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ code: "IPB-SEC-019", meta: { reason: "resend_interval" } });
        expect(ctx.inbox.get(login)).toBe(first);
      },
    },
    {
      name: "one account per tenant and login; an email login works the same way",
      async run(p) {
        const login = phone();
        const a = await signIn(p, ctx, { tenantId: "tnt_a", login });
        const b = await signIn(p, ctx, { tenantId: "tnt_b", login });
        const ca = await call(p, a.device, a.session.accessToken);
        const cb = await call(p, b.device, b.session.accessToken);
        expect(ca.tid).toBe("tnt_a");
        expect(cb.tid).toBe("tnt_b");
        expect(ca.sub).not.toBe(cb.sub);
        const e = await signIn(p, ctx, {
          channel: "email",
          login: `Asha.${randomInt(1_000_000_000)}@Example.test`,
        });
        expect((await call(p, e.device, e.session.accessToken)).tid).toBe("tnt_a");
      },
    },
    {
      name: "a malformed login or a bad sign-in proof is refused before anything is sent",
      async run(p) {
        const before = ctx.inbox.size;
        const t = p.signInProofTarget;
        await expect(
          p.startChallenge({
            tenantId: "tnt_a",
            channel: "sms",
            login: "98123",
            dpopProof: testDevice().proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "login" } });
        await expect(
          p.startChallenge({
            tenantId: "tnt_a",
            channel: "sms",
            login: phone(),
            dpopProof: testDevice().proof("POST", API),
          }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "dpop_htu" } });
        expect(ctx.inbox.size).toBe(before);
      },
    },
    {
      name: "PR-UDF-056 @IPB-02-01 a stale session must step up with a fresh code on the same device; the age is the step-up's",
      async run(p) {
        if (!p.startStepUp || !p.confirmStepUp) return;
        const t = p.signInProofTarget;
        const policy = { acr: "otp" as const, maxAgeSeconds: 60 };
        const a = await signIn(p, ctx);
        const c0 = await call(p, a.device, a.session.accessToken);
        const userId = c0.sub;
        expect(c0.acr).toBe("otp");
        expect(c0.auth_time).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000) - 60);
        // 61 s after the sign-in the session is stale for this policy: the RFC 9470 answer.
        const later = (c0.auth_time! + 61) * 1000;
        const stale = (() => {
          try {
            assertCustomerStepUp(c0, policy, later);
          } catch (e) {
            return e;
          }
          return null;
        })();
        expect(stale).toMatchObject({
          code: "IPB-SEC-001",
          meta: { step_up: true, customer: true, required_acr: "otp", max_age: 60 },
        });
        expect(customerStepUpChallenge(stale)?.headers["www-authenticate"]).toMatch(
          /^DPoP error="insufficient_user_authentication".*acr_values="otp", max_age=60/,
        );
        const req = {
          tenantId: a.tenantId,
          userId,
          deviceId: a.session.device.id,
          channel: "sms" as const,
          login: a.login,
        };
        // The login the call asks for can be read with the person's own claims (PR-LD-48), and never
        // by somebody who acts for them.
        expect(await p.accountLogin?.(c0)).toEqual({ channel: "sms", login: a.login });
        await expect(
          (async () => p.accountLogin?.({ ...c0, act: { sub: "usr_support", sid: "s_1" } }))(),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "acting" } });
        // Another key cannot start it for this device; nothing is sent.
        const before = ctx.inbox.get(a.login);
        await expect(
          p.startStepUp({ ...req, dpopProof: testDevice().proof(t.htm, t.htu) }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "device" } });
        expect(ctx.inbox.get(a.login)).toBe(before);
        const ch = await afterResendInterval(() =>
          p.startStepUp!({ ...req, dpopProof: a.device.proof(t.htm, t.htu) }),
        );
        const code = ctx.inbox.get(a.login)!;
        expect(code).toMatch(/^[0-9]{6}$/);
        const confirm = (o: { code?: string; deviceId?: string }, device = a.device) =>
          p.confirmStepUp!({
            tenantId: a.tenantId,
            userId,
            deviceId: o.deviceId ?? a.session.device.id,
            challengeId: ch.challengeId,
            code: o.code ?? code,
            dpopProof: device.proof(t.htm, t.htu),
          });
        // Another key, another device session, or a wrong code is refused.
        await expect(confirm({}, testDevice())).rejects.toMatchObject({
          code: "IPB-IDN-001",
          meta: { reason: "dpop_jkt" },
        });
        await expect(confirm({ deviceId: "dev_00000000000000000000000000" })).rejects.toMatchObject(
          { meta: { reason: "challenge" } },
        );
        await expect(
          confirm({ code: code === "000000" ? "000001" : "000000" }),
        ).rejects.toMatchObject({ code: "IPB-IDN-001", meta: { reason: "code" } });
        const done = await confirm({});
        expect(done).toMatchObject({ deviceId: a.session.device.id, acr: "otp" });
        const c1 = await p.verifyRequest({
          authorization: `DPoP ${a.session.accessToken}`,
          dpopProof: a.device.proof("GET", API, { accessToken: a.session.accessToken }),
          method: "GET",
          url: API,
          fresh: true,
        });
        expect(c1.acr).toBe("otp");
        expect(c1.auth_time).toBe(Math.floor(Date.parse(done.authTime) / 1000));
        // The step-up came at least one resend interval after the sign-in, so at the instant the
        // sign-in is stale the step-up is not: the age is the step-up's.
        expect(c1.auth_time!).toBeGreaterThan(c0.auth_time!);
        expect(() => assertCustomerStepUp(c1, policy, later)).not.toThrow();
        // Used once, and never a sign-in code.
        await expect(confirm({})).rejects.toMatchObject({ meta: { reason: "challenge" } });
        await expect(
          p.verifyChallenge({
            tenantId: a.tenantId,
            challengeId: ch.challengeId,
            code,
            dpopProof: a.device.proof(t.htm, t.htu),
          }),
        ).rejects.toMatchObject({ meta: { reason: "challenge" } });
      },
    },
  ];
}
