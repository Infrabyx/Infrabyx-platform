// `FakeCustomerIdentity` (PR-FBX-906; R1-D-454): the in-memory customer IdP for dev and test stacks
// runs the platform's whole customer sign-in on its own tokens, with the `@infrabyx/crypto/dpop-test`
// device: sign-in, an API request, a refresh, device revocation; and it refuses production.
import { describe, expect, it } from "vitest";
import { MemoryReplayStore } from "@infrabyx/crypto";
import { dpopTestDevice } from "@infrabyx/crypto/dpop-test";
import { MemoryRevocationStore } from "../common.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { FakeCustomerIdentity, type FakeCustomerIdentityOptions } from "../fake-customer.js";

const make = (o: Partial<FakeCustomerIdentityOptions> = {}) => {
  const sent: Array<{ to: string; code: string }> = [];
  const idp = new FakeCustomerIdentity({
    appEnv: "dev",
    store: new MemoryCustomerAuthStore(),
    replay: new MemoryReplayStore(),
    revocations: new MemoryRevocationStore(),
    sender: {
      async send(m: { to: string; code: string }) {
        sent.push({ to: m.to, code: m.code });
      },
    },
    customerRoles: ["FBX_BORROWER"],
    ...o,
  });
  return { idp, sent };
};
const login = "+919800000042";
const api = "https://api.example.test/v1/loans";
/** A bearer the IdP never issued (an opaque word, not a credential). */
const UNKNOWN_TOKEN = "never-issued";

async function signIn(idp: FakeCustomerIdentity, d = dpopTestDevice()) {
  const t = idp.signInProofTarget;
  const ch = await idp.startChallenge({
    tenantId: "tnt_a",
    channel: "sms",
    login,
    dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
  });
  const session = await idp.verifyChallenge({
    tenantId: "tnt_a",
    challengeId: ch.challengeId,
    code: idp.lastCode("tnt_a", login)!,
    dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
  });
  return { d, session };
}

describe("FakeCustomerIdentity (PR-FBX-906)", () => {
  it("signs a customer in with a captured code and verifies a DPoP-bound API request", async () => {
    const { idp, sent } = make();
    const { d, session } = await signIn(idp);
    expect(sent.at(-1)).toEqual({ to: login, code: idp.lastCode("tnt_a", login) });
    expect(session).toMatchObject({ tokenType: "DPoP", device: { jkt: d.thumbprint } });
    // An opaque token: not a JWT anyone could forge.
    expect(session.accessToken.split(".")).toHaveLength(1);
    const claims = await idp.verifyRequest({
      authorization: `DPoP ${session.accessToken}`,
      dpopProof: d.proof({ htm: "GET", htu: api, accessToken: session.accessToken }),
      method: "GET",
      url: api,
    });
    expect(claims).toMatchObject({
      tid: "tnt_a",
      typ: "user",
      roles: ["FBX_BORROWER"],
      mfa: false,
    });
  });

  it("refuses a wrong code, another device's proof and an unknown token", async () => {
    const { idp } = make();
    const d = dpopTestDevice();
    const t = idp.signInProofTarget;
    const ch = await idp.startChallenge({
      tenantId: "tnt_a",
      channel: "sms",
      login,
      dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
    });
    const good = idp.lastCode("tnt_a", login)!;
    const wrong = good === "000000" ? "000001" : "000000";
    await expect(
      idp.verifyChallenge({
        tenantId: "tnt_a",
        challengeId: ch.challengeId,
        code: wrong,
        dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
      }),
    ).rejects.toMatchObject({ meta: { reason: "code" } });
    // A second account's sign-in (the first waits out its resend interval).
    const { idp: idp2 } = make();
    const { session } = await signIn(idp2);
    const other = dpopTestDevice();
    await expect(
      idp2.verifyRequest({
        authorization: `DPoP ${session.accessToken}`,
        dpopProof: other.proof({ htm: "GET", htu: api, accessToken: session.accessToken }),
        method: "GET",
        url: api,
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^IPB-/) });
    await expect(
      idp2.verifyRequest({
        authorization: `DPoP ${UNKNOWN_TOKEN}`,
        dpopProof: other.proof({ htm: "GET", htu: api, accessToken: UNKNOWN_TOKEN }),
        method: "GET",
        url: api,
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^IPB-/) });
  });

  it("rotates the refresh token, and a revoked device is signed out", async () => {
    const { idp } = make();
    const { d, session } = await signIn(idp);
    const t = idp.signInProofTarget;
    const next = await idp.refreshSession({
      tenantId: "tnt_a",
      refreshToken: session.refreshToken,
      dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
    });
    expect(next.refreshToken).not.toBe(session.refreshToken);
    await expect(
      idp.refreshSession({
        tenantId: "tnt_a",
        refreshToken: session.refreshToken,
        dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^IPB-/) });
    const userId = (
      await idp.verifyRequest({
        authorization: `DPoP ${next.accessToken}`,
        dpopProof: d.proof({ htm: "GET", htu: api, accessToken: next.accessToken }),
        method: "GET",
        url: api,
      })
    ).sub;
    await idp.revokeDevice("tnt_a", userId, next.device.id);
    await expect(
      idp.verifyRequest({
        authorization: `DPoP ${next.accessToken}`,
        dpopProof: d.proof({ htm: "GET", htu: api, accessToken: next.accessToken }),
        method: "GET",
        url: api,
        fresh: true,
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^IPB-/) });
  });

  it("never runs in prod, dr or pre-prod, and gives customers product roles only", () => {
    for (const appEnv of ["prod", "dr", "pre-prod"] as const)
      expect(() => make({ appEnv })).toThrow(/never runs/);
    expect(() => make({ appEnv: "test" })).not.toThrow();
    expect(() => make({ customerRoles: ["ORG_ADMIN"] })).toThrow(RangeError);
    expect(() => make({ tokenTtlSeconds: 30 })).toThrow(RangeError);
  });
});

it("PR-LD-30: an IdP that gives no answer costs the customer no failure", async () => {
  let down = true;
  class Flaky extends FakeCustomerIdentity {
    protected override async idpVerify(...a: Parameters<FakeCustomerIdentity["idpVerify"]>) {
      if (down) throw new Error("the IdP is down");
      return super.idpVerify(...a);
    }
  }
  const settings = { backoffAfterFailures: 1, lockoutAfterFailures: 3 };
  const idp = new Flaky({
    appEnv: "dev",
    store: new MemoryCustomerAuthStore(),
    replay: new MemoryReplayStore(),
    revocations: new MemoryRevocationStore(),
    sender: { send: async () => undefined },
    settings,
  });
  const d = dpopTestDevice();
  const t = idp.signInProofTarget;
  const c = await idp.startChallenge({
    tenantId: "tnt_a",
    channel: "sms",
    login,
    dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
  });
  const verify = () =>
    idp.verifyChallenge({
      tenantId: "tnt_a",
      challengeId: c.challengeId,
      code: idp.lastCode("tnt_a", login)!,
      dpopProof: d.proof({ htm: t.htm, htu: t.htu }),
    });
  for (let i = 0; i < 4; i++) await expect(verify()).rejects.toThrow("the IdP is down");
  down = false;
  expect((await verify()).accessToken).toBeTruthy();
});
