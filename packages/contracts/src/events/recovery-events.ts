// Promise, settlement, notice, possession, sale and court messages (Ecosystem Specification §6.7,
// §6.8, §6.10; Udofin PR-UDF-1001, PR-UDF-1002) and `ConsentWithdrawn` (§6.14; Finbyx PR-FBX-C03);
// R1-D-745. The Recovery Suite of the lender (RS) is the owner of the case; the borrower's product
// tells a promise and an acceptance, and shows what the lender lets it show.
//
// Every field is a word of the Specification's table, of its entity table (§5.2 rows 20 to 26) or of
// its sample A.3, in snake case. The parts of "proposal", "terms", "breach details", "inventory" and
// "substitution" are those of §6.8 (v1.8, with the names of v1.9; R1-D-828). They are optional here, and
// what else you put inside passes, because earlier versions took any object. Money is integer paise (R1-D-418). Lists are for spelling;
// the fields are open upper-case codes. Unknown fields pass through.
//
// People are references. Every text and unknown field is searched for an Aadhaar number, a PAN, an
// e-mail address and a phone number; the references of a bank, a court or the lender are not.
//
// These are the lender's own messages. What the borrower's product gets is a projection with its own
// subject, `[EventName].lsp` (§4.5, §6.8): `RECOVERY_PROJECTIONS`. Never send that product the full
// message, above all not `terms.sacrifice_paise`, `approver_level` and `board_ref`.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { lenderText, linkFreeText } from "./text.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const RECOVERY_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const seq = z.number().int().min(1).max(1e9);
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const documentRef = z.object({ document_id: ref, sha256 }).loose();
/** An object of the lender's own. */
const open = z.object({}).loose();
/** §6.8 (v1.9): a settlement in parts. */
const settlementSchedule = z
  .array(z.object({ instalment_no: seq, due_date: date, amount_paise: paise }).loose())
  .max(1200);
/** Statutory or contractual clocks by name, each with its last day, as in the ADR messages. */
const deadlines = z.record(z.string().regex(/^[a-z][a-z0-9_]{1,63}$/), date);

/** Fields that hold a reference of a bank, a court or the lender: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "recovery_case_id",
  "loan_id",
  "allocation_id",
  "ptp_id",
  "request_id",
  "settlement_id",
  "notice_id",
  "party_id",
  "party_ref",
  "leaving_party_ref",
  "joining_party_ref",
  "provider_event_id",
  "asset_sale_id",
  "collateral_id",
  "repossession_id",
  "receipt_ref",
  "utr",
  "lit_case_id",
  "case_no",
  "cnr",
  "order_id",
  "document_id",
  "template_id",
  "board_ref",
  "consentref",
  "sha256",
  "evidence_sha256",
  "document_sha256",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({
      code: "custom",
      message: m.replace("in a collateral payload", "in a recovery message"),
    });
};
const message = <T extends z.ZodRawShape>(shape: T) =>
  z.object(shape).loose().superRefine(noPersonalData);

/** The case and the loan a message is about. */
const about = { recovery_case_id: ref.optional(), loan_id: ref.optional() };

/** §5.3 `legal_stage`. */
export const LEGAL_STAGES = [
  "NONE",
  "PRE_LEGAL",
  "NOTICE_ISSUED",
  "ADR_IN_PROGRESS",
  "SETTLEMENT_IN_PROGRESS",
  "ENFORCEMENT_IN_PROGRESS",
  "LITIGATION_PENDING",
  "DECREE_OR_AWARD",
  "CLOSED",
] as const;
/** §5.2 row 20, for spelling. */
export const NOTICE_INSTRUMENTS = [
  "LRN",
  "S13_2",
  "S13_4",
  "RULE_8_6",
  "S138",
  "S25_PSS",
  "ARB_S21",
  "CONCILIATION_S62",
  "IBC_DEMAND",
  "AGENT_INTIMATION",
  "GOLD_AUCTION",
  "OTS_OFFER",
] as const;
/** §5.2 row 22, for spelling. */
export const SETTLEMENT_ORIGINS = ["DIRECT", "LSP_REQUEST", "ADR", "LOK_ADALAT", "COURT"] as const;
/** §5.2 row 25, for spelling. */
export const ORDER_TYPES = [
  "INTERIM",
  "FINAL",
  "DECREE",
  "AWARD",
  "RECOVERY_CERTIFICATE",
  "STAY",
] as const;

