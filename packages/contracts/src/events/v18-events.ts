// The messages that Ecosystem Specification v1.8 adds (owner's yes of 31 December 2026, R1-D-815):
// a closed loan that is open again (§6.3), a receipt taken back (§6.4), the notice of a sale (§6.5),
// what a lender's own recovery system gets and answers (§6.8), and the totals of a month (§6.27).
// With them the three audit messages of §6.21, which had no schema yet (Finbyx PR-FBX-2003,
// PR-FBX-2009; R1-D-820).
//
// A registry of its own: `LOAN_EVENTS`, `COLLATERAL_EVENTS`, `RECOVERY_EVENTS` and `BILLING_EVENTS`
// stay as they are, so code that handles each of their events stays complete.
//
// Money is integer paise. People are references. Every text and unknown field is searched for an
// Aadhaar number, a PAN, an e-mail address and a phone number; the references of a bank or the
// lender are not. A schema checks form and order; it never refuses because the lender's amounts do
// not add up.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { BorrowerWording, LoanPosition } from "./loan-events.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const V18_EVENTS_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
const seq = z.number().int().min(1).max(1e9);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");

/** Fields that hold a reference of a bank, a system or the lender: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "loan_id",
  "application_id",
  "lsp_application_ref",
  "utr",
  "wording_ref",
  "margin_call_id",
  "notice_ref",
  "document_id",
  "document_sha256",
  "item_id",
  "basis_ref",
  "lender_case_ref",
  "ptp_id",
  "request_id",
  "settlement_id",
  "notice_id",
  "provider_event_id",
  "grievance_id",
  "consentref",
  "evidence_sha256",
  "engagement_id",
  "finding_id",
  "workpaper_index_ref",
  "sample_refs",
  "closure_evidence_sha256",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({ code: "custom", message: m.replace("in a collateral payload", "in a message") });
};
const refs = {
  loan_id: ref,
  application_id: ref.optional(),
  lsp_application_ref: ref.optional(),
};
const once = <T extends z.ZodType<string>>(item: T, max: number) =>
  z
    .array(item)
    .min(1)
    .max(max)
    .refine((v) => new Set(v).size === v.length, "one of them twice");

// ---- §6.3 A closed loan is open again --------------------------------------------------------------

export const LOAN_REOPEN_REASONS = ["PAYMENT_REVERSED", "CLOSED_IN_ERROR", "OTHER"] as const;

/**
 * Key (loan_id, reopen_seq). A regulated message: it makes a person a debtor again. Show the
 * lender's wording, and ask for no payment of your own.
 */
export const LoanReopenedData = z
  .object({
    ...refs,
    reopen_seq: seq,
    /** `closed_on` of the `LoanClosed` that counts no longer. */
    closed_on: date,
    reason: z.enum(LOAN_REOPEN_REASONS),
    reopened_at: at,
    position: LoanPosition,
    /** Whether the no-objection certificate counts no longer. */
    noc_recalled: z.boolean(),
    borrower_wording: BorrowerWording,
  })
  .loose()
  .superRefine(noPersonalData);
export type LoanReopenedData = z.infer<typeof LoanReopenedData>;

// ---- §6.4 A receipt is taken back ------------------------------------------------------------------

export const PAYMENT_REVERSAL_REASONS = [
  "INSTRUMENT_RETURNED",
  "WRONG_LOAN",
  "DUPLICATE",
  "OTHER",
] as const;

/**
 * Key (loan_id, utr, reversal_seq). A regulated message. `utr` is that of the `PaymentReceived` that
 * is taken back. `PaymentBounced` stays for an instrument that fails before a receipt was told.
 */
