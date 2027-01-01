// What the borrower's product gets (Ecosystem Specification §6.8, v1.8 and v1.9; PR-130, R1-D-828).
import { describe, expect, it } from "vitest";
import { RECOVERY_EVENTS } from "./recovery-events.js";
import {
  RECOVERY_PROJECTIONS,
  projectionKeyFields,
  projectionSubject,
  type RecoveryProjectionName,
} from "./recovery-projections.js";

const at = "2027-01-01T10:00:00+05:30";
const day = "2027-01-01";
const common = {
  loan_id: "ln_1",
  occurred_at: at,
  borrower_wording: { wording_ref: "w_1", texts: [{ language: "en", text: "Please call us." }] },
  next_action: "CONTACT_LENDER",
};
const document = { document_id: "doc_1", sha256: "a".repeat(64) };
const OWN: Record<RecoveryProjectionName, Record<string, unknown>> = {
  SettlementApproved: { settlement_id: "stl_1", approval_version: 1 },
  SettlementOfferIssued: {
    settlement_id: "stl_1",
    offer_version: 1,
    document,
    amount_paise: 50_000,
    schedule: [{ instalment_no: 1, due_date: day, amount_paise: 50_000 }],
    valid_until: at,
    payment_instructions: "Pay into the loan account of the lender by NEFT.",
    restructuring: false,
    credit_report_wording: "The report will say settled.",
  },
  SettlementBreached: { settlement_id: "stl_1", breach_seq: 1 },
  LegalNoticeIssued: {
    notice_id: "ntc_1",
    instrument: "LRN",
    statute_ref: "Section 1",
    language: "en",
    template: { template_id: "tpl_1", version: "1" },
    document,
    dispatch_modes: ["SPEED_POST_POD"],
  },
  NoticeServiceUpdated: {
    notice_id: "ntc_1",
    party_id: "pty_1",
    mode: "SPEED_POST_POD",
    provider_event_id: "pe_1",
  },
  AssetRepossessed: { collateral_id: "col_1", repossession_id: "rep_1" },
  AuctionScheduled: { asset_sale_id: "sale_1", attempt: 1, auction_date: day },
  AuctionConcluded: { asset_sale_id: "sale_1", attempt: 1, concluded_on: day },
  RecoveryReceiptPosted: { receipt_ref: "rcp_1" },
  SurplusRefunded: { asset_sale_id: "sale_1", refunded_on: day, amount_paise: 100 },
  LitigationCaseOpened: { lit_case_id: "lit_1" },
  LitigationCaseUpdated: { lit_case_id: "lit_1", seq: 1 },
  HearingScheduled: { lit_case_id: "lit_1", date: day, item: "12" },
  OrderRecorded: { lit_case_id: "lit_1", order_id: "ord_1" },
  LitigationCaseClosed: { lit_case_id: "lit_1" },
};
const names = Object.keys(RECOVERY_PROJECTIONS) as RecoveryProjectionName[];
const ok = (n: RecoveryProjectionName, v: unknown) => RECOVERY_PROJECTIONS[n].safeParse(v).success;

describe("the short form for the borrower's product (§6.8)", () => {
  it.each(names)("%s: its fields, its key, and nothing of the lender's side", (name) => {
    const d = { ...common, ...OWN[name] };
    expect(ok(name, d)).toBe(true);
    expect(ok(name, { ...d, legal_stage: "PRE_LEGAL" })).toBe(true);
    for (const f of Object.keys(d)) expect(ok(name, { ...d, [f]: undefined }), f).toBe(false);
    for (const f of projectionKeyFields(name)) expect(d, f).toHaveProperty(f);
    expect(projectionSubject(name)).toBe(`${name}.lsp`);
    for (const extra of [
      { terms: { sacrifice_paise: 100 } },
      { sacrifice_paise: 100 },
      { approver_level: "BOARD" },
      { board_ref: "brd_1" },
      { shares: [] },
      { reserve_paise: 1 },
      { bench: "Court 1" },
      { anything: 1 },
    ])
      expect(ok(name, { ...d, ...extra }), JSON.stringify(extra)).toBe(false);
  });

  it("is closed inside its parts as well", () => {
    const d = { ...common, ...OWN.SettlementOfferIssued };
    for (const change of [
      { document: { ...document, title: "Board note" } },
      { schedule: [{ instalment_no: 1, due_date: day, amount_paise: 1, sacrifice_paise: 1 }] },
      { borrower_wording: { ...common.borrower_wording, approver: "x" } },
      { payment_instructions: "Pay at https://pay.example.com/x" },
      {
        borrower_wording: {
          wording_ref: "w_1",
          texts: [{ language: "en", text: "Call 9876543210." }],
        },
      },
    ])
      expect(ok("SettlementOfferIssued", { ...d, ...change }), JSON.stringify(change)).toBe(false);
  });

  it("leaves out only what the borrower's product sends itself, and a consent", () => {
    expect(Object.keys(RECOVERY_EVENTS).filter((n) => !names.includes(n as never))).toEqual([
      "PTPCaptured",
      "SettlementOfferAccepted",
      "ConsentWithdrawn",
    ]);
  });
});
