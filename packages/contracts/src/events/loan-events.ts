// The lender's events on a booked loan, and what an LSP sends back (Udofin PR-UDF-113, 118, 119,
// 122, 124 to 126, 135, 137; owner, 23 Dec 2026; R1-D-558; plan
// `docs/phases/R1-lender-events-plan.md`). Every event is one that the Ecosystem Specification
// registers: §6.2 (`RiskSignalRaised`), §6.3 servicing, §6.4 payments, §6.6 transfers, §6.7
// collections and §6.20 (`InterestCertificateIssued`). `NOCIssued` is in `servicing-events.ts`.
//
// Field names are the Specification's words in snake case. Money is integer paise. Unknown fields
// pass through. The lender's figures are stated, never recomputed: a schema checks form, order and
// uniqueness, and never refuses a message because amounts do not add up. Lists here are for
// spelling; the fields are open upper-case codes unless the comment says closed.
//
// People are references. Text and unknown fields are searched for an Aadhaar number, a PAN, an
// e-mail address and a phone number; bank and lender references are not (`IDENTIFIERS`), because a
// 12-digit bank reference cannot be told from an Aadhaar number by its checksum alone.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { lenderText, linkFreeText } from "./text.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const LOAN_EVENTS_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
const count = z.number().int().min(1).max(9999);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const language = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "a language tag");

/** Fields that hold a bank's or the lender's own reference: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "loan_id",
  "application_id",
  "lsp_application_ref",
  "utr",
  "umrn",
  "utility_code",
  "sponsor_bank",
  "lsp_mandate_ref",
  "instrument_ref",
  "exit_ref",
  "transfer_id",
  "change_id",
  "allocation_id",
  "attempt_id",
  "signal_id",
  "approval_ref",
  "appointment_ref",
  "policy_check_id",
  "recording_ref",
  "notice_ref",
  "charge_id",
  "wording_ref",
  "template_id",
  "document_id",
  "document_sha256",
  "evidence_sha256",
  "kfs_charge_ref",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const message of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({
      code: "custom",
      message: message.replace("in a collateral payload", "in a loan event"),
    });
};
const unique =
  <T>(key: (x: T) => string) =>
  (xs: readonly T[]) =>
    new Set(xs.map(key)).size === xs.length;

/** A loan, and the application it came from by either side's reference. */
const refs = {
  loan_id: ref,
  application_id: ref.optional(),
  lsp_application_ref: ref.optional(),
};
const anyRef = {
  loan_id: ref.optional(),
  application_id: ref.optional(),
  lsp_application_ref: ref.optional(),
};
const namesOne = (d: {
  loan_id?: string | undefined;
  application_id?: string | undefined;
  lsp_application_ref?: string | undefined;
}) => (d.loan_id ?? d.application_id ?? d.lsp_application_ref) !== undefined;

// ---- Parts --------------------------------------------------------------------------------------

/**
 * One instalment as the lender states it (PR-UDF-124). `amount_paise` may be zero (a moratorium).
 * `interest_from` is the day its interest runs from; `principal_basis_paise` the disbursed principal
 * it is computed on.
 */
export const LoanInstalment = z
  .object({
    instalment_no: count,
    due_date: date,
    amount_paise: paise,
    principal_paise: paise.optional(),
    interest_paise: paise.optional(),
    interest_from: date.optional(),
    principal_basis_paise: paise.optional(),
  })
  .loose();
export type LoanInstalment = z.infer<typeof LoanInstalment>;

const instalments = z
  .array(LoanInstalment)
  .min(1)
  .max(1200)
  .refine(
    (xs) => xs.every((x, i) => i === 0 || x.instalment_no > xs[i - 1]!.instalment_no),
    "instalment numbers rise, each once",
  )
  .refine(
    (xs) => xs.every((x, i) => i === 0 || x.due_date >= xs[i - 1]!.due_date),
    "due dates are in order",
  );

/** What the lender says is owed, at `as_of` (PR-UDF-126 (3)); a consumer shows it with that time. */
export const LoanPosition = z
  .object({
    as_of: at,
    outstanding_paise: paise,
    overdue_paise: paise.optional(),
    next_due_date: date.optional(),
    next_due_paise: paise.optional(),
  })
  .loose();
export type LoanPosition = z.infer<typeof LoanPosition>;

