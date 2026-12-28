// What a borrower asks of the lender through an LSP, and what comes back (Ecosystem Specification
// v1.6; PR-068 to PR-070, PR-072, PR-075; owner, 28 Dec 2026, #386; R1-D-697): service requests
// (§6.3), the revocation of a mandate (§6.4), the due diligence that an OTP e-KYC left open (§6.2),
// a request under the data protection law (§6.14), and what a borrower does after sending a
// complaint (§6.12). The three answers of the lender and both forms of `DataPrincipalRequest` are
// regulated messages (§3.6).
//
// A registry of its own: `LOAN_EVENTS` and `GRIEVANCE_EVENTS` stay as they are, so code that handles
// each of their events stays complete. An event asks or answers; nothing here changes a loan, moves
// money or cancels a mandate by itself.
//
// People are references. Personal data is refused in every event but the complaint, whose text is
// the borrower's own (as in `grievance-events.ts`).
import { z } from "zod";
import { indiaDate } from "../ports/pledge-dep.js";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { GrievanceAttachment } from "./grievance-events.js";
import { linkFreeText } from "./text.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const REQUEST_EVENTS_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });

/** Fields that hold a bank's or a system's own reference: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "request_id",
  "loan_id",
  "application_id",
  "lsp_application_ref",
  "lsp_mandate_ref",
  "umrn",
  "utr",
  "document_id",
  "document_ids",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const message of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({
      code: "custom",
      message: message.replace("in a collateral payload", "in a request; use a reference"),
    });
};
const notBefore = (
  ctx: z.RefinementCtx,
  field: string,
  later: string | undefined,
  first: string,
  what: string,
) => {
  if (later !== undefined && Date.parse(later) < Date.parse(first))
    ctx.addIssue({ code: "custom", path: [field], message: `${field} is before ${what}` });
};

// ---- §6.3 service requests -----------------------------------------------------------------------

/** For spelling only: `type` is an open code, and a lender may take more. */
export const SERVICE_REQUEST_TYPE_CODES = [
  "STATEMENT",
  "FORECLOSURE_QUOTE",
  "PART_PREPAYMENT",
  "NOC",
  "REFUND",
  "HARDSHIP",
] as const;

/** Key `request_id`. `respond_by` is the lender's own time limit for this type, as the LSP shows it. */
export const ServiceRequestRaisedData = z
  .object({
    request_id: ref,
    loan_id: ref,
    lsp_application_ref: ref.optional(),
    type: code,
    requested_at: at,
    /**
     * What the type needs, in snake case: codes, dates, numbers (money in integer paise). A new
     * phone number or address never travels here; the lender takes it by its own verified way.
     */
    input: z
      .record(
        z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "a snake-case name"),
        z.union([z.string().min(1).max(500), z.number(), z.boolean()]),
      )
      .refine((v) => Object.keys(v).length <= 30, "at most 30 fields"),
    respond_by: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    notBefore(ctx, "respond_by", d.respond_by, d.requested_at, "the request");
    noPersonalData(d, ctx);
  });
export type ServiceRequestRaisedData = z.infer<typeof ServiceRequestRaisedData>;

/**
 * Key (request_id, outcome), so a request may have an interim answer and a final one. Signed. The
 * message is shown as the lender's words and carries no link; a document travels by its id.
 */
export const ServiceRequestAnsweredData = z
  .object({
    request_id: ref,
    outcome: code,
    message: linkFreeText(2000),
    document_ids: z.array(ref).max(20).optional(),
    answered_at: at,
  })
  .loose()
  .superRefine(noPersonalData);
export type ServiceRequestAnsweredData = z.infer<typeof ServiceRequestAnsweredData>;

// ---- §6.4 the revocation of a mandate ------------------------------------------------------------

/** Key (lsp_mandate_ref, requested_at). The borrower asks; the lender decides. */
export const MandateRevocationRequestedData = z
  .object({
    lsp_mandate_ref: ref,
    umrn: z
      .string()
      .regex(/^[A-Za-z0-9]{10,35}$/, "a UMRN")
      .optional(),
    loan_id: ref,
    requested_at: at,
  })
  .loose()
  .superRefine(noPersonalData);
export type MandateRevocationRequestedData = z.infer<typeof MandateRevocationRequestedData>;

/** Closed: cancel it, keep it (with a reason), or register another mandate first. */
export const MANDATE_REVOCATION_OUTCOMES = ["CANCEL", "KEEP", "REPLACE_FIRST"] as const;
export type MandateRevocationOutcome = (typeof MANDATE_REVOCATION_OUTCOMES)[number];

