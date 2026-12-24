// The dispute-resolution domain of Ecosystem Specification §6.9 and Part 8 (Udofin PR-UDF-144;
// R1-D-602): the seven events, with the field names of the Specification's own samples (A.4, A.5)
// and its idempotency keys. `ADRReferralCreated`, `ADRConsentRecorded` and `ADROutcomeRecorded` are
// regulated messages (§3.6). Amounts are integer paise, as in every Ecosystem schema (R1-D-418).
//
// Two forms of four of them. What the lender and the institution exchange, and the borrower's view
// (`ADR_BORROWER_VIEWS`), which is all that a borrower's product may receive (§8.4): it is strict, so
// an event that carries the claim, the evidence pack, the neutral's disclosures or anything of the
// lender's settlement limits is refused by name, never kept.
//
// A referral states its basis and the basis must hold up (§8.2; Arbitration and Conciliation Act
// 1996 s.7): the agreement names the very institution the dispute goes to, or the borrower agreed in
// writing after the dispute began. An invitation to conciliate (s.62) needs neither, and serves for
// conciliation only.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const ADR_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const seq = z.number().int().min(1).max(1e9);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
/** Shown to a person as written: letters, digits and simple marks, so never a link or markup. */
const shown = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,()&/_-]*$/u, "letters, digits and simple marks");
/** Statutory clocks by name (§8.8), for example `s34_challenge_end`, each with its last day. */
const clocks = z.record(z.string().regex(/^[a-z][a-z0-9_]{1,63}$/), date);
const documentRef = z.object({ document_id: ref, sha256 }).loose();

const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of riskPersonalDataProblems(d))
    ctx.addIssue({
      code: "custom",
      message: m.replace("in a risk payload, §6.22", "in a dispute payload; use a reference"),
    });
};

// ---- Referral ------------------------------------------------------------------------------------

export const ADR_PROCESSES = [
  "NEGOTIATION",
  "CONCILIATION",
  "MEDIATION",
  "ARBITRATION",
  "LOK_ADALAT",
] as const;
export type AdrProcess = (typeof ADR_PROCESSES)[number];
export const ADR_BASES = [
  "INSTITUTION_CLAUSE",
  "BORROWER_CONSENT",
  "CONCILIATION_INVITATION",
] as const;
export type AdrBasis = (typeof ADR_BASES)[number];

/** What both forms of the referral say about its basis. */
const basisFields = {
  process: z.enum(ADR_PROCESSES),
  /** The institution the dispute goes to, as the lender names it. */
  provider: shown(80),
  basis: z.enum(ADR_BASES),
  /** With `INSTITUTION_CLAUSE`: the agreement's clause and the institution it names. */
  clause: z
    .object({
      names_institution: shown(80),
      clause_ref: shown(80),
      agreement_version: shown(40).optional(),
    })
    .strict()
    .optional(),
  /** With `BORROWER_CONSENT`: given in writing after the dispute began and before the referral. */
  consent: z
    .object({ dispute_arose_at: at, consented_at: at, evidence_sha256: sha256 })
    .strict()
    .optional(),
  referred_at: at,
};
type BasisView = z.infer<z.ZodObject<typeof basisFields>>;

const sameName = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** Why a referral's stated basis does not hold up, or null when it does (§8.2). */
export function adrBasisProblem(
  r: Pick<BasisView, "process" | "provider" | "basis" | "clause" | "consent" | "referred_at">,
): string | null {
  switch (r.basis) {
    case "INSTITUTION_CLAUSE":
      if (!r.clause) return "the clause is missing";
      return sameName(r.clause.names_institution, r.provider)
        ? null
        : "the clause names another institution than the one the dispute goes to";
    case "BORROWER_CONSENT": {
      if (!r.consent) return "the borrower's consent is missing";
      const [arose, agreed, referred] = [
        r.consent.dispute_arose_at,
        r.consent.consented_at,
        r.referred_at,
      ].map((x) => Date.parse(x)) as [number, number, number];
      if (!(arose < agreed)) return "the consent was given before the dispute began";
      return agreed <= referred ? null : "the consent was given after the referral";
    }
    case "CONCILIATION_INVITATION":
      return r.process === "CONCILIATION" ? null : "an invitation serves for conciliation only";
  }
}
const basisHolds = (r: BasisView, ctx: z.RefinementCtx) => {
  const message = adrBasisProblem(r);
  if (message) ctx.addIssue({ code: "custom", path: ["basis"], message });
};

