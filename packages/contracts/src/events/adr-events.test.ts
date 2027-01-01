// PR-UDF-144 (R1-D-602): the §6.9 dispute events and the borrower's views. Every value is synthetic.
import { describe, expect, it } from "vitest";
import {
  ADR_ANSWER_EVENTS,
  ADR_BORROWER_VIEWS,
  ADR_CASE_STATES,
  ADR_EVENTS,
  ADRReferralBorrowerView,
  ADRReferralCreatedData,
  adrBasisProblem,
  adrIdempotencyKey,
  adrInvitationAnswerAgain,
  adrReferralBorrowerView,
  adrSubject,
  type AdrEventName,
} from "./adr-events.js";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";

const T = "2026-12-12T09:30:00+05:30";
const H = "a1".repeat(32);
const referral = {
  referral_id: "adrref_01JATEST",
  recovery_case_id: "rc_01JATEST",
  loan_id: "ln_01JATEST",
  grievance_id: "grv_01JATEST",
  process: "ARBITRATION",
  provider: "Sample Institution",
  basis: "INSTITUTION_CLAUSE",
  clause: {
    names_institution: "SAMPLE INSTITUTION",
    clause_ref: "LA-PL-2025-v4 cl.21",
    agreement_version: "v4",
    stamp_certificate: "IN-DL-2025-0091812",
  },
  gate_result: { rule_version: "ADR-GATES-2026.10", blocked: [] },
  claim: { as_of: "2026-12-11", total_paise: 15_871_155 },
  parties: [{ party_ref: "pty_01JATEST", role: "RESPONDENT", contact_tokens: ["tok_mob_19ab"] }],
  referral_pack: [{ type: "LOAN_AGREEMENT", document_id: "doc_01JATEST", sha256: H }],
  settlement_mandate_ref: "mdt_01JATEST",
  udofin_presentation_permitted: true,
  approval_ref: "apr_01JATEST",
  referred_at: T,
};
const consent = {
  dispute_arose_at: "2026-12-01T10:00:00+05:30",
  consented_at: "2026-12-10T10:00:00+05:30",
  evidence_sha256: H,
};
const id = "adr_01JATEST";
const outcome = {
  adr_case_id: id,
  outcome_seq: 1,
  outcome_type: "CONCILIATION_SETTLEMENT_S73",
  terms: {
    amount_paise: 13_200_000,
    instalments: [
      { due_date: "2027-01-05", amount_paise: 6_600_000 },
      { due_date: "2027-02-05", amount_paise: 6_600_000 },
    ],
    payee: "re_01JATEST",
  },
  served_at: T,
  clocks: { s34_challenge_end: "2027-03-12" },
};
const instrument = { document_id: "doc_01JASET", sha256: H };
const examples: Record<AdrEventName, Record<string, unknown>> = {
  ADRReferralCreated: referral,
  ADRConsentRecorded: {
    adr_case_id: id,
    party_id: "pty_01JATEST",
    consent_type: "CONCILIATION",
    decision: "CONSENTED",
    method: "ESIGN",
    evidence_sha256: H,
    recorded_at: T,
  },
  ADRNeutralAppointed: {
    adr_case_id: id,
    appointment_seq: 1,
    appointed_at: T,
    challenge_end: "2026-12-27",
    neutral: { neutral_ref: "ntl_01JATEST", name: "A. Sample" },
    selection_log_ref: "sel_01JATEST",
    disclosure: { document_id: "doc_01JADIS", sha256: H },
  },
  ADRHearingScheduled: { adr_case_id: id, hearing_id: "hrg_01JA", scheduled_at: T, mode: "VIDEO" },
  ADRCaseStatusChanged: {
    adr_case_id: id,
    referral_id: referral.referral_id,
    seq: 3,
    from: "SCREENING",
    to: "ACCEPTED",
    reason: "COMPLETE",
    changed_at: T,
    borrower_action_required: false,
  },
  ADROutcomeRecorded: {
    ...outcome,
    legal_effect: "Arbitral award on agreed terms",
    within_re_mandate: true,
    instrument: { ...instrument, pdfa: "PDF/A-2b", signatures: ["ESIGN_PARTY", "DSC_RE"] },
    e_stamp: { certificate_no: "IN-DL-2026-11-0041771", state: "DL", stamped_at: T },
  },
  ADROutcomeComplianceUpdated: {
    adr_case_id: id,
    compliance_seq: 1,
    status: "PAID",
    due_paise: 6_600_000,
    paid_paise: 6_600_000,
    as_of: T,
  },
};
const ok = (name: AdrEventName, over: Record<string, unknown> = {}) =>
  ADR_EVENTS[name].schema.safeParse({ ...examples[name], ...over }).success;

