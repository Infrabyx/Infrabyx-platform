// The messages of Ecosystem Specification v1.8 and the audit messages of §6.21 (R1-D-820; Finbyx
// PR-FBX-2001, 2003, 2007, 2009): name, domain, key, signature, a valid message, what is refused.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ApplicationSubmittedData,
  AUDIT_ENGAGEMENT_TYPES,
  DailyReconciliationManifest,
  DailyReconciliationRow,
  RECOVERY_FEED_PAYLOADS,
  SHARING_PURPOSES,
  V18_EVENTS,
  dailyReconciliationFileName,
  dailyReconciliationProblems,
  v18IdempotencyKey,
  type V18EventName,
} from "./index.js";

const spec = readFileSync(
  new URL("../../../../docs/ecosystem/infrabyx-integration-spec-v1.2.md", import.meta.url),
  "utf8",
);
const at = "2026-12-31T10:00:00+05:30";
const day = "2026-12-31";
const H = "a".repeat(64);
const position = { as_of: at, outstanding_paise: 100_000 };
const wording = {
  wording_ref: "w_1",
  texts: [{ language: "en", text: "Your loan is open again." }],
};
const total = {
  document_type: "INVOICE",
  count: 2,
  taxable: 1000,
  cgst: 90,
  sgst: 90,
  igst: 0,
  total: 1180,
};
const item = { item_id: "it_1", loan_id: "ln_1", kind_version: 1, occurred_at: at };
const promise = { ptp_id: "ptp_1", amount_paise: 5000, promised_date: day, captured_at: at };

const CASES: Record<
  V18EventName,
  [string, boolean, string, Record<string, unknown>, Array<Record<string, unknown>>]
> = {
  LoanReopened: [
    "servicing",
    true,
    "loan_id=ln_1|reopen_seq=1",
    {
      loan_id: "ln_1",
      reopen_seq: 1,
      closed_on: day,
      reason: "PAYMENT_REVERSED",
      reopened_at: at,
      position,
      noc_recalled: true,
      borrower_wording: wording,
    },
    [
      { reopen_seq: 0 },
      { reason: "LATE" },
      { position: undefined },
      { noc_recalled: undefined },
      { borrower_wording: undefined },
      { note: "call 9876543210" },
    ],
  ],
  PaymentReversed: [
    "payments",
    true,
    "loan_id=ln_1|utr=UTR123456|reversal_seq=1",
    {
      loan_id: "ln_1",
      utr: "UTR123456",
      reversal_seq: 1,
      reversed_amount_paise: 5000,
      reason: "INSTRUMENT_RETURNED",
      allocation: [{ component: "PRINCIPAL", amount_paise: 5000 }],
      reversed_at: at,
      position,
    },
    [
      { reversed_amount_paise: 0 },
      { reversed_amount_paise: 1.5 },
      { utr: "UTR 1" },
      { reason: "BOUNCED" },
      { position: undefined },
    ],
  ],
  CollateralSaleNoticeGiven: [
    "collateral",
    true,
    "notice_ref=ntc_1|status=GIVEN",
    {
      loan_id: "ln_1",
      notice_ref: "ntc_1",
      notice_given_on: day,
      sale_not_before: "2027-01-08",
      amount_due_paise: 5000,
      document_id: "doc_1",
      document_sha256: H,
      status: "GIVEN",
    },
    [
      { sale_not_before: day },
      { status: "SOLD" },
      { amount_due_paise: undefined },
      { amount_due_paise: 0 },
      { amount_due_paise: 50.5 },
      { document_sha256: "x" },
      { note: "a@b.example" },
    ],
  ],
  RecoveryFeedItemSent: [
    "recovery",
    false,
    "item_id=it_1",
    { ...item, kind: "PROMISE", basis: "CONTRACT", basis_ref: "agr_1", payload: promise },
    [
      { basis: undefined },
      { basis_ref: undefined },
      { basis: "INTEREST" },
      { payload: { ...promise, note: "SICK" } },
      { payload: { ...promise, amount_paise: 0 } },
      { extra: 1 },
      { kind: "OWN_KIND", payload: { said: "I lost my job" } },
      { kind: "OWN_KIND", payload: { place: { lat: 1 } } },
      { kind: "OWN_KIND", payload: { phone: "9876543210" } },
    ],
  ],
  RecoveryFeedItemAnswered: [
    "recovery",
    false,
    "item_id=it_1|status=RECEIVED",
    { item_id: "it_1", status: "RECEIVED", answered_at: at },
    [{ status: "REFUSED" }, { status: "DONE" }, { lender_case_ref: "A Name" }, { by: "x" }],
  ],
  InvoiceMonthTotalled: [
    "billing",
    false,
    "tenantid=tnt_1|month=2026-12|currency=INR|version=1",
    { month: "2026-12", currency: "INR", version: 1, totals: [total], closed_at: at },
    [
      { month: "2026-13" },
      { totals: [{ ...total, total: 1181 }] },
      { totals: [total, total] },
      { totals: [{ ...total, party: "x" }] },
      { version: 0 },
      { tenantid: "tnt_1" },
    ],
  ],
  AuditEngagementOpened: [
    "audit",
    false,
    "engagement_id=eng_1",
    {
      engagement_id: "eng_1",
      type: "RBIA",
      period: { from: "2026-04-01", to: day },
      scope_summary: ["LOANS", "KYC"],
      lead_auditor_role: "LEAD_AUDITOR",
    },
    [
      { type: "OTHER" },
      { period: { from: day, to: "2026-04-01" } },
      { scope_summary: ["The loans of a person"] },
      { scope_summary: [] },
      { lead_auditor: "A Name" },
    ],
  ],
  AuditFindingRaised: [
    "audit",
    false,
    "finding_id=fnd_1|version=1",
    {
      finding_id: "fnd_1",
      version: 1,
      engagement_id: "eng_1",
      rating: "HIGH",
      criteria: "RBI KYC Directions, para 16",
      owner_role: "HEAD_OPERATIONS",
      due_date: "2027-01-31",
      sample_refs: ["ln_***1"],
    },
    [
      { rating: "very high" },
      { criteria: "see ABCPE1234F" },
      { sample_refs: ["A Name"] },
      { sample_refs: ["ln_***1", "ln_***1"] },
      { text: "words" },
    ],
  ],
  AuditFindingClosed: [
    "audit",
    false,
    "finding_id=fnd_1",
    {
      finding_id: "fnd_1",
      closure_evidence_sha256: [H],
      validator_role: "LEAD_AUDITOR",
      closed_at: at,
    },
    [{ closure_evidence_sha256: [] }, { validator_role: "A Name" }, { closed_at: day }],
  ],
};

