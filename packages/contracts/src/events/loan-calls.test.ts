// The calls of Ecosystem Specification §6.2 and §6.3 (v1.8, names of v1.9; PR-130, R1-D-828).
import { describe, expect, it } from "vitest";
import {
  DrawdownAnswer,
  DrawdownRequest,
  FacilitySummary,
  LoanPicture,
  SecuritiesList,
} from "./loan-calls.js";
import { LoanDisbursedData } from "./origination.js";

const at = "2027-01-01T10:00:00+05:30";
const day = "2027-01-01";
const position = { as_of: at, outstanding_paise: 90_000, overdue_paise: 0 };
const wording = { wording_ref: "w_1", texts: [{ language: "en", text: "Your loan is standard." }] };
const payout = {
  utr: "UTR000000001",
  amount_paise: 100_000,
  value_date: day,
  kind: "INITIAL",
  cooling_off_end: at,
};
const schedule = {
  loan_id: "ln_1",
  schedule_version: 1,
  issued_at: at,
  instalments: [{ instalment_no: 1, due_date: "2027-02-01", amount_paise: 100_500 }],
};
const charge = {
  loan_id: "ln_1",
  charge_id: "ch_1",
  version: 1,
  status: "POSTED",
  code: "BOUNCE",
  amount_paise: 50_000,
  tax_paise: 9000,
  charged_on: day,
  clause_ref: "Clause 7",
  notice_ref: "nt_1",
  posted_at: at,
};
const picture = {
  loan_id: "ln_1",
  application_id: "app_1",
  seq: 7,
  as_of: at,
  status: "ACTIVE",
  disbursements: [payout],
  schedule,
  position,
  dpd: { days: 0, as_of: day },
  classification: { asset_class: "STANDARD", as_of: day, borrower_wording: wording },
  charges: [charge],
};
const security = { isin: "INE002A01018", group: "GROUP_1", haircut_pct: "50.00" };
const list = {
  haircut_table_version: "2027-01",
  effective_from: day,
  items: [
    { ...security, max_units: "1000" },
    { scheme_code: "119551", group: "DEBT_FUND", haircut_pct: "15", max_value_paise: 500_000 },
  ],
  limits: { minimum_loan_paise: 1_000_000, maximum_loan_paise: 2_000_000, maximum_share_pct: "30" },
  margin: { permitted_ltv_pct: "50", call_at_ltv_pct: "52.5", cure_working_days: 7 },
  price_max_age_working_days: 1,
};
const ask = { amount_paise: 5000, requested_at: at, acr: "urn:x:2", auth_time: 1_798_000_000 };
const yes = { drawdown_id: "dd_1", decision: "ACCEPTED", decided_at: at };
const summary = {
  loan_id: "ln_1",
  limit_paise: 100,
  utilised_paise: 40,
  drawing_power_paise: 80,
  available_paise: 40,
  frozen: false,
  prices_as_of: day,
  as_of: at,
};

const ok = (s: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  s.safeParse(v).success;

describe("the signed picture of a loan (§6.3)", () => {
  it("holds what the messages told, and needs nothing that no message told", () => {
    expect(ok(LoanPicture, picture)).toBe(true);
    expect(
      ok(LoanPicture, { loan_id: "ln_1", seq: 1, as_of: at, status: "ACTIVE", later: "x" }),
    ).toBe(true);
    const changed = {
      loan_id: "ln_1",
      schedule_version: 2,
      reason_code: "RATE_RESET",
      effective_date: day,
      changed_at: at,
    };
    expect(ok(LoanPicture, { ...picture, schedule: changed })).toBe(true);
    const closed = {
      status: "CLOSED",
      closed_on: day,
      noc_document: { document_id: "doc_1", document_sha256: "a".repeat(64) },
    };
    expect(ok(LoanPicture, { ...picture, ...closed })).toBe(true);
  });

  it.each([
    ["no number", { seq: undefined }],
    ["a payout twice", { disbursements: [payout, payout] }],
    ["an amount under its old name", { disbursements: [{ ...payout, amount_paise: undefined }] }],
    ["two versions of a charge", { charges: [charge, { ...charge, version: 2 }] }],
    ["the schedule of another loan", { schedule: { ...schedule, loan_id: "ln_2" } }],
    ["the charge of another loan", { charges: [{ ...charge, loan_id: "ln_2" }] }],
    ["a class without its day", { classification: { asset_class: "STANDARD" } }],
    ["a phone number in a field of the lender's", { note: "call 9876543210" }],
  ])("refuses %s", (_, change) => {
    expect(ok(LoanPicture, { ...picture, ...change })).toBe(false);
  });
});

describe("a drawdown and the figures of the facility (§6.3)", () => {
  it("asks for an amount, and never names an account", () => {
    expect(ok(DrawdownRequest, ask)).toBe(true);
    for (const change of [
      { account_no: "1" },
      { amount_paise: 0 },
      { acr: undefined },
      { auth_time: at },
    ])
      expect(ok(DrawdownRequest, { ...ask, ...change })).toBe(false);
  });

  it("gives a reason with a rejection, and only then", () => {
    expect(ok(DrawdownAnswer, yes)).toBe(true);
    const no = { ...yes, decision: "REJECTED" };
    expect(ok(DrawdownAnswer, { ...no, reason_code: "FROZEN" })).toBe(true);
    expect(ok(DrawdownAnswer, no)).toBe(false);
    expect(ok(DrawdownAnswer, { ...no, reason_code: "BECAUSE" })).toBe(false);
    expect(ok(DrawdownAnswer, { ...yes, reason_code: "FROZEN" })).toBe(false);
  });

  it("the payout names the drawdown that it answers", () => {
    const told = { ...payout, loan_id: "ln_1", beneficiary_type: "BORROWER", kind: "DRAWDOWN" };
    expect(LoanDisbursedData.parse({ ...told, drawdown_id: "dd_1" }).drawdown_id).toBe("dd_1");
    expect(ok(LoanDisbursedData, told)).toBe(true);
    expect(ok(LoanDisbursedData, { ...told, drawdown_id: 5 })).toBe(false);
  });

  it("tells why a facility is frozen, and adds nothing up", () => {
    expect(ok(FacilitySummary, { ...summary, available_paise: 1 })).toBe(true);
    expect(ok(FacilitySummary, { ...summary, frozen: true, freeze_reason: "MARGIN_CALL" })).toBe(
      true,
    );
    expect(ok(FacilitySummary, { ...summary, frozen: true })).toBe(false);
    expect(ok(FacilitySummary, { ...summary, available_paise: undefined, available: 40 })).toBe(
      false,
    );
  });
});

describe("the lender's list of securities (§6.2)", () => {
  it("takes the Specification's form", () => {
    expect(SecuritiesList.parse(list)).toEqual(list);
  });

  it.each([
    ["both an ISIN and a scheme", { items: [{ ...security, scheme_code: "119551" }] }],
    ["neither", { items: [{ group: "GROUP_1", haircut_pct: "50" }] }],
    ["a wrong check digit", { items: [{ ...security, isin: "INE002A01019" }] }],
    ["one security twice", { items: [security, security] }],
    ["two limits", { items: [{ ...security, max_units: "1", max_value_paise: 1 }] }],
    ["a haircut above 100", { items: [{ ...security, haircut_pct: "100.01" }] }],
    ["a haircut as a number", { items: [{ ...security, haircut_pct: 50 }] }],
    ["limits the wrong way", { limits: { ...list.limits, minimum_loan_paise: 2_000_001 } }],
  ])("refuses %s", (_, change) => {
    expect(ok(SecuritiesList, { ...list, ...change })).toBe(false);
  });
});
