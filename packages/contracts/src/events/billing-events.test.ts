// PR-OH-42 (R1-D-644): the billing events of §6.27. Invented references and registrations only.
import { describe, expect, it } from "vitest";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import {
  BILLING_EVENTS,
  DUNNING_OVER,
  billingIdempotencyKey,
  type BillingEventName,
} from "./index.js";

const H = "a".repeat(64);
const usage = {
  legal_entity_id: "ent_01JF7Q",
  meter: "STORAGE_GB_MONTH",
  meter_kind: "USAGE",
  period: "2026-12",
  quantity: "12.5",
  statement_version: 1,
  statement_sha256: H,
};
const good: Record<BillingEventName, Record<string, unknown>> = {
  UsageRecorded: usage,
  PlanChanged: {
    plan_change_id: "pch_01JF7Q",
    legal_entity_id: "ent_01JF7Q",
    plan: "growth",
    sku: "FX_GROWTH",
    effective_at: "2027-01-01T00:00:00+05:30",
    proration_ref: null,
    catalogue_version: "2026.12.1",
  },
  EntitlementChanged: {
    entitlement_id: "ent_01JF7R",
    version: 2,
    sku: "FX_GROWTH",
    modules: ["recovery.r1"],
    limits: { SEATS: 25 },
    start: "2027-01-01T00:00:00+05:30",
    end: null,
    contract_ref: "ctr_01JF7S",
    entitlement_jws: "eyJhbGciOiJFUzI1NiJ9.e30.c2ln",
  },
  InvoiceIssued: {
    invoice_no: "FY27/000123",
    document_type: "TAX_INVOICE",
    supplier_gstin: "27AAACX0000X1Z5",
    recipient_gstin: "29AAACY0000Y1Z3",
    place_of_supply: "29",
    sac: "998314",
    taxable_value_paise: 1_000_000,
    gst: { cgst_paise: 0, sgst_paise: 0, igst_paise: 180_000 },
    irn: null,
    qr: null,
    due_date: "2027-01-15",
    document_ref: "doc_01JF7T",
  },
  SubscriptionPaymentReceived: {
    ref_kind: "INVOICE",
    ref: "FY27/000123",
    amount_paise: 1_180_000,
    method_class: "UPI",
    razorpay_payment_id: "pay_STUB0000000001",
    captured_at: "2027-01-02T10:00:00+05:30",
  },
  SubscriptionPaymentFailed: {
    ref_kind: "SUBSCRIPTION",
    ref: "sub_STUB0000000001",
    attempt: 1,
    reason_class: "MANDATE_FAILED",
    retry_schedule: ["2027-01-03T10:00:00+05:30", "2027-01-05T10:00:00+05:30"],
  },
};
const names = Object.keys(good) as BillingEventName[];
const ok = (n: BillingEventName, change: Record<string, unknown> = {}) =>
  BILLING_EVENTS[n].schema.safeParse({ ...good[n], ...change }).success;

