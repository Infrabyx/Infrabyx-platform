// One helper for a signed request between Infrabyx products (Operations Hub PR-OH-50, Finbyx
// PR-FBX-C01; owner, 29 Dec 2026; R1-D-744, C-40): RFC 9421 HTTP Message Signatures with `ed25519`
// and RFC 9530 `Content-Digest`, as Ecosystem Spec §3.6 asks of every call, webhook and regulated
// message between our products. The profile is closed, so that two products cannot read one
// signature in two ways:
//   * covered: `@method`, `@target-uri`, `content-digest`, and `content-type` and `idempotency-key`
//     whenever the request has them; a request with a body has a content type, a POST or PATCH an
//     idempotency key (IPB-10-07). Further headers may be covered, by their plain names only;
//   * parameters: `created`, `keyid` and `alg="ed25519"`, once each, and no other;
//   * exactly one signature, one digest and one value of each covered header;
//   * `created` at most five minutes back and one minute ahead; a request that changes something is
//     taken once (the replay store), after its signature verified.
// The key stays in the KMS (`kmsHttpSigner`). It says which product calls. What that product may do,
// and for which customer, is decided elsewhere (the link and the token of the machine sign-in).
import { createHash, createPublicKey, verify as nodeVerify, type KeyObject } from "node:crypto";
import { PortError, IpbError } from "@infrabyx/contracts/errors";
import { KMS_HTTP_SIGNATURE_ALG, type KmsPort } from "@infrabyx/contracts/ports";
import { toBase64Url } from "./encoding.js";
import type { ReplayStore } from "./regulated-jws.js";
import { headerOf, type WebhookHeaderBag } from "./webhook-receiver.js";

/** The components of Ecosystem Spec §3.6, in the order they are signed. */
export const HTTP_SIGNATURE_COMPONENTS = [
  "@method",
  "@target-uri",
  "content-digest",
  "content-type",
  "idempotency-key",
] as const;
export const HTTP_SIGNATURE_MAX_AGE_SECONDS = 300;
export const HTTP_SIGNATURE_MAX_SKEW_SECONDS = 60;

const LABEL = "sig1";
const METHOD = /^[A-Z]{3,10}$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VALUE = /^[\x21-\x7e](?:[\x20-\x7e]{0,1022}[\x21-\x7e])?$/;
/** A structured-field string without a quote, a comma or a backslash: nothing to escape or to split. */
const KEY_ID = /^[\x21\x23-\x2b\x2d-\x5b\x5d-\x7e]{1,256}$/;
const MAX_URI = 2048;
const MAX_EXTRA = 8;
/** Methods that change nothing at the receiver, so an identical request may come twice. */
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
const NEEDS_IDEMPOTENCY = new Set(["POST", "PATCH"]);

