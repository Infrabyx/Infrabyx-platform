// What the borrower's product gets of the lender's recovery messages (Ecosystem Specification §4.5
// and §6.8, v1.8, with the names of v1.9: PR-130, approved by the owner on 1 January 2027;
// R1-D-828). Each is a subject of its own, `<EventName>.lsp`.
//
// They are closed: an unknown field is refused, at every level, so that nothing of the lender's side
// slips through: not the sacrifice, the approver, the Board reference, the strategy, the shares of
// other lenders, privileged material or another party's details. Build one from these fields; never
// by taking fields out of the full message.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { LEGAL_STAGES, RECOVERY_EVENTS, type RecoveryEventName } from "./recovery-events.js";
import { lenderText, linkFreeText } from "./text.js";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const seq = z.number().int().min(1).max(1e9);
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const language = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "a language tag");
const document = z.object({ document_id: ref, sha256 }).strict();

/** References of the lender, a bank or a court: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "loan_id",
  "settlement_id",
  "notice_id",
  "party_id",
  "provider_event_id",
  "collateral_id",
  "repossession_id",
  "asset_sale_id",
  "receipt_ref",
  "lit_case_id",
  "order_id",
  "document_id",
  "template_id",
  "wording_ref",
  "sha256",
]);

/** The lender's approved words; without `texts` they are a document that the lender shares. */
const borrowerWording = z
  .object({
    wording_ref: ref,
    texts: z
      .array(z.object({ language, text: linkFreeText(4000) }).strict())
      .min(1)
      .max(30)
      .refine((v) => new Set(v.map((x) => x.language)).size === v.length, "each language once")
      .optional(),
  })
  .strict();

const common = {
  loan_id: ref,
  occurred_at: at,
  borrower_wording: borrowerWording,
  /** What the borrower can do now, such as `CONTACT_LENDER`. */
  next_action: code,
  /** Where the stage changes. */
  legal_stage: z.enum(LEGAL_STAGES).optional(),
};
const projection = <T extends z.ZodRawShape>(shape: T) =>
  z
    .object({ ...common, ...shape })
    .strict()
    .superRefine((d, ctx) => {
      for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
        ctx.addIssue({
          code: "custom",
          message: m.replace("in a collateral payload", "in a message for the borrower's product"),
        });
    });

const sale = { asset_sale_id: ref, attempt: seq };

/** By the name of the full message. The first fields of each are that message's idempotency key. */
export const RECOVERY_PROJECTIONS = Object.freeze({
  SettlementApproved: projection({ settlement_id: ref, approval_version: seq }),
  SettlementOfferIssued: projection({
    settlement_id: ref,
    offer_version: seq,
    document,
    amount_paise: paisePositive,
    schedule: z
      .array(z.object({ instalment_no: seq, due_date: date, amount_paise: paise }).strict())
      .min(1)
      .max(1200)
      .refine(
        (v) => v.every((x, i) => i === 0 || x.instalment_no > v[i - 1]!.instalment_no),
        "instalment numbers rise, each once",
      ),
    valid_until: at,
    /** How to pay into the lender's own account, in the lender's words: no link. */
    payment_instructions: linkFreeText(1000),
    /** Whether it counts as a restructuring. */
    restructuring: z.boolean(),
    /** The lender's words on what the credit report will say. */
    credit_report_wording: linkFreeText(2000),
  }),
  SettlementBreached: projection({ settlement_id: ref, breach_seq: seq }),
  /** Only if the lender permits the copy. */
  LegalNoticeIssued: projection({
    notice_id: ref,
    instrument: code,
    statute_ref: lenderText(300),
    language,
    template: z.object({ template_id: ref, version: z.string().min(1).max(40) }).strict(),
    document,
    dispatch_modes: z.array(code).max(20),
  }),
  NoticeServiceUpdated: projection({
    notice_id: ref,
    party_id: ref,
    mode: code,
    provider_event_id: ref,
  }),
  AssetRepossessed: projection({ collateral_id: ref, repossession_id: ref }),
  AuctionScheduled: projection({ ...sale, auction_date: date }),
  AuctionConcluded: projection({ ...sale, concluded_on: date }),
  RecoveryReceiptPosted: projection({ receipt_ref: ref }),
  SurplusRefunded: projection({
    asset_sale_id: ref,
    refunded_on: date,
    amount_paise: paisePositive,
  }),
  LitigationCaseOpened: projection({ lit_case_id: ref }),
  LitigationCaseUpdated: projection({ lit_case_id: ref, seq }),
  /** The day, and the number on that day's list because it is part of the key. */
  HearingScheduled: projection({
    lit_case_id: ref,
    date,
    item: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ./-]{0,31}$/, "a list number"),
  }),
  OrderRecorded: projection({ lit_case_id: ref, order_id: ref }),
  LitigationCaseClosed: projection({ lit_case_id: ref }),
} satisfies Partial<Record<RecoveryEventName, z.ZodType>>);
export type RecoveryProjectionName = keyof typeof RECOVERY_PROJECTIONS;

/** The subject in the schema registry: `SettlementOfferIssued.lsp`. */
export const projectionSubject = (name: RecoveryProjectionName): string => `${name}.lsp`;

/** The key of a projection is that of its full message, so a repeat is known as one. */
export const projectionKeyFields = (name: RecoveryProjectionName): readonly string[] =>
  RECOVERY_EVENTS[name].idempotency;
