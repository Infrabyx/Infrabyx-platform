// `@infrabyx/crypto/dpop-browser` (Finbyx PR-FBX-999, R1-D-506) on Node's WebCrypto, the same API
// a browser has: its proofs pass the platform's own verifier (C-11 profile), bind to its thumbprint
// and the access token, carry a fresh jti each time, keep a non-extractable private key, and get a
// new key on rotation and sign-out. The IndexedDB store runs in Chromium (__tests__/dpop-browser.browser.test).
import { describe, expect, it } from "vitest";
import { accessTokenHash, jwkThumbprint, verifyDpopProof } from "./dpop.js";
import { browserDpop, dpopHtu, memoryDpopKeyStore, type DpopKeyStore } from "./dpop-browser.js";
import { MemoryReplayStore } from "./regulated-jws.js";

const replay = new MemoryReplayStore();
const URL_ = "https://id.example.test/realms/c/protocol/openid-connect/token";
const decode = (seg: string) =>
  JSON.parse(Buffer.from(seg, "base64url").toString("utf8")) as Record<string, unknown>;

describe("browserDpop (PR-FBX-999)", () => {
  it("makes proofs the platform verifies, bound to its thumbprint", async () => {
    const d = browserDpop({ store: memoryDpopKeyStore() });
    const jkt = await d.thumbprint();
    expect(jkt).toBe(jwkThumbprint(await d.jwk()));
    const p = await d.proof({ htm: "POST", htu: `${URL_}?x=1#f` });
    expect(await verifyDpopProof(p, { method: "POST", url: URL_, replay, jkt })).toMatchObject({
      ok: true,
      jkt,
    });
    const [h, b, s] = p.split(".") as [string, string, string];
    expect(Object.keys(decode(h)).sort()).toEqual(["alg", "jwk", "typ"]);
    expect(Object.keys(decode(h).jwk as object).sort()).toEqual(["crv", "kty", "x", "y"]);
    expect(Object.keys(decode(b)).sort()).toEqual(["htm", "htu", "iat", "jti"]);
    expect(decode(b).htu).toBe(URL_);
    expect(Buffer.from(s, "base64url")).toHaveLength(64);
  });

  it("binds the access token through ath and refuses it on another token, target or key", async () => {
    const d = browserDpop({ store: memoryDpopKeyStore() });
    const at = "eyJhbGciOiJFUzI1NiJ9.synthetic.token";
    const api = "https://api.example.test/v1/loans";
    const p = await d.proof({ htm: "GET", htu: api, accessToken: at });
    expect(decode(p.split(".")[1]!).ath).toBe(accessTokenHash(at));
    expect(
      await verifyDpopProof(p, { method: "GET", url: api, accessToken: at, replay }),
    ).toMatchObject({
      ok: true,
    });
    const q = await d.proof({ htm: "GET", htu: api, accessToken: at });
    expect(
      await verifyDpopProof(q, { method: "GET", url: api, accessToken: `${at}x`, replay }),
    ).toEqual({ ok: false, reason: "ath" });
    const r = await d.proof({ htm: "GET", htu: api, accessToken: at });
    expect(await verifyDpopProof(r, { method: "POST", url: api, accessToken: at, replay })).toEqual(
      {
        ok: false,
        reason: "htm",
      },
    );
    const other = browserDpop({ store: memoryDpopKeyStore() });
    const o = await other.proof({ htm: "GET", htu: api });
    expect(
      await verifyDpopProof(o, { method: "GET", url: api, replay, jkt: await d.thumbprint() }),
    ).toEqual({ ok: false, reason: "jkt" });
  });

  it("uses a fresh jti and the clock for iat; a replayed proof is refused", async () => {
    const t0 = Math.floor(Date.now() / 1000);
    let t = t0;
    const d = browserDpop({ store: memoryDpopKeyStore(), now: () => t });
    const a = await d.proof({ htm: "POST", htu: URL_ });
    t += 5;
    const b = await d.proof({ htm: "POST", htu: URL_ });
    const [ja, jb] = [a, b].map((x) => decode(x.split(".")[1]!));
    expect(ja!.jti).not.toBe(jb!.jti);
    expect(String(ja!.jti)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect([ja!.iat, jb!.iat]).toEqual([t0, t0 + 5]);
    const at = new Date((t0 + 6) * 1000);
    const once = new MemoryReplayStore();
    expect(
      (await verifyDpopProof(b, { method: "POST", url: URL_, replay: once, now: at })).ok,
    ).toBe(true);
    expect(await verifyDpopProof(b, { method: "POST", url: URL_, replay: once, now: at })).toEqual({
      ok: false,
      reason: "replay",
    });
  });

  it("keeps the private key non-extractable, and the same key across instances on one store", async () => {
    const store = memoryDpopKeyStore();
    const d = browserDpop({ store });
    const jkt = await d.thumbprint();
    const pair = (await store.get())!;
    expect(pair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("jwk", pair.privateKey)).rejects.toThrow();
    expect(await browserDpop({ store }).thumbprint()).toBe(jkt);
    expect(d.persistent).toBe(false);
  });

  it("refuses an extractable key someone stored", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const store: DpopKeyStore = { ...memoryDpopKeyStore(), get: async () => pair };
    await expect(browserDpop({ store }).thumbprint()).rejects.toThrow(/extractable/);
  });

  it("rotates on demand and on sign-out", async () => {
    const store = memoryDpopKeyStore();
    const d = browserDpop({ store });
    const first = await d.thumbprint();
    await d.rotate();
    const second = await d.thumbprint();
    expect(second).not.toBe(first);
    await d.signOut();
    expect(await store.get()).toBeUndefined();
    const third = await d.thumbprint();
    expect([first, second]).not.toContain(third);
  });

  it("makes one key when asked twice at once", async () => {
    const store = memoryDpopKeyStore();
    const d = browserDpop({ store });
    const [a, b] = await Promise.all([d.thumbprint(), d.thumbprint()]);
    expect(a).toBe(b);
  });

  it("checks its inputs", async () => {
    const d = browserDpop({ store: memoryDpopKeyStore() });
    await expect(d.proof({ htm: "post", htu: URL_ })).rejects.toThrow(TypeError);
    await expect(d.proof({ htm: "GET", htu: "http://api.example.test/" })).rejects.toThrow(
      /https only/,
    );
    await expect(d.proof({ htm: "GET", htu: "https://u:p@api.example.test/" })).rejects.toThrow(
      /credentials/,
    );
    await expect(d.proof({ htm: "GET", htu: "/relative" })).rejects.toThrow(/absolute/);
    await expect(d.proof({ htm: "GET", htu: URL_, accessToken: "a b" })).rejects.toThrow(TypeError);
    expect(dpopHtu("http://localhost:3000/api?q=1")).toBe("http://localhost:3000/api");
    expect(dpopHtu("https://API.Example.test:443/x#y")).toBe("https://api.example.test/x");
    expect(() => browserDpop({ crypto: {} as Crypto })).toThrow(/WebCrypto/);
  });
});