const digestOf = (body: Uint8Array): string =>
  `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;

/** The target URI both sides sign: absolute https, no user name, no fragment. */
function targetUri(raw: string, loopback: boolean): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const local =
    loopback && u.protocol === "http:" && /^(?:127\.0\.0\.1|localhost)$/.test(u.hostname);
  if ((u.protocol !== "https:" && !local) || u.username || u.password || u.hash) return null;
  return u.href.length <= MAX_URI ? u.href : null;
}

/** RFC 9421 §2.5: one line for each component, then the parameters line. */
function signatureBase(
  method: string,
  uri: string,
  covered: readonly string[],
  header: (name: string) => string,
  params: string,
): Uint8Array {
  const lines = covered.map(
    (c) => `"${c}": ${c === "@method" ? method : c === "@target-uri" ? uri : header(c)}`,
  );
  lines.push(`"@signature-params": ${params}`);
  return new TextEncoder().encode(lines.join("\n"));
}

/** Signs the RFC 9421 signature base; answers the 64 raw bytes of Ed25519. */
export interface HttpSignatureSigner {
  kid: string;
  sign: (base: Uint8Array) => Promise<Uint8Array>;
}

export interface HttpToSign {
  method: string;
  /** The absolute https URL as it is requested, with its query. */
  url: string;
  /** The headers that are sent: `content-type` and `idempotency-key` are covered when present. */
  headers?: Readonly<Record<string, string>>;
  /** The bytes that are sent; nothing for a request without a body. */
  body?: Uint8Array;
  /** Further headers of `headers` to cover, by name (at most eight). */
  cover?: readonly string[];
  now?: Date;
  /** Tests only: a local server over plain http. */
  testAllowLoopback?: boolean;
}

/** The three headers to add to the request. */
export interface HttpSignatureHeaders {
  "content-digest": string;
  "signature-input": string;
  signature: string;
}

/** Signs one request to another product. Sign again for every retry: a signature lives five minutes. */
export async function signHttpRequest(
  r: HttpToSign,
  signer: HttpSignatureSigner,
): Promise<HttpSignatureHeaders> {
  const method = r.method.toUpperCase();
  const uri = targetUri(r.url, r.testAllowLoopback === true);
  const headers = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const body = r.body ?? new Uint8Array();
  if (!METHOD.test(method) || uri === null)
    throw new RangeError("a signed request needs a method and an absolute https URL");
  if (headers.size !== Object.keys(r.headers ?? {}).length || headers.has("content-digest"))
    throw new RangeError("a header is given twice, or is one this helper makes");
  if (body.byteLength > 0 && !headers.has("content-type"))
    throw new RangeError("a signed request with a body needs a content-type");
  if (NEEDS_IDEMPOTENCY.has(method) && !headers.has("idempotency-key"))
    throw new RangeError(`a signed ${method} needs an idempotency-key`);
  if (!KEY_ID.test(signer.kid)) throw new RangeError("the key id cannot be sent as a keyid");
  const digest = digestOf(body);
  headers.set("content-digest", digest);
  const extra = [...new Set((r.cover ?? []).map((c) => c.toLowerCase()))].filter(
    (c) => !(HTTP_SIGNATURE_COMPONENTS as readonly string[]).includes(c),
  );
  if (extra.length > MAX_EXTRA) throw new RangeError("too many covered headers");
  const covered = [
    ...HTTP_SIGNATURE_COMPONENTS.filter((c) => c.startsWith("@") || headers.has(c)),
    ...extra,
  ];
  for (const c of covered)
    if (!c.startsWith("@") && !(NAME.test(c) && VALUE.test(headers.get(c) ?? "")))
      throw new RangeError(`the header ${c} is missing or cannot be signed`);
  const created = Math.floor((r.now ?? new Date()).getTime() / 1000);
  const params = `(${covered.map((c) => `"${c}"`).join(" ")});created=${created};keyid="${signer.kid}";alg="ed25519"`;
  const sig = await signer.sign(
    signatureBase(method, uri, covered, (c) => headers.get(c) as string, params),
  );
  if (sig.byteLength !== 64) throw new Error("an Ed25519 signature is 64 bytes");
  return {
    "content-digest": digest,
    "signature-input": `${LABEL}=${params}`,
    signature: `${LABEL}=:${Buffer.from(sig).toString("base64")}:`,
  };
}

// ---- Keys --------------------------------------------------------------------------------------

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** The SPKI DER (RFC 8410) of a raw 32-byte Ed25519 public key. */
export function ed25519Spki(raw: Uint8Array): Uint8Array {
  if (raw.byteLength !== 32) throw new RangeError("an Ed25519 public key is 32 bytes");
  return new Uint8Array(Buffer.concat([SPKI_PREFIX, raw]));
}

/** A public Ed25519 key as a product publishes it in its JWKS (RFC 8037). */
export interface Ed25519PublicJwk {
  kty: "OKP";
  crv: "Ed25519";
  x: string;
  kid: string;
  alg: "EdDSA";
  use: "sig";
}

const publicKey = (spki: Uint8Array): KeyObject => {
  const k = createPublicKey({ key: Buffer.from(spki), format: "der", type: "spki" });
  if (k.asymmetricKeyType !== "ed25519") throw new RangeError("not an Ed25519 public key");
  return k;
};

/** The JWKS entry of a key from its SPKI DER (`KmsPort.getPublicKey`). */
export function spkiToEd25519Jwk(spki: Uint8Array, kid: string): Ed25519PublicJwk {
  const x = publicKey(spki).export({ format: "jwk" }).x as string;
  return { kty: "OKP", crv: "Ed25519", x, kid, alg: "EdDSA", use: "sig" };
}

/** Checks one Ed25519 signature with a public key alone. */
export function verifyHttpSignatureBytes(
  base: Uint8Array,
  signature: Uint8Array,
  spki: Uint8Array,
): boolean {
  return signature.byteLength === 64 && nodeVerify(null, base, publicKey(spki), signature);
}

/** A key of another product, and who that product is. */
export interface HttpSignatureVerifyKey {
  kid: string;
  /** The product that signs with it, as you name it; `verify` answers it. */
  product: string;
  key: Uint8Array | { kty?: string; crv?: string; x?: string };
  /** The first and the last moment a request signed (`created`) with it is taken. */
  notBefore?: Date;
  notAfter?: Date;
}

/**
 * The keys you take, by `kid`. Pin them for each product and environment: never read a key from a
 * request. To change one: add the new key, let the other side sign with it, then end the old one
 * with `notAfter`.
 */
export class HttpSignatureKeyRing {
  private readonly keys = new Map<string, { k: HttpSignatureVerifyKey; pub: KeyObject }>();
  constructor(keys: readonly HttpSignatureVerifyKey[] = []) {
    for (const k of keys) this.add(k);
  }
  add(k: HttpSignatureVerifyKey): void {
    if (!KEY_ID.test(k.kid) || !k.product) throw new RangeError("a key needs a kid and a product");
    if (this.keys.has(k.kid)) throw new RangeError("a kid names one key");
    if (!(k.key instanceof Uint8Array) && (k.key.kty !== "OKP" || k.key.crv !== "Ed25519"))
      throw new RangeError("not an Ed25519 public key");
    const pub = publicKey(
      k.key instanceof Uint8Array ? k.key : ed25519Spki(Buffer.from(k.key.x ?? "", "base64url")),
    );
    this.keys.set(k.kid, { k, pub });
  }
  get(kid: string, created: Date): { product: string; pub: KeyObject } | undefined {
    const e = this.keys.get(kid);
    if (
      !e ||
      (e.k.notBefore && created < e.k.notBefore) ||
      (e.k.notAfter && created > e.k.notAfter)
    )
      return undefined;
    return { product: e.k.product, pub: e.pub };
  }
}

// ---- Checking ----------------------------------------------------------------------------------

/**
 * Why a request was refused; answer 401 `signature-invalid` to each and log the label only.
 * `missing`: no signature. `form`: a header is there twice or is not of this profile. `coverage`: a
 * part that must be signed is not. `digest`: the body is another one. `stale`: outside the window.
 * `key`: not one of your keys at that time. `signature`: it does not verify. `replayed`: taken before.
 */
export type HttpSignatureFailure =
  "missing" | "form" | "coverage" | "digest" | "stale" | "key" | "signature" | "replayed";

export type HttpSignatureResult =
  | { ok: true; kid: string; product: string; created: Date; covered: readonly string[] }
  | { ok: false; reason: HttpSignatureFailure };

export interface HttpSignatureVerifierOptions {
  /** Your address as the caller sees it, such as `https://api.example.in`: never from a header. */
  origin: string;
  keys: HttpSignatureKeyRing;
  /** Shared by every instance in production (`RedisReplayStore`). */
  replay: ReplayStore;
  /** Headers that must be there and signed too, such as `webhook-id`. */
  require?: readonly string[];
  now?: () => Date;
  /** Tests only: a local server over plain http. */
  testAllowLoopback?: boolean;
}

