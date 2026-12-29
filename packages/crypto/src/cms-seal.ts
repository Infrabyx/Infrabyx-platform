// A file that only the holder of one private key can open: CMS AuthEnvelopedData (RFC 5083, RFC
// 5084), for an archive in a lender's own storage (PR-UDF-166 (3); owner's answer #384; C-34,
// R1-D-700). The file is under a new AES-256-GCM key, and that key under the receiver's certificate
// by RSA-OAEP with SHA-256 (RFC 8017, RFC 4055). OpenSSL 3 opens it with no program of the platform:
//
//   openssl cms -decrypt -binary -inform DER -in a.zip.cms -inkey lender.key -out a.zip
//
// The platform keeps no key: what is sealed here nobody can open without the receiver's private key,
// the platform included. Which certificate to use is a decision of people; this module only says
// what a certificate is and refuses one that cannot be used.
import { constants, createCipheriv, publicEncrypt } from "node:crypto";
import { TAG } from "./der.js";
import { keyUsage, parseCert, validAt, type ParsedCert } from "./pades-x509.js";
import { randomBytes } from "./random.js";

const MIN_RSA_BITS = 3072;
/** AES-GCM's limit is far above it; the sealed file is held in memory. */
export const CMS_SEAL_MAX_BYTES = 256 * 1024 * 1024 - 16 * 1024;

export const SEAL_CERTIFICATE_REFUSALS = [
  /** Not one X.509 certificate, PEM or DER. */
  "not_a_certificate",
  /** Before its first day or after its last one. */
  "not_valid_now",
  /** Not RSA, or its key is under 3072 bits. */
  "key_unsuitable",
  /** The certificate says what its key is for, and encrypting a key is not in it. */
  "usage_forbids",
] as const;
export type SealCertificateRefusal = (typeof SEAL_CERTIFICATE_REFUSALS)[number];

export class SealCertificateError extends Error {
  constructor(readonly reason: SealCertificateRefusal) {
    super(`the certificate cannot be used to seal a file: ${reason}`);
    this.name = "SealCertificateError";
  }
}

/** What people compare before they approve a certificate. */
export interface SealCertificate {
  /** SHA-256 of the DER, in lower-case hexadecimal digits; the receiver reads out the same. */
  fingerprint: string;
  notBefore: Date;
  notAfter: Date;
  keyBits: number;
}

// ---- a small DER writer: definite lengths, as the reader wants them

const sizeOf = (parts: readonly Uint8Array[]) => parts.reduce((n, p) => n + p.byteLength, 0);
/** The tag and the length of a value of `size` bytes. */
function head(tag: number, size: number): Buffer {
  const length: number[] = [];
  if (size < 0x80) length.push(size);
  else {
    for (let n = size; n > 0; n = Math.floor(n / 256)) length.unshift(n % 256);
    length.unshift(0x80 | length.length);
  }
  return Buffer.from([tag, ...length]);
}
const tlv = (tag: number, ...parts: Uint8Array[]): Buffer =>
  Buffer.concat([head(tag, sizeOf(parts)), ...parts]);
const sequence = (...parts: Uint8Array[]) => tlv(TAG.SEQUENCE, ...parts);
const small = (n: number) => tlv(TAG.INTEGER, Buffer.from([n]));
function oid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split(".").map(Number) as [number, number, ...number[]];
  const out: number[] = [];
  for (const arc of [a * 40 + b, ...rest]) {
    const digits = [arc % 128];
    for (let n = Math.floor(arc / 128); n > 0; n = Math.floor(n / 128))
      digits.unshift((n % 128) | 0x80);
    out.push(...digits);
  }
  return tlv(TAG.OID, Buffer.from(out));
}

const CONSTRUCTED_0 = 0xa0;
const CONSTRUCTED_1 = 0xa1;
const PRIMITIVE_0 = 0x80;
const SHA256 = sequence(oid("2.16.840.1.101.3.4.2.1"), tlv(TAG.NULL));
const OAEP_SHA256 = sequence(
  oid("1.2.840.113549.1.1.7"),
  sequence(
    tlv(CONSTRUCTED_0, SHA256),
    tlv(CONSTRUCTED_1, sequence(oid("1.2.840.113549.1.1.8"), SHA256)),
  ),
);
const AUTH_ENVELOPED_DATA = oid("1.2.840.113549.1.9.16.1.23");
const DATA = oid("1.2.840.113549.1.7.1");
const AES_256_GCM = oid("2.16.840.1.101.3.4.1.46");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const CHUNK_BYTES = 4 * 1024 * 1024;

