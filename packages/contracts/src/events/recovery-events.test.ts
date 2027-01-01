// Promise, settlement, notice, sale and court messages, and a withdrawn consent (Ecosystem Spec
// §6.7, §6.8, §6.10, §6.14; PR-UDF-1001, PR-UDF-1002, PR-FBX-C03; R1-D-745).
import { describe, expect, it } from "vitest";
import {
  RECOVERY_EVENTS,
  SettlementRequestedData,
  recoveryIdempotencyKey,
  type RecoveryEventName,
} from "./recovery-events.js";

const at = "2026-12-29T10:00:00+05:30";
const day = "2026-12-29";
const hash = "a".repeat(64);
const doc = { document_id: "doc_1", sha256: hash };
const about = { recovery_case_id: "rc_1", loan_id: "ln_1" };

/** domain, idempotency key, a message as the Specification describes it, and changes it refuses. */
const CASES: Record<
  RecoveryEventName,
  [string, string, Record<string, unknown>, Record<string, unknown>[]]
> = {
  PTPCaptured: [
    "collections",
    "ptp_id=ptp_1",
    {
      ...about,
      ptp_id: "ptp_1",
      amount_paise: 50_000,
      promised_date: day,
      captured_at: at,
      evidence: { sha256: hash },
    },
    [{ amount_paise: 0 }, { promised_date: at }, { evidence: undefined }],
  ],
  SettlementApproved: [
    "recovery",
    "settlement_id=stl_1|approval_version=1",
    {
      ...about,
      settlement_id: "stl_1",
      approval_version: 1,
      terms: { sacrifice_paise: 100, agreed_between_us: "monthly" },
      approver_level: "BOARD_COMMITTEE",
      approved_at: at,
    },
    [{ approver_level: undefined }, { terms: { sacrifice_paise: -1 } }, { approval_version: 0 }],
  ],
  SettlementOfferIssued: [
    "recovery",
    "settlement_id=stl_1|offer_version=2",
    {
      ...about,
      settlement_id: "stl_1",
      offer_version: 2,
      document: doc,
      issued_at: at,
      valid_until: "2027-01-10T18:00:00+05:30",
      payment_instructions: "Pay into the loan account of the lender by NEFT.",
    },
    [
      { valid_until: at },
      { payment_instructions: "Pay at https://pay.example/1" },
      { document: { document_id: "doc_1" } },
    ],
  ],
  SettlementOfferAccepted: [
    "recovery",
    "settlement_id=stl_1|offer_version=2",
    {
      settlement_id: "stl_1",
      offer_version: 2,
      method: "OTP",
      evidence_sha256: hash,
      accepted_at: at,
    },
    [{ method: "CLICK" }, { evidence_sha256: undefined }],
  ],
  SettlementBreached: [
    "recovery",
    "settlement_id=stl_1|breach_seq=1",
    {
      settlement_id: "stl_1",
      breach_seq: 1,
      breach_details: { due: day },
      consequence: "The offer ends.",
      breached_at: at,
    },
    [{ consequence: "See www.example.in" }, { breach_details: undefined }],
  ],
  LegalNoticeIssued: [
    "recovery",
    "notice_id=ntc_1",
    // The Specification's sample A.3, its amount in paise as everywhere else.
    {
      notice_id: "ntc_1",
      instrument: "S13_2",
      statute_ref: "SARFAESI Act s.13(2); Security Interest (Enforcement) Rules r.3",
      eligibility_checks: { sarfaesi_notified: true, time_barred: false },
      template: { template_id: "tpl_s13_2", version: "3.1.0" },
      addressees: [{ party_ref: "pty_1", role: "BORROWER" }],
      dues_snapshot: { as_of: day, total_paise: 371_081_040 },
      cure_period_days: 60,
      document: { ...doc, pdfa: "PDF/A-2b" },
      signer: { role: "AUTHORISED_OFFICER", signature_type: "DSC" },
      dispatch_modes: ["SPEED_POST_POD", "COURIER", "EMAIL"],
    },
    [
      { addressees: [] },
      { addressees: [{ party_ref: "A Borrower", role: "BORROWER" }] },
      { signer: undefined },
    ],
  ],
  NoticeServiceUpdated: [
    "recovery",
    "notice_id=ntc_1|party_id=pty_1|mode=SPEED_POST_POD|provider_event_id=evt_1",
    {
      notice_id: "ntc_1",
      party_id: "pty_1",
      mode: "SPEED_POST_POD",
      provider_event_id: "evt_1",
      channel: "SPEED_POST_POD",
      status: "DELIVERED",
      occurred_at: at,
      deemed_service_date: day,
      deadlines: { cure_period_end: "2027-02-27" },
    },
    // The borrower's app may say "shown", never "served".
    [
      { channel: "UDOFIN_APP" },
      { channel: "UDOFIN_SMS_LINK" },
      { deadlines: { "Cure end": day } },
      { status: undefined },
    ],
  ],
  AssetRepossessed: [
    "recovery",
    "collateral_id=col_1|repossession_id=rep_1",
    {
      ...about,
      collateral_id: "col_1",
      repossession_id: "rep_1",
      mode: "SARFAESI_S13_4",
      repossessed_on: day,
      possession_document: doc,
      inventory: [{ item: "two keys" }],
    },
    [{ mode: undefined }, { repossessed_on: undefined }],
  ],
  AuctionScheduled: [
    "recovery",
    "asset_sale_id=sal_1|attempt=1",
    {
      asset_sale_id: "sal_1",
      attempt: 1,
      platform: "An auction platform",
      reserve_paise: 100,
      auction_date: day,
      notice_refs: ["ntc_1"],
    },
    [{ reserve_paise: 0 }, { notice_refs: [] }],
  ],
  AuctionConcluded: [
    "recovery",
    "asset_sale_id=sal_1|attempt=1",
    {
      asset_sale_id: "sal_1",
      attempt: 1,
      result: "SOLD",
      price_paise: 200,
      deposit_date: day,
      balance_date: "2027-01-13",
    },
    [{ balance_date: "2026-12-01" }, { result: undefined }],
  ],
  RecoveryReceiptPosted: [
    "recovery",
    "loan_id=ln_1|receipt_ref=rcp_1",
    {
      loan_id: "ln_1",
      receipt_ref: "rcp_1",
      source: "AUCTION",
      amount_paise: 200,
      appropriation: { costs: 50, principal: 150 },
      shares: [{ party_ref: "re_2", amount_paise: 40 }],
      posted_at: at,
    },
    [{ amount_paise: 0 }, { appropriation: undefined }, { loan_id: undefined }],
  ],
  SurplusRefunded: [
    "recovery",
    "asset_sale_id=sal_1",
    { asset_sale_id: "sal_1", amount_paise: 10, utr: "UTR0001", days_from_receipt: 3 },
    [{ days_from_receipt: -1 }, { utr: undefined }],
  ],
  LitigationCaseOpened: [
    "litigation",
    "lit_case_id=lit_1",
    {
      ...about,
      lit_case_id: "lit_1",
      role: "APPLICANT",
      mechanism: "DRT_OA",
      forum: "Debts Recovery Tribunal",
      cnr: "ABCD010012342026",
      claim_paise: 100,
      linked_ids: ["ntc_1"],
    },
    [{ cnr: "ABCD01" }, { forum: undefined }],
  ],
  LitigationCaseUpdated: [
    "litigation",
    "lit_case_id=lit_1|seq=2",
    {
      lit_case_id: "lit_1",
      seq: 2,
      stage: "EVIDENCE",
      stay: false,
      legal_stage: "LITIGATION_PENDING",
    },
    [{ legal_stage: "COURT" }, { seq: 0 }],
  ],
  HearingScheduled: [
    "litigation",
    "lit_case_id=lit_1|date=2026-12-29|item=12",
    { lit_case_id: "lit_1", date: day, item: "12", purpose: "Arguments" },
    [{ item: undefined }, { date: at }],
  ],
  OrderRecorded: [
    "litigation",
    "lit_case_id=lit_1|order_id=ord_1",
    {
      lit_case_id: "lit_1",
      order_id: "ord_1",
      order_type: "INTERIM",
      directions: [{ text: "File the reply.", due_date: day }],
      document_sha256: hash,
    },
    [{ document_sha256: "x" }, { directions: [{ due_date: day }] }],
  ],
  LitigationCaseClosed: [
    "litigation",
    "lit_case_id=lit_1",
    { lit_case_id: "lit_1", outcome: "WITHDRAWN", closed_on: day },
    [{ outcome: "withdrawn" }],
  ],
  ConsentWithdrawn: [
    "privacy",
    `consentref=cns_1|withdrawn_at=${at}`,
    { consentref: "cns_1", scope: ["BANK_STATEMENTS"], withdrawn_at: at },
    [{ scope: [] }, { withdrawn_at: day }],
  ],
};