// ---- §6.7 Promise to pay -------------------------------------------------------------------------

/** Key `ptp_id`. A promise is the borrower's word: it moves no money and changes no due date. */
export const PTPCapturedData = message({
  ...about,
  ptp_id: ref,
  allocation_id: ref.optional(),
  amount_paise: paisePositive,
  /** The day the borrower promised to pay on. */
  promised_date: date,
  captured_at: at,
  /** The recording, message or form that shows the promise, by its hash or its reference. */
  evidence: z.object({ sha256: sha256.optional(), document_id: ref.optional() }).loose(),
});
export type PTPCapturedData = z.infer<typeof PTPCapturedData>;

// ---- §6.8 Settlement -----------------------------------------------------------------------------

/**
 * The body of `POST /v1/recovery-cases/{id}/settlement-requests`: an API, not an event, so it is not
 * in `RECOVERY_EVENTS`. Key `request_id`. The lender decides; asking settles nothing.
 */
export const SettlementRequestedData = message({
  ...about,
  request_id: ref,
  /** An amount, a number of months, or both; `answers` for a counter-offer. */
  proposal: z
    .object({
      amount_paise: paisePositive.optional(),
      months: z.number().int().min(1).max(600).optional(),
      reason_code: code.optional(),
      answers: z.object({ settlement_id: ref, offer_version: seq }).loose().optional(),
    })
    .loose()
    .refine((p) => Object.keys(p).length > 0, "a proposal says something"),
  reason: linkFreeText(2000).optional(),
  documents: z.array(documentRef).max(50).optional(),
  requested_at: at.optional(),
});
export type SettlementRequestedData = z.infer<typeof SettlementRequestedData>;

const settlementTerms = z
  .object({
    amount_paise: paise.optional(),
    sacrifice_paise: paise.optional(),
    schedule: settlementSchedule.optional(),
  })
  .loose();

/** Key (settlement_id, approval_version). A regulated message. */
export const SettlementApprovedData = message({
  ...about,
  settlement_id: ref,
  approval_version: seq,
  origin: code.optional(),
  terms: settlementTerms,
  /** The level that approved (RSA para 16(5)). */
  approver_level: code,
  /** For a fraud or a wilful default. */
  board_ref: ref.optional(),
  /** Whether it counts as a restructuring (para 89). */
  restructuring: z.boolean().optional(),
  /** Whether a consent decree is needed (para 100). */
  consent_decree: z.boolean().optional(),
  /** The end of the cooling period before a new loan (para 95). */
  cooling_end: date.optional(),
  approved_at: at,
});
export type SettlementApprovedData = z.infer<typeof SettlementApprovedData>;

/** Key (settlement_id, offer_version). A regulated message. Payment goes to the lender's account only. */
export const SettlementOfferIssuedData = message({
  ...about,
  settlement_id: ref,
  offer_version: seq,
  document: documentRef,
  valid_until: at,
  /** How to pay into the lender's own account, in the lender's words: no link. */
  payment_instructions: linkFreeText(1000),
  issued_at: at,
}).refine((d) => Date.parse(d.issued_at) < Date.parse(d.valid_until), {
  path: ["valid_until"],
  message: "the offer ends before it is made",
});
export type SettlementOfferIssuedData = z.infer<typeof SettlementOfferIssuedData>;

/** Key (settlement_id, offer_version): it accepts one version of the offer. */
export const SettlementOfferAcceptedData = message({
  ...about,
  settlement_id: ref,
  offer_version: seq,
  /** The Specification's trigger: "by eSign or OTP". */
  method: z.enum(["ESIGN", "OTP"]),
  evidence_sha256: sha256,
  accepted_at: at,
});
export type SettlementOfferAcceptedData = z.infer<typeof SettlementOfferAcceptedData>;

