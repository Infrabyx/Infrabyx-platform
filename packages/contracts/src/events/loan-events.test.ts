// The lender's events on a booked loan (R1-D-558; Udofin PR-UDF-113, 118, 119, 122, 124 to 126, 135,
// 137, 138). The names, domains, keys and the signed flag are the Specification's (§3.6, §6).
import { describe, expect, it } from "vitest";
import {
  COLLECTION_CONTACT_PURPOSES,
  LOAN_EVENTS,
  LoanCharge,
  LoanPayable,
  RE_CUSTOMER_DOCUMENT_TYPES,
  RE_SERVICING_DOCUMENT_TYPES,
  loanEventIdempotencyKey,
  loanEventSubject,
  type LoanEventName,
} from "./index.js";

const at = "2026-12-23T10:00:00+05:30";
const day = "2026-12-23";
const loan = { loan_id: "ln_1" };
const allocation = { ...loan, allocation_id: "alc_1", agency_ref: "agy_1", agent_refs: ["agt_1"] };
const H = "a".repeat(64);
const lines = [
  { instalment_no: 1, due_date: "2027-01-05", amount_paise: 0 },
  { instalment_no: 2, due_date: "2027-02-05", amount_paise: 10_000, interest_from: "2027-01-05" },
];

/** Name → domain, key, a valid payload, and changes that must each be refused. */
const CASES: Record<
  LoanEventName,
  [string, string, Record<string, unknown>, Array<Record<string, unknown>>]
