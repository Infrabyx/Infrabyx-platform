// ESIGN port (IPB-01 ESIGN; PL3 plan §8, PL3-D-04). Documents travel by reference (`documentId`,
// `sha256`), never inline. Signature types are never silently downgraded: a downgrade needs the
// signer's consent and a RULES legal-sufficiency rule. "Sign" is R3: an agent may only be the
// maker. Inbound webhooks are untrusted triggers; `handleWebhook` returns the status read back
// from the vendor (PL3-D-15, #19). PR-UDF-070 (R1-D-251): each signature record may carry the
// signer certificate's summary, and an envelope may hold several documents (optional methods, so
// existing adapters and callers are unaffected; an adapter without them refuses `unsupported`).
// PR-UDF-074 (R1-D-260): a download may name the tenant's STORAGE key (`keyRef`) the signed file is
// written under; the write fails closed (a reference that cannot be used fails the download).
// PR-UDF-086 (R1-D-287): an optional `returnUrl` on `createEnvelope`'s signer, `aadhaarEsign` and
// `dscSign`, where the ESP's hosted signing page sends the signer back to (`returnUrlProblem`).
// PR-LD-74 (R1-D-801): the product chooses the STORAGE class of its signed files (`SignedFileClass`).
import { z } from "zod";
import type { Port, PortCall, WebhookRequestMeta } from "./common.js";
import { classed, recipient } from "./payload-class.js";
import type { BucketClass } from "./storage.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");

/** Ecosystem §5 code table `signing_method` (v1.2). */
export const SIGNING_METHODS = [
  "AADHAAR_OTP_ESIGN",
  "AADHAAR_BIO_ESIGN",
  "ACCOUNT_ESIGN",
  "DSC",
  "E_ACCEPTANCE_OTP",
  "WET_INK",
] as const;
export type SigningMethod = (typeof SIGNING_METHODS)[number];

export const DocumentRef = z
  .object({
    documentId: internal(z.string().min(3)),
    sha256: internal(z.string().regex(/^[0-9a-f]{64}$/)),
    /** STORAGE key of the PDF; the adapter streams it to the ESP. */
    storageKey: internal(z.string().min(1)),
  })
  .strict();
export type DocumentRef = z.infer<typeof DocumentRef>;

/** The longest return URL an ESIGN adapter passes on (PR-UDF-086, R1-D-287). */
export const ESIGN_RETURN_URL_MAX = 2048;

/**
 * Why a return URL for the ESP's hosted signing page is refused, or null when it is admitted
 * (PR-UDF-086, R1-D-287): an absolute `https:` URL with a host, at most `ESIGN_RETURN_URL_MAX`
 * characters of printable ASCII, with no user name or password, no `@` anywhere, no fragment and
 * no query string, since the adapter adds nothing beyond the vendor's own redirect parameter and
 * the vendor's own return parameters are the vendor's to append. It must carry no personal data:
 * the product names its page by an opaque id only (e.g. `https://app.example/loans/<id>/sign/return`).
 * The vendor's return is never a result: the envelope's state is read back from the vendor as now.
 */
export function returnUrlProblem(value: unknown): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > ESIGN_RETURN_URL_MAX)
    return "length";
  if (!/^[\x21-\x7e]+$/.test(value)) return "characters";
  if (!/^https:\/\//i.test(value)) return "scheme";
  if (value.includes("@")) return "userinfo";
  if (value.includes("?")) return "query";
  if (value.includes("#")) return "fragment";
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return "unparsable";
  }
  if (u.protocol !== "https:" || !u.hostname) return "scheme";
  if (u.username || u.password) return "userinfo";
  return null;
}

/** A return URL `returnUrlProblem` admits (INTERNAL: an opaque page address, no personal data). */
export const ReturnUrl = z
  .string()
  .refine((v) => returnUrlProblem(v) === null, { message: "invalid return URL" });

export const Signer = z
  .object({
    /** Principal or party reference. */
    ref: internal(z.string().min(3)),
    name: recipient(z.string().min(1).max(200)),
    email: recipient(z.email()).optional(),
    phone: recipient(z.string().regex(/^\+[1-9]\d{7,14}$/)).optional(),
    method: internal(z.enum(SIGNING_METHODS)),
    /**
     * PR-UDF-086: where the ESP's hosted page sends this signer back after signing
     * (`returnUrlProblem`). Optional; without it the ESP account's own setting applies.
     */
    returnUrl: internal(ReturnUrl).optional(),
  })
  .strict();
