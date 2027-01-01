// The messages for loans with a property, a vehicle, a business, a course, an invoice, gold or a
// household behind them (Udofin PR-UDF-1007; R1-D-831): what the borrower answered, a step that the
// lender took, the question before the lender pays somebody else, and the lender's price of gold or
// silver. The names are those of version 1.9 of the Specification (PR-131).
//
// A registry of its own, so older registries stay complete. Nothing here sends anything. Money is
// whole paise, a percentage and a weight are text. A schema checks form and order; a message that the
// law does not allow is not refused, because a person has to see it.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { linkFreeText } from "./text.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const LATER_LOAN_EVENTS_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
const version = z.number().int().min(1).max(1e6);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const percent = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,2})(\.[0-9]{1,2})?$/, 'a percentage such as "40.00"')
  .refine((v) => Number(v) <= 100, "at most 100");
const grams = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,6})(\.[0-9]{1,3})?$/, "grams, up to three places")
  .refine((v) => Number(v) > 0, "more than zero grams");

/** References: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "application_id",
  "lsp_application_ref",
  "loan_id",
  "consent_ref",
  "step_ref",
  "confirmation_id",
  "evidence_ref",
  "evidence_sha256",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({ code: "custom", message: m.replace("in a collateral payload", "in a message") });
};
/** The application at the lender, and the other sides' numbers of it where they are known. */
const refs = {
  application_id: ref,
  lsp_application_ref: ref.optional(),
  loan_id: ref.optional(),
};

// ---- What the borrower answered ------------------------------------------------------------------

/** The forms that one answer can have. */
const ANSWER_FORMS = {
  amount_paise: paise,
  number: z.number().int().min(0).max(1e9),
  grams,
  date,
  yes: z.boolean(),
  /** A choice of a list, a State (`IN-MH`) or a language (`hi`). */
  code: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/, "a code"),
  /** A name or a number of a thing. Never an account, a PAN or a phone number. */
  text: linkFreeText(200),
} as const;
export type LoanAnswerForm = keyof typeof ANSWER_FORMS;

/** The questions of each kind of loan (the codes of `productfamily`, §3.2), and the form of each answer. */
export const LOAN_QUESTIONS = Object.freeze({
  HL: {
    PURPOSE: "code",
    PRICE: "amount_paise",
    STAMP_DUTY: "amount_paise",
    STATE: "code",
    DISTRICT: "text",
    BUILDER: "text",
    RERA_NUMBER: "text",
    PLAN_SANCTIONED: "yes",
    BUILDS_WITHIN_3_YEARS: "yes",
    CURRENT_LENDER: "text",
    OTHER_OWNERS: "number",
  },
  LAP: {
    PROPERTY_KIND: "code",
    PURPOSE: "code",
    BORROWER_VALUE: "amount_paise",
    STATE: "code",
    DISTRICT: "text",
    OTHER_OWNERS: "number",
    NOT_FARM_LAND: "yes",
    CURRENT_LENDER: "text",
  },
  VL: {
    VEHICLE_KIND: "code",
    CONDITION: "code",
    PRICE: "amount_paise",
    SELLER: "text",
    YEAR_MADE: "number",
  },
  MSME: {
    BUSINESS_FORM: "code",
    PURPOSE: "code",
    IN_BUSINESS_SINCE: "number",
    SALES_LAST_YEAR: "amount_paise",
    UDYAM_REGISTERED: "yes",
    FILES_GST_RETURNS: "yes",
    SUPPLIER: "text",
  },
  EDU: {
    PLACE: "code",
    INSTITUTION: "text",
    COURSE: "text",
    COURSE_BEGINS: "date",
    COURSE_ENDS: "date",
    COURSE_COST: "amount_paise",
    STUDENT_IS_ADULT: "yes",
    CO_BORROWER: "code",
  },
  SCF: {
    FINANCE_FORM: "code",
    BUYER: "text",
    INVOICE_NUMBER: "text",
    INVOICE_DATE: "date",
    INVOICE_DUE: "date",
    INVOICE_AMOUNT: "amount_paise",
    NOT_FINANCED_ELSEWHERE: "yes",
  },
  GOLD: {
    METAL: "code",
    METAL_FORM: "code",
    WEIGHT: "grams",
    CARAT: "number",
    FINENESS: "number",
    REPAYMENT: "code",
    BELONGS_TO_BORROWER: "yes",
    NOT_FOR_BUYING_GOLD: "yes",
  },
  MFI: {
    HOUSEHOLD_INCOME_YEAR: "amount_paise",
    HOUSEHOLD_INSTALMENTS_MONTH: "amount_paise",
    INSTALMENT_RHYTHM: "code",
    LOAN_CARD_LANGUAGE: "code",
  },
} as const satisfies Record<string, Record<string, LoanAnswerForm>>);
export type LoanQuestionKind = keyof typeof LOAN_QUESTIONS;

