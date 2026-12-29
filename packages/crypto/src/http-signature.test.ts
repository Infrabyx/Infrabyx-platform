// The signed request between products (PR-OH-50, PR-FBX-C01; R1-D-744). The first case is RFC 9421's
// own Ed25519 example (Appendix B.2.6, key test-key-ed25519 of B.1.4): the published signature is right for the base that this code builds.
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  HttpSignatureKeyRing,
  HttpSignatureVerifier,
  assertHttpSigningKey,
  kmsHttpSigner,
  kmsHttpVerifyKey,
  signHttpRequest,
  spkiToEd25519Jwk,
  verifyHttpSignatureBytes,
  type HttpSignatureVerifierOptions,
  type HttpToVerify,
} from "./http-signature.js";
import { LocalKms } from "./local-kms.js";
import { MemoryReplayStore } from "./regulated-jws.js";

const ORIGIN = "https://api.hub.example.in";
const NOW = new Date("2026-12-29T10:00:00Z");
const KEY = "local:sign-ed25519:finbyx";
const kms = new LocalKms();
const signer = await kmsHttpSigner(kms, KEY);
const enc = (s: string) => new TextEncoder().encode(s);
const BODY = enc('{"tenantid":"tnt_a"}');

const verifier = async (o: Partial<HttpSignatureVerifierOptions> = {}) =>
  new HttpSignatureVerifier({
    origin: ORIGIN,
    keys: new HttpSignatureKeyRing([await kmsHttpVerifyKey(kms, signer.kid, "FINBYX")]),
    replay: new MemoryReplayStore(() => NOW),
    now: () => NOW,
    ...o,
  });

async function request(o: { method?: string; path?: string; body?: Uint8Array; now?: Date } = {}) {
  const method = o.method ?? "POST";
  const path = o.path ?? "/v1/tenants?state=ACTIVE";
  const body = o.body ?? BODY;
  const headers: Record<string, string> = {
    ...(body.byteLength ? { "content-type": "application/json" } : {}),
    ...(method === "POST" ? { "idempotency-key": "0193f5a0-0000-7000-8000-000000000001" } : {}),
  };
  const add = await signHttpRequest(
    { method, url: ORIGIN + path, headers, body, now: o.now ?? NOW },
    signer,
  );
  return { method, path, body, headers: { ...headers, ...add } as Record<string, string> };
}
const changed = (r: HttpToVerify, headers: Record<string, string | string[] | undefined>) => ({
  ...r,
  headers: { ...(r.headers as Record<string, string>), ...headers },
});