export type Signer = z.infer<typeof Signer>;

export const SignatureField = z
  .object({
    signerRef: z.string(),
    page: z.number().int().positive(),
    x: z.number().nonnegative(),
    y: z.number().nonnegative(),
    width: z.number().positive(),
    height: z.number().positive(),
  })
  .strict();

/** At most this many documents in one multi-document envelope (PR-UDF-070, R1-D-251). */
export const MAX_ENVELOPE_DOCUMENTS = 10;

/** One document of a multi-document envelope, with its own signature positions. */
export const EnvelopeDocument = z
  .object({
    doc: DocumentRef,
    fields: SignatureField.array().max(100),
  })
  .strict();
export type EnvelopeDocument = z.infer<typeof EnvelopeDocument>;

/** The documents of a multi-document envelope: 1 to 10, unique ids and storage keys. */
export const EnvelopeDocuments = EnvelopeDocument.array()
  .min(1)
  .max(MAX_ENVELOPE_DOCUMENTS)
  .refine(
    (ds) =>
      new Set(ds.map((d) => d.doc.documentId)).size === ds.length &&
      new Set(ds.map((d) => d.doc.storageKey)).size === ds.length,
    { message: "document ids and storage keys must be unique" },
  );

export const ENVELOPE_STATES = [
  "draft",
  "sent",
  "partially_signed",
  "completed",
  "declined",
  "expired",
  "cancelled",
  "failed",
] as const;
export type EnvelopeState = (typeof ENVELOPE_STATES)[number];

export interface EnvelopeStatus {
  /** `esr_…` envelope id. */
  envelopeId: string;
  vendorRef: string;
  state: EnvelopeState;
  signers: {
    ref: string;
    state: "pending" | "signed" | "declined";
    method: SigningMethod;
    at?: string;
  }[];
  /**
   * Multi-document envelopes only (PR-UDF-070): each document's progress. A signer is `signed`
   * only once they signed every document, and the envelope is `completed` only when every
   * document is signed by every signer (all or nothing); a decline on any document declines it.
   */
  documents?: EnvelopeDocumentStatus[];
}

export interface EnvelopeDocumentStatus {
  documentId: string;
  state: "pending" | "partially_signed" | "signed";
  /** Signer references that have signed this document, in signing order. */
  signedBy: string[];
}

/**
 * The signer certificate of one signature, as the ESP issued it (PR-UDF-070, R1-D-251): fields
 * read from the certificate, never a judgement of trust (that is `verifyPadesSignatures`').
 * `subjectCommonName` is usually the signer's name: CONFIDENTIAL, signing evidence only.
 */
export interface SignerCertificateSummary {
  /** Hex, as Node prints it (upper case), the same as `verifyPadesSignatures`' `signer.serial`. */
  serialNumber: string;
  /** The issuer's distinguished name, as Node prints it (one `attribute=value` per line). */
  issuer: string;
  /** RFC 3339 (UTC). */
  notBefore: string;
  notAfter: string;
  /** SHA-256 of the certificate's DER, lower-case hex. */
  sha256: string;
  /** The subject's most specific common name; absent when the subject has none. */
  subjectCommonName?: string;
}

/**
 * Which signature of the signed PDF is this signer's (PR-LD-59, R1-D-716). A PDF signature covers the
 * file as it stood when it was made, and every later one is added behind it. So the first `bytes`
 * bytes of the signed file are the file as it stood right after this signature.
 */
export interface SignaturePosition {
  /** 1 for the first signature in the file. */
  number: number;
  bytes: number;
  /** SHA-256 of those first `bytes` bytes, lower-case hex. */
  sha256: string;
}