> = {
  ScheduleIssued: [
    "servicing",
    "loan_id=ln_1|schedule_version=1",
    { ...loan, schedule_version: 1, instalments: lines, issued_at: at },
    [
      { instalments: [] },
      { instalments: [lines[1], lines[0]] },
      { instalments: [lines[0], lines[0]] },
      { instalments: [{ ...lines[0], amount_paise: 10.5 }] },
      { schedule_version: 0 },
      { loan_id: undefined },
    ],
  ],
  ScheduleChanged: [
    "servicing",
    "loan_id=ln_1|schedule_version=2",
    {
      ...loan,
      schedule_version: 2,
      reason_code: "RATE_RESET",
      effective_date: day,
      changed_at: at,
    },
    [
      { reason_code: "rate reset" },
      { effective_date: "23/12/2026" },
      {
        borrower_wording: { wording_ref: "w_1", texts: [{ language: "en", text: "See www.x.in" }] },
      },
    ],
  ],
  DueReminderTrigger: [
    "servicing",
    "loan_id=ln_1|due_date=2026-12-23|seq=1",
    { ...loan, due_date: day, seq: 1, amount_paise: 100, template_id: "tpl", triggered_at: at },
    [{ amount_paise: 0 }, { seq: undefined }],
  ],
  DPDChanged: [
    "servicing",
    "loan_id=ln_1|as_of=2026-12-23",
    { ...loan, dpd: 0, as_of: day, position: { as_of: at, outstanding_paise: 5 } },
    [{ dpd: -1 }, { as_of: at }, { position: { outstanding_paise: 5 } }],
  ],
  AssetClassificationChanged: [
    "servicing",
    "loan_id=ln_1|as_of=2026-12-23",
    {
      ...loan,
      from: "STANDARD",
      to: "SMA_0",
      as_of: day,
      borrower_wording: { wording_ref: "w_1" },
    },
    [{ to: "STANDARD" }, { to: undefined }],
  ],
  LoanClosed: [
    "servicing",
    "loan_id=ln_1",
    { ...loan, closed_on: day, closure_type: "FORECLOSURE" },
    [{ closure_type: undefined }],
  ],
  PaymentReceived: [
    "payments",
    "loan_id=ln_1|utr=234123412346",
    {
      ...loan,
      // Twelve digits with a valid Aadhaar checksum: a bank reference all the same.
      utr: "234123412346",
      rail: "UPI",
      amount_paise: 100,
      collected_by: "RE",
      received_at: at,
      // The lender's figures are taken as stated, even where they do not add up.
      allocation: [{ component: "INTEREST", amount_paise: 7, share_of: "re_2" }],
      settles: [{ schedule_version: 1, instalment_no: 1, settled: true }],
    },
    [
      { amount_paise: 0 },
      { utr: "12" },
      {
        settles: [
          { schedule_version: 1, instalment_no: 1, settled: true },
          { schedule_version: 1, instalment_no: 1, settled: false },
        ],
      },
      { payable: { schedule_version: 1 } },
      { payer_note: "call 9876543210" },
    ],
  ],
  PaymentBounced: [
    "payments",
    "loan_id=ln_1|instrument_ref=UMRN000001|presentation_no=1",
    {
      ...loan,
      instrument: "NACH",
      instrument_ref: "UMRN000001",
      presentation_no: 1,
      return_reason_code: "INSUFFICIENT_FUNDS",
      returned_at: at,
      charges: [{ code: "BOUNCE", amount_paise: 100, in_kfs: true, kfs_charge_ref: "chg_1" }],
    },
    [
      { charges: [{ code: "BOUNCE", amount_paise: 100, in_kfs: false, kfs_charge_ref: "chg_1" }] },
      { return_reason_text: "Pay at https://x.in" },
    ],
  ],
  MandateRegistered: [
    "payments",
    "umrn=UMRN000001",
    {
      lsp_application_ref: "APP-1",
      lsp_mandate_ref: "mnd_1",
      umrn: "UMRN000001",
      type: "ENACH",
      sponsor_bank: "bank_1",
      limits: { max_amount_paise: 100, frequency: "MONTHLY", currency: "INR" },
      validity: { from: day, to: "2027-12-23" },
      beneficiary: { kind: "CO_LENDER_ESCROW", ref: "esc_1" },
      registered_at: at,
    },
    [
      { beneficiary: { kind: "LSP", ref: "lsp_1" } },
      { validity: { from: day, to: "2025-01-01" } },
      { lsp_application_ref: undefined },
    ],
  ],
  LoanTransferred: [
    "colending",
    "loan_id=ln_1|transfer_id=trf_1",
    {
      ...loan,
      transfer_id: "trf_1",
      transferee: "re_2",
      effective_date: day,
      payment_instruction: "Pay to account 9123456780 of the new lender.",
    },
    [
      { share_bp: 10_001 },
      { payment_instruction: "Pay at upi://pay?pa=x" },
      { contact: "a.person@example.in" },
    ],
  ],
  ServicerChanged: [
    "colending",
    "loan_id=ln_1|change_id=chg_1",
    { ...loan, change_id: "chg_1", servicer: "re_3", effective_date: day },
    [{ servicer: "New Servicer Ltd" }],
  ],
  ChargePosted: [
    "servicing",
    "charge_id=chr_1|version=1",
    {
      ...loan,
      charge_id: "chr_1",
      version: 1,
      status: "POSTED",
      code: "LEGAL_CHARGE",
      amount_paise: 50_000,
      tax_paise: 9_000,
      charged_on: day,
      clause_ref: "Clause 9.4 (b)",
      notice_ref: "ntc_1",
      text: "Fee of the notice of 1 December.",
      in_kfs: true,
      kfs_charge_ref: "kfc_4",
      posted_at: at,
    },
    [
      { status: "REVERSED" },
      { status: "WAIVED" },
      { version: 0 },
      { amount_paise: 0 },
      { amount_paise: 500.5 },
      { tax_paise: undefined },
      { clause_ref: undefined },
      { clause_ref: "https://pay.example.in/now" },
      { notice_ref: undefined },
      { in_kfs: false },
      { text: "Call 9876543210 to pay" },
      { text: "Pay at upi://pay?pa=x" },
    ],
  ],
  RiskSignalRaised: [
    "origination",
    "signal_id=sig_1",
    {
      ...loan,
      signal_id: "sig_1",
      type: "DIGITAL_PAYMENT_FRAUD_REPORTED",
      category: "FAKE_PAYMENT_LINK",
      evidence: "A payment link that did not come from the lender.",
      reported_at: at,
      payable: { exit_ref: "ext_1" },
    },
    [
      { category: undefined },
      { evidence: "Caller was 9876543210" },
      { evidence: "PAN ABCDE1234F was asked for" },
      { score: 2 },
      { loan_id: undefined },
    ],
  ],
  CollectionAllocated: [
    "collections",
    "allocation_id=alc_1",
    {
      ...allocation,
      appointment_ref: "apt_1",
      bucket: "SMA_1",
      contact_rules: { from: "08:00", to: "19:00" },
      allocated_at: at,
    },
    [
      { contact_rules: { from: "19:00", to: "08:00" } },
      { contact_rules: { from: "8am", to: "19:00" } },
      { agent_refs: ["agt_1", "agt_1"] },
      { agent_refs: ["9876543210"] },
      { appointment_ref: undefined },
    ],
  ],
  CollectionDeallocated: [
    "collections",
    "allocation_id=alc_1",
    { ...loan, allocation_id: "alc_1", reason_code: "CURE", effective_at: at },
    [{ effective_at: day }],
  ],
  RecoveryAgentNoticeSent: [
    "collections",
    "allocation_id=alc_1|borrower_ref=cus_1",
    {
      ...allocation,
      borrower_ref: "cus_1",
      channel: "EMAIL",
      notice_ref: "ntc_1",
      sent_at: at,
      delivery: { status: "DELIVERED", evidence_sha256: H },
    },
    [{ borrower_ref: "9876543210" }, { delivery: undefined }],
  ],
  CollectionActivityLogged: [
    "collections",
    "attempt_id=att_1",
    {
      ...loan,
      attempt_id: "att_1",
      allocation_id: "alc_1",
      channel: "CALL",
      outcome: "NO_ANSWER",
      attempted_at: at,
      policy_check_id: "pol_1",
    },
    [
      { policy_check_id: undefined },
      { allocation_id: undefined },
      { allocation_id: undefined, contact_purpose: "ALLOCATED_CASE" },
      { contact_purpose: "a reminder" },
    ],
  ],
  InterestCertificateIssued: [
    "finance",
    "loan_id=ln_1|tax_year=2026-27|version=1",
    {
      ...loan,
      tax_year: "2026-27",
      version: 1,
      certificate_type: "HOME_LOAN_INTEREST",
      document_id: "doc_1",
      document_sha256: H,
      issued_at: at,
      income_tax_act: "ITA_2025",
      contains: ["INTEREST_PAID", "LENDER_PAN"],
      sections: ["22(1)(b)", "123"],
      period: { from: "2026-04-01", to: "2027-03-31" },
      sanction_date: "2024-06-10",
    },
    [
      { tax_year: "2026-28" },
      { interest_paise: 100 },
      { totals: [{ amount: "1" }] },
      { lender_pan: "x" },
      { income_tax_act: "ITA_1922" },
      { income_tax_act: undefined },
      { sections: [] },
      { sections: ["123", "123"] },
      { sections: ["interest up to 200000"] },
      { period: { from: "2027-04-01", to: "2026-03-31" } },
      { period: { from: "2026-04-01" } },
      { sanction_date: "10-06-2024" },
      { contains: ["INTEREST_PAID", "INTEREST_PAID"] },
    ],
  ],
};

