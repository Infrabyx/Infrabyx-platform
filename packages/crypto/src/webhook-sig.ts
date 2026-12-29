// Vendor webhook signature verification (C-13) and the secrets we generate for inbound webhooks
// (C-19). The algorithm is the vendor's; the choice here is how strictly we verify: raw request
// bytes, constant-time comparison of decoded MACs, timestamp windows where the vendor sends one.
import {
  X509Certificate,
  createHash,
  createHmac,
  timingSafeEqual,
  verify as nodeVerify,
} from "node:crypto";
import { toBase64Url, toBytes, type BytesLike } from "./encoding.js";
import { randomBytes } from "./random.js";

const mac = (secret: BytesLike, data: Uint8Array): Buffer =>
  createHmac("sha256", Buffer.from(toBytes(secret)))
    .update(data)
    .digest();

const equal = (a: Uint8Array, b: Uint8Array): boolean =>
  a.byteLength === b.byteLength && timingSafeEqual(a, b);

const decodeHex = (s: string): Buffer | null =>
  /^(?:[0-9a-f]{2})+$/i.test(s) ? Buffer.from(s, "hex") : null;
const decodeBase64 = (s: string): Buffer | null => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 !== 0) return null;
  const b = Buffer.from(s, "base64");
  return b.toString("base64") === s ? b : null;
};

/** Razorpay `X-Razorpay-Signature`: hex HMAC-SHA256 of the raw body. */
export function verifyRazorpaySignature(
  secret: BytesLike,
  rawBody: Uint8Array,
  signatureHex: string,
): boolean {
  const got = decodeHex(signatureHex);
  return got !== null && equal(got, mac(secret, rawBody));
}

/**
 * Cashfree `x-webhook-signature`: base64 HMAC-SHA256 of timestamp ‖ raw body, with
 * `x-webhook-timestamp` inside ±`windowSeconds` (seconds or milliseconds since the epoch).
 */
export function verifyCashfreeSignature(
  secret: BytesLike,
  rawBody: Uint8Array,
  timestamp: string,
  signatureB64: string,
  opts: { now?: number; windowSeconds?: number } = {},
): boolean {
  if (!/^\d{10,13}$/.test(timestamp)) return false;
  const ts = Number(timestamp);
  const tsMs = timestamp.length === 13 ? ts : ts * 1000;
  if (Math.abs((opts.now ?? Date.now()) - tsMs) > (opts.windowSeconds ?? 300) * 1000) return false;
  const got = decodeBase64(signatureB64);
  return (
    got !== null &&
    equal(got, mac(secret, Buffer.concat([Buffer.from(timestamp, "ascii"), rawBody])))
  );
}

/** Meta `X-Hub-Signature-256: sha256=<hex>` over the raw body with the app secret. */
export function verifyMetaSignature(
  appSecret: BytesLike,
  rawBody: Uint8Array,
  header: string,
): boolean {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header);
  const got = m?.[1] ? decodeHex(m[1]) : null;
  return got !== null && equal(got, mac(appSecret, rawBody));
}

/**
 * C-19 in use: a vendor that cannot sign its webhooks presents our generated secret (bearer header
 * or URL credentials). Both values are hashed first, so the comparison is constant-time and does
 * not leak the secret's length.
 */
export function verifyWebhookSecret(expected: BytesLike, presented: string): boolean {
  const e = toBytes(expected);
  if (e.byteLength < 16) return false;
  const digest = (b: Uint8Array) => createHash("sha256").update(b).digest();
  return equal(digest(e), digest(Buffer.from(presented, "utf8")));
}

/** C-19: a 32-byte inbound-webhook secret, base64url, to be stored in SECRETS. */
export function generateWebhookSecret(): string {
  return toBase64Url(randomBytes(32));
}

// ---- Amazon SNS (SES event topics) -------------------------------------------------------------

export interface SnsMessage {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation" | string;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
}

export interface SnsVerifyOptions {
  /** The one topic this endpoint accepts. */
  topicArn: string;
  /** Regions whose signing certificates are accepted (ap-south-1, plus ap-south-2 for DR). */
  regions: readonly string[];
  /** PEM certificate for an already-validated SigningCertURL (fetched through egress and cached). */
  fetchCertificate(url: string): Promise<string>;
  now?: number;
}

export type SnsFailure =
  "signature_version" | "cert_url" | "topic" | "fields" | "certificate" | "signature";