/** Idempotency key `referral_id`. A regulated message; only the lender refers a loan dispute. */
export const ADRReferralCreatedData = z
  .object({
    referral_id: ref,
    recovery_case_id: ref.optional(),
    loan_id: ref.optional(),
    /** The complaint the dispute grew from, when there is one. */
    grievance_id: ref.optional(),
    ...basisFields,
    clause: basisFields.clause
      .unwrap()
      .extend({ stamp_certificate: shown(80).optional() })
      .optional(),
    /** The referral gates of §8.2: a referral that a gate blocks is never sent. */
    gate_result: z
      .object({ rule_version: shown(40), blocked: z.array(code).max(0, "a gate blocks it") })
      .loose(),
    claim: z.object({ as_of: date, total_paise: paisePositive }).loose(),
    parties: z
      .array(
        z
          .object({
            party_ref: ref,
            role: z.enum(["CLAIMANT", "RESPONDENT"]),
            /** Tokens that the institution redeems; never a number or an address. */
            contact_tokens: z.array(ref).max(10).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    referral_pack: z
      .array(z.object({ type: code, document_id: ref, sha256 }).strict())
      .min(1)
      .max(50),
    /** The sealed settlement limits, by reference only. */
    settlement_mandate_ref: ref.optional(),
    /** Whether the lender lets the borrower's product show the way to the institution. */
    udofin_presentation_permitted: z.boolean(),
    approval_ref: ref.optional(),
  })
  .loose()
  .superRefine((r, ctx) => {
    basisHolds(r, ctx);
    noPersonalData(r, ctx);
  });
export type ADRReferralCreatedData = z.infer<typeof ADRReferralCreatedData>;

/** The borrower's view of `ADRReferralCreated`. */
export const ADRReferralBorrowerView = z
  .object({
    referral_id: ref,
    loan_id: ref.optional(),
    grievance_id: ref.optional(),
    /** The institution's own reference for this borrower in this case. */
    party_ref: ref,
    ...basisFields,
    udofin_presentation_permitted: z.boolean(),
  })
  .strict()
  .superRefine((r, ctx) => {
    basisHolds(r, ctx);
    noPersonalData(r, ctx);
  });
export type ADRReferralBorrowerView = z.infer<typeof ADRReferralBorrowerView>;

/** The borrower's view of a referral, for one of its parties; refuses a party it does not name. */
export function adrReferralBorrowerView(
  data: ADRReferralCreatedData,
  partyRef: string,
): ADRReferralBorrowerView {
  if (!data.parties.some((p) => p.party_ref === partyRef))
    throw new RangeError("the referral does not name this party");
  const { clause } = data;
  return ADRReferralBorrowerView.parse({
    referral_id: data.referral_id,
    ...(data.loan_id ? { loan_id: data.loan_id } : {}),
    ...(data.grievance_id ? { grievance_id: data.grievance_id } : {}),
    party_ref: partyRef,
    process: data.process,
    provider: data.provider,
    basis: data.basis,
    ...(clause
      ? {
          clause: {
            names_institution: clause.names_institution,
            clause_ref: clause.clause_ref,
            ...(clause.agreement_version ? { agreement_version: clause.agreement_version } : {}),
          },
        }
      : {}),
    ...(data.consent ? { consent: data.consent } : {}),
    referred_at: data.referred_at,
    udofin_presentation_permitted: data.udofin_presentation_permitted,
  });
}

// ---- Consent, neutral, hearing -------------------------------------------------------------------

export const ADR_DECISIONS = ["CONSENTED", "DECLINED", "DEEMED_DECLINED"] as const;
/** Idempotency key (adr_case_id, party_id, consent_type). A regulated message. */
export const ADRConsentRecordedData = z
  .object({
    adr_case_id: ref,
    party_id: ref,
    /** What was asked, for example `CONCILIATION` or `EXTENSION_S29A`. */
    consent_type: code,
    /** Silence for 30 days after an invitation is `DEEMED_DECLINED` (s.62(4)), never a consent. */
    decision: z.enum(ADR_DECISIONS),
    method: code,
    evidence_sha256: sha256,
    recorded_at: at,
  })
  .loose()
  .superRefine(noPersonalData);
export type ADRConsentRecordedData = z.infer<typeof ADRConsentRecordedData>;

const appointed = {
  adr_case_id: ref,
  appointment_seq: seq,
  appointed_at: at,
  /** The last day to challenge the appointment (s.13(2)). */
  challenge_end: date,
};
/** Idempotency key (adr_case_id, appointment_seq); sent after the neutral's disclosure. */
export const ADRNeutralAppointedData = z
  .object({
    ...appointed,
    neutral: z.object({ neutral_ref: ref, name: shown(160) }).strict(),
    selection_log_ref: ref,
    /** The Sixth Schedule disclosure, by reference. */
    disclosure: documentRef,
  })
  .loose()
  .superRefine(noPersonalData);
export type ADRNeutralAppointedData = z.infer<typeof ADRNeutralAppointedData>;
/** The borrower's view: the neutral's name only (§6.9). */
export const ADRNeutralBorrowerView = z
  .object({ ...appointed, neutral: z.object({ name: shown(160) }).strict() })
  .strict()
  .superRefine(noPersonalData);
export type ADRNeutralBorrowerView = z.infer<typeof ADRNeutralBorrowerView>;

/**
 * Idempotency key (adr_case_id, hearing_id). It carries no link: a party joins through the launch
 * flow (§4.4), so an event with an address in it is refused.
 */
export const ADRHearingScheduledData = z
  .object({
    adr_case_id: ref,
    hearing_id: ref,
    scheduled_at: at,
    /** For example `VIDEO`, `IN_PERSON` or `DOCUMENTS_ONLY`. */
    mode: code,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (/[a-z][a-z0-9+.-]*:\/\//i.test(JSON.stringify(d)))
      ctx.addIssue({ code: "custom", message: "a link: parties join through the launch flow" });
    noPersonalData(d, ctx);
  });
export type ADRHearingScheduledData = z.infer<typeof ADRHearingScheduledData>;

// ---- Status --------------------------------------------------------------------------------------

/** The states of §8.3, in its order. `from` and `to` stay open codes, so a new state breaks nobody. */
export const ADR_CASE_STATES = [
  "REFERRED",
  "SCREENING",
  "RETURNED_FOR_INFO",
  "SCREEN_REJECTED",
  "ACCEPTED",
  "NOTICE_ISSUED",
  "SERVED",
  "SERVICE_FAILED",
  "RE_SERVICE",
  "COURT_SUBSTITUTED_SERVICE",
  "INVITED",
  "CONSENTED",
  "DECLINED",
  "DEEMED_DECLINED",
  "NEUTRAL_APPOINTED",
  "SESSIONS",
  "SETTLEMENT_PROPOSED",
  "SETTLED",
  "NON_SETTLEMENT",
  "APPOINTMENT_PENDING",
  "DISCLOSURE_FILED",
  "CHALLENGE_WINDOW",
  "CONSTITUTED",
  "PLEADINGS",
  "HEARING",
  "DOCS_ONLY",
  "AWARD_SIGNED",
  "AWARD_STAMPED",
  "AWARD_SERVED",
  "CORRECTION",
  "FINAL",
  "CHALLENGED",
  "COMPLIANCE",
  "PAID",
  "BREACH",
  "ENFORCEMENT_REFERRED",
  "CLOSED",
  "WITHDRAWN",
  "TERMINATED",
  "STAYED",
  "MANDATE_EXPIRED",
  "MANDATE_EXTENDED",
] as const;
export type AdrCaseState = (typeof ADR_CASE_STATES)[number];

const status = {
  adr_case_id: ref,
  referral_id: ref,
  seq,
  to: code,
  changed_at: at,
  /** The borrower has something to do; the product shows the next step (§4.4). */
  borrower_action_required: z.boolean(),
  clocks: clocks.optional(),
};
/** Idempotency key (adr_case_id, seq). */
export const ADRCaseStatusChangedData = z
  .object({ ...status, from: code.nullable(), reason: code.optional() })
  .loose()
  .superRefine(noPersonalData);
export type ADRCaseStatusChangedData = z.infer<typeof ADRCaseStatusChangedData>;
/** The borrower's view: where the case stands and whether they must act. */
export const ADRCaseStatusBorrowerView = z.object(status).strict().superRefine(noPersonalData);
export type ADRCaseStatusBorrowerView = z.infer<typeof ADRCaseStatusBorrowerView>;

// ---- Outcome -------------------------------------------------------------------------------------

/** What an instrument records, then the two ends without one. A Lok Adalat award is `OrderRecorded`. */
export const ADR_OUTCOME_TYPES = [
  "CONCILIATION_SETTLEMENT_S73",
  "MEDIATED_SETTLEMENT",
  "NEGOTIATED_SETTLEMENT",
  "ARBITRAL_AWARD",
  "NON_SETTLEMENT",
  "WITHDRAWN",
] as const;
export type AdrOutcomeType = (typeof ADR_OUTCOME_TYPES)[number];
const WITHOUT_INSTRUMENT: readonly AdrOutcomeType[] = ["NON_SETTLEMENT", "WITHDRAWN"];

const terms = z
  .object({
    amount_paise: paise,
    /** What is paid when; together the amount. */
    instalments: z
      .array(z.object({ due_date: date, amount_paise: paisePositive }).strict())
      .max(120)
      .optional(),
    /** The lender, by reference: money goes to the lender only (§8.5). */
    payee: ref,
  })
  .strict();
const outcome = {
  adr_case_id: ref,
  outcome_seq: seq,
  outcome_type: z.enum(ADR_OUTCOME_TYPES),
  terms: terms.optional(),
  served_at: at.optional(),
  clocks: clocks.optional(),
};
interface OutcomeView {
  outcome_type: AdrOutcomeType;
  terms?: z.infer<typeof terms> | undefined;
  instrument?: unknown;
}
const outcomeHolds = (o: OutcomeView, ctx: z.RefinementCtx) => {
  const none = WITHOUT_INSTRUMENT.includes(o.outcome_type);
  if (none === (o.instrument !== undefined))
    ctx.addIssue({
      code: "custom",
      path: ["instrument"],
      message: none ? "this outcome has no instrument" : "a settlement or award has its document",
    });
  if (none && o.terms)
    ctx.addIssue({ code: "custom", path: ["terms"], message: "this outcome has no terms" });
  const parts = o.terms?.instalments;
  if (parts?.length && parts.reduce((a, p) => a + p.amount_paise, 0) !== o.terms!.amount_paise)
    ctx.addIssue({
      code: "custom",
      path: ["terms", "instalments"],
      message: "the instalments do not add up to the amount",
    });
};
/** Idempotency key (adr_case_id, outcome_seq). A regulated message; a settlement or award is signed
 * and stamped before it is sent (§8.5). */
export const ADROutcomeRecordedData = z
  .object({
    ...outcome,
    legal_effect: z.string().trim().min(1).max(500).optional(),
    /** False only with the lender's own approval of the settlement (§8.3). */
    within_re_mandate: z.boolean().optional(),
    settlement_approval_ref: ref.optional(),
    instrument: documentRef.optional(),
    e_stamp: z
      .object({ certificate_no: shown(80), state: z.string().regex(/^[A-Z]{2}$/), stamped_at: at })
      .strict()
      .optional(),
  })
  .loose()
  .superRefine((o, ctx) => {
    outcomeHolds(o, ctx);
    if (o.instrument && !o.e_stamp)
      ctx.addIssue({ code: "custom", path: ["e_stamp"], message: "the instrument is not stamped" });
    if (o.within_re_mandate === false && !o.settlement_approval_ref)
      ctx.addIssue({
        code: "custom",
        path: ["settlement_approval_ref"],
        message: "a settlement outside the lender's limits needs its approval",
      });
    noPersonalData(o, ctx);
  });
export type ADROutcomeRecordedData = z.infer<typeof ADROutcomeRecordedData>;
/** The borrower's view: the result, its terms and its document; nothing about the lender's limits. */
export const ADROutcomeBorrowerView = z
  .object({ ...outcome, instrument: z.object({ document_id: ref, sha256 }).strict().optional() })
  .strict()
  .superRefine((o, ctx) => {
    outcomeHolds(o, ctx);
    noPersonalData(o, ctx);
  });
export type ADROutcomeBorrowerView = z.infer<typeof ADROutcomeBorrowerView>;

export const ADR_COMPLIANCE_STATUSES = ["ON_SCHEDULE", "PAID", "BREACH"] as const;
/** Idempotency key (adr_case_id, compliance_seq); from the lender's own ledger (§8.7). */
export const ADROutcomeComplianceUpdatedData = z
  .object({
    adr_case_id: ref,
    compliance_seq: seq,
    status: z.enum(ADR_COMPLIANCE_STATUSES),
    due_paise: paise,
    paid_paise: paise,
    as_of: at,
  })
  .loose()
  .superRefine((c, ctx) => {
    if (c.status === "PAID" && c.paid_paise < c.due_paise)
      ctx.addIssue({ code: "custom", path: ["status"], message: "less was paid than was due" });
    noPersonalData(c, ctx);
  });
export type ADROutcomeComplianceUpdatedData = z.infer<typeof ADROutcomeComplianceUpdatedData>;

/** The seven §6.9 events, by their Specification name, in its order. */
export const ADR_EVENTS = Object.freeze({
  ADRReferralCreated: domainEventSpec("adr", "ADRReferralCreated", ADRReferralCreatedData, [
    "referral_id",
  ]),
  ADRConsentRecorded: domainEventSpec("adr", "ADRConsentRecorded", ADRConsentRecordedData, [
    "adr_case_id",
    "party_id",
    "consent_type",
  ]),
  ADRNeutralAppointed: domainEventSpec("adr", "ADRNeutralAppointed", ADRNeutralAppointedData, [
    "adr_case_id",
    "appointment_seq",
  ]),
  ADRHearingScheduled: domainEventSpec("adr", "ADRHearingScheduled", ADRHearingScheduledData, [
    "adr_case_id",
    "hearing_id",
  ]),
  ADRCaseStatusChanged: domainEventSpec("adr", "ADRCaseStatusChanged", ADRCaseStatusChangedData, [
    "adr_case_id",
    "seq",
  ]),
  ADROutcomeRecorded: domainEventSpec("adr", "ADROutcomeRecorded", ADROutcomeRecordedData, [
    "adr_case_id",
    "outcome_seq",
  ]),
  ADROutcomeComplianceUpdated: domainEventSpec(
    "adr",
    "ADROutcomeComplianceUpdated",
    ADROutcomeComplianceUpdatedData,
    ["adr_case_id", "compliance_seq"],
  ),
} satisfies Record<string, DomainEventSpec>);
export type AdrEventName = keyof typeof ADR_EVENTS;

/**
 * What a borrower's product reads for each event: its own strict view where the lender's or the
 * institution's form says more, the event's schema otherwise.
 */
export const ADR_BORROWER_VIEWS: Readonly<Record<AdrEventName, z.ZodType>> = Object.freeze({
  ADRReferralCreated: ADRReferralBorrowerView,
  ADRConsentRecorded: ADRConsentRecordedData,
  ADRNeutralAppointed: ADRNeutralBorrowerView,
  ADRHearingScheduled: ADRHearingScheduledData,
  ADRCaseStatusChanged: ADRCaseStatusBorrowerView,
  ADROutcomeRecorded: ADROutcomeBorrowerView,
  ADROutcomeComplianceUpdated: ADROutcomeComplianceUpdatedData,
});

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function adrIdempotencyKey(name: AdrEventName, data: Record<string, unknown>): string {
  return domainIdempotencyKey(ADR_EVENTS[name], data);
}
/** The envelope's `subject`: the case, or the referral before there is one. */
export function adrSubject(data: Readonly<Record<string, unknown>>): string {
  const id = data.adr_case_id ?? data.referral_id;
  if (typeof id !== "string") throw new RangeError("a dispute event names its case or referral");
  return id;
}
