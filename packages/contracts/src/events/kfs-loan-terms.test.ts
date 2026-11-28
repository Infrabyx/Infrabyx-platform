// PR-UDF-090 (R1-D-332): the optional `loan_terms` on `KFSIssued` (Ecosystem §3.4, additive and
// optional). Contract cases: every payload an older producer sends still validates, unchanged;
// the terms validate and are strict; the frequencies are regcalc's.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  KFS_LOAN_TERM_FREQUENCIES,
  KFS_MAX_INSTALMENTS,
  KFS_RATE_TYPES,
  KfsIssuedData,
  KfsLoanTerms,
  ORIGINATION_EVENTS,
} from "./origination.js";

const T = "2026-12-01T00:00:00Z";
const H = "a".repeat(64);
/** The Specification's fields only (§6.3), as the first producers send them. */
const minimal = {
  kfs_id: "kfs_1",
  version: 1,
  application_id: "app_1",
  proposal_no: "PRP-1",
  validity_expiry: T,
  apr_bp: 1800,
  document_sha256: H,
};
/** A producer of R1-D-229 and R1-D-232 (loan amount, cash flows, charges), before `loan_terms`. */
const before = {
  ...minimal,
  loan_amount_paise: 5_000_000,
  issued_at: T,
  language: "en",
  tenor_days: 365,
  cash_flows: {
    net_disbursed_paise: 4_950_000,
    instalments: [
      { seq: 1, due_date: "2027-01-05", amount_paise: 458_000 },
      { seq: 2, due_date: "2027-02-05", amount_paise: 458_000 },
    ],
  },
  charges: [
    { code: "PROCESSING_FEE", description: "Processing fee", amount_paise: 50_000 },
    { code: "STAMP_DUTY", description: "At actuals", payable_to: "THIRD_PARTY" },
  ],
  cooling_off_days: 3,
};
const terms = {
  annual_rate_bp: 1650,
  rate_type: "FIXED",
  frequency: "monthly",
  instalment_count: 12,
  disbursal_date: "2026-12-05",
};

describe("PR-UDF-090: KFSIssued loan_terms (R1-D-332)", () => {
  it("still validates every older producer's payload, unchanged and without loan_terms", () => {
    for (const p of [minimal, before]) {
      const r = KfsIssuedData.safeParse(p);
      expect(r.success).toBe(true);
      expect(r.data).toEqual(p);
      expect(r.data).not.toHaveProperty("loan_terms");
      expect(ORIGINATION_EVENTS.KFSIssued.schema.safeParse(p).success).toBe(true);
    }
    // An older producer's own extra key is still carried (the payload stays loose).
    const extra = { ...before, lender_note: "x" };
    expect(KfsIssuedData.parse(extra)).toEqual(extra);
  });

  it("takes the terms, with recurrence on each charge as recommended", () => {
    const next = {
      ...before,
      loan_terms: terms,
      charges: [
        { ...before.charges[0], recurrence: "ONE_TIME" },
        { ...before.charges[1], recurrence: "ONE_TIME" },
      ],
    };
    expect(KfsIssuedData.parse(next).loan_terms).toEqual(terms);
    expect(KfsIssuedData.safeParse({ ...minimal, loan_terms: terms }).success).toBe(true);
    for (const rate_type of KFS_RATE_TYPES)
      for (const frequency of KFS_LOAN_TERM_FREQUENCIES)
        expect(KfsLoanTerms.safeParse({ ...terms, rate_type, frequency }).success).toBe(true);
    expect(
      KfsLoanTerms.safeParse({ ...terms, instalment_count: KFS_MAX_INSTALMENTS }).success,
    ).toBe(true);
  });

  it("is strict and refuses a missing, misspelt or out-of-range term", () => {
    const bad: Record<string, unknown>[] = [
      { ...terms, frequency: "MONTHLY" },
      { ...terms, frequency: "half_yearly" },
      { ...terms, rate_type: "fixed" },
      { ...terms, rate_type: "MIXED" },
      { ...terms, annual_rate_bp: 16.5 },
      { ...terms, annual_rate_bp: -1 },
      { ...terms, instalment_count: 0 },
      { ...terms, instalment_count: KFS_MAX_INSTALMENTS + 1 },
      { ...terms, instalment_count: 1.5 },
      { ...terms, disbursal_date: "05/12/2026" },
      { ...terms, disbursal_date: T },
      { ...terms, anual_rate_bp: 1650 },
      { ...terms, reset_frequency: "quarterly" },
    ];
    for (const key of Object.keys(terms)) {
      const t: Record<string, unknown> = { ...terms };
      delete t[key];
      bad.push(t);
    }
    for (const t of bad)
      expect(
        KfsIssuedData.safeParse({ ...minimal, loan_terms: t }).success,
        JSON.stringify(t),
      ).toBe(false);
    expect(KfsIssuedData.safeParse({ ...minimal, loan_terms: null }).success).toBe(false);
  });

  it("uses exactly @infrabyx/regcalc's FREQUENCIES and MAX_INSTALMENTS", () => {
    // Read from the source, so contracts takes no dependency on regcalc and neither can drift.
    const src = readFileSync(new URL("../../../regcalc/src/schedule.ts", import.meta.url), "utf8");
    const list = /export const FREQUENCIES = \[([^\]]*)\] as const;/.exec(src)?.[1];
    expect(list).toBeDefined();
    expect(list!.split(",").map((x) => x.trim().replace(/"/g, ""))).toEqual([
      ...KFS_LOAN_TERM_FREQUENCIES,
    ]);
    expect(src).toContain(`export const MAX_INSTALMENTS = ${KFS_MAX_INSTALMENTS};`);
  });
});