const FORMS = Object.keys(ANSWER_FORMS) as LoanAnswerForm[];
const LoanAnswer = z
  .object({
    question: code,
    amount_paise: ANSWER_FORMS.amount_paise.optional(),
    number: ANSWER_FORMS.number.optional(),
    grams: ANSWER_FORMS.grams.optional(),
    date: ANSWER_FORMS.date.optional(),
    yes: ANSWER_FORMS.yes.optional(),
    code: ANSWER_FORMS.code.optional(),
    text: ANSWER_FORMS.text.optional(),
  })
  .strict()
  .refine((a) => FORMS.filter((f) => a[f] !== undefined).length === 1, "exactly one answer");

/**
 * Key (application_id, details_version). The borrower's answers for the kind of loan, as an
 * attachment to the application. A higher version replaces the earlier one whole. Needs the
 * borrower's consent for this lender (`consent_ref`). A question outside `LOAN_QUESTIONS` passes.
 */
export const LoanDetailsProvidedData = z
  .object({
    ...refs,
    details_version: version,
    /** A code of `productfamily`. */
    loan_kind: code,
    consent_ref: ref,
    answers: z.array(LoanAnswer).min(1).max(60),
    provided_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    const known: Readonly<Record<string, LoanAnswerForm>> | undefined = Object.hasOwn(
      LOAN_QUESTIONS,
      d.loan_kind,
    )
      ? LOAN_QUESTIONS[d.loan_kind as LoanQuestionKind]
      : undefined;
    const seen = new Set<string>();
    for (const [i, a] of d.answers.entries()) {
      const wrong = (message: string) =>
        ctx.addIssue({ code: "custom", path: ["answers", i], message });
      if (seen.has(a.question)) wrong("the question twice");
      seen.add(a.question);
      const form = known && Object.hasOwn(known, a.question) ? known[a.question] : undefined;
      if (form !== undefined && a[form] === undefined) wrong(`answered as ${form}`);
    }
  })
  .superRefine(noPersonalData);
export type LoanDetailsProvidedData = z.infer<typeof LoanDetailsProvidedData>;

// ---- A step that the lender took -----------------------------------------------------------------

/** Spellings for `step`, which is open. */
export const LOAN_STEPS = [
  "TITLE_CHECKED",
  "VALUED",
  "MORTGAGE_SIGNED",
  "STAGE_REACHED",
  "INVOICE_SEEN",
  "BOOKS_SEEN",
  "ADMISSION_CHECKED",
  "COURSE_ENDED",
  "BUYER_ACCEPTED",
  "INVOICE_ASSIGNED",
  "BUYER_PAID",
  "METAL_TESTED",
  "INCOME_CHECKED",
  "LOAN_CARD_GIVEN",
  /** A society's or a lender's own paper was signed outside the LSP (`ESignCompleted` tells the other way). */
  "AGREEMENT_SIGNED",
] as const;

/** What a message of §6.5 tells already. A step with one of these codes is refused: one fact, one message. */
export const LOAN_STEPS_TOLD_ELSEWHERE: Readonly<Record<string, string>> = Object.freeze({
  CHARGE_REGISTERED: "CollateralChargeRegistered",
  METAL_IN_VAULT: "CollateralPledgeCreated",
  CHARGE_REMOVED: "CollateralReleased",
  METAL_RETURNED: "CollateralReleased",
  PAPERS_RETURNED: "CollateralReleased",
});

/** Key (application_id, step_ref). The lender tells that it did this. It is never changed. */
export const LoanStepRecordedData = z
  .object({
    ...refs,
    /** The lender's own number of this step. */
    step_ref: ref,
    step: code,
    /** A date in India. */
    done_on: date,
    /** How much of the building stands. With `STAGE_REACHED`, and only there. */
    stage_pct: percent.optional(),
    recorded_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (Object.hasOwn(LOAN_STEPS_TOLD_ELSEWHERE, d.step))
      ctx.addIssue({
        code: "custom",
        path: ["step"],
        message: `told by ${LOAN_STEPS_TOLD_ELSEWHERE[d.step]}`,
      });
    if ((d.step === "STAGE_REACHED") !== (d.stage_pct !== undefined))
      ctx.addIssue({
        code: "custom",
        path: ["stage_pct"],
        message: "with STAGE_REACHED, and only there",
      });
  })
  .superRefine(noPersonalData);
export type LoanStepRecordedData = z.infer<typeof LoanStepRecordedData>;

// ---- Before the lender pays somebody else --------------------------------------------------------

/** Who may be paid in place of the borrower. */
export const PAYEE_ROLES = [
  "SELLER",
  "BUILDER",
  "DEALER",
  "SUPPLIER",
  "INSTITUTION",
  "CURRENT_LENDER",
] as const;
export const PAYEE_CONFIRMATION_STATUSES = ["ASKED", "WITHDRAWN"] as const;

/** An account, a card or a phone number, also with blanks or hyphens in it. */
const LONG_NUMBER = /\d(?:[\s-]?\d){7,}/;