describe("the lender's events on a booked loan (R1-D-558)", () => {
  for (const [name, [domain, key, data, refused]] of Object.entries(CASES) as Array<
    [LoanEventName, (typeof CASES)[LoanEventName]]
  >)
    it(`${name}: type, key, subject, and what is refused`, () => {
      const spec = LOAN_EVENTS[name];
      expect(spec.type).toBe(`in.infrabyx.${domain}.${name}.v1`);
      expect(spec.schema.safeParse(data).error?.issues).toBeUndefined();
      expect(spec.schema.safeParse({ ...data, future_field: 1 }).success).toBe(true);
      expect(loanEventIdempotencyKey(name, data)).toBe(key);
      expect(loanEventSubject(data)).toBe(data.loan_id ?? data.lsp_application_ref);
      for (const change of refused)
        expect(
          spec.schema.safeParse({ ...data, ...change }).success,
          `${name} ${JSON.stringify(change)}`,
        ).toBe(false);
    });

  it("a reminder belongs to no recovery case (PR-UDF-151); the certificate's facts are optional", () => {
    const [, , activity] = CASES.CollectionActivityLogged;
    const { allocation_id: _a, ...none } = activity as Record<string, unknown>;
    const { schema } = LOAN_EVENTS.CollectionActivityLogged;
    for (const contact_purpose of [...COLLECTION_CONTACT_PURPOSES.slice(0, 1), "WELCOME_CALL"])
      expect(schema.safeParse({ ...none, contact_purpose }).success, contact_purpose).toBe(true);
    expect(schema.safeParse({ ...activity, contact_purpose: "ALLOCATED_CASE" }).success).toBe(true);
    const [, , cert] = CASES.InterestCertificateIssued;
    const {
      sections: _s,
      period: _p,
      sanction_date: _d,
      ...bare
    } = cert as Record<string, unknown>;
    expect(LOAN_EVENTS.InterestCertificateIssued.schema.safeParse(bare).success).toBe(true);
    for (const s of ["24(b)", "80C", "80EEA"])
      expect(
        LOAN_EVENTS.InterestCertificateIssued.schema.safeParse({
          ...cert,
          income_tax_act: "ITA_1961",
          sections: [s],
        }).success,
        s,
      ).toBe(true);
  });

  it("a reversal is a higher version of the same charge, with a key of its own (PR-073)", () => {
    const [, first, posted] = CASES.ChargePosted;
    const back = { ...posted, version: 2, status: "REVERSED", reason_code: "WAIVER" };
    expect(LOAN_EVENTS.ChargePosted.schema.safeParse(back).success).toBe(true);
    expect(loanEventIdempotencyKey("ChargePosted", back)).toBe("charge_id=chr_1|version=2");
    expect(loanEventIdempotencyKey("ChargePosted", posted)).toBe(first);
    expect(
      LoanCharge.safeParse({ code: "BOUNCE_CHARGE", amount_paise: 1, charge_id: "chr_1" }).success,
    ).toBe(true);
  });

  it("the certificate, the two transfers and a charge are regulated messages (§3.6, PR-073)", () => {
    const signed = Object.entries(LOAN_EVENTS).filter(([, s]) => s.regulated);
    expect(signed.map(([n]) => n).sort()).toEqual([
      "ChargePosted",
      "InterestCertificateIssued",
      "LoanTransferred",
      "ServicerChanged",
    ]);
  });

  it("an LSP sends three of them, the lender the rest", () => {
    const out = Object.entries(LOAN_EVENTS).filter(([, s]) => s.direction === "LSP_TO_LENDER");
    expect(out.map(([n]) => n).sort()).toEqual([
      "CollectionActivityLogged",
      "MandateRegistered",
      "RiskSignalRaised",
    ]);
  });

  it("a payable has exactly one key", () => {
    const ok = (v: unknown) => LoanPayable.safeParse(v).success;
    const inst = { schedule_version: 1, instalment_no: 2 };
    const due = { due_date: day, due_seq: 1 };
    for (const v of [inst, due, { exit_ref: "ext_1" }, { ...inst, later: 1 }])
      expect(ok(v)).toBe(true);
    for (const v of [
      {},
      { schedule_version: 1, due_seq: 1 },
      { ...inst, ...due },
      { ...inst, exit_ref: "ext_1" },
      { due_date: day },
    ])
      expect(ok(v), JSON.stringify(v)).toBe(false);
  });

  it("an event without a loan or an application has no subject", () => {
    expect(() => loanEventSubject({ signal_id: "sig_1" })).toThrow(RangeError);
  });

  it("the servicing documents are a list of their own (PR-UDF-138)", () => {
    expect(RE_SERVICING_DOCUMENT_TYPES).toHaveLength(7);
    for (const t of RE_SERVICING_DOCUMENT_TYPES) {
      expect(t).toMatch(/^[A-Z][A-Z0-9_]+$/);
      expect(RE_CUSTOMER_DOCUMENT_TYPES as readonly string[]).not.toContain(t);
    }
  });
});