/**
 * What a payment, a return or a report is about, by the lender's own key: an instalment of a
 * schedule version, a reminder's due, or a cooling-off exit.
 */
export const LoanPayable = z
  .object({
    schedule_version: count.optional(),
    instalment_no: count.optional(),
    due_date: date.optional(),
    due_seq: count.optional(),
    exit_ref: ref.optional(),
  })
  .loose()
  .refine((p) => {
    const has = (...v: unknown[]) => v.filter((x) => x !== undefined).length;
    const [instalment, due, exit] = [
      has(p.schedule_version, p.instalment_no),
      has(p.due_date, p.due_seq),
      has(p.exit_ref),
    ];
    return instalment + due + exit * 2 === 2 && instalment !== 1;
  }, "one key: schedule_version and instalment_no, due_date and due_seq, or exit_ref");
export type LoanPayable = z.infer<typeof LoanPayable>;

/** A charge the lender levied, and whether the KFS has it (PR-UDF-124, 126 (2)). */
export const LoanCharge = z
  .object({
    code,
    amount_paise: paise,
    text: linkFreeText(300).optional(),
    in_kfs: z.boolean().optional(),
    kfs_charge_ref: ref.optional(),
    /** The same charge in `ChargePosted`, when the lender sends both: shown once. */
    charge_id: ref.optional(),
  })
  .loose()
  .refine(
    (c) => c.kfs_charge_ref === undefined || c.in_kfs === true,
    "a KFS charge reference needs in_kfs true",
  );
export type LoanCharge = z.infer<typeof LoanCharge>;

const words = z.object({ language, text: linkFreeText(4000) }).loose();
const texts = z
  .array(words)
  .min(1)
  .max(30)
  .refine(
    unique<{ language: string }>((x) => x.language),
    "each language once",
  );
/**
 * The lender's approved borrower wording for an asset class (PR-UDF-126 (1); IRACP paras 15, 17),
 * shown as sent. Without `texts` the wording is a document the lender shares.
 */
export const BorrowerWording = z
  .object({
    wording_ref: ref,
    texts: texts.optional(),
    /** The SMA and NPA examples with dates. */
    examples: z
      .array(z.object({ on: date, asset_class: code, texts }).loose())
      .max(20)
      .optional(),
  })
  .loose();
export type BorrowerWording = z.infer<typeof BorrowerWording>;

// ---- §6.3 servicing -----------------------------------------------------------------------------