/**
 * Key (lsp_mandate_ref, requested_at, outcome), the first two as the request has them. Signed: the
 * LSP cancels at the bank on a verified `CANCEL` only (`mandateRevocationAllows`).
 */
export const MandateRevocationAnsweredData = z
  .object({
    lsp_mandate_ref: ref,
    /** The request's own `requested_at`, not the time of the answer. */
    requested_at: at,
    outcome: z.enum(MANDATE_REVOCATION_OUTCOMES),
    reason: linkFreeText(1000).optional(),
    answered_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.outcome === "KEEP" && !d.reason)
      ctx.addIssue({ code: "custom", path: ["reason"], message: "to keep it needs a reason" });
    notBefore(ctx, "answered_at", d.answered_at, d.requested_at, "the request");
    noPersonalData(d, ctx);
  });
export type MandateRevocationAnsweredData = z.infer<typeof MandateRevocationAnsweredData>;

/**
 * Whether an answer whose signature was verified lets the LSP cancel this very request's mandate at
 * the bank: `CANCEL`, for the same mandate and the same moment. Anything else does not.
 */
export function mandateRevocationAllows(
  request: MandateRevocationRequestedData,
  answer: MandateRevocationAnsweredData,
): boolean {
  return (
    answer.outcome === "CANCEL" &&
    answer.lsp_mandate_ref === request.lsp_mandate_ref &&
    Date.parse(answer.requested_at) === Date.parse(request.requested_at)
  );
}

// ---- §6.2 customer due diligence -----------------------------------------------------------------

/** Closed: face to face, or by the video process of the KYC Directions. */
export const CDD_METHODS = ["FULL_CDD", "V_CIP"] as const;

/**
 * Key (customer_ref or application_id, completed_at). Signed. The lender has completed the due
 * diligence that an OTP e-KYC left open (KYC Directions para 25(7)). Strict: exactly one reference,
 * the level, the method and the time, so no KYC data can travel with it.
 */
export const CustomerDueDiligenceCompletedData = z
  .object({
    customer_ref: ref.optional(),
    application_id: ref.optional(),
    kyc_level: code,
    method: z.enum(CDD_METHODS),
    completed_at: at,
  })
  .strict()
  .refine(
    (d) => (d.customer_ref === undefined) !== (d.application_id === undefined),
    "either the customer's or the application's reference",
  )
  .superRefine(noPersonalData);
export type CustomerDueDiligenceCompletedData = z.infer<typeof CustomerDueDiligenceCompletedData>;

// ---- §6.14 requests under the data protection law ------------------------------------------------

/** For spelling only: `type` is an open code. */
export const DATA_PRINCIPAL_REQUEST_TYPES = [
  "ACCESS",
  "CORRECTION",
  "ERASURE",
  "GRIEVANCE",
  "NOMINATION",
] as const;
export const DATA_PRINCIPAL_REQUEST_STATUSES = [
  "ACCEPTED",
  "IN_PROGRESS",
  "DONE",
  "REFUSED",
] as const;

/** The request, key `request_id`. It names no new value of a correction: only what it is about. */
export const DataPrincipalRequestForwarded = z
  .object({
    request_id: ref,
    type: code,
    party_ref: ref,
    /** Which data, by codes that both sides know, for example `LOAN_RECORDS`. */
    scope: z.array(code).min(1).max(50),
    received_at: at,
    forwarded_at: at,
    /** The last day for the answer, a date in India. */
    due: z.iso.date(),
    /** An answer has one, a request never. */
    status: z.undefined().optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    notBefore(ctx, "forwarded_at", d.forwarded_at, d.received_at, "the receipt");
    if (d.due < indiaDate(new Date(d.received_at)))
      ctx.addIssue({ code: "custom", path: ["due"], message: "due is before the receipt" });
    noPersonalData(d, ctx);
  });
export type DataPrincipalRequestForwarded = z.infer<typeof DataPrincipalRequestForwarded>;

/** The answer of the receiving fiduciary, key (request_id, status). */
export const DataPrincipalRequestAnswer = z
  .object({
    request_id: ref,
    status: z.enum(DATA_PRINCIPAL_REQUEST_STATUSES),
    /** The fiduciary's words to the person, for example why a record must stay. */
    reason: linkFreeText(2000).optional(),
    document_id: ref.optional(),
    at,
  })
  .loose()
  .superRefine(noPersonalData);