/** True when the URL is an SNS signing certificate in one of the allowed regions. */
export function snsCertUrlAllowed(url: string, regions: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.protocol === "https:" &&
    u.port === "" &&
    u.username === "" &&
    u.password === "" &&
    u.search === "" &&
    u.hash === "" &&
    regions.some((r) => u.hostname === `sns.${r}.amazonaws.com`) &&
    /^\/SimpleNotificationService-[0-9a-f]+\.pem$/.test(u.pathname)
  );
}

function snsStringToSign(m: SnsMessage): string | null {
  const fields =
    m.Type === "Notification"
      ? [
          "Message",
          "MessageId",
          ...(m.Subject !== undefined ? ["Subject"] : []),
          "Timestamp",
          "TopicArn",
          "Type",
        ]
      : m.Type === "SubscriptionConfirmation" || m.Type === "UnsubscribeConfirmation"
        ? ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"]
        : null;
  if (!fields) return null;
  let out = "";
  for (const f of fields) {
    const v = (m as unknown as Record<string, unknown>)[f];
    if (typeof v !== "string") return null;
    out += `${f}\n${v}\n`;
  }
  return out;
}

/**
 * Verify an SNS message: SignatureVersion 2 (RSA-SHA256) only, v1 (SHA-1) refused; the signing
 * certificate URL pinned to the allowed regions; the TopicArn equal to the configured topic; the
 * certificate valid now. Returns null when valid, else the failure.
 */
export async function verifySnsMessage(
  m: SnsMessage,
  opts: SnsVerifyOptions,
): Promise<SnsFailure | null> {
  if (m.SignatureVersion !== "2") return "signature_version";
  if (!snsCertUrlAllowed(m.SigningCertURL, opts.regions)) return "cert_url";
  if (m.TopicArn !== opts.topicArn) return "topic";
  const toSign = snsStringToSign(m);
  const sig = typeof m.Signature === "string" ? decodeBase64(m.Signature) : null;
  if (toSign === null || sig === null) return "fields";
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(await opts.fetchCertificate(m.SigningCertURL));
  } catch {
    return "certificate";
  }
  const now = opts.now ?? Date.now();
  if (now < Date.parse(cert.validFrom) || now > Date.parse(cert.validTo)) return "certificate";
  const ok = nodeVerify("sha256", Buffer.from(toSign, "utf8"), cert.publicKey, sig);
  return ok ? null : "signature";
}

/**
 * C-25 (PL3-C-02): Leegality webhook `mac`, HMAC-SHA1 over the document id with the account's
 * private salt, compared in constant time. Verification only, for Leegality and nothing else; a
 * verified webhook is still only a trigger, and the adapter reads the status back before any
 * state change. `timestamp` (seconds, milliseconds or ISO 8601), when Leegality sends one, must
 * fall inside ±`windowSeconds`.
 */
export function verifyLeegalityMac(
  salt: BytesLike,
  documentId: string,
  macHex: string,
  opts: { timestamp?: string | number; now?: number; windowSeconds?: number } = {},
): boolean {
  if (!documentId || documentId.length > 200) return false;
  if (opts.timestamp !== undefined) {
    const t = opts.timestamp;
    const ms =
      typeof t === "number"
        ? t < 1e12
          ? t * 1000
          : t
        : /^\d{10}$/.test(t)
          ? Number(t) * 1000
          : /^\d{13}$/.test(t)
            ? Number(t)
            : Date.parse(t);
    if (!Number.isFinite(ms)) return false;
    if (Math.abs((opts.now ?? Date.now()) - ms) > (opts.windowSeconds ?? 300) * 1000) return false;
  }
  const got = decodeHex(macHex);
  const want = createHmac("sha1", Buffer.from(toBytes(salt)))
    .update(Buffer.from(documentId, "utf8"))
    .digest();
  return got !== null && equal(got, want);
}

// ---- Standard Webhooks v1 (IPB-10-21; C-13; PR-UDF-046, R1-D-199) ------------------------------

/** The Standard Webhooks timestamp window, either way: five minutes (IPB-10-21). */
export const STANDARD_WEBHOOK_TOLERANCE_SECONDS = 300;
/** At most this many signatures in one `webhook-signature` header are tried (rotation needs two). */
export const STANDARD_WEBHOOK_MAX_SIGNATURES = 8;