/** Key (settlement_id, breach_seq): an instalment stayed unpaid beyond the days of grace. */
export const SettlementBreachedData = message({
  ...about,
  settlement_id: ref,
  breach_seq: seq,
  breach_details: z
    .object({
      instalment_no: seq.optional(),
      due_date: date.optional(),
      unpaid_paise: paise.optional(),
    })
    .loose(),
  /** What follows, in the lender's words. */
  consequence: linkFreeText(2000),
  breached_at: at,
});
export type SettlementBreachedData = z.infer<typeof SettlementBreachedData>;

// ---- §6.8 Notices --------------------------------------------------------------------------------

/** Key `notice_id`. A regulated message; the fields are those of the Specification's sample A.3. */
export const LegalNoticeIssuedData = message({
  ...about,
  notice_id: ref,
  instrument: code,
  statute_ref: lenderText(300),
  eligibility_checks: open.optional(),
  template: z.object({ template_id: ref, version: z.string().min(1).max(40) }).loose(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "a language tag")
    .optional(),
  addressees: z
    .array(z.object({ party_ref: ref, role: code }).loose())
    .min(1)
    .max(50),
  dues_snapshot: z.object({ as_of: date, total_paise: paise }).loose(),
  cure_period_days: z.number().int().min(0).max(3650).optional(),
  document: documentRef,
  signer: z.object({ role: code, signature_type: code }).loose(),
  dispatch_modes: z.array(code).max(20).optional(),
  issued_at: at.optional(),
});
export type LegalNoticeIssuedData = z.infer<typeof LegalNoticeIssuedData>;

/** The borrower's product as a channel, its app, SMS link or e-mail (§6.8): no day of service. */
const UDOFIN_CHANNEL = /^UDOFIN_/;

/** Key (notice_id, party_id, mode, provider_event_id): one delivery event, for one person and way. */
export const NoticeServiceUpdatedData = message({
  ...about,
  notice_id: ref,
  party_id: ref,
  /** The way it was sent, such as `SPEED_POST_POD`. */
  mode: code,
  provider_event_id: ref,
  /** The dispatch mode, `EQUATOR` or `UDOFIN_APP`. */
  channel: code,
  status: code,
  occurred_at: at,
  evidence: z.array(documentRef).max(20).optional(),
  deemed_service_date: date.optional(),
  deadlines: deadlines.optional(),
}).refine((d) => !UDOFIN_CHANNEL.test(d.channel) || d.deemed_service_date === undefined, {
  path: ["deemed_service_date"],
  message: "the borrower's product never sets the day of service",
});
export type NoticeServiceUpdatedData = z.infer<typeof NoticeServiceUpdatedData>;

// ---- §6.8 Possession, sale and money -------------------------------------------------------------

/** Key (collateral_id, repossession_id). */
export const AssetRepossessedData = message({
  ...about,
  collateral_id: ref,
  repossession_id: ref,
  mode: code,
  repossessed_on: date,
  /** The possession memo or the panchnama. */
  possession_document: documentRef.optional(),
  inventory: z
    .array(
      z
        .object({
          item: lenderText(300).optional(),
          quantity: z.union([z.number().min(0), lenderText(40)]).optional(),
          condition: lenderText(300).optional(),
        })
        .loose(),
    )
    .max(500)
    .optional(),
});
export type AssetRepossessedData = z.infer<typeof AssetRepossessedData>;

/** Key (asset_sale_id, attempt). */
export const AuctionScheduledData = message({
  ...about,
  asset_sale_id: ref,
  attempt: seq,
  platform: lenderText(120),
  reserve_paise: paisePositive,
  auction_date: date,
  notice_refs: z.array(ref).min(1).max(50),
});
export type AuctionScheduledData = z.infer<typeof AuctionScheduledData>;