export type DataPrincipalRequestAnswer = z.infer<typeof DataPrincipalRequestAnswer>;

/** One event name for both ways (§6.14): with a `status` it is the answer, else the request. Signed. */
export const DataPrincipalRequestData = z.union([
  DataPrincipalRequestAnswer,
  DataPrincipalRequestForwarded,
]);
export type DataPrincipalRequestData = z.infer<typeof DataPrincipalRequestData>;
export const isDataPrincipalAnswer = (
  d: DataPrincipalRequestData,
): d is DataPrincipalRequestAnswer => d.status !== undefined;

// ---- §6.12 the borrower after a complaint --------------------------------------------------------

export const GRIEVANCE_RESPONSE_KINDS = [
  "MESSAGE",
  "NOT_SATISFIED",
  "ACCEPTED",
  "WITHDRAWN",
] as const;
/** Key (grievance_id, seq). Before closure only; after it the event is `GrievanceReopened`. */
export const GrievanceBorrowerRespondedData = z
  .object({
    grievance_id: ref,
    seq: z.number().int().min(1).max(1e9),
    kind: z.enum(GRIEVANCE_RESPONSE_KINDS),
    text: z.string().trim().min(1).max(8000).optional(),
    attachments: z.array(GrievanceAttachment).max(20).optional(),
    at,
  })
  .loose()
  .refine((d) => d.kind !== "MESSAGE" || d.text !== undefined || !!d.attachments?.length, {
    path: ["text"],
    message: "a message has words or an attachment",
  });
export type GrievanceBorrowerRespondedData = z.infer<typeof GrievanceBorrowerRespondedData>;

// ---- The registry --------------------------------------------------------------------------------

export interface RequestEventSpec extends DomainEventSpec {
  /** Who sends it. `BOTH`: the request one way and its answer the other, or between any two. */
  direction: "LSP_TO_LENDER" | "LENDER_TO_LSP" | "BOTH";
}
const spec = (
  direction: RequestEventSpec["direction"],
  ...args: Parameters<typeof domainEventSpec>
): RequestEventSpec => Object.freeze({ ...domainEventSpec(...args), direction });
const IN = "LENDER_TO_LSP";
const OUT = "LSP_TO_LENDER";

/** The events of this file by their Specification name. */
export const REQUEST_EVENTS = Object.freeze({
  ServiceRequestRaised: spec(OUT, "servicing", "ServiceRequestRaised", ServiceRequestRaisedData, [
    "request_id",
  ]),
  ServiceRequestAnswered: spec(
    IN,
    "servicing",
    "ServiceRequestAnswered",
    ServiceRequestAnsweredData,
    ["request_id", "outcome"],
  ),
  MandateRevocationRequested: spec(
    OUT,
    "payments",
    "MandateRevocationRequested",
    MandateRevocationRequestedData,
    ["lsp_mandate_ref", "requested_at"],
  ),
  MandateRevocationAnswered: spec(
    IN,
    "payments",
    "MandateRevocationAnswered",
    MandateRevocationAnsweredData,
    ["lsp_mandate_ref", "requested_at", "outcome"],
  ),
  CustomerDueDiligenceCompleted: spec(
    IN,
    "origination",
    "CustomerDueDiligenceCompleted",
    CustomerDueDiligenceCompletedData,
    ["completed_at"],
    ["customer_ref", "application_id"],
  ),
  DataPrincipalRequest: spec(
    "BOTH",
    "privacy",
    "DataPrincipalRequest",
    DataPrincipalRequestData,
    ["request_id"],
    ["status"],
  ),
  GrievanceBorrowerResponded: spec(
    OUT,
    "grievance",
    "GrievanceBorrowerResponded",
    GrievanceBorrowerRespondedData,
    ["grievance_id", "seq"],
  ),
});
export type RequestEventName = keyof typeof REQUEST_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function requestIdempotencyKey(
  name: RequestEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(REQUEST_EVENTS[name], data);
}

/**
 * The envelope's `subject` (§3.2, the aggregate): the request, the mandate, the customer or
 * application, or the complaint. A request and its answer have the same one.
 */
export function requestSubject(data: Readonly<Record<string, unknown>>): string {
  for (const f of [
    "request_id",
    "lsp_mandate_ref",
    "customer_ref",
    "application_id",
    "grievance_id",
  ]) {
    const v = data[f];
    if (typeof v === "string") return v;
  }
  throw new RangeError("the event names no request, mandate, customer or complaint");
}