describe("the signed request between products (C-40)", () => {
  it("takes the signature of RFC 9421, Appendix B.2.6, and none for another text", () => {
    // The public half of the key in Appendix B.1.4. Ed25519 has one signature for one text and key.
    const spki = Buffer.from(
      "MCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=",
      "base64",
    );
    const base = [
      '"date": Tue, 20 Apr 2021 02:07:55 GMT',
      '"@method": POST',
      '"@path": /foo',
      '"@authority": example.com',
      '"content-type": application/json',
      '"content-length": 18',
      '"@signature-params": ("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"',
    ].join("\n");
    const want =
      "wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==";
    expect(verifyHttpSignatureBytes(enc(base), Buffer.from(want, "base64"), spki)).toBe(true);
    const other = base.replace("/foo", "/bar");
    expect(verifyHttpSignatureBytes(enc(other), Buffer.from(want, "base64"), spki)).toBe(false);
  });

  it("covers what the Specification names, and answers which product called", async () => {
    const r = await request();
    expect(r.headers["signature-input"]).toBe(
      `sig1=("@method" "@target-uri" "content-digest" "content-type" "idempotency-key");created=${NOW.getTime() / 1000};keyid="${KEY}";alg="ed25519"`,
    );
    const v = await verifier();
    expect(await v.verify(r)).toMatchObject({ ok: true, kid: KEY, product: "FINBYX" });
    // Taken once; the same request signed again is another one.
    expect(await v.verify(r)).toEqual({ ok: false, reason: "replayed" });
    const again = await request({ now: new Date(NOW.getTime() - 1000) });
    expect((await v.verify(again)).ok).toBe(true);
    // A read may come twice in one second, and needs no body and no idempotency key.
    const read = await request({ method: "GET", body: new Uint8Array() });
    expect((await v.verify(read)).ok).toBe(true);
    expect((await v.verify(read)).ok).toBe(true);
    expect((await v.verify({ ...read, headers: new Headers(read.headers) })).ok).toBe(true);
  });

  it("refuses every change of the request", async () => {
    const r = await request();
    const why = async (x: HttpToVerify, o: Partial<HttpSignatureVerifierOptions> = {}) => {
      const a = await (await verifier(o)).verify(x);
      return a.ok ? "taken" : a.reason;
    };
    expect(await why({ ...r, method: "PUT" })).toBe("signature");
    expect(await why({ ...r, path: "/v1/tenants?state=EXITED" })).toBe("signature");
    expect(await why(r, { origin: "https://api.other.example.in" })).toBe("signature");
    expect(await why({ ...r, path: "https://api.hub.example.in/v1/tenants" })).toBe("form");
    expect(await why({ ...r, body: enc('{"tenantid":"tnt_b"}') })).toBe("digest");
    expect(await why(changed(r, { "content-type": "text/plain" }))).toBe("signature");
    expect(await why(changed(r, { "idempotency-key": "another-key-0001" }))).toBe("signature");
    expect(await why(changed(r, { "idempotency-key": undefined }))).toBe("form");
    expect(await why(changed(r, { signature: undefined }))).toBe("missing");
    expect(await why(changed(r, { signature: [r.headers.signature!, "x"] }))).toBe("form");
    const input = r.headers["signature-input"]!;
    for (const [other, reason] of [
      [input.replace('"idempotency-key"', '"content-type"'), "form"],
      [input.replace(' "idempotency-key"', ""), "coverage"],
      [input.replace(' "content-digest"', ""), "coverage"],
      [input.replace('"@target-uri" ', ""), "coverage"],
      [input.replace('"content-type"', '"content-type";bs'), "form"],
      [input.replace('alg="ed25519"', 'alg="hmac-sha256"'), "form"],
      [input.replace(';alg="ed25519"', ';tag="x"'), "form"],
      [`${input};nonce="n"`, "form"],
      [`${input}, sig2=("@method");created=1;keyid="a";alg="ed25519"`, "form"],
      [input.replace(/created=\d+/, `created=${NOW.getTime() / 1000 - 1}`), "signature"],
      [input.replace(KEY, "local:sign-ed25519:other"), "key"],
    ] as const)
      expect([other, await why(changed(r, { "signature-input": other }))]).toEqual([other, reason]);
    expect(await why(await request({ now: new Date(NOW.getTime() - 301_000) }))).toBe("stale");
    expect(await why(await request({ now: new Date(NOW.getTime() + 61_000) }))).toBe("stale");
    // A header your endpoint asks for must be signed.
    expect(await why(changed(r, { "webhook-id": "e1" }), { require: ["webhook-id"] })).toBe(
      "coverage",
    );
  });

  it("changes a key without a gap, and takes no other kind of key", async () => {
    const r = await request();
    const old = await kmsHttpVerifyKey(kms, signer.kid, "FINBYX");
    const ended = new HttpSignatureKeyRing([{ ...old, notAfter: new Date(NOW.getTime() - 1000) }]);
    expect(await (await verifier({ keys: ended })).verify(r)).toEqual({ ok: false, reason: "key" });
    const jwk = spkiToEd25519Jwk(await kms.getPublicKey(KEY), KEY);
    expect(jwk).toMatchObject({ kty: "OKP", crv: "Ed25519", kid: KEY });
    expect(jwk).not.toHaveProperty("d");
    const ring = new HttpSignatureKeyRing([{ kid: KEY, product: "FINBYX", key: jwk }]);
    expect((await (await verifier({ keys: ring })).verify(r)).ok).toBe(true);
    expect(() => ring.add({ ...old, product: "UDOFIN" })).toThrow(/one key/);
    const p256 = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey;
    const spki = p256.export({ format: "der", type: "spki" });
    expect(() => new HttpSignatureKeyRing([{ kid: "k", product: "X", key: spki }])).toThrow();
  });

  it("will not sign what the other side could not check", async () => {
    const make = (o: object) =>
      signHttpRequest({ method: "GET", url: `${ORIGIN}/v1/x`, now: NOW, ...o }, signer);
    await expect(make({ url: "http://api.hub.example.in/v1/x" })).rejects.toThrow(/https/);
    await expect(make({ url: "https://a:b@api.hub.example.in/" })).rejects.toThrow(/https/);
    await expect(make({ body: BODY })).rejects.toThrow(/content-type/);
    await expect(make({ method: "POST" })).rejects.toThrow(/idempotency-key/);
    await expect(make({ cover: ["webhook-id"] })).rejects.toThrow(/webhook-id/);
    await expect(make({ headers: { "X-A": "1", "x-a": "2" } })).rejects.toThrow(/twice/);
    await expect(make({ headers: { "x-a": "a\r\nb" }, cover: ["x-a"] })).rejects.toThrow(/x-a/);
  });

  it("the start-up check refuses a key that is missing or of another kind", async () => {
    expect(await assertHttpSigningKey(kms, KEY)).toEqual({ kid: KEY });
    for (const id of ["local:sign:audit-anchor", "local:platform"])
      await expect(assertHttpSigningKey(kms, id)).rejects.toMatchObject({ code: "IPB-KMS-001" });
    // The key signs nothing else, and an audit key signs no request.
    await expect(kms.sign(KEY, BODY, "ecdsa-p256-sha256")).rejects.toMatchObject({
      meta: { reason: "not_a_signing_key" },
    });
    await expect(
      kms.sign("local:sign:audit-anchor", BODY, "http-signature-ed25519"),
    ).rejects.toMatchObject({ meta: { reason: "not_a_signing_key" } });
    await expect(
      kms.sign(KEY, new Uint8Array(4097), "http-signature-ed25519"),
    ).rejects.toMatchObject({ meta: { reason: "message_too_large" } });
  });
});