describe("@IPB-01 §6.9 dispute events (PR-UDF-144)", () => {
  it("lists the seven in the Specification's order, three of them signed, with its keys", () => {
    expect(Object.keys(ADR_EVENTS)).toEqual(Object.keys(examples));
    for (const [name, s] of Object.entries(ADR_EVENTS)) {
      expect(s.type).toBe(`in.infrabyx.adr.${name}.v1`);
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(ok(name as AdrEventName), name).toBe(true);
    }
    expect(
      Object.entries(ADR_EVENTS)
        .filter(([, s]) => s.regulated)
        .map(([n]) => n),
    ).toEqual(["ADRReferralCreated", "ADRConsentRecorded", "ADROutcomeRecorded"]);
    expect(adrIdempotencyKey("ADRConsentRecorded", examples.ADRConsentRecorded)).toBe(
      "adr_case_id=adr_01JATEST|party_id=pty_01JATEST|consent_type=CONCILIATION",
    );
    expect(adrIdempotencyKey("ADRReferralCreated", referral)).toBe("referral_id=adrref_01JATEST");
    expect(adrSubject(referral)).toBe(referral.referral_id);
    expect(adrSubject(examples.ADRCaseStatusChanged)).toBe(id);
    expect(() => adrSubject({})).toThrow(RangeError);
    expect(new Set(ADR_CASE_STATES).size).toBe(ADR_CASE_STATES.length);
  });

  it("a referral needs a basis that holds up", () => {
    const { clause: _clause, ...bare } = referral;
    const read = (over: Record<string, unknown>) =>
      ADRReferralCreatedData.safeParse({ ...bare, ...over }).success;
    // No basis, or a basis without what it rests on.
    expect(read({ basis: undefined })).toBe(false);
    expect(read({})).toBe(false);
    expect(read({ basis: "BORROWER_CONSENT" })).toBe(false);
    // A clause that names somebody else.
    expect(
      read({ clause: { names_institution: "Another Institution", clause_ref: "cl.21" } }),
    ).toBe(false);
    // Consent: after the dispute began, not after the referral.
    expect(read({ basis: "BORROWER_CONSENT", consent })).toBe(true);
    expect(
      read({
        basis: "BORROWER_CONSENT",
        consent: { ...consent, consented_at: "2026-11-30T10:00:00+05:30" },
      }),
    ).toBe(false);
    expect(
      read({
        basis: "BORROWER_CONSENT",
        consent: { ...consent, consented_at: "2026-12-13T10:00:00+05:30" },
      }),
    ).toBe(false);
    // An invitation is for conciliation only (s.62).
    expect(read({ basis: "CONCILIATION_INVITATION", process: "CONCILIATION" })).toBe(true);
    for (const process of ["ARBITRATION", "MEDIATION", "NEGOTIATION", "LOK_ADALAT"])
      expect(read({ basis: "CONCILIATION_INVITATION", process }), process).toBe(false);
    expect(adrBasisProblem(ADRReferralCreatedData.parse(referral))).toBeNull();
  });

  it("an invitation may name its last day to answer; nothing else has one (PR-086)", () => {
    const { clause: _clause, ...bare } = referral;
    const invitation = {
      ...bare,
      basis: "CONCILIATION_INVITATION",
      process: "CONCILIATION",
      // Half past midnight on the 13th in India, still the 12th in UTC.
      referred_at: "2026-12-12T19:00:00Z",
      answer_by: "2026-12-13",
    };
    const full = ADRReferralCreatedData.parse(invitation);
    expect(adrReferralBorrowerView(full, "pty_01JATEST").answer_by).toBe("2026-12-13");
    const without = ADRReferralCreatedData.parse({ ...invitation, answer_by: undefined });
    expect(adrReferralBorrowerView(without, "pty_01JATEST")).not.toHaveProperty("answer_by");
    for (const [over, words] of [
      [{ answer_by: "2026-12-12" }, "before the invitation"],
      [{ answer_by: "13/12/2026" }, "ISO date"],
    ] as const) {
      const r = ADRReferralCreatedData.safeParse({ ...invitation, ...over });
      expect(JSON.stringify(r.error?.issues)).toContain(words);
    }
    const clause = ADRReferralCreatedData.safeParse({ ...referral, answer_by: "2027-01-10" });
    expect(clause.error?.issues.map((i) => i.path)).toEqual([["answer_by"]]);
  });

  it("an invitation says who pays the conciliator and the borrower's share (PR-100)", () => {
    const { clause: _clause, ...bare } = referral;
    const invitation = {
      ...bare,
      basis: "CONCILIATION_INVITATION",
      process: "CONCILIATION",
      answer_by: "2099-12-31",
    };
    const half = { cost_borne_by: "HALF_EACH", borrower_share_paise: 250_000 };
    for (const cost of [{}, { cost_borne_by: "LENDER" }, half]) {
      const view = adrReferralBorrowerView(
        ADRReferralCreatedData.parse({ ...invitation, ...cost }),
        "pty_01JATEST",
      );
      expect(view).toMatchObject(cost);
      expect(Object.keys(view).filter((k) => k in half)).toEqual(Object.keys(cost));
    }
    for (const bad of [
      { cost_borne_by: "HALF_EACH" },
      { ...half, borrower_share_paise: 0 },
      { ...half, borrower_share_paise: 10.5 },
      { ...half, cost_borne_by: "LENDER" },
      { borrower_share_paise: 1 },
      { cost_borne_by: "BORROWER" },
    ])
      expect(
        ADRReferralCreatedData.safeParse({ ...invitation, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    for (const cost of [half, { cost_borne_by: "LENDER" }])
      expect(ADRReferralCreatedData.safeParse({ ...referral, ...cost }).success).toBe(false);
  });

  it("the borrower's answer: signed, YES or NO, once per person (PR-086)", () => {
    const spec = ADR_ANSWER_EVENTS.ADRInvitationAnswered;
    expect(spec).toMatchObject({
      type: "in.infrabyx.adr.ADRInvitationAnswered.v1",
      regulated: true,
    });
    const answer = {
      referral_id: referral.referral_id,
      party_ref: "pty_01JATEST",
      answer: "YES" as const,
      answered_at: T,
      words_version: "conciliation-invite v3",
      language: "hi",
    };
    expect(spec.schema.safeParse(answer).success).toBe(true);
    expect(adrSubject(answer)).toBe(referral.referral_id);
    expect(adrIdempotencyKey("ADRInvitationAnswered", answer)).toBe(
      "referral_id=adrref_01JATEST|party_ref=pty_01JATEST",
    );
    for (const over of [
      { answer: "SILENT" },
      { answered_at: undefined },
      { words_version: "" },
      { words_version: "https://example.org" },
      { language: "Hindi" },
      { note: "call 9876543210" },
    ])
      expect(spec.schema.safeParse({ ...answer, ...over }).success, JSON.stringify(over)).toBe(
        false,
      );
    // The same moment written in another offset is the same answer.
    const again = { ...answer, answered_at: "2026-12-12T04:00:00Z" };
    expect(adrInvitationAnswerAgain(answer, again)).toBe("same");
    for (const over of [
      { answer: "NO" as const },
      { answered_at: "2026-12-12T09:31:00+05:30" },
      { words_version: "conciliation-invite v4" },
      { language: "en" },
    ])
      expect(adrInvitationAnswerAgain(answer, { ...answer, ...over })).toBe("different");
  });

  it("a blocked referral, personal data and a link in shown text are refused", () => {
    expect(
      ok("ADRReferralCreated", { gate_result: { rule_version: "1", blocked: ["IBC_MORATORIUM"] } }),
    ).toBe(false);
    expect(ok("ADRReferralCreated", { note: "call 9876543210" })).toBe(false);
    expect(ok("ADRReferralCreated", { provider: "https://example.org" })).toBe(false);
    expect(ok("ADRReferralCreated", { provider: "<b>x</b>" })).toBe(false);
    expect(ok("ADRHearingScheduled", { join: "https://example.org/room" })).toBe(false);
  });

  it("the borrower's view of a referral says its basis and nothing of the claim or the limits", () => {
    const full = ADRReferralCreatedData.parse(referral);
    const view = adrReferralBorrowerView(full, "pty_01JATEST");
    expect(view).toEqual({
      referral_id: referral.referral_id,
      loan_id: referral.loan_id,
      grievance_id: referral.grievance_id,
      party_ref: "pty_01JATEST",
      process: "ARBITRATION",
      provider: "Sample Institution",
      basis: "INSTITUTION_CLAUSE",
      clause: {
        names_institution: "SAMPLE INSTITUTION",
        clause_ref: "LA-PL-2025-v4 cl.21",
        agreement_version: "v4",
      },
      referred_at: T,
      udofin_presentation_permitted: true,
    });
    expect(() => adrReferralBorrowerView(full, "pty_other")).toThrow(RangeError);
    for (const extra of ["claim", "parties", "referral_pack", "settlement_mandate_ref"] as const) {
      const r = ADRReferralBorrowerView.safeParse({ ...view, [extra]: referral[extra] });
      expect(r.success, extra).toBe(false);
      expect(JSON.stringify(r.error?.issues)).toContain(extra);
    }
    expect(ADRReferralBorrowerView.safeParse({ ...view, clause: undefined }).success).toBe(false);
  });

  it("the other views leave out the disclosures, the reason and the lender's limits", () => {
    const strict: Array<[AdrEventName, Record<string, unknown>]> = [
      [
        "ADRNeutralAppointed",
        {
          adr_case_id: id,
          appointment_seq: 1,
          appointed_at: T,
          challenge_end: "2026-12-27",
          neutral: { name: "A. Sample" },
        },
      ],
      [
        "ADRCaseStatusChanged",
        {
          adr_case_id: id,
          referral_id: referral.referral_id,
          seq: 3,
          to: "ACCEPTED",
          changed_at: T,
          borrower_action_required: true,
        },
      ],
      ["ADROutcomeRecorded", { ...outcome, instrument }],
    ];
    for (const [name, view] of strict) {
      expect(ADR_BORROWER_VIEWS[name].safeParse(view).success, name).toBe(true);
      expect(ADR_BORROWER_VIEWS[name].safeParse(examples[name]).success, name).toBe(false);
    }
    expect(
      ADR_BORROWER_VIEWS.ADROutcomeRecorded.safeParse({
        ...outcome,
        instrument,
        within_re_mandate: true,
      }).success,
    ).toBe(false);
  });

  it("an outcome: signed, stamped, adding up, and within the lender's limits or approved", () => {
    const bad = (over: Record<string, unknown>) =>
      expect(ok("ADROutcomeRecorded", over)).toBe(false);
    bad({ instrument: undefined });
    bad({ e_stamp: undefined });
    bad({ within_re_mandate: false });
    expect(
      ok("ADROutcomeRecorded", { within_re_mandate: false, settlement_approval_ref: "stl_01JA" }),
    ).toBe(true);
    bad({ terms: { ...outcome.terms, amount_paise: 1 } });
    bad({ outcome_type: "NON_SETTLEMENT" });
    const none = { instrument: undefined, e_stamp: undefined, terms: undefined };
    expect(ok("ADROutcomeRecorded", { ...none, outcome_type: "NON_SETTLEMENT" })).toBe(true);
    expect(ok("ADROutcomeRecorded", { ...none, outcome_type: "WITHDRAWN" })).toBe(true);
    bad({ ...none, outcome_type: "LOK_ADALAT_AWARD" });
    expect(ok("ADROutcomeComplianceUpdated", { paid_paise: 1 })).toBe(false);
    expect(ok("ADROutcomeComplianceUpdated", { paid_paise: 1, status: "BREACH" })).toBe(true);
    expect(ok("ADRConsentRecorded", { decision: "SILENT" })).toBe(false);
  });
});