/** Signature record kept with the signed document (crypto-agility, IPB-01 ESIGN). */
export interface SignatureRecord {
  alg: string;
  keyId: string;
  certChainRef: string;
  signerRef: string;
  signedAt: string;
  /** The ESP's transaction id from its audit trail, where it gives one (PR-FBX-29 item 7). */
  espTransactionId?: string;
  /** The signer's IP address as the ESP recorded it (CONFIDENTIAL; signing evidence only). */
  signerIp?: string;
  /**
   * PR-UDF-070: the signer certificate's summary, from the ESP's own certificate (its response, or
   * the signature embedded in the signed PDF). Absent when the adapter cannot tie a certificate
   * to this signer.
   */
  signerCertificate?: SignerCertificateSummary;
  /**
   * PR-LD-59: this signer's signature in the signed PDF. Absent, never guessed, when the adapter
   * cannot tie each signature in the file to one signer.
   */
  inFile?: SignaturePosition;
}

/**
 * The file of an envelope as it stands now (`downloadSignedSoFar`, PR-LD-59). It is not the signed
 * document until `state` is `completed`: somebody may still decline.
 */
export interface SignedSoFar {
  state: "partially_signed" | "completed";
  storageKey: string;
  sha256: string;
  /** Those who have signed, each with `inFile`, in signing order. */
  signatures: SignatureRecord[];
  /** The references of the signers who have not signed yet, in the envelope's order. */
  waitingFor: string[];
}

/** One signed document of an envelope: the file written to STORAGE and its signature records. */
export interface SignedEnvelopeDocument {
  documentId: string;
  storageKey: string;
  sha256: string;
  signatures: SignatureRecord[];
}

/**
 * Options of `downloadSigned` and `downloadSignedDocuments` (Udofin PR-UDF-074, R1-D-260).
 * `keyRef` names one of the document's tenant's STORAGE keys (PR-UDF-058: a reference such as
 * `lender:lnd_01…`, never a key id) for the signed file, which is written under it to the class of
 * the product's signed files (`SignedFileClass`), as `storage.put(key, pdf, { bucketClass, keyRef })`. Fail closed: a reference the
 * STORAGE adapter refuses (`key_ref_invalid`, `key_ref_unknown`, `key_ref_prefix_conflict`, …) or a
 * key that cannot be used (`IPB-KMS-001` `storage_key_unavailable`) fails the download with that
 * STORAGE error, nothing is written, and the file is never written under the class key instead. A
 * malformed reference is refused before the ESP is called (`IPB-PORT-003` `key_ref_invalid`).
 * Without `keyRef` the write is as before: the class key, or the reference of the tenant's
 * `tenantKeyRefPrefixes` entry covering `tenant/<tenant>/esign/`.
 */
export interface EsignDownloadOptions {
  keyRef?: string;
}

/**
 * The STORAGE classes a product may keep its signed files and their certificates in (LawDocs
 * PR-LD-74, R1-D-801): the adapters' option `signedFileClass`, `REGULATED` when it is not given.
 * Both take a named key. An adapter never sets a lock or a period on the file; whoever must keep it
 * does that with STORAGE.
 */
export const SIGNED_FILE_CLASSES = [
  "REGULATED",
  "CONFIDENTIAL",
] as const satisfies readonly BucketClass[];
export type SignedFileClass = (typeof SIGNED_FILE_CLASSES)[number];

/** The class an adapter was given, or `REGULATED`; anything else throws when the adapter is made. */
export function signedFileClass(given: unknown): SignedFileClass {
  if (given === undefined) return "REGULATED";
  const cls = SIGNED_FILE_CLASSES.find((c) => c === given);
  if (!cls) throw new Error(`signedFileClass must be one of ${SIGNED_FILE_CLASSES.join(", ")}`);
  return cls;
}

