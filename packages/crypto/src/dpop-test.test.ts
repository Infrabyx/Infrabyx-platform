// `@infrabyx/crypto/dpop-test` (PR-FBX-906): its proofs verify under the platform's own DPoP profile,
// bind to the device's thumbprint and the access token, and are refused on another target or key.
import { describe, expect, it } from "vitest";
import { accessTokenHash, jwkThumbprint, verifyDpopProof } from "./dpop.js";
import { dpopTestDevice } from "./dpop-test.js";
import { MemoryReplayStore } from "./regulated-jws.js";

const replay = new MemoryReplayStore();
const target = { method: "POST", url: "https://id.example.test/token", replay };

describe("dpopTestDevice", () => {
  it("makes proofs the platform verifies, bound to the device's thumbprint", async () => {
    const d = dpopTestDevice();
    expect(d.thumbprint).toBe(jwkThumbprint(d.jwk));
    const r = await verifyDpopProof(d.proof({ htm: "POST", htu: target.url }), {
      ...target,
      jkt: d.thumbprint,
    });
    expect(r).toMatchObject({ ok: true, jkt: d.thumbprint });
  });

  it("binds an access token through ath, given or computed", async () => {
    const d = dpopTestDevice();
    const at = "eyJhbGciOiJFUzI1NiJ9.synthetic.token";
    for (const p of [
      d.proof({ htm: "GET", htu: "https://api.example.test/me", accessToken: at }),
      d.proof({ htm: "GET", htu: "https://api.example.test/me", ath: accessTokenHash(at) }),
    ])
      expect(
        await verifyDpopProof(p, {
          method: "GET",
          url: "https://api.example.test/me",
          accessToken: at,
          replay,
        }),
      ).toMatchObject({ ok: true });
    expect(() =>
      d.proof({ htm: "GET", htu: "https://x.test/", accessToken: at, ath: "x" }),
    ).toThrow(TypeError);
  });

  it("is refused for another target or another device's key", async () => {
    const d = dpopTestDevice();
    const other = dpopTestDevice();
    expect(other.thumbprint).not.toBe(d.thumbprint);
    const p = d.proof({ htm: "POST", htu: target.url });
    expect(await verifyDpopProof(p, { method: "GET", url: target.url, replay })).toMatchObject({
      ok: false,
      reason: "htm",
    });
    expect(await verifyDpopProof(p, { ...target, jkt: other.thumbprint })).toMatchObject({
      ok: false,
      reason: "jkt",
    });
  });
});