describe("recovery, court and consent messages", () => {
  it.each(Object.entries(CASES))("%s", (name, [domain, key, good, bad]) => {
    const spec = RECOVERY_EVENTS[name as RecoveryEventName];
    expect(spec.type).toBe(`in.infrabyx.${domain}.${name}.v1`);
    const more = { ...good, a_field_of_yours: "kept" };
    expect(spec.schema.parse(more)).toEqual(more);
    expect(recoveryIdempotencyKey(name as RecoveryEventName, good)).toBe(key);
    for (const change of bad)
      expect([change, spec.schema.safeParse({ ...good, ...change }).success]).toEqual([
        change,
        false,
      ]);
    for (const text of ["call 9876543210", "a.b@example.in"])
      expect(spec.schema.safeParse({ ...good, note: text }).success).toBe(false);
  });

  it("knows all of them, and which are signed (§3.6)", () => {
    expect(Object.keys(CASES)).toHaveLength(Object.keys(RECOVERY_EVENTS).length);
    const signed = Object.entries(RECOVERY_EVENTS).filter(([, s]) => s.regulated);
    expect(signed.map(([n]) => n)).toEqual([
      "SettlementApproved",
      "SettlementOfferIssued",
      "LegalNoticeIssued",
      "RecoveryReceiptPosted",
      "OrderRecorded",
    ]);
  });

  it("a borrower's request to settle is the body of an API, not an event", () => {
    const body = { request_id: "req_1", proposal: { amount_paise: 5 }, reason: "Loss of work" };
    expect(SettlementRequestedData.parse(body)).toEqual(body);
    expect(SettlementRequestedData.safeParse({ ...body, proposal: {} }).success).toBe(false);
    expect(RECOVERY_EVENTS).not.toHaveProperty("SettlementRequested");
  });
});