export const PaymentReversedData = z
  .object({
    ...refs,
    utr: z.string().regex(/^[A-Za-z0-9]{6,35}$/, "a bank reference"),
    reversal_seq: seq,
    reversed_amount_paise: paisePositive,
    reason: z.enum(PAYMENT_REVERSAL_REASONS),
    /** What is taken back of each component; left out where the receipt told no allocation. */
    allocation: z
      .array(z.object({ component: code, amount_paise: paise, share_of: ref.optional() }).loose())
      .min(1)
      .max(100)
      .optional(),
    reversed_at: at,
    position: LoanPosition,
    borrower_wording: BorrowerWording.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type PaymentReversedData = z.infer<typeof PaymentReversedData>;

// ---- §6.5 The lender gave notice of a sale ---------------------------------------------------------

/**
 * Key (notice_ref, status). A regulated message: an unsigned one is never shown. The lender sets
 * `sale_not_before`; a consumer computes no period. It does not prove that the borrower was served
 * (`NoticeServiceUpdated`). After `WITHDRAWN` the notice comes off the page.
 */
export const CollateralSaleNoticeGivenData = z
  .object({
    loan_id: ref,
    margin_call_id: ref.optional(),
    /** The same as in the `CollateralInvoked` that follows. */
    notice_ref: ref,
    notice_given_on: date,
    /** The first day of a sale. */
    sale_not_before: date,
    /** What is due on the day of the notice. The name is proposed (PR-130): §6.5 gives the words only. */
    amount_due_paise: paisePositive,
    document_id: ref,
    document_sha256: sha256,
    status: z.enum(["GIVEN", "WITHDRAWN"]),
  })
  .loose()
  .refine((d) => d.sale_not_before > d.notice_given_on, {
    path: ["sale_not_before"],
    message: "not later than the notice",
  })
  .superRefine(noPersonalData);
export type CollateralSaleNoticeGivenData = z.infer<typeof CollateralSaleNoticeGivenData>;

// ---- §6.8 A lender's own recovery system -----------------------------------------------------------

export const RECOVERY_FEED_BASES = ["CONSENT", "CONTRACT", "LAW"] as const;
/** For spelling; `reason_code` is open. */
export const RECOVERY_FEED_REFUSALS = [
  "UNKNOWN_LOAN",
  "NOT_ALLOWED",
  "WRONG_FORM",
  "TOO_OLD",
] as const;

/** A reference, a code, a date, a figure or a yes or no: never a sentence. */
const figure = z.union([
  z.number().min(-1e15).max(1e15),
  z.boolean(),
  z.string().regex(/^[A-Za-z0-9_.:+-]{1,128}$/, "a reference, a code, a date or a figure"),
]);
const figures = z
  .record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "a snake-case name"), figure)
  .refine((v) => Object.keys(v).length <= 30, "at most 30 fields");

/**
 * What an item of version 1 may hold, for each `kind` that the Specification names: the fields of
 * the message it comes from, without the borrower's words, a document or another person. Closed.
 */
export const RECOVERY_FEED_PAYLOADS = Object.freeze({
  /** From `PTPCaptured`. */
  PROMISE: z
    .object({
      ptp_id: ref,
      allocation_id: ref.optional(),
      amount_paise: paisePositive,
      promised_date: date,
      captured_at: at,
    })
    .strict(),
  /** From `SettlementRequested`; the proposal in figures only. */
  SETTLEMENT_REQUEST: z
    .object({ request_id: ref, proposal: figures, requested_at: at.optional() })
    .strict(),
  /** From `SettlementOfferAccepted`. */
  SETTLEMENT_ACCEPTED: z
    .object({
      settlement_id: ref,
      offer_version: seq,
      method: z.enum(["ESIGN", "OTP"]),
      evidence_sha256: sha256,
      accepted_at: at,
    })
    .strict(),
  /** From `NoticeServiceUpdated`. */
  NOTICE: z
    .object({
      notice_id: ref,
      mode: code,
      provider_event_id: ref,
      channel: code,
      status: code,
      occurred_at: at,
    })
    .strict(),
  /** From `GrievanceRaised`, without its text. */
  COMPLAINT: z
    .object({ grievance_id: ref, channel: code, category: code, raised_at: at.optional() })
    .strict(),
  /** From `ServiceRequestRaised`; the input in figures only. */
  BORROWER_REQUEST: z
    .object({
      request_id: ref,
      type: code,
      requested_at: at,
      respond_by: at.optional(),
      input: figures.optional(),
    })
    .strict(),
  /** From `ConsentWithdrawn`; the scope in codes only. */
  CONSENT_WITHDRAWN: z
    .object({ consentref: ref, scope: once(code, 50).optional(), withdrawn_at: at })
    .strict(),
} as const);
export type RecoveryFeedKind = keyof typeof RECOVERY_FEED_PAYLOADS;

