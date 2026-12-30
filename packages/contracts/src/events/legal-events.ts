// Four signed messages of LawDocs' own areas (Ecosystem Specification §6.31 `legal`, §6.32 `esign`;
// LawDocs PR-LD-68 (2); R1-D-771): an agreement that was executed, an order of a court, a signing
// request that was completed and a stamp certificate that was verified. All four are regulated
// messages (§3.6).
//
// The fields are the words of the Specification's tables, of its entities 25, 46 and 48 (§5.2) and of
// its sample A.10, in snake case. §6.31 is for one organisation's own products only: never the
// Operations Hub, never another organisation.
//
// People are references. Every text and unknown field is searched for an Aadhaar number, a PAN, an
// e-mail address and a phone number; the references and the numbers of a register are not.
import { z } from "zod";
import { SIGNING_METHODS } from "../ports/esign.js";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { indianState } from "./documents.js";
import { lenderText } from "./text.js";

/** The schema version these types start at (the envelope's `schemaver`). */
export const LEGAL_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const version = z.number().int().min(1).max(1e9);
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paise = z.number().int().min(0).max(1e15);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");

/** Fields that hold a reference or a number of a register: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "agreement_id",
  "business_ref",
  "party_ref",
  "document_id",
  "document_sha256",
  "stamp_refs",
  "court_case_id",
  "order_id",
  "signing_request_id",
  "signed_sha256",
  "esp_transaction_ids",
  "serial_hash",
  "signer_ref",
  "evidence_pack_ref",
  "link_ref",
  "stamp_id",
  "certificate_no",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({
      code: "custom",
      message: m.replace("in a collateral payload", "in a legal message"),
    });
};

// ---- §6.31 Legal work ----------------------------------------------------------------------------

/** Key (agreement_id, version). Sent when the formalities are complete: signed, stamped, witnessed. */
export const AgreementExecutedData = z
  .object({
    agreement_id: ref,
    version,
    /** Such as `LD-AGR-…`. */
    business_ref: ref,
    type: code,
    /** Who the parties are by pseudonymous reference, and what each of them is in it. */
    parties: z
      .array(z.object({ party_ref: ref, role: code }).loose())
      .min(1)
      .max(100),
    executed_at: at,
    document_id: ref,
    document_sha256: sha256,
    /** The `stamp_id` of each certificate; empty where no duty is due. */
    stamp_refs: z.array(ref).max(50),
    /** `null` where the agreement has none. */
    dispute_clause: z
      .object({
        /** The institution that the clause names, by its reference or code. */
        institution: ref.optional(),
        seat: lenderText(120).optional(),
        rules_ref: ref.optional(),
      })
      .loose()
      .nullable(),
  })
  .loose()
  .superRefine(noPersonalData);
export type AgreementExecutedData = z.infer<typeof AgreementExecutedData>;

/**
 * Key (court_case_id, order_id). Sent after a person read the order and verified the entry. The
 * lender's own recovery cases have `OrderRecorded` (§6.10) instead.
 */
export const CourtOrderRecordedData = z
  .object({
    court_case_id: ref,
    order_id: ref,
    /** One of `ORDER_TYPES`, for spelling. */
    order_type: code,
    /** As in `OrderRecorded`: what is to be done, and by when where the order gives a day. */
    directions: z
      .array(z.object({ text: lenderText(2000), due_date: date.optional() }).loose())
      .max(100),
    document_id: ref,
    document_sha256: sha256,
  })
  .loose()
  .superRefine(noPersonalData);
export type CourtOrderRecordedData = z.infer<typeof CourtOrderRecordedData>;

// ---- §6.32 Signing and stamping ------------------------------------------------------------------

/** Methods that an eSign Service Provider carries out, each with a transaction of its own. */
const ESP_METHODS: readonly string[] = ["AADHAAR_OTP_ESIGN", "AADHAAR_BIO_ESIGN", "ACCOUNT_ESIGN"];

