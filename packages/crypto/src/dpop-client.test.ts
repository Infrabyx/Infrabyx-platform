// PR-EQ-011 (R1-D-563): a server's DPoP proofs verify, and its key leaves only sealed for one session.
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import {
  SecretKey,
  createDpopKey,
  createDpopProof,
  openDpopKey,
  randomBytes,
  sealDpopKey,
  verifyDpopProof,
} from "./index.js";

const htu = "https://id.example.test/realms/c/protocol/openid-connect/token";
const replay = () => {
  const seen = new Set<string>();
  return { claim: async (k: string) => !seen.has(k) && !!seen.add(k) };
};
const claims = (proof: string) =>
  JSON.parse(Buffer.from(proof.split(".")[1]!, "base64url").toString()) as Record<string, unknown>;

describe("PR-EQ-011: DPoP on a server", () => {
  it("makes a proof the platform's verifier takes, once, for this request, token and key", async () => {
    const key = createDpopKey();
    const proof = createDpopProof({ key, htm: "POST", htu: `${htu}?x=1#y`, accessToken: "tok" });
    const store = replay();
    const check = (o: Partial<Parameters<typeof verifyDpopProof>[1]> = {}) =>
      verifyDpopProof(proof, {
        method: "POST",
        url: htu,
        accessToken: "tok",
        jkt: key.jkt,
        replay: replay(),
        ...o,
      });
    expect(await check({ replay: store })).toMatchObject({ ok: true, jkt: key.jkt });
    expect(await check({ replay: store })).toEqual({ ok: false, reason: "replay" });
    expect(await check({ method: "GET" })).toEqual({ ok: false, reason: "htm" });
    expect(await check({ accessToken: "other" })).toEqual({ ok: false, reason: "ath" });
    expect(await check({ jkt: createDpopKey().jkt })).toEqual({ ok: false, reason: "jkt" });
    const again = createDpopProof({ key, htm: "POST", htu });
    expect(claims(again).jti).not.toBe(claims(proof).jti);
    expect(claims(createDpopProof({ key, htm: "GET", htu, nonce: "n-1" })).nonce).toBe("n-1");
  });

  it("refuses what is no method, URL or token", () => {
    const key = createDpopKey();
    for (const p of [
      { htm: "post", htu },
      { htm: "POST", htu: "ftp://x" },
      { htm: "POST", htu, accessToken: "a b" },
      { htm: "POST", htu, nonce: "a\nb" },
    ])
      expect(() => createDpopProof({ key, ...p })).toThrow(TypeError);
  });

  it("shows only its public half, and is shared sealed, for one session and key", () => {
    const key = createDpopKey();
    expect(JSON.stringify(key)).not.toContain('"d"');
    expect(inspect(key, { depth: 9, showHidden: true })).not.toMatch(/PrivateKey|\bd:/);
    const k = new SecretKey("sessions", "aes-256-gcm", randomBytes(32));
    const sealed = sealDpopKey(key, k, "ses_1");
    expect(openDpopKey(sealed, k, "ses_1").jkt).toBe(key.jkt);
    expect(() => openDpopKey(sealed, k, "ses_2")).toThrow();
    const other = new SecretKey("other", "aes-256-gcm", randomBytes(32));
    expect(() => openDpopKey(sealed, other, "ses_1")).toThrow();
    expect(() => sealDpopKey(key, k, "")).toThrow(TypeError);
  });
});
