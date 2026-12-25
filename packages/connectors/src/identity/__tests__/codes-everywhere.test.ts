// One address gets a limited number of codes over all workspaces together, for every kind of
// customer code (OWNER-QUESTIONS #357, R1-D-629). The device a customer signs in with is not a
// stranger, and a refusal says the same whatever is known of the address.
import { describe, expect, it } from "vitest";
import { IpbError } from "@infrabyx/contracts/errors";
import { MemoryReplayStore } from "@infrabyx/crypto";
import { dpopTestDevice } from "@infrabyx/crypto/dpop-test";
import { MemoryRevocationStore } from "../common.js";
import { ContactVerification } from "../contact-verification.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { FakeCustomerIdentity } from "../fake-customer.js";

const login = "+919800000042";

const setup = () => {
  let now = Date.UTC(2026, 11, 25);
  const store = new MemoryCustomerAuthStore();
  const sent: string[] = [];
  const sender = { send: async (m: { to: string }) => void sent.push(m.to) };
  const clock = () => now;
  const idp = new FakeCustomerIdentity({
    appEnv: "dev",
    store,
    replay: new MemoryReplayStore(),
    revocations: new MemoryRevocationStore(),
    sender,
    now: clock,
    emailCapture: true,
  });
  const contact = new ContactVerification({ store, sender, now: clock });
  const t = idp.signInProofTarget;
  type Device = ReturnType<typeof dpopTestDevice>;
  const proof = (d: Device) => d.proof({ htm: t.htm, htu: t.htu, iat: Math.floor(now / 1000) });
  const start = (tenantId: string, to = login, d: Device = dpopTestDevice()) =>
    idp.startChallenge({ tenantId, channel: "sms", login: to, dpopProof: proof(d) });
  const signIn = async (tenantId: string, to = login) => {
    const d = dpopTestDevice();
    const c = await start(tenantId, to, d);
    const session = await idp.verifyChallenge({
      tenantId,
      challengeId: c.challengeId,
      code: idp.lastCode(tenantId, to)!,
      dpopProof: proof(d),
    });
    return { d, userId: (await claimsOf(session.accessToken, d)).sub };
  };
  const claimsOf = (accessToken: string, d: Device) =>
    idp.verifyRequest({
      authorization: `DPoP ${accessToken}`,
      dpopProof: d.proof({
        htm: "GET",
        htu: "https://api.example.test/x",
        accessToken,
        iat: Math.floor(now / 1000),
      }),
      method: "GET",
      url: "https://api.example.test/x",
    });
  return { idp, contact, sent, proof, start, signIn, pass: (s: number) => (now += s * 1000) };
};

/** Everything a caller can read of a refusal. */
const told = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: IpbError) => ({ code: e.code, message: e.message, meta: e.meta }),
  );
const refused = { code: "IPB-SEC-019", meta: { reason: "max_sends", retryAfterSeconds: 600 } };

describe("codes to one address over all workspaces (#357)", () => {
  it("sign-in: thirty in ten minutes, however many workspaces ask", async () => {
    const x = setup();
    const all = [];
    for (let i = 0; i < 40; i++) all.push(await told(x.start(`tnt_${i}`)));
    expect(all.slice(0, 30)).toEqual(Array(30).fill(null));
    for (const r of all.slice(30)) expect(r).toMatchObject(refused);
    expect(x.sent).toHaveLength(30);
    // Another address is not affected, and the window ends.
    expect(await told(x.start("tnt_0", "+919800000043"))).toBeNull();
    x.pass(601);
    expect(await told(x.start("tnt_99"))).toBeNull();
  });

  it("ten requests do not keep a customer out, and thirty do not keep out the known device", async () => {
    const x = setup();
    const { d } = await x.signIn("tnt_home");
    x.pass(601);
    for (let i = 0; i < 10; i++) await x.start(`tnt_${i}`);
    expect(await told(x.start("tnt_home"))).toBeNull(); // a new phone of theirs
    for (let i = 10; i < 40; i++) await told(x.start(`tnt_${i}`));
    x.pass(31);
    expect(await told(x.start("tnt_home"))).toMatchObject(refused);
    x.pass(31); // the interval between two codes of the account
    expect(await told(x.start("tnt_home", login, d))).toBeNull();
  });

  it("a refusal is the same with an account, without one, and with accounts elsewhere", async () => {
    const x = setup();
    await x.signIn("tnt_home");
    const none = "+919800000044";
    for (let i = 0; i < 40; i++) {
      await told(x.start(`tnt_${i}`));
      await told(x.start(`tnt_${i}`, none));
      x.pass(1);
    }
    const a = await told(x.start("tnt_home"));
    expect(a).toMatchObject(refused);
    expect(await told(x.start("tnt_new"))).toEqual(a);
    expect(await told(x.start("tnt_new", none))).toEqual(a);
  });

  it("a request that the workspace refuses uses up none of the address's codes", async () => {
    const x = setup();
    const point = (tenantId: string, principalId: string) => ({
      tenantId,
      principalId,
      session: "s1",
      channel: "sms" as const,
      address: "+919800000045",
    });
    // Another person of the workspace asks again within the interval: refused by the workspace.
    await x.contact.start(point("tnt_a", "usr_0"));
    for (let i = 1; i <= 12; i++)
      expect(await told(x.contact.start(point("tnt_a", `usr_${i}`)))).not.toBeNull();
    for (let i = 1; i <= 9; i++)
      expect(await told(x.contact.start(point(`tnt_${i}`, "usr_z")))).toBeNull();
    expect(await told(x.contact.start(point("tnt_10", "usr_z")))).toMatchObject(refused);
  });

  it("a login change, an e-mail address and a contact point share the ten of a named address", async () => {
    const x = setup();
    const email = "asha@example.test";
    let codes = 0;
    for (let i = 0; i < 6; i++) {
      const { d, userId } = await x.signIn(`tnt_${i}`, `+9198000001${String(i).padStart(2, "0")}`);
      x.pass(31);
      const r = await told(
        x.idp.startEmailVerification({
          tenantId: `tnt_${i}`,
          userId,
          email,
          dpopProof: x.proof(d),
        }),
      );
      expect(r).toBeNull();
      codes++;
    }
    for (let i = 0; i < 6; i++) {
      const r = await told(
        x.contact.start({
          tenantId: `tnt_c${i}`,
          principalId: `usr_${i}`,
          session: "s-1",
          channel: "email",
          address: email,
        }),
      );
      if (r === null) codes++;
      else expect(r).toMatchObject(refused);
    }
    expect(codes).toBe(10);
    expect(x.sent.filter((to) => to === email)).toHaveLength(10);

    const target = "+919800000199";
    let changes = 0;
    for (let i = 0; i < 14; i++) {
      const from = `+9198000002${String(i).padStart(2, "0")}`;
      const { d, userId } = await x.signIn(`tnt_l${i}`, from);
      x.pass(31);
      const r = await told(
        x.idp.startLoginChange({
          tenantId: `tnt_l${i}`,
          userId,
          channel: "sms",
          currentLogin: from,
          newLogin: target,
          dpopProof: x.proof(d),
        }),
      );
      if (r === null) changes++;
      else expect(r).toMatchObject(refused);
      x.pass(-31);
    }
    expect(changes).toBe(10);
    expect(x.sent.filter((to) => to === target)).toHaveLength(10);
  });
});