function derOf(cert: string | Uint8Array): Uint8Array {
  if (typeof cert !== "string") return cert;
  const pem =
    /^\s*-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----\s*$/.exec(cert);
  if (!pem) throw new SealCertificateError("not_a_certificate");
  return Buffer.from(pem[1]!, "base64");
}

function usable(cert: string | Uint8Array, now: Date): { c: ParsedCert; keyBits: number } {
  let c: ParsedCert;
  let encrypts: boolean;
  let keyBits = 0;
  try {
    c = parseCert(derOf(cert));
    // Bit 2 is keyEncipherment (RFC 5280 §4.2.1.3).
    encrypts = keyUsage(c)?.(2) ?? true;
    const key = c.x509.publicKey;
    if (key.asymmetricKeyType === "rsa") keyBits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  } catch {
    throw new SealCertificateError("not_a_certificate");
  }
  if (!validAt(c, now)) throw new SealCertificateError("not_valid_now");
  if (keyBits < MIN_RSA_BITS) throw new SealCertificateError("key_unsuitable");
  if (!encrypts) throw new SealCertificateError("usage_forbids");
  return { c, keyBits };
}

/** Reads a certificate, PEM or DER, and refuses one that cannot be used (`SealCertificateError`). */
export function readSealCertificate(cert: string | Uint8Array, now = new Date()): SealCertificate {
  const { c, keyBits } = usable(cert, now);
  return { fingerprint: c.sha256, notBefore: c.notBefore, notAfter: c.notAfter, keyBits };
}

/**
 * Seals `bytes` for the holder of the certificate's private key. `fingerprint` is the one that people
 * approved: another certificate is refused, so that a changed setting cannot change who can read.
 */
export function sealForCertificate(
  bytes: Uint8Array,
  cert: string | Uint8Array,
  o: { fingerprint: string; now?: Date },
): Uint8Array {
  if (bytes.byteLength > CMS_SEAL_MAX_BYTES) throw new RangeError("the file is too large to seal");
  const { c } = usable(cert, o.now ?? new Date());
  if (c.sha256 !== o.fingerprint)
    throw new Error("the certificate is not the one that was approved");
  const key = Buffer.from(randomBytes(32));
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
    const sealedKey = publicEncrypt(
      { key: c.x509.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
      key,
    );
    const receiver = sequence(
      small(0), // the receiver is named by issuer and serial number
      sequence(c.issuer, tlv(TAG.INTEGER, c.serial)),
      OAEP_SHA256,
      tlv(TAG.OCTET_STRING, sealedKey),
    );
    // GCM keeps the length, so every length is known before: the file is written once, in its place,
    // and never copied as a whole.
    const size = bytes.byteLength;
    const content = [
      DATA,
      sequence(AES_256_GCM, sequence(tlv(TAG.OCTET_STRING, nonce), small(TAG_BYTES))),
      head(PRIMITIVE_0, size),
    ];
    const receivers = [small(0), tlv(TAG.SET, receiver)];
    const macSize = 2 + TAG_BYTES;
    const contentHead = head(TAG.SEQUENCE, sizeOf(content) + size);
    const inner = sizeOf([...receivers, contentHead, ...content]) + size + macSize;
    const innerHead = head(TAG.SEQUENCE, inner);
    const outerHead = head(CONSTRUCTED_0, innerHead.byteLength + inner);
    const before = Buffer.concat([
      head(TAG.SEQUENCE, sizeOf([AUTH_ENVELOPED_DATA, outerHead, innerHead]) + inner),
      AUTH_ENVELOPED_DATA,
      outerHead,
      innerHead,
      ...receivers,
      contentHead,
      ...content,
    ]);
    const out = Buffer.alloc(before.byteLength + size + macSize);
    let at = before.copy(out);
    for (let i = 0; i < size; i += CHUNK_BYTES)
      at += cipher.update(bytes.subarray(i, i + CHUNK_BYTES)).copy(out, at);
    at += cipher.final().copy(out, at);
    tlv(TAG.OCTET_STRING, cipher.getAuthTag()).copy(out, at);
    return out;
  } finally {
    key.fill(0);
  }
}