/**
 * Key (signing_request_id, version). It is strict: §6.32 allows no log of a consent and no request to
 * the eSign Service Provider in it, and a signing address least of all.
 */
export const SigningRequestCompletedData = z
  .object({
    signing_request_id: ref,
    version,
    document_id: ref,
    /** The file with every signature in it. */
    signed_sha256: sha256,
    esp_transaction_ids: z.array(ref).max(100),
    /** Absent where nobody signed with a certificate. */
    certificate_summary: z
      .object({
        issuer: z.string().min(1).max(200),
        /** The hash of the serial number, never the number. */
        serial_hash: z.string().regex(/^(sha256:)?[0-9a-f]{64}$/, "a SHA-256 in lower-case hex"),
        valid_to: date,
      })
      .strict()
      .optional(),
    signers: z
      .array(
        z
          .object({ signer_ref: ref, signing_method: z.enum(SIGNING_METHODS), signed_at: at })
          .strict(),
      )
      .min(1)
      .max(100),
    evidence_pack_ref: ref,
    /** The `signing_handoff_link` under which the request came. */
    link_ref: ref.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const methods = d.signers.map((s) => s.signing_method as string);
    if (methods.some((m) => ESP_METHODS.includes(m)) && !d.esp_transaction_ids.length)
      ctx.addIssue({
        code: "custom",
        path: ["esp_transaction_ids"],
        message: "an eSign has a transaction of the eSign Service Provider",
      });
    if (methods.some((m) => ESP_METHODS.includes(m) || m === "DSC") && !d.certificate_summary)
      ctx.addIssue({
        code: "custom",
        path: ["certificate_summary"],
        message: "an electronic signature has a certificate",
      });
  })
  .superRefine(noPersonalData);
export type SigningRequestCompletedData = z.infer<typeof SigningRequestCompletedData>;

/** §5.3 `stamp_verification_method`. */
export const STAMP_VERIFICATION_METHODS = [
  "VENDOR_API",
  "CRA_PUBLIC_CHECK_HUMAN",
  "SUB_REGISTRAR_LOCK",
] as const;

/** Key (stamp_id, version). A failed check is no message of this type: it ends the signing request. */
export const StampInstrumentVerifiedData = z
  .object({
    stamp_id: ref,
    version,
    /** ISO 3166-2, such as `IN-MH`. */
    state: indianState,
    /** The article of the State's schedule, as the certificate gives it. */
    article: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ().,/-]{0,63}$/, "an article of the schedule"),
    duty_paise: paise,
    /** The number of the certificate (UIN). */
    certificate_no: z.string().regex(/^[A-Za-z0-9/_.-]{3,64}$/, "a certificate number"),
    stamp_verification_method: z.enum(STAMP_VERIFICATION_METHODS),
    document_sha256: sha256,
  })
  .loose()
  .superRefine(noPersonalData);
export type StampInstrumentVerifiedData = z.infer<typeof StampInstrumentVerifiedData>;

// ---- Registry ------------------------------------------------------------------------------------

export const LEGAL_EVENTS = Object.freeze({
  AgreementExecuted: domainEventSpec("legal", "AgreementExecuted", AgreementExecutedData, [
    "agreement_id",
    "version",
  ]),
  CourtOrderRecorded: domainEventSpec("legal", "CourtOrderRecorded", CourtOrderRecordedData, [
    "court_case_id",
    "order_id",
  ]),
  SigningRequestCompleted: domainEventSpec(
    "esign",
    "SigningRequestCompleted",
    SigningRequestCompletedData,
    ["signing_request_id", "version"],
  ),
  StampInstrumentVerified: domainEventSpec(
    "esign",
    "StampInstrumentVerified",
    StampInstrumentVerifiedData,
    ["stamp_id", "version"],
  ),
} satisfies Record<string, DomainEventSpec>);
export type LegalEventName = keyof typeof LEGAL_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function legalIdempotencyKey(
  name: LegalEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(LEGAL_EVENTS[name], data);
}