describe("the parts that §6.8 names (v1.9; PR-130, R1-D-828)", () => {
  const schedule = [{ instalment_no: 1, due_date: day, amount_paise: 100 }];
  const answers = { settlement_id: "stl_1", offer_version: 1 };
  it.each<[RecoveryEventName, Record<string, unknown>, Record<string, unknown>]>([
    [
      "SettlementApproved",
      { terms: { amount_paise: 100, sacrifice_paise: 5, schedule } },
      { terms: { schedule: [{ ...schedule[0], amount_paise: "100" }] } },
    ],
    [
      "SettlementBreached",
      { breach_details: { instalment_no: 1, due_date: day, unpaid_paise: 100 } },
      { breach_details: { unpaid_paise: 1.5 } },
    ],
    [
      "AssetRepossessed",
      { inventory: [{ item: "Tractor", quantity: 1, condition: "Used" }] },
      { inventory: [{ item: 5 }] },
    ],
    [
      "LitigationCaseUpdated",
      {
        substitution: {
          leaving_party_ref: "pty_1",
          joining_party_ref: "pty_2",
          order_id: "ord_1",
        },
      },
      { substitution: { joining_party_ref: "a name" } },
    ],
  ])("%s", (name, good, bad) => {
    const { schema } = RECOVERY_EVENTS[name];
    const d = CASES[name][2];
    expect(schema.safeParse({ ...d, ...good }).success).toBe(true);
    expect(schema.safeParse({ ...d, ...bad }).success).toBe(false);
  });

  it("a request for a settlement says an amount, months, or both", () => {
    const d = { ...about, request_id: "req_1" };
    for (const proposal of [{ amount_paise: 100 }, { months: 6, answers }, { in_words: "less" }])
      expect(SettlementRequestedData.safeParse({ ...d, proposal }).success).toBe(true);
    for (const proposal of [{}, { amount_paise: 0 }, { months: 0 }, { answers: {} }])
      expect(SettlementRequestedData.safeParse({ ...d, proposal }).success).toBe(false);
  });
});