/** Key (loan_id, schedule_version). */
export const ScheduleIssuedData = z
  .object({
    ...refs,
    schedule_version: count,
    instalments,
    issued_at: at,
    position: LoanPosition.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type ScheduleIssuedData = z.infer<typeof ScheduleIssuedData>;

/** §6.3's triggers of a changed schedule; `reason_code` is open. */
export const SCHEDULE_CHANGE_REASONS = [
  "RATE_RESET",
  "TRANCHE",
  "RESTRUCTURING",
  "MORATORIUM_END",
  "SETTLEMENT",
] as const;

/** Key (loan_id, schedule_version). `instalments`: those still to pay under the new version. */
export const ScheduleChangedData = z
  .object({
    ...refs,
    schedule_version: count,
    reason_code: code,
    effective_date: date,
    changed_at: at,
    instalments: instalments.optional(),
    borrower_wording: BorrowerWording.optional(),
    position: LoanPosition.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type ScheduleChangedData = z.infer<typeof ScheduleChangedData>;

/** Key (loan_id, due_date, seq): one reminder of one due. */
export const DueReminderTriggerData = z
  .object({
    ...refs,
    due_date: date,
    seq: count,
    amount_paise: paisePositive,
    template_id: ref,
    triggered_at: at,
    position: LoanPosition.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type DueReminderTriggerData = z.infer<typeof DueReminderTriggerData>;

/** Key (loan_id, as_of). `as_of` is the day whose end was counted. */
export const DPDChangedData = z
  .object({
    ...refs,
    dpd: z.number().int().min(0).max(36_500),
    as_of: date,
    position: LoanPosition.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type DPDChangedData = z.infer<typeof DPDChangedData>;

/** The asset classes of the IRACP directions; `from` and `to` are open. */
export const LOAN_ASSET_CLASSES = [
  "STANDARD",
  "SMA_0",
  "SMA_1",
  "SMA_2",
  "NPA_SUBSTANDARD",
  "NPA_DOUBTFUL",
  "NPA_LOSS",
] as const;

/** Key (loan_id, as_of). The lender classifies; nobody else works a class out. */
export const AssetClassificationChangedData = z
  .object({
    ...refs,
    from: code,
    to: code,
    as_of: date,
    borrower_wording: BorrowerWording.optional(),
    position: LoanPosition.optional(),
  })
  .loose()
  .refine((d) => d.from !== d.to, "a change names two classes")
  .superRefine(noPersonalData);
export type AssetClassificationChangedData = z.infer<typeof AssetClassificationChangedData>;

/** Spellings for `closure_type`, which is open. */
export const LOAN_CLOSURE_TYPES = [
  "MATURITY",
  "FORECLOSURE",
  "COOLING_OFF_EXIT",
  "SETTLEMENT",
] as const;

/** Key `loan_id`. */
export const LoanClosedData = z
  .object({ ...refs, closed_on: date, closure_type: code, closed_at: at.optional() })
  .loose()
  .superRefine(noPersonalData);
export type LoanClosedData = z.infer<typeof LoanClosedData>;

// ---- §6.4 payments ------------------------------------------------------------------------------

/** Who took the money (Part 5 `payment`); `collected_by` is open. */
export const PAYMENT_COLLECTORS = ["RE", "APPOINTED_AGENT", "LSP_AS_AGENT"] as const;

/** Key (loan_id, utr). */
export const PaymentReceivedData = z
  .object({
    ...refs,
    utr: z.string().regex(/^[A-Za-z0-9]{6,35}$/, "a bank reference"),
    rail: code,
    amount_paise: paisePositive,
    collected_by: code,
    received_at: at,
    /** By component, and by co-lender where the loan has several (`share_of`, a lender reference). */
    allocation: z
      .array(z.object({ component: code, amount_paise: paise, share_of: ref.optional() }).loose())
      .min(1)
      .max(100)
      .optional(),
    payable: LoanPayable.optional(),
    /** The instalments it was applied to; `settled`: the lender says it is now fully paid. */
    settles: z
      .array(
        z
          .object({
            schedule_version: count,
            instalment_no: count,
            applied_paise: paise.optional(),
            settled: z.boolean(),
          })
          .loose(),
      )
      .min(1)
      .max(1200)
      .refine(
        unique<{ schedule_version: number; instalment_no: number }>(
          (x) => `${x.schedule_version}|${x.instalment_no}`,
        ),
        "each instalment once",
      )
      .optional(),
    position: LoanPosition.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type PaymentReceivedData = z.infer<typeof PaymentReceivedData>;

/** Key (loan_id, instrument_ref, presentation_no). */
export const PaymentBouncedData = z
  .object({
    ...refs,
    instrument: code,
    instrument_ref: ref,
    presentation_no: count,
    return_reason_code: code,
    return_reason_text: linkFreeText(300).optional(),
    returned_at: at,
    amount_paise: paise.optional(),
    charges: z.array(LoanCharge).max(20).optional(),
    payable: LoanPayable.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type PaymentBouncedData = z.infer<typeof PaymentBouncedData>;

/** Closed (Part 4): a mandate pays the lender, or an escrow the co-lenders control. */
export const MANDATE_BENEFICIARY_KINDS = ["RE", "CO_LENDER_ESCROW"] as const;

/** Key `umrn`. A loan or an application reference: a mandate can come before the payout. */
export const MandateRegisteredData = z
  .object({
    ...anyRef,
    lsp_mandate_ref: ref,
    umrn: z.string().regex(/^[A-Za-z0-9]{10,35}$/, "a UMRN"),
    type: code,
    sponsor_bank: ref,
    utility_code: ref.optional(),
    limits: z
      .object({
        max_amount_paise: paisePositive,
        re_limit_paise: paisePositive.optional(),
        frequency: code,
        currency: z.literal("INR"),
      })
      .loose(),
    validity: z
      .object({ from: date, to: date.optional() })
      .loose()
      .refine((v) => v.to === undefined || v.from <= v.to, "validity.from is after validity.to"),
    beneficiary: z.object({ kind: z.enum(MANDATE_BENEFICIARY_KINDS), ref }).loose(),
    approval_ref: ref.optional(),
    registered_at: at,
  })
  .loose()
  .refine(namesOne, "a loan or an application reference")
  .superRefine(noPersonalData);
export type MandateRegisteredData = z.infer<typeof MandateRegisteredData>;

// ---- §6.6 transfers -----------------------------------------------------------------------------

/**
 * Key (loan_id, transfer_id). `transferee` and `servicer` are references. A regulated message since
 * R1-D-701 (PR-073): a consumer refuses one without a signature that verifies, because a changed
 * `payment_instruction` moves the borrower's money.
 */
export const LoanTransferredData = z
  .object({
    ...refs,
    transfer_id: ref,
    transferee: ref,
    effective_date: date,
    mode: code.optional(),
    /** The share transferred, in basis points of the loan. */
    share_bp: z.number().int().min(1).max(10_000).optional(),
    servicer: ref.optional(),
    notice_ref: ref.optional(),
    payment_instruction: linkFreeText(1000).optional(),
    transferred_at: at.optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    // An account number in an instruction can look like a phone or an Aadhaar number.
    const { payment_instruction: _text, ...rest } = d;
    noPersonalData(rest, ctx);
  });
export type LoanTransferredData = z.infer<typeof LoanTransferredData>;

/** Key (loan_id, change_id). A regulated message since R1-D-701 (PR-073). */
export const ServicerChangedData = z
  .object({
    ...refs,
    change_id: ref,
    servicer: ref,
    effective_date: date,
    notice_ref: ref.optional(),
    changed_at: at.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type ServicerChangedData = z.infer<typeof ServicerChangedData>;

// ---- PR-073: a charge that the lender posts later ------------------------------------------------

/** Spellings for `code` of a charge, which is open. */
export const LOAN_CHARGE_CODES = [
  "BOUNCE_CHARGE",
  "PENAL_CHARGE",
  "LEGAL_CHARGE",
  "VALUATION_CHARGE",
  "FORECLOSURE_CHARGE",
  "DUPLICATE_DOCUMENT_CHARGE",
] as const;

/** Closed: the charge stands as this version states it, or it was taken back in full. */
export const CHARGE_POSTED_STATUSES = ["POSTED", "REVERSED"] as const;

/**
 * Key (charge_id, version). The lender put a charge on the borrower's loan account, so that the LSP
 * can show it with its reason before it is asked for (PR-073; the owner's answer to #379; R1-D-701).
 * A regulated message, from the lender only.
 *
 * It tells of a charge and does nothing more: it is no demand and no permission to collect, and a
 * consumer starts no payment, mandate or reminder from it. What is payable comes from the lender's
 * schedule and `position`.
 *
 * A change or a reversal is a higher `version` of the same charge, with the amounts that hold from
 * then on; the highest version counts, whatever the order of arrival. A `REVERSED` one repeats the
 * amounts that were taken back. `amount_paise` is without the tax. The charge of a returned payment
 * may stay in `PaymentBounced.charges`; a lender that sends both gives the `charge_id` there too.
 */
export const ChargePostedData = z
  .object({
    ...refs,
    charge_id: ref,
    version: count,
    status: z.enum(CHARGE_POSTED_STATUSES),
    code,
    amount_paise: paisePositive,
    tax_paise: paise,
    charged_on: date,
    /** The clause of the loan agreement or of the KFS that allows it, as the document numbers it. */
    clause_ref: linkFreeText(120),
    /** The notice by which the lender told the borrower. */
    notice_ref: ref,
    /** The lender's words for the borrower. */
    text: linkFreeText(300).optional(),
    in_kfs: z.boolean().optional(),
    kfs_charge_ref: ref.optional(),
    reason_code: code.optional(),
    posted_at: at,
    position: LoanPosition.optional(),
  })
  .loose()
  .refine((d) => d.status === "POSTED" || d.version > 1, "a reversal is a version after the first")
  .refine(
    (d) => d.kfs_charge_ref === undefined || d.in_kfs === true,
    "a KFS charge reference needs in_kfs true",
  )
  .superRefine(noPersonalData);
export type ChargePostedData = z.infer<typeof ChargePostedData>;

// ---- §6.2 risk signals --------------------------------------------------------------------------

/** A borrower's own report of a digital-payment fraud (FRM para 42(10); PR-UDF-118). `type` is open. */
export const DIGITAL_PAYMENT_FRAUD_REPORTED = "DIGITAL_PAYMENT_FRAUD_REPORTED";
/** Spellings for its `category`, which is open. */
export const DIGITAL_PAYMENT_FRAUD_CATEGORIES = [
  "FAKE_PAYMENT_LINK",
  "IMPERSONATED_COLLECTION",
  "UPI_HANDLE_MISUSE",
  "OTHER",
] as const;

/** Key `signal_id`. A signal, never a determination (FRM paras 15, 19 to 23). */
export const RiskSignalRaisedData = z
  .object({
    ...anyRef,
    signal_id: ref,
    type: code,
    category: code.optional(),
    /** A short note, plain text; no name, number or address of a person. */
    evidence: lenderText(2000),
    reported_at: at,
    /** 0 to 1; absent on a person's report. */
    score: z.number().min(0).max(1).optional(),
    payable: LoanPayable.optional(),
  })
  .loose()
  .refine(namesOne, "a loan or an application reference")
  .refine(
    (d) => d.type !== DIGITAL_PAYMENT_FRAUD_REPORTED || d.category !== undefined,
    "a digital-payment fraud report names its category",
  )
  .superRefine(noPersonalData);
export type RiskSignalRaisedData = z.infer<typeof RiskSignalRaisedData>;

// ---- §6.7 collections ---------------------------------------------------------------------------

const agentRefs = z
  .array(ref)
  .min(1)
  .max(100)
  .refine(
    unique<string>((x) => x),
    "each agent once",
  );
const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "HH:MM");

/** Key `allocation_id`. The receiver refuses one without a matching appointment (§6.7). */
export const CollectionAllocatedData = z
  .object({
    ...refs,
    allocation_id: ref,
    appointment_ref: ref,
    agency_ref: ref,
    agent_refs: agentRefs,
    bucket: code,
    /** The lender's rules for contact; times are Indian Standard Time. */
    contact_rules: z
      .object({
        from: time,
        to: time,
        channels: z.array(code).max(20).optional(),
        languages: z.array(language).max(30).optional(),
      })
      .loose()
      .refine((r) => r.from < r.to, "contact_rules.from is not before contact_rules.to"),
    territory: code.optional(),
    allocated_at: at,
  })
  .loose()
  .superRefine(noPersonalData);
export type CollectionAllocatedData = z.infer<typeof CollectionAllocatedData>;

/** §6.7's triggers; `reason_code` is open. */
export const COLLECTION_DEALLOCATION_REASONS = [
  "RECALL",
  "CURE",
  "SETTLEMENT",
  "HOLD",
  "APPOINTMENT_END",
] as const;

/** Key `allocation_id`. Contact stops at once. */
export const CollectionDeallocatedData = z
  .object({ ...refs, allocation_id: ref, reason_code: code, effective_at: at })
  .loose()
  .superRefine(noPersonalData);
export type CollectionDeallocatedData = z.infer<typeof CollectionDeallocatedData>;

/**
 * Key (allocation_id, borrower_ref). The agents' particulars went to the borrower in the notice
 * (CF para 9(6)); the event names agents and notice by reference.
 */
export const RecoveryAgentNoticeSentData = z
  .object({
    ...refs,
    allocation_id: ref,
    borrower_ref: ref,
    agency_ref: ref,
    agent_refs: agentRefs,
    channel: code,
    notice_ref: ref,
    sent_at: at,
    delivery: z
      .object({ status: code, evidence_sha256: sha256.optional(), delivered_at: at.optional() })
      .loose(),
  })
  .loose()
  .superRefine(noPersonalData);
export type RecoveryAgentNoticeSentData = z.infer<typeof RecoveryAgentNoticeSentData>;

/**
 * What a contact was for (PR-UDF-151). An open code; the list is for spelling. `REMINDER`: about an
 * instalment that is not yet due, or due today, for a loan with no recovery case.
 */
export const COLLECTION_CONTACT_PURPOSES = ["REMINDER", "ALLOCATED_CASE"] as const;

/**
 * Key `attempt_id`: one call, message or visit attempt. A contact on an allocated case names its
 * allocation. One that belongs to no case, such as a reminder, says so in `contact_purpose` instead.
 */
export const CollectionActivityLoggedData = z
  .object({
    ...refs,
    attempt_id: ref,
    /** The recovery case. Absent only when `contact_purpose` says what else the contact was for. */
    allocation_id: ref.optional(),
    contact_purpose: code.optional(),
    channel: code,
    outcome: code,
    attempted_at: at,
    /** The contact-policy check that allowed the attempt. */
    policy_check_id: ref,
    agent_ref: ref.optional(),
    recording_ref: ref.optional(),
  })
  .loose()
  .refine(
    (d) =>
      d.allocation_id !== undefined ||
      (d.contact_purpose !== undefined && d.contact_purpose !== "ALLOCATED_CASE"),
    "a contact names its allocation, or says in contact_purpose what else it was for",
  )
  .superRefine(noPersonalData);
export type CollectionActivityLoggedData = z.infer<typeof CollectionActivityLoggedData>;

// ---- §6.20 the interest certificate -------------------------------------------------------------

/** Closed: the Act whose sections the certificate names. */
export const INCOME_TAX_ACTS = ["ITA_1961", "ITA_2025"] as const;
/**
 * The particulars a certificate can state (PR-UDF-135), as codes. The event says which ones the
 * document has, never their values: amounts and statements travel by document reference (§6.20).
 */
export const CERTIFICATE_PARTICULARS = [
  "LENDER_NAME",
  "LENDER_PAN",
  "BORROWER_NAMES",
  "CO_BORROWER_SHARES",
  "LOAN_ACCOUNT",
  "SANCTION_DATE",
  "SANCTION_AMOUNT",
  "PURPOSE",
  "PROPERTY_ADDRESS",
  "COMPLETION_DATE",
  "PRINCIPAL_REPAID",
  "INTEREST_PAID",
  "INTEREST_DUE",
  "PRE_CONSTRUCTION_INTEREST",
  "PRE_CONSTRUCTION_INSTALMENT_YEAR",
  "REFINANCING_FLAG",
] as const;

const FIGURE = /_paise$|amount|interest_paid|principal_paid|(^|_)pan$/i;
const figures = (v: unknown): boolean =>
  v !== null &&
  typeof v === "object" &&
  Object.entries(v).some(([k, x]) => FIGURE.test(k) || figures(x));

/** Key (loan_id, tax_year, version); a regulated message (§3.6). A new version replaces the last. */
export const InterestCertificateIssuedData = z
  .object({
    ...refs,
    /** `2026-27`: the tax year, or the financial year under the 1961 Act. */
    tax_year: z
      .string()
      .regex(/^20[0-9]{2}-[0-9]{2}$/, "a year such as 2026-27")
      .refine((y) => (Number(y.slice(2, 4)) + 1) % 100 === Number(y.slice(5)), "two years running"),
    version: count,
    certificate_type: code,
    document_id: ref,
    document_version: count.optional(),
    document_sha256: sha256,
    issued_at: at,
    /** True for one issued before the year has ended. */
    provisional: z.boolean().optional(),
    income_tax_act: z.enum(INCOME_TAX_ACTS).optional(),
    /**
     * Facts the certificate is checked by (PR-UDF-152), as the document states them: the sections of
     * `income_tax_act` it is for, such as `24(b)` or `80C`; the days it covers; the sanction date.
     */
    sections: z
      .array(
        z
          .string()
          .regex(/^[0-9]{1,3}[A-Z]{0,3}(\([0-9a-zA-Z]{1,4}\)){0,4}$/, "a section such as 24(b)"),
      )
      .min(1)
      .max(10)
      .refine(
        unique<string>((x) => x),
        "each section once",
      )
      .optional(),
    period: z
      .object({ from: date, to: date })
      .loose()
      .refine((x) => x.from <= x.to, "the period ends on or after its first day")
      .optional(),
    sanction_date: date.optional(),
    contains: z
      .array(code)
      .max(64)
      .refine(
        unique<string>((x) => x),
        "each particular once",
      )
      .optional(),
  })
  .loose()
  .refine(
    (d) => d.sections === undefined || d.income_tax_act !== undefined,
    "sections need income_tax_act: the two Acts number them differently",
  )
  .refine((d) => !figures(d), "no amount or PAN: they travel in the document (§6.20)")
  .superRefine(noPersonalData);
export type InterestCertificateIssuedData = z.infer<typeof InterestCertificateIssuedData>;

// ---- Registry -----------------------------------------------------------------------------------

export interface LoanEventSpec extends DomainEventSpec {
  /** Producer → consumer in the Specification's table. */
  direction: "LSP_TO_LENDER" | "LENDER_TO_LSP";
}
const spec = (
  direction: LoanEventSpec["direction"],
  domain: string,
  name: string,
  schema: z.ZodType,
  key: readonly string[],
): LoanEventSpec => Object.freeze({ ...domainEventSpec(domain, name, schema, key), direction });
const IN = "LENDER_TO_LSP";
const OUT = "LSP_TO_LENDER";

/** The events of this file by their Specification name. */
export const LOAN_EVENTS = Object.freeze({
  ScheduleIssued: spec(IN, "servicing", "ScheduleIssued", ScheduleIssuedData, [
    "loan_id",
    "schedule_version",
  ]),
  ScheduleChanged: spec(IN, "servicing", "ScheduleChanged", ScheduleChangedData, [
    "loan_id",
    "schedule_version",
  ]),
  DueReminderTrigger: spec(IN, "servicing", "DueReminderTrigger", DueReminderTriggerData, [
    "loan_id",
    "due_date",
    "seq",
  ]),
  DPDChanged: spec(IN, "servicing", "DPDChanged", DPDChangedData, ["loan_id", "as_of"]),
  AssetClassificationChanged: spec(
    IN,
    "servicing",
    "AssetClassificationChanged",
    AssetClassificationChangedData,
    ["loan_id", "as_of"],
  ),
  LoanClosed: spec(IN, "servicing", "LoanClosed", LoanClosedData, ["loan_id"]),
  PaymentReceived: spec(IN, "payments", "PaymentReceived", PaymentReceivedData, ["loan_id", "utr"]),
  PaymentBounced: spec(IN, "payments", "PaymentBounced", PaymentBouncedData, [
    "loan_id",
    "instrument_ref",
    "presentation_no",
  ]),
  MandateRegistered: spec(OUT, "payments", "MandateRegistered", MandateRegisteredData, ["umrn"]),
  LoanTransferred: spec(IN, "colending", "LoanTransferred", LoanTransferredData, [
    "loan_id",
    "transfer_id",
  ]),
  ServicerChanged: spec(IN, "colending", "ServicerChanged", ServicerChangedData, [
    "loan_id",
    "change_id",
  ]),
  ChargePosted: spec(IN, "servicing", "ChargePosted", ChargePostedData, ["charge_id", "version"]),
  RiskSignalRaised: spec(OUT, "origination", "RiskSignalRaised", RiskSignalRaisedData, [
    "signal_id",
  ]),
  CollectionAllocated: spec(IN, "collections", "CollectionAllocated", CollectionAllocatedData, [
    "allocation_id",
  ]),
  CollectionDeallocated: spec(
    IN,
    "collections",
    "CollectionDeallocated",
    CollectionDeallocatedData,
    ["allocation_id"],
  ),
  RecoveryAgentNoticeSent: spec(
    IN,
    "collections",
    "RecoveryAgentNoticeSent",
    RecoveryAgentNoticeSentData,
    ["allocation_id", "borrower_ref"],
  ),
  CollectionActivityLogged: spec(
    OUT,
    "collections",
    "CollectionActivityLogged",
    CollectionActivityLoggedData,
    ["attempt_id"],
  ),
  InterestCertificateIssued: spec(
    IN,
    "finance",
    "InterestCertificateIssued",
    InterestCertificateIssuedData,
    ["loan_id", "tax_year", "version"],
  ),
});
export type LoanEventName = keyof typeof LOAN_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function loanEventIdempotencyKey(
  name: LoanEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(LOAN_EVENTS[name], data);
}

/** The envelope's `subject` (§3.2, the aggregate): the loan, or the application before there is one. */
export function loanEventSubject(data: Readonly<Record<string, unknown>>): string {
  for (const f of ["loan_id", "application_id", "lsp_application_ref"]) {
    const v = data[f];
    if (typeof v === "string") return v;
  }
  throw new RangeError("the event names no loan and no application");
}