/**
 * Key `item_id`. For a lender whose recovery system is not of this ecosystem; a lender on Finbyx
 * gets the messages of §6 themselves and never both. Each item names why it may go (`basis`). A kind
 * or a version that is not in `RECOVERY_FEED_PAYLOADS` is agreed with the lender and holds figures.
 */
export const RecoveryFeedItemSentData = z
  .object({
    item_id: ref,
    loan_id: ref,
    kind: code,
    kind_version: z.number().int().min(1).max(999),
    occurred_at: at,
    basis: z.enum(RECOVERY_FEED_BASES),
    basis_ref: ref,
    payload: z.record(z.string(), z.unknown()),
  })
  .strict()
  .superRefine((d, ctx) => {
    const known = Object.hasOwn(RECOVERY_FEED_PAYLOADS, d.kind) && d.kind_version === 1;
    const schema: z.ZodType = known ? RECOVERY_FEED_PAYLOADS[d.kind as RecoveryFeedKind] : figures;
    for (const i of schema.safeParse(d.payload).error?.issues ?? [])
      ctx.addIssue({ code: "custom", path: ["payload", ...i.path], message: i.message });
    noPersonalData(d, ctx);
  });
export type RecoveryFeedItemSentData = z.infer<typeof RecoveryFeedItemSentData>;

/**
 * Key (item_id, status). `TAKEN_OVER` and `REFUSED` are final. After `REFUSED` nothing is sent again
 * by itself; a person looks at it.
 */
export const RecoveryFeedItemAnsweredData = z
  .object({
    item_id: ref,
    status: z.enum(["RECEIVED", "TAKEN_OVER", "REFUSED"]),
    reason_code: code.optional(),
    answered_at: at,
    lender_case_ref: ref.optional(),
  })
  .strict()
  .refine((d) => d.status !== "REFUSED" || d.reason_code !== undefined, {
    path: ["reason_code"],
    message: "REFUSED needs a reason_code",
  })
  .superRefine(noPersonalData);
export type RecoveryFeedItemAnsweredData = z.infer<typeof RecoveryFeedItemAnsweredData>;

// ---- §6.27 The totals of a month that a product invoiced itself ------------------------------------

export const INVOICE_TOTAL_TYPES = ["INVOICE", "CREDIT_NOTE", "RECEIPT_VOUCHER"] as const;

const InvoiceMonthTotal = z
  .object({
    document_type: z.enum(INVOICE_TOTAL_TYPES),
    count: z.number().int().min(1).max(1e9),
    taxable: paise,
    cgst: paise,
    sgst: paise,
    igst: paise,
    total: paise,
  })
  .strict()
  .refine((t) => t.total === t.taxable + t.cgst + t.sgst + t.igst, {
    path: ["total"],
    message: "not the sum of the four amounts",
  });

/**
 * Key (tenantid, month, currency, version); `tenantid` is the envelope's. Closed: no party, no case
 * and no number of a document. Amounts are in the smallest unit of the currency (paise). A month
 * with nothing has an empty list. A correction is a higher version with the whole month.
 */
export const InvoiceMonthTotalledData = z
  .object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "a month"),
    currency: z.string().regex(/^[A-Z]{3}$/, "a currency code"),
    version: seq,
    totals: z
      .array(InvoiceMonthTotal)
      .max(INVOICE_TOTAL_TYPES.length)
      .refine((t) => new Set(t.map((x) => x.document_type)).size === t.length, "a type twice"),
    closed_at: at,
  })
  .strict();
export type InvoiceMonthTotalledData = z.infer<typeof InvoiceMonthTotalledData>;

// ---- §6.21 Audit -----------------------------------------------------------------------------------

/** §6.21's types of an engagement. */
export const AUDIT_ENGAGEMENT_TYPES = [
  "INTERNAL",
  "RBIA",
  "CONCURRENT",
  "IS",
  "IT",
  "STATUTORY",
  "SECRETARIAL",
  "TAX",
  "VAPT",
] as const;

/**
 * Key `engagement_id`. The scope is a list of codes, because a sentence can carry a name, and the
 * lead auditor is a role, as in the Specification.
 */