export interface EsignPort extends Port {
  createEnvelope(
    doc: DocumentRef,
    signers: Signer[],
    order: "sequential" | "parallel",
    fields: z.infer<typeof SignatureField>[],
    call?: PortCall,
  ): Promise<{ envelopeId: string }>;
  sendForSignature(envelopeId: string, call?: PortCall): Promise<EnvelopeStatus>;
  getStatus(envelopeId: string): Promise<EnvelopeStatus>;
  /**
   * PR-UDF-070: one envelope over several documents (`EnvelopeDocuments`: 1 to 10, each with its
   * own reference and signature positions), signed by the same signers in one order. Optional:
   * an adapter that cannot do it refuses `IPB-PORT-001` `unsupported` (or does not have it).
   */
  createMultiDocumentEnvelope?(
    documents: EnvelopeDocument[],
    signers: Signer[],
    order: "sequential" | "parallel",
    call?: PortCall,
  ): Promise<{ envelopeId: string }>;
  /**
   * PR-UDF-070: every signed document of a completed envelope, in the order created, each written
   * to STORAGE with its signature records. Refused `not_completed` until every document is signed
   * by every signer (all or nothing). Optional, as `createMultiDocumentEnvelope`.
   */
  downloadSignedDocuments?(
    envelopeId: string,
    opts?: EsignDownloadOptions,
  ): Promise<{ documents: SignedEnvelopeDocument[] }>;
  /**
   * Signed PDF written to STORAGE; returns its key, SHA-256 and signature records. An envelope of
   * more than one document is refused (`multi_document`): use `downloadSignedDocuments`.
   * PR-UDF-074: `opts.keyRef` writes it under the tenant's named key, failing closed
   * (`EsignDownloadOptions`).
   */
  downloadSigned(
    envelopeId: string,
    opts?: EsignDownloadOptions,
  ): Promise<{ storageKey: string; sha256: string; signatures: SignatureRecord[] }>;
  /**
   * PR-LD-59: the file with the signatures it has now, before everybody has signed, so that each can
   * be checked before the next person signs. Written to STORAGE as `downloadSigned` writes its file,
   * a new object on each call: call it once after each signature. Refused `IPB-PORT-001`:
   * `not_signed` (nobody has signed), `envelope_closed` (declined, expired, cancelled or failed),
   * `multi_document`, `partial_file_unavailable` (the ESP gives no file yet) and
   * `signatures_unmatched` (the signatures in the file cannot be tied to those who have signed; read
   * the status again and retry). Then nothing is written. Optional, as `createMultiDocumentEnvelope`.
   */
  downloadSignedSoFar?(envelopeId: string, opts?: EsignDownloadOptions): Promise<SignedSoFar>;
  /**
   * The ESP's hosted signing page for one signer. PR-UDF-086: `returnUrl` (`returnUrlProblem`;
   * refused `IPB-PORT-001` `return_url_invalid` otherwise) is where that page sends the signer
   * back, passed to the vendor's own redirect setting; without it, the one given on the signer at
   * `createEnvelope`, else the ESP account's own setting. An adapter whose vendor fixes it at
   * creation refuses a different one (`return_url_fixed`). The return is never a result.
   */
  aadhaarEsign(session: {
    envelopeId: string;
    signerRef: string;
    method: "AADHAAR_OTP_ESIGN" | "AADHAAR_BIO_ESIGN";
    returnUrl?: string;
  }): Promise<{ redirectUrl: string }>;
  dscSign(session: {
    envelopeId: string;
    signerRef: string;
    returnUrl?: string;
  }): Promise<{ redirectUrl: string }>;
  verifySignature(doc: DocumentRef): Promise<{ valid: boolean; signatures: SignatureRecord[] }>;
  cancel(envelopeId: string, reason: string): Promise<void>;
  /** Parses the event, then reads the envelope back from the vendor; only that status is trusted. */
  handleWebhook(
    rawBody: Uint8Array,
    headers: Readonly<Record<string, string>>,
    meta?: WebhookRequestMeta,
  ): Promise<EnvelopeStatus>;
}

/** What an ESIGN adapter remembers about an envelope (the product persists it). */
export interface EsignEnvelopeRecord {
  envelopeId: string;
  adapter: string;
  vendorRef: string;
  doc: DocumentRef;
  order: "sequential" | "parallel";
  /** Per signer: the method it was created with (never downgraded) and the vendor's handle. */
  signers: { ref: string; method: SigningMethod; vendorKey: string; returnUrl?: string }[];
  createdAt: string;
}

/** Envelope ids ↔ vendor references, kept by the product (e.g. beside its signing workflow). */
export interface EsignEnvelopeStore {
  save(r: EsignEnvelopeRecord): Promise<void>;
  get(envelopeId: string): Promise<EsignEnvelopeRecord | null>;
  byVendorRef(adapter: string, vendorRef: string): Promise<EsignEnvelopeRecord | null>;
}