describe("the messages of v1.8 and the audit messages (R1-D-820)", () => {
  it.each(Object.entries(CASES))("%s", (name, [domain, signed, key, good, bad]) => {
    const e = V18_EVENTS[name as V18EventName];
    expect(e.type).toBe(`in.infrabyx.${domain}.${name}.v1`);
    expect(e.regulated).toBe(signed);
    expect(spec).toContain(`\`${name}\``);
    expect(e.schema.safeParse(good).error).toBeUndefined();
    expect(v18IdempotencyKey(name as V18EventName, good, "tnt_1")).toBe(key);
    for (const change of bad)
      expect(e.schema.safeParse({ ...good, ...change }).success, JSON.stringify(change)).toBe(
        false,
      );
  });

  it("needs the tenant for the month's totals only", () => {
    expect(() => v18IdempotencyKey("InvoiceMonthTotalled", CASES.InvoiceMonthTotalled[3])).toThrow(
      RangeError,
    );
    expect(v18IdempotencyKey("LoanReopened", CASES.LoanReopened[3])).toBe(CASES.LoanReopened[2]);
  });

  it("takes a month with nothing, and a refusal with its reason", () => {
    const empty = { ...CASES.InvoiceMonthTotalled[3], totals: [] };
    expect(V18_EVENTS.InvoiceMonthTotalled.schema.safeParse(empty).success).toBe(true);
    const refused = { item_id: "it_1", status: "REFUSED", reason_code: "TOO_OLD", answered_at: at };
    expect(V18_EVENTS.RecoveryFeedItemAnswered.schema.safeParse(refused).success).toBe(true);
  });

  it("has a closed payload for each kind of §6.8, and figures for a kind agreed with a lender", () => {
    const row = spec.split("\n").find((l) => l.startsWith("- **`kind`** is an open code")) ?? "";
    const named = [...row.matchAll(/`([A-Z_]+)` \(`/g)].map((m) => m[1]);
    expect(named).toEqual(Object.keys(RECOVERY_FEED_PAYLOADS));
    const own = {
      ...item,
      kind: "OWN_KIND",
      basis: "LAW",
      basis_ref: "sec_1",
      payload: { amount_paise: 5, on: day, code: "A_1", final: true },
    };
    expect(V18_EVENTS.RecoveryFeedItemSent.schema.safeParse(own).success).toBe(true);
  });

  it("has §6.21's types of an engagement", () => {
    const row = spec.split("\n").find((l) => l.startsWith("| `AuditEngagementOpened`")) ?? "";
    expect(/type \(([^)]+)\)/.exec(row)?.[1]?.split(", ")).toEqual([...AUDIT_ENGAGEMENT_TYPES]);
  });
});

describe("who receives what in consent_purposes (v1.8, PR-FBX-2001)", () => {
  const entry = ApplicationSubmittedData.shape.consent_purposes;
  it("takes a recipient and an end, and an entry of before stays valid", () => {
    for (const p of SHARING_PURPOSES) expect(spec).toContain(`\`${p}\``);
    const old = { purpose: "BUREAU", consent_ref: "cns_1" };
    const shared = {
      purpose: SHARING_PURPOSES[1],
      consent_ref: "cns_1",
      recipient: { party_ref: "lsp_1", role: "LSP" },
      valid_until: "2027-12-31",
    };
    expect(entry.safeParse([old, shared]).success).toBe(true);
    for (const bad of [
      { recipient: { party_ref: "A Name", role: "LSP" } },
      { recipient: { party_ref: "lsp_1", role: "BANK" } },
      { recipient: { party_ref: "lsp_1", role: "LSP", name: "x" } },
      { valid_until: "31/12/2027" },
    ])
      expect(entry.safeParse([{ ...shared, ...bad }]).success, JSON.stringify(bad)).toBe(false);
  });
});

describe("daily_reconciliation_v1 (PR-FBX-2007)", () => {
  const type = "in.infrabyx.payments.PaymentReceived.v1";
  const msg = (n: number) => ({
    row: "ITEM",
    event_type: type,
    direction: "SENT",
    event_id: `evt_${n}`,
    idempotency_key: `loan_id=ln_1|utr=UTR00000${n}`,
    data_sha256: H,
    amount_paise: 100 * n,
    event_time: at,
  });
  const sent = { event_type: type, direction: "SENT", count: 2, amount_total_paise: 300 };
  const none = {
    event_type: "in.infrabyx.servicing.LoanReopened.v1",
    direction: "SENT",
    count: 0,
  };
  const parse = (rows: unknown[]) => rows.map((r) => DailyReconciliationRow.parse(r));
  const rows = [{ row: "FLOW", ...sent }, { row: "FLOW", ...none }, msg(1), msg(2)];
  const manifest = (over: object = {}) =>
    DailyReconciliationManifest.parse({
      layout: "daily_reconciliation_v1",
      producer: "FX",
      counterpart: "UD",
      reid: "re_a",
      business_date: day,
      seq: 1,
      count: 4,
      control_totals: [sent, none],
      sha256: H,
      generated_at: at,
      ...over,
    });

  it("agrees with itself, and has the name of §3.11", () => {
    expect(dailyReconciliationProblems(manifest(), parse(rows))).toEqual([]);
    expect(dailyReconciliationFileName(manifest())).toBe(
      "FX_re_a_daily_reconciliation_UD_v1_20261231_001.ndjson",
    );
  });

  it("finds a missing row, a double, a wrong total and a type without a total", () => {
    const say = (r: unknown[], m: object = {}) =>
      dailyReconciliationProblems(manifest(m), parse(r)).join("; ");
    expect(say(rows.slice(0, 3), { count: 3 })).toMatch(/counts 2, the file has 1/);
    expect(say(rows.slice(0, 3))).toMatch(/the manifest counts 4 rows, the file has 3/);
    expect(say([rows[0], rows[1], msg(1), msg(1)])).toMatch(/evt_1 twice/);
    expect(say([{ ...rows[0], amount_total_paise: 301 }, rows[1], msg(1), msg(2)])).toMatch(
      /not the sum/,
    );
    expect(say([rows[1], msg(1), msg(2)], { count: 3 })).toMatch(/2 messages without a total/);
    expect(say(rows, { control_totals: [sent] })).toMatch(/control totals of the manifest/);
    expect(say([rows[0], rows[0], msg(1), msg(2)])).toMatch(/two totals/);
  });

  it("holds references and hashes only", () => {
    expect(DailyReconciliationRow.safeParse({ ...msg(1), name: "A Name" }).success).toBe(false);
    expect(DailyReconciliationRow.safeParse({ ...msg(1), row: "NOTE" }).success).toBe(false);
    expect(() => manifest({ counterpart: "FX" })).toThrow();
  });
});