export const AuditEngagementOpenedData = z
  .object({
    engagement_id: ref,
    type: z.enum(AUDIT_ENGAGEMENT_TYPES),
    period: z
      .object({ from: date, to: date })
      .strict()
      .refine((p) => p.from <= p.to, "the period ends before it starts"),
    scope_summary: once(code, 200),
    legal_entity_id: ref.optional(),
    lead_auditor_role: code,
    /** `audit_workpaper_index_v1`. */
    workpaper_index_ref: ref.optional(),
  })
  .strict()
  .superRefine(noPersonalData);
export type AuditEngagementOpenedData = z.infer<typeof AuditEngagementOpenedData>;

/**
 * Key (finding_id, version). `criteria` is the citation of the rule. The words of the finding are
 * not in the message; they stay with the auditor and the audited company.
 */
export const AuditFindingRaisedData = z
  .object({
    finding_id: ref,
    version: seq,
    engagement_id: ref,
    rating: code,
    criteria: z.string().min(3).max(300),
    owner_role: code,
    due_date: date,
    /** Masked references of the samples: never a customer's name or a full account number. */
    sample_refs: once(
      z.string().regex(/^[A-Za-z0-9_.:*-]{3,128}$/, "a masked reference"),
      500,
    ).optional(),
  })
  .strict()
  .superRefine(noPersonalData);
export type AuditFindingRaisedData = z.infer<typeof AuditFindingRaisedData>;

/** Key `finding_id`. The auditor checked that the finding is dealt with. */
export const AuditFindingClosedData = z
  .object({
    finding_id: ref,
    closure_evidence_sha256: once(sha256, 200),
    validator_role: code,
    closed_at: at,
  })
  .strict()
  .superRefine(noPersonalData);
export type AuditFindingClosedData = z.infer<typeof AuditFindingClosedData>;

// ---- Registry --------------------------------------------------------------------------------------

/** The events of this file by their Specification name. */
export const V18_EVENTS = Object.freeze({
  LoanReopened: domainEventSpec("servicing", "LoanReopened", LoanReopenedData, [
    "loan_id",
    "reopen_seq",
  ]),
  PaymentReversed: domainEventSpec("payments", "PaymentReversed", PaymentReversedData, [
    "loan_id",
    "utr",
    "reversal_seq",
  ]),
  CollateralSaleNoticeGiven: domainEventSpec(
    "collateral",
    "CollateralSaleNoticeGiven",
    CollateralSaleNoticeGivenData,
    ["notice_ref", "status"],
  ),
  RecoveryFeedItemSent: domainEventSpec(
    "recovery",
    "RecoveryFeedItemSent",
    RecoveryFeedItemSentData,
    ["item_id"],
  ),
  RecoveryFeedItemAnswered: domainEventSpec(
    "recovery",
    "RecoveryFeedItemAnswered",
    RecoveryFeedItemAnsweredData,
    ["item_id", "status"],
  ),
  InvoiceMonthTotalled: domainEventSpec(
    "billing",
    "InvoiceMonthTotalled",
    InvoiceMonthTotalledData,
    ["month", "currency", "version"],
  ),
  AuditEngagementOpened: domainEventSpec(
    "audit",
    "AuditEngagementOpened",
    AuditEngagementOpenedData,
    ["engagement_id"],
  ),
  AuditFindingRaised: domainEventSpec("audit", "AuditFindingRaised", AuditFindingRaisedData, [
    "finding_id",
    "version",
  ]),
  AuditFindingClosed: domainEventSpec("audit", "AuditFindingClosed", AuditFindingClosedData, [
    "finding_id",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type V18EventName = keyof typeof V18_EVENTS;

/**
 * The key of one event, as `field=value` pairs joined by `|`. The month's totals carry the
 * envelope's `tenantid` first, as §6.27's other messages do; for the rest it is not needed.
 */
export function v18IdempotencyKey(
  name: V18EventName,
  data: Readonly<Record<string, unknown>>,
  tenantId?: string,
): string {
  const key = domainIdempotencyKey(V18_EVENTS[name], data);
  if (name !== "InvoiceMonthTotalled") return key;
  if (!tenantId) throw new RangeError("the envelope's tenantid is missing");
  return `tenantid=${tenantId}|${key}`;
}