/**
 * Key (confirmation_id, status). A regulated message. The lender asks the borrower before it pays
 * somebody else. What was asked never changes: another payee or amount is a new `confirmation_id`.
 * No answer by `answer_by` is a no. The payee's account is never in it.
 */
export const PayeeConfirmationRequestedData = z
  .object({
    ...refs,
    confirmation_id: ref,
    status: z.enum(PAYEE_CONFIRMATION_STATUSES),
    payee_role: z.enum(PAYEE_ROLES),
    payee_name: linkFreeText(80).refine((v) => !LONG_NUMBER.test(v), "a name, never a number"),
    amount_paise: paisePositive,
    /** The share of the loan that is paid with this payment, and how much of the building stands. */
    paid_pct: percent.optional(),
    stage_pct: percent.optional(),
    asked_at: at,
    answer_by: at,
    withdrawn_at: at.optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (Date.parse(d.answer_by) <= Date.parse(d.asked_at))
      ctx.addIssue({ code: "custom", path: ["answer_by"], message: "not after asked_at" });
    if ((d.status === "WITHDRAWN") !== (d.withdrawn_at !== undefined))
      ctx.addIssue({
        code: "custom",
        path: ["withdrawn_at"],
        message: "with WITHDRAWN, and only there",
      });
    if (d.withdrawn_at !== undefined && Date.parse(d.withdrawn_at) < Date.parse(d.asked_at))
      ctx.addIssue({ code: "custom", path: ["withdrawn_at"], message: "before asked_at" });
  })
  .superRefine(noPersonalData);
export type PayeeConfirmationRequestedData = z.infer<typeof PayeeConfirmationRequestedData>;

/**
 * Key `confirmation_id`. A regulated message: the borrower's own answer, once. It is no order to
 * pay. The role and the amount are those that the borrower saw; the lender compares them.
 */
export const PayeeConfirmationAnsweredData = z
  .object({
    ...refs,
    confirmation_id: ref,
    answer: z.enum(["YES", "NO"]),
    payee_role: z.enum(PAYEE_ROLES),
    amount_paise: paisePositive,
    answered_at: at,
    /** The record of what the borrower saw and did. */
    evidence_ref: ref.optional(),
    evidence_sha256: sha256.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type PayeeConfirmationAnsweredData = z.infer<typeof PayeeConfirmationAnsweredData>;

// ---- The lender's price of gold and silver -------------------------------------------------------

export const LENDING_METALS = ["GOLD", "SILVER"] as const;
/** Spellings for `source`, which is open (CF para 40). */
export const METAL_PRICE_SOURCES = ["IBJA", "EXCHANGE"] as const;

/**
 * Key (metal, price_date, version), for each lender (`reid`). The price of one gram, for an
 * indicative figure only. A higher version corrects the day. The lower of the two prices counts
 * (CF para 40).
 */
export const MetalPricePublishedData = z
  .object({
    metal: z.enum(LENDING_METALS),
    price_date: date,
    version,
    /** Parts of 1,000 that the price is for: 999 for the fine metal. */
    fineness: z.number().int().min(1).max(999),
    /** One gram: the average close of the last 30 days, and the last close. */
    average_30d_paise: paisePositive,
    close_paise: paisePositive,
    source: code,
    published_at: at,
  })
  .loose()
  .superRefine(noPersonalData);
export type MetalPricePublishedData = z.infer<typeof MetalPricePublishedData>;

// ---- The registry --------------------------------------------------------------------------------

export const LATER_LOAN_EVENTS = Object.freeze({
  LoanDetailsProvided: domainEventSpec(
    "origination",
    "LoanDetailsProvided",
    LoanDetailsProvidedData,
    ["application_id", "details_version"],
  ),
  LoanStepRecorded: domainEventSpec("origination", "LoanStepRecorded", LoanStepRecordedData, [
    "application_id",
    "step_ref",
  ]),
  PayeeConfirmationRequested: domainEventSpec(
    "origination",
    "PayeeConfirmationRequested",
    PayeeConfirmationRequestedData,
    ["confirmation_id", "status"],
  ),
  PayeeConfirmationAnswered: domainEventSpec(
    "origination",
    "PayeeConfirmationAnswered",
    PayeeConfirmationAnsweredData,
    ["confirmation_id"],
  ),
  MetalPricePublished: domainEventSpec(
    "collateral",
    "MetalPricePublished",
    MetalPricePublishedData,
    ["metal", "price_date", "version"],
  ),
} satisfies Record<string, DomainEventSpec>);
export type LaterLoanEventName = keyof typeof LATER_LOAN_EVENTS;

/** The key of one event, as `field=value` pairs joined by `|`. */
export const laterLoanIdempotencyKey = (
  name: LaterLoanEventName,
  data: Readonly<Record<string, unknown>>,
): string => domainIdempotencyKey(LATER_LOAN_EVENTS[name], data);