export interface StandardWebhookHeaders {
  /** `webhook-id`: the delivery id, the same on every retry of one event. */
  id: string;
  /** `webhook-timestamp`: unix seconds. */
  timestamp: string;
  /** `webhook-signature`: space-separated `v1,<base64>` entries. */
  signature: string;
}

export type StandardWebhookFailure = "headers" | "timestamp" | "signature";

/**
 * The key of a Standard Webhooks secret: `whsec_` and the base64 of 24 to 64 bytes (the
 * specification's range); anything else is a configuration fault and throws `RangeError`.
 */
function standardWebhookKey(secret: string): Buffer {
  const b = secret.startsWith("whsec_") ? decodeBase64(secret.slice(6)) : null;
  if (b === null || b.byteLength < 24 || b.byteLength > 64)
    throw new RangeError("a Standard Webhooks secret is whsec_ and the base64 of 24 to 64 bytes");
  return b;
}

/**
 * Verify a Standard Webhooks v1 delivery (IPB-10-21), as C-13 verifies a vendor's HMAC-SHA-256:
 * the base64 HMAC-SHA-256 of `<webhook-id>.<webhook-timestamp>.<raw body>` with any of `secrets`
 * (two during rotation), compared in constant time with each `v1` entry of the header, and the
 * timestamp inside ±`toleranceSeconds` (default 300) of now. Only `v1` is read: `v1a` (Ed25519) is
 * not an approved algorithm, so a header with no `v1` entry fails. Returns null when valid, else
 * the failure. `signStandardWebhook` signs an outgoing delivery.
 */
export function verifyStandardWebhook(
  secrets: readonly string[],
  rawBody: Uint8Array,
  h: StandardWebhookHeaders,
  opts: { now?: number; toleranceSeconds?: number } = {},
): StandardWebhookFailure | null {
  const keys = secrets.map(standardWebhookKey);
  if (keys.length === 0) throw new RangeError("no Standard Webhooks secret");
  if (!/^[\x21-\x7e]{1,256}$/.test(h.id) || h.signature.length > 4096) return "headers";
  if (!/^[0-9]{1,12}$/.test(h.timestamp)) return "headers";
  const tsMs = Number(h.timestamp) * 1000;
  const window = (opts.toleranceSeconds ?? STANDARD_WEBHOOK_TOLERANCE_SECONDS) * 1000;
  if (Math.abs((opts.now ?? Date.now()) - tsMs) > window) return "timestamp";
  const given = h.signature
    .split(" ")
    .filter((s) => s.startsWith("v1,"))
    .slice(0, STANDARD_WEBHOOK_MAX_SIGNATURES)
    .map((s) => decodeBase64(s.slice(3)))
    .filter((s): s is Buffer => s !== null);
  if (given.length === 0) return "signature";
  const signed = Buffer.concat([Buffer.from(`${h.id}.${h.timestamp}.`, "ascii"), rawBody]);
  let ok = false;
  for (const k of keys) {
    const want = mac(k, signed);
    for (const g of given) ok = equal(g, want) || ok;
  }
  return ok ? null : "signature";
}

/**
 * The three Standard Webhooks headers of one outgoing delivery (IPB-10-21; PR-FBX-C01, R1-D-744):
 * signed with one secret, or two during a rotation (the current one first).
 */
export function signStandardWebhook(
  secrets: readonly string[],
  id: string,
  rawBody: Uint8Array,
  now: Date = new Date(),
): { "webhook-id": string; "webhook-timestamp": string; "webhook-signature": string } {
  if (secrets.length < 1 || secrets.length > 2)
    throw new RangeError("one Standard Webhooks secret, or two during a rotation");
  if (!/^[\x21-\x7e]{1,256}$/.test(id)) throw new RangeError("a webhook-id is visible ASCII");
  const t = String(Math.floor(now.getTime() / 1000));
  return {
    "webhook-id": id,
    "webhook-timestamp": t,
    "webhook-signature": secrets
      .map((s) => signStandardWebhookForTest(s, id, t, rawBody))
      .join(" "),
  };
}

/** The `webhook-signature` of one secret, with a time stamp of the caller's: for tests. */
export function signStandardWebhookForTest(
  secret: string,
  id: string,
  timestamp: string,
  rawBody: Uint8Array,
): string {
  const signed = Buffer.concat([Buffer.from(`${id}.${timestamp}.`, "ascii"), rawBody]);
  return `v1,${mac(standardWebhookKey(secret), signed).toString("base64")}`;
}