/** Key (asset_sale_id, attempt). */
export const AuctionConcludedData = message({
  ...about,
  asset_sale_id: ref,
  attempt: seq,
  result: code,
  price_paise: paisePositive.optional(),
  /** The last days for the buyer's deposit and for the balance (SARFAESI Rule 9(3), (4)). */
  deposit_date: date.optional(),
  balance_date: date.optional(),
}).refine(
  (d) => !d.deposit_date || !d.balance_date || d.deposit_date <= d.balance_date,
  "the balance is due before the deposit",
);
export type AuctionConcludedData = z.infer<typeof AuctionConcludedData>;

/**
 * Key (loan_id, receipt_ref). A regulated message: a recovery receipt after the lender appropriated
 * it. The amounts are the lender's: they are stated here, never checked against each other.
 */
export const RecoveryReceiptPostedData = message({
  recovery_case_id: ref.optional(),
  loan_id: ref,
  receipt_ref: ref,
  source: code,
  amount_paise: paisePositive,
  /** The parts it was set against, by component, such as `costs` or `principal`. */
  appropriation: z.record(z.string().regex(/^[a-z][a-z0-9_]{1,63}$/), paise),
  /** Each party's share of it, where there is more than one lender or a guarantee. */
  shares: z
    .array(z.object({ party_ref: ref, amount_paise: paise }).loose())
    .max(20)
    .optional(),
  posted_at: at,
});
export type RecoveryReceiptPostedData = z.infer<typeof RecoveryReceiptPostedData>;

/** Key `asset_sale_id`. Tells of a payment that the lender made; it starts none. */
export const SurplusRefundedData = message({
  ...about,
  asset_sale_id: ref,
  amount_paise: paisePositive,
  utr: ref,
  days_from_receipt: z.number().int().min(0).max(36500),
});
export type SurplusRefundedData = z.infer<typeof SurplusRefundedData>;

// ---- §6.10 Litigation ----------------------------------------------------------------------------

/** Key `lit_case_id`. */
export const LitigationCaseOpenedData = message({
  ...about,
  lit_case_id: ref,
  /** The lender's side of it, such as `PLAINTIFF`. */
  role: code,
  /** A `recovery_mechanism` of §5.3. */
  mechanism: code,
  forum: lenderText(200),
  case_no: lenderText(80).optional(),
  /** The number of the eCourts record: 16 letters and digits. */
  cnr: z
    .string()
    .regex(/^[A-Z0-9]{16}$/, "a CNR number has 16 letters and digits")
    .optional(),
  claim_paise: paise.optional(),
  linked_ids: z.array(ref).max(100).optional(),
});
export type LitigationCaseOpenedData = z.infer<typeof LitigationCaseOpenedData>;

/** Key (lit_case_id, seq). */
export const LitigationCaseUpdatedData = message({
  ...about,
  lit_case_id: ref,
  seq,
  stage: code,
  stay: z.boolean().optional(),
  /** A party was replaced, and the order that says so. */
  substitution: z
    .object({
      leaving_party_ref: ref.optional(),
      joining_party_ref: ref.optional(),
      order_id: ref.optional(),
    })
    .loose()
    .optional(),
  legal_stage: z.enum(LEGAL_STAGES),
});
export type LitigationCaseUpdatedData = z.infer<typeof LitigationCaseUpdatedData>;

/** Key (lit_case_id, date, item). The borrower's product gets the date only. */
export const HearingScheduledData = message({
  lit_case_id: ref,
  date,
  /** The number on the day's list. */
  item: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ./-]{0,31}$/, "a list number"),
  bench: lenderText(300).optional(),
  purpose: lenderText(300).optional(),
});
export type HearingScheduledData = z.infer<typeof HearingScheduledData>;

/** Key (lit_case_id, order_id). A regulated message: sent after a person verified the order. */
export const OrderRecordedData = message({
  lit_case_id: ref,
  order_id: ref,
  order_type: code,
  directions: z
    .array(z.object({ text: lenderText(2000), due_date: date.optional() }).loose())
    .max(100),
  document_sha256: sha256,
});
export type OrderRecordedData = z.infer<typeof OrderRecordedData>;

/** Key `lit_case_id`. */
export const LitigationCaseClosedData = message({
  ...about,
  lit_case_id: ref,
  outcome: code,
  amount_paise: paise.optional(),
  closed_on: date,
});
export type LitigationCaseClosedData = z.infer<typeof LitigationCaseClosedData>;