describe("PR-OH-42: billing events (§6.27)", () => {
  it("has the six types, and the three that are signed", () => {
    expect(names.map((n) => BILLING_EVENTS[n].type)).toEqual(
      names.map((n) => `in.infrabyx.billing.${n}.v1`),
    );
    for (const n of names) expect(ECOSYSTEM_TYPE_REGEX.test(BILLING_EVENTS[n].type)).toBe(true);
    expect(names.filter((n) => BILLING_EVENTS[n].regulated)).toEqual([
      "EntitlementChanged",
      "InvoiceIssued",
      "SubscriptionPaymentReceived",
    ]);
  });

  it("keys each as the Specification says, with the tenant where it has it", () => {
    expect(names.map((n) => billingIdempotencyKey(n, "t1", good[n]))).toEqual([
      "tenantid=t1|meter=STORAGE_GB_MONTH|period=2026-12|statement_version=1",
      "tenantid=t1|plan_change_id=pch_01JF7Q",
      "tenantid=t1|entitlement_id=ent_01JF7R|version=2",
      "invoice_no=FY27/000123",
      "razorpay_payment_id=pay_STUB0000000001",
      "ref=sub_STUB0000000001|attempt=1",
    ]);
    // The end of a reminder is no repeat of the message before it (#388).
    expect(
      billingIdempotencyKey("SubscriptionPaymentFailed", "t1", {
        ref: "sub_STUB0000000001",
        attempt: 1,
        dunning_stage: DUNNING_OVER,
      }),
    ).toBe("ref=sub_STUB0000000001|attempt=1|dunning_stage=NONE");
    expect(() => billingIdempotencyKey("UsageRecorded", "", usage)).toThrow(/tenantid/);
  });

  it("takes each, and refuses a field for a loan, a person or anything else it does not know", () => {
    for (const n of names) {
      expect(ok(n), n).toBe(true);
      for (const field of ["loan_id", "borrower_ref", "member_id", "user_id", "email", "x"])
        expect(ok(n, { [field]: "ref_1" }), `${n} ${field}`).toBe(false);
    }
    // PR-078: an open code, and `NONE` for "over".
    for (const s of [DUNNING_OVER, "FIRST_REMINDER"])
      expect(ok("SubscriptionPaymentFailed", { dunning_stage: s }), s).toBe(true);
    for (const s of ["", "first reminder", 2, null])
      expect(ok("SubscriptionPaymentFailed", { dunning_stage: s }), String(s)).toBe(false);
    expect(
      ok("UsageRecorded", {
        meter: "PLAN_REVENUE_BASIC",
        meter_kind: "REVENUE_AGGREGATE",
        revenue: { plan: "basic", gross_paise: 1, gst_paise: 0, subscriber: "s" },
      }),
    ).toBe(false);
  });

  it("refuses personal data inside a reference", () => {
    for (const bad of ["9876543210", "ABCPE1234F"]) {
      expect(ok("PlanChanged", { proration_ref: bad }), bad).toBe(false);
      expect(ok("EntitlementChanged", { contract_ref: bad }), bad).toBe(false);
      expect(ok("InvoiceIssued", { document_ref: bad }), bad).toBe(false);
      expect(ok("UsageRecorded", { legal_entity_id: bad }), bad).toBe(false);
    }
    expect(ok("SubscriptionPaymentReceived", { ref: "someone@example.test" })).toBe(false);
    for (const n of ["SubscriptionPaymentReceived", "SubscriptionPaymentFailed"] as const) {
      expect(ok(n, { ref_kind: "SUBSCRIPTION", ref: "9876543210" }), n).toBe(false);
      expect(ok(n, { ref_kind: "INVOICE", ref: "9876543210" }), n).toBe(true);
    }
    expect(ok("EntitlementChanged", { limits: { ABCPE1234F: 1 } })).toBe(false);
    // An invoice number, or a count, may be ten digits.
    expect(ok("InvoiceIssued", { invoice_no: "9876543210" })).toBe(true);
    for (const quantity of ["7512345678", "234567890124"])
      expect(ok("UsageRecorded", { meter: "AI_TOKENS_IN", quantity }), quantity).toBe(true);
  });

  it("holds usage as an exact count for a month or a day, with revenue only where it belongs", () => {
    expect(ok("UsageRecorded", { period: "2026-12-25", quantity: "0" })).toBe(true);
    for (const period of ["2026-13", "2026", "2026-02-30", "Dec 2026"])
      expect(ok("UsageRecorded", { period }), period).toBe(false);
    for (const quantity of ["-1", "1e3", "01", "", 5])
      expect(ok("UsageRecorded", { quantity }), String(quantity)).toBe(false);
    const revenue = { plan: "basic", gross_paise: 100_00, gst_paise: 18_00 };
    const plan = { meter: "PLAN_REVENUE_BASIC", meter_kind: "REVENUE_AGGREGATE" };
    expect(ok("UsageRecorded", { ...plan, revenue })).toBe(true);
    expect(ok("UsageRecorded", plan)).toBe(false);
    // Two plans under one meter would have one key, and the second would be lost.
    expect(ok("UsageRecorded", { ...plan, revenue: { ...revenue, plan: "premium" } })).toBe(false);
    expect(ok("UsageRecorded", { ...plan, meter: "PLAN_REVENUE", revenue })).toBe(false);
    expect(
      ok("UsageRecorded", {
        ...plan,
        meter: "PLAN_REVENUE_BASIC_V2",
        revenue: { ...revenue, plan: "basic-v2" },
      }),
    ).toBe(true);
    expect(ok("UsageRecorded", { revenue })).toBe(false);
  });

  it("holds an invoice to the rules of its tax", () => {
    const gst = (c: number, s: number, i: number) => ({
      gst: { cgst_paise: c, sgst_paise: s, igst_paise: i },
    });
    expect(ok("InvoiceIssued", gst(90_000, 90_000, 0))).toBe(true);
    expect(ok("InvoiceIssued", gst(0, 0, 0))).toBe(true);
    expect(ok("InvoiceIssued", gst(90_000, 80_000, 0))).toBe(false);
    expect(ok("InvoiceIssued", gst(90_000, 90_000, 180_000))).toBe(false);
    expect(ok("InvoiceIssued", { invoice_no: "A".repeat(17) })).toBe(false);
    expect(ok("InvoiceIssued", { irn: H })).toBe(false);
    expect(ok("InvoiceIssued", { irn: H, qr: "eyJhbGciOiJSUzI1NiJ9.e30.c2ln" })).toBe(true);
    expect(ok("InvoiceIssued", { irn: H, qr: "Asha, Pune" })).toBe(false);
    expect(ok("InvoiceIssued", { recipient_gstin: null })).toBe(true);
    expect(ok("InvoiceIssued", { supplier_gstin: "27AAACX0000X" })).toBe(false);
    expect(ok("InvoiceIssued", { taxable_value_paise: 10.5 })).toBe(false);
  });

  it("refuses an entitlement that ends before it starts, repeats a module or has no signature", () => {
    expect(ok("EntitlementChanged", { end: "2027-12-31T23:59:59+05:30" })).toBe(true);
    expect(ok("EntitlementChanged", { end: "2026-12-31T23:59:59+05:30" })).toBe(false);
    expect(ok("EntitlementChanged", { modules: ["recovery.r1", "recovery.r1"] })).toBe(false);
    expect(ok("EntitlementChanged", { entitlement_jws: "unsigned" })).toBe(false);
    // Over without an end date (PR-OH-57): it names no module and no meter above 0.
    const over = { state: "OVER", modules: [], limits: { AGENT_SEATS: 0 } };
    expect(ok("EntitlementChanged", over)).toBe(true);
    expect(ok("EntitlementChanged", { ...over, modules: ["recovery.r1"] })).toBe(false);
    expect(ok("EntitlementChanged", { ...over, limits: { AGENT_SEATS: 1 } })).toBe(false);
    expect(ok("EntitlementChanged", { state: "LATE" })).toBe(false);
  });

  it("refuses a payment of nothing, a wrong invoice number and tries out of order", () => {
    expect(ok("SubscriptionPaymentReceived", { amount_paise: 0 })).toBe(false);
    expect(ok("SubscriptionPaymentReceived", { ref: "sub_STUB0000000001" })).toBe(false);
    expect(ok("SubscriptionPaymentReceived", { razorpay_payment_id: "order_1" })).toBe(false);
    expect(ok("SubscriptionPaymentFailed", { ref_kind: "INVOICE" })).toBe(false);
    expect(ok("SubscriptionPaymentFailed", { retry_schedule: [] })).toBe(true);
    const [a, b] = good.SubscriptionPaymentFailed.retry_schedule as string[];
    expect(ok("SubscriptionPaymentFailed", { retry_schedule: [b, a] })).toBe(false);
  });
});