export interface HttpToVerify {
  method: string;
  /** Path and query exactly as received (`req.originalUrl`): it starts with `/`. */
  path: string;
  headers: WebhookHeaderBag;
  /** The raw bytes, before any parsing. */
  body?: Uint8Array;
}

const INPUT =
  /^([a-z][a-z0-9_-]{0,31})=(\(("[^"]+"(?: "[^"]+"){0,15})\)((?:;[a-z]+=(?:"[^"\\]*"|\d{1,12})){3}))$/;
const SIGNATURE = /^([a-z][a-z0-9_-]{0,31})=:([A-Za-z0-9+/]{86}==):$/;

/** Checks the requests that other products send to one address. */
export class HttpSignatureVerifier {
  constructor(private readonly o: HttpSignatureVerifierOptions) {
    const origin = targetUri(o.origin, o.testAllowLoopback === true);
    if (origin === null || new URL(origin).origin !== o.origin.replace(/\/$/, ""))
      throw new RangeError("origin is https and a host, without a path");
  }

  async verify(r: HttpToVerify): Promise<HttpSignatureResult> {
    const fail = (reason: HttpSignatureFailure): HttpSignatureResult => ({ ok: false, reason });
    const input = headerOf(r.headers, "signature-input");
    const signature = headerOf(r.headers, "signature");
    if (input === null || signature === null) return fail("missing");
    const i = INPUT.exec(input);
    const s = SIGNATURE.exec(signature);
    if (!i || !s || i[1] !== s[1]) return fail("form");
    const params = new Map(
      (i[4] as string)
        .slice(1)
        .split(";")
        .map((p) => p.split(/=(.*)/s).slice(0, 2) as [string, string]),
    );
    const created = params.get("created") ?? "";
    const kid = (params.get("keyid") ?? "").slice(1, -1);
    if (!/^\d+$/.test(created) || !KEY_ID.test(kid) || params.get("alg") !== '"ed25519"')
      return fail("form");

    const covered = (i[3] as string).split(" ").map((c) => c.slice(1, -1));
    const method = r.method.toUpperCase();
    const uri = r.path.startsWith("/")
      ? targetUri(this.o.origin.replace(/\/$/, "") + r.path, this.o.testAllowLoopback === true)
      : null;
    if (uri === null || !METHOD.test(method) || new Set(covered).size !== covered.length)
      return fail("form");
    const values = new Map<string, string>();
    for (const c of covered) {
      if (c === "@method" || c === "@target-uri") continue;
      const v = NAME.test(c) ? headerOf(r.headers, c) : null;
      if (v === null || v === "repeated" || !VALUE.test(v)) return fail("form");
      values.set(c, v);
    }
    const body = r.body ?? new Uint8Array();
    const must = [
      "@method",
      "@target-uri",
      "content-digest",
      ...(body.byteLength > 0 || headerOf(r.headers, "content-type") !== null
        ? ["content-type"]
        : []),
      ...(NEEDS_IDEMPOTENCY.has(method) || headerOf(r.headers, "idempotency-key") !== null
        ? ["idempotency-key"]
        : []),
      ...(this.o.require ?? []).map((h) => h.toLowerCase()),
    ];
    if (!must.every((c) => covered.includes(c))) return fail("coverage");

    const now = (this.o.now?.() ?? new Date()).getTime() / 1000;
    const age = now - Number(created);
    if (age > HTTP_SIGNATURE_MAX_AGE_SECONDS || age < -HTTP_SIGNATURE_MAX_SKEW_SECONDS)
      return fail("stale");
    if (values.get("content-digest") !== digestOf(body)) return fail("digest");
    const at = new Date(Number(created) * 1000);
    const key = this.o.keys.get(kid, at);
    if (!key) return fail("key");
    const base = signatureBase(
      method,
      uri,
      covered,
      (c) => values.get(c) as string,
      i[2] as string,
    );
    const bytes = Buffer.from(s[2] as string, "base64");
    if (bytes.byteLength !== 64 || !nodeVerify(null, base, key.pub, bytes))
      return fail("signature");
    if (!READS.has(method)) {
      // Ed25519 is deterministic: one request signed in one second has one signature base.
      const id = toBase64Url(createHash("sha256").update(kid).update("\n").update(base).digest());
      const until = new Date(at.getTime() + (HTTP_SIGNATURE_MAX_AGE_SECONDS + 60) * 1000);
      if (!(await this.o.replay.claim(`http-signature:${id}`, until))) return fail("replayed");
    }
    return { ok: true, kid, product: key.product, created: at, covered };
  }
}

// ---- KMS ---------------------------------------------------------------------------------------

/** The signer of your product's own Ed25519 key in the KMS; its `kid` names one public key. */
export async function kmsHttpSigner(kms: KmsPort, keyId: string): Promise<HttpSignatureSigner> {
  const kid = kms.pinSigningKey ? await kms.pinSigningKey(keyId, KMS_HTTP_SIGNATURE_ALG) : keyId;
  return { kid, sign: (base) => kms.sign(kid, base, KMS_HTTP_SIGNATURE_ALG) };
}

/** What you give the other product, or put in your JWKS: the public key of `kid`. */
export async function kmsHttpVerifyKey(
  kms: KmsPort,
  kid: string,
  product: string,
): Promise<HttpSignatureVerifyKey> {
  return { kid, product, key: await kms.getPublicKey(kid) };
}

/** The start-up check: the key is there, is Ed25519, and signs. Refuses with IPB-KMS-001. */
export async function assertHttpSigningKey(kms: KmsPort, keyId: string): Promise<{ kid: string }> {
  const refused = (reason: string, cause?: unknown) =>
    new PortError("IPB-KMS-001", "KMS", {
      detail: `the key for signed requests failed its start-up check (${reason})`,
      meta: { reason, ...(cause instanceof IpbError ? { cause_code: cause.code } : {}) },
    });
  let signer: HttpSignatureSigner;
  let spki: Uint8Array;
  try {
    signer = await kmsHttpSigner(kms, keyId);
    spki = await kms.getPublicKey(signer.kid);
    publicKey(spki);
  } catch (e) {
    throw refused("signing_key_missing_or_not_ed25519", e);
  }
  const probe = new TextEncoder().encode("ipb-http-signature-key-startup-check");
  let ok: boolean;
  try {
    ok = verifyHttpSignatureBytes(probe, await signer.sign(probe), spki);
  } catch (e) {
    throw refused("signing_key_round_trip_failed", e);
  }
  if (!ok) throw refused("signing_key_round_trip_failed");
  return { kid: signer.kid };
}