// ---- §6.14 A consent withdrawn -------------------------------------------------------------------

/**
 * Key (consentref, withdrawn_at). Whoever took the consent tells everybody who received data under
 * it: so a lending service provider tells the lender with this. Stop the processing, except what a
 * law makes you keep; it asks for no erasure (that is `DataPrincipalRequest`).
 */
export const ConsentWithdrawnData = message({
  consentref: ref,
  /** What is withdrawn, in the words of the consent: its purposes or categories. */
  scope: z.union([lenderText(500), z.array(lenderText(200)).min(1).max(50)]),
  withdrawn_at: at,
});
export type ConsentWithdrawnData = z.infer<typeof ConsentWithdrawnData>;

const recovery = (name: string, schema: z.ZodType, key: readonly string[]) =>
  domainEventSpec("recovery", name, schema, key);
const litigation = (name: string, schema: z.ZodType, key: readonly string[]) =>
  domainEventSpec("litigation", name, schema, key);

/** The events above by their Specification name. */
export const RECOVERY_EVENTS = Object.freeze({
  PTPCaptured: domainEventSpec("collections", "PTPCaptured", PTPCapturedData, ["ptp_id"]),
  SettlementApproved: recovery("SettlementApproved", SettlementApprovedData, [
    "settlement_id",
    "approval_version",
  ]),
  SettlementOfferIssued: recovery("SettlementOfferIssued", SettlementOfferIssuedData, [
    "settlement_id",
    "offer_version",
  ]),
  SettlementOfferAccepted: recovery("SettlementOfferAccepted", SettlementOfferAcceptedData, [
    "settlement_id",
    "offer_version",
  ]),
  SettlementBreached: recovery("SettlementBreached", SettlementBreachedData, [
    "settlement_id",
    "breach_seq",
  ]),
  LegalNoticeIssued: recovery("LegalNoticeIssued", LegalNoticeIssuedData, ["notice_id"]),
  NoticeServiceUpdated: recovery("NoticeServiceUpdated", NoticeServiceUpdatedData, [
    "notice_id",
    "party_id",
    "mode",
    "provider_event_id",
  ]),
  AssetRepossessed: recovery("AssetRepossessed", AssetRepossessedData, [
    "collateral_id",
    "repossession_id",
  ]),
  AuctionScheduled: recovery("AuctionScheduled", AuctionScheduledData, [
    "asset_sale_id",
    "attempt",
  ]),
  AuctionConcluded: recovery("AuctionConcluded", AuctionConcludedData, [
    "asset_sale_id",
    "attempt",
  ]),
  RecoveryReceiptPosted: recovery("RecoveryReceiptPosted", RecoveryReceiptPostedData, [
    "loan_id",
    "receipt_ref",
  ]),
  SurplusRefunded: recovery("SurplusRefunded", SurplusRefundedData, ["asset_sale_id"]),
  LitigationCaseOpened: litigation("LitigationCaseOpened", LitigationCaseOpenedData, [
    "lit_case_id",
  ]),
  LitigationCaseUpdated: litigation("LitigationCaseUpdated", LitigationCaseUpdatedData, [
    "lit_case_id",
    "seq",
  ]),
  HearingScheduled: litigation("HearingScheduled", HearingScheduledData, [
    "lit_case_id",
    "date",
    "item",
  ]),
  OrderRecorded: litigation("OrderRecorded", OrderRecordedData, ["lit_case_id", "order_id"]),
  LitigationCaseClosed: litigation("LitigationCaseClosed", LitigationCaseClosedData, [
    "lit_case_id",
  ]),
  ConsentWithdrawn: domainEventSpec("privacy", "ConsentWithdrawn", ConsentWithdrawnData, [
    "consentref",
    "withdrawn_at",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type RecoveryEventName = keyof typeof RECOVERY_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function recoveryIdempotencyKey(
  name: RecoveryEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(RECOVERY_EVENTS[name], data);
}
