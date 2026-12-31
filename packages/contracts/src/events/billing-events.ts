// The billing events of Ecosystem Specification §6.27 that the Operations Hub and the products
// exchange (PR-OH-42; R1-D-644): `UsageRecorded` from a product, the five others from the Hub.
// `EntitlementChanged`, `InvoiceIssued` and `SubscriptionPaymentReceived` are regulated messages
// (§3.6). The field names are §6.27's words in snake case; a form it does not give is this file's.
//
// Only aggregates reach the Hub, so these shapes are strict: a field that is not here is refused,
// by who sends and by who receives, and with it any loan, borrower, member, user or record id.
// Every other text is a code or a reference, and is read for personal data.
//
// - The tenant is the envelope's `tenantid`; it is the first part of the keys that §6.27 gives with it.
// - `dunning_stage` of `SubscriptionPaymentFailed` is an open code (PR-078, #381; R1-D-702).
// - Amounts are integer paise. A quantity is an exact decimal as text (gigabyte-months have parts).
import { z } from "zod";
import { LicenceSku } from "../module-lifecycle.js";
import { GSTIN } from "../ports/company-data.js";
import { domainEventSpec, domainIdempotencyKey } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version these types start at (the envelope's `schemaver`). */
export const BILLING_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "a code");
const plan = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{1,63}$/, "a plan code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paise = z.number().int().min(0).max(1e15);
const version = z.number().int().min(1).max(1e9);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
/** At most 16 letters, digits, `-` and `/` (CGST Rules, rule 46). */
const invoiceNo = z.string().regex(/^[A-Za-z0-9/-]{1,16}$/, "an invoice number (rule 46)");
const gstin = z.string().regex(GSTIN, "a GSTIN");
const compactJws = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, "a compact JWS");

/** Reads the texts for personal data, but not those whose own form can hold such a pattern. */
const noPersonalData =
  (...except: string[]) =>
  (d: Record<string, unknown>, ctx: z.RefinementCtx) => {
    const read = Object.fromEntries(Object.entries(d).filter(([k]) => !except.includes(k)));
    for (const message of riskPersonalDataProblems(read)) ctx.addIssue({ code: "custom", message });
  };

export const METER_KINDS = ["USAGE", "REVENUE_AGGREGATE"] as const;

/** A plan code as a meter's last part: `basic-v2` is `BASIC_V2`. */
const planMeter = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, "_");

/**
 * One meter of one closed usage statement (`usage_aggregate_v1`). Revenue is one event for each plan,
 * and §6.27's key has no plan: so its meter ends with the plan, or two plans would have one key. An upheld dispute is answered by the
 * same meter and period with a higher `statement_version`.
 */
export const UsageRecordedData = z
  .object({
    legal_entity_id: ref,
    meter: code,
    meter_kind: z.enum(METER_KINDS),
    /** A month (`2026-12`), or a day (`2026-12-25`) for the provisional figure of that day. */
    period: z.union([z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "a month"), date]),
    quantity: z.string().regex(/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,6})?$/, "a decimal, not negative"),
    statement_version: version,
    statement_id: ref.optional(),
    statement_sha256: sha256,
    /** For `REVENUE_AGGREGATE` only: one plan's figures; the subscribers are its `quantity`. */
    revenue: z.object({ plan, gross_paise: paise, gst_paise: paise }).strict().optional(),
  })
  .strict()
  .refine(
    (d) => (d.meter_kind === "REVENUE_AGGREGATE") === (d.revenue !== undefined),
    "`revenue` goes with REVENUE_AGGREGATE, and only with it",
  )
  .refine(
    (d) => !d.revenue || d.meter.endsWith(`_${planMeter(d.revenue.plan)}`),
    "the meter of a plan's revenue ends with the plan, e.g. PLAN_REVENUE_BASIC",
  )
  // A count of ten or twelve digits looks like a phone or an Aadhaar number.
  .superRefine(noPersonalData("statement_sha256", "quantity"));
export type UsageRecordedData = z.infer<typeof UsageRecordedData>;

export const PlanChangedData = z
  .object({
    plan_change_id: ref,
    legal_entity_id: ref,
    plan,
    sku: LicenceSku,
    effective_at: at,
    /** The quote or note that says what was charged or credited for the rest of the period. */
    proration_ref: ref.nullable(),
    catalogue_version: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/, "a catalogue version"),
  })
  .strict()
  .superRefine(noPersonalData());
export type PlanChangedData = z.infer<typeof PlanChangedData>;

/** A regulated message. `entitlement_jws` is checked against the pinned Hub key before it is applied. */
export const EntitlementChangedData = z
  .object({
    entitlement_id: ref,
    version,
    sku: LicenceSku,
    modules: z
      .array(z.string().regex(/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/, "a module id"))
      .max(200)
      .refine((m) => new Set(m).size === m.length, "a module twice"),
    /** The ceiling of each meter; a meter that is not listed has none. */
    limits: z.record(code, z.number().int().min(0).max(1e15)),
    start: at,
    /** `null`: until it is changed. */
    end: at.nullable(),
    /**
     * The licence is over from this version on, without an end date (PR-OH-57). Left out: it goes
     * on. Such a version names no module and no meter above 0.
     */
    state: z.literal("OVER").optional(),
    contract_ref: ref,
    entitlement_jws: compactJws(65_536),
  })
  .strict()
  .refine((d) => d.end === null || Date.parse(d.end) > Date.parse(d.start), "ends before it starts")
  .refine(
    (d) =>
      d.state !== "OVER" ||
      (d.modules.length === 0 && Object.values(d.limits).every((n) => n === 0)),
    "a licence that is over names no module and no meter above 0",
  )
  .superRefine(noPersonalData("entitlement_jws"))
  .superRefine((d, ctx) => noPersonalData()({ meters: Object.keys(d.limits) }, ctx));
export type EntitlementChangedData = z.infer<typeof EntitlementChangedData>;

/** A regulated message: a tax invoice, or a credit note with the amounts it takes back. */
export const InvoiceIssuedData = z
  .object({
    invoice_no: invoiceNo,
    document_type: z.enum(["TAX_INVOICE", "CREDIT_NOTE"]),
    supplier_gstin: gstin,
    /** `null` for a customer without a registration. */
    recipient_gstin: gstin.nullable(),
    /** The GST state code, e.g. `27`. */
    place_of_supply: z.string().regex(/^[0-9]{2}$/, "a GST state code"),
    /** [VERIFY] The services code: `99` and two to four digits. */
    sac: z.string().regex(/^99[0-9]{2,4}$/, "a SAC"),
    taxable_value_paise: paise,
    gst: z.object({ cgst_paise: paise, sgst_paise: paise, igst_paise: paise }).strict(),
    /** Where e-invoicing applies. */
    irn: sha256.nullable(),
    /** The signed QR code's content, as the invoice portal answers it. */
    qr: compactJws(8192).nullable(),
    due_date: date.nullable(),
    document_ref: ref,
  })
  .strict()
  .refine(
    ({ gst: g }) => g.cgst_paise === g.sgst_paise && (g.igst_paise === 0 || g.cgst_paise === 0),
    "either IGST, or CGST and SGST in equal parts",
  )
  .refine((d) => (d.irn === null) === (d.qr === null), "an IRN and its QR go together")
  .superRefine(noPersonalData("invoice_no", "supplier_gstin", "recipient_gstin", "irn", "qr"));
export type InvoiceIssuedData = z.infer<typeof InvoiceIssuedData>;

/** What was paid for: an invoice by its number, or a subscription by its id. */
const paidFor = {
  ref_kind: z.enum(["INVOICE", "SUBSCRIPTION"]),
  ref: z.string().regex(/^[A-Za-z0-9_.:/-]{1,128}$/, "an invoice number or a subscription id"),
};
const invoiceRef = (d: { ref_kind: string; ref: string }) =>
  d.ref_kind !== "INVOICE" || invoiceNo.safeParse(d.ref).success;

/** A subscription's id is read for personal data; an invoice number may be ten digits. */
const paidForIsClean = (d: { ref_kind: string; ref: string }, ctx: z.RefinementCtx) => {
  if (d.ref_kind !== "INVOICE") noPersonalData()({ ref: d.ref }, ctx);
};

export const PAYMENT_METHOD_CLASSES = [
  "CARD",
  "UPI",
  "NETBANKING",
  "WALLET",
  "EMI",
  "OTHER",
] as const;

/** A regulated message, sent only after the Hub checked the webhook and read the payment itself. */
export const SubscriptionPaymentReceivedData = z
  .object({
    ...paidFor,
    amount_paise: paise.min(1),
    method_class: z.enum(PAYMENT_METHOD_CLASSES),
    razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/, "a Razorpay payment id"),
    captured_at: at,
  })
  .strict()
  .refine(invoiceRef, "an invoice number (rule 46)")
  .superRefine(noPersonalData("ref", "razorpay_payment_id"))
  .superRefine(paidForIsClean);
export type SubscriptionPaymentReceivedData = z.infer<typeof SubscriptionPaymentReceivedData>;

/** The `dunning_stage` that ends a notice. */
export const DUNNING_OVER = "NONE";

export const SubscriptionPaymentFailedData = z
  .object({
    ...paidFor,
    attempt: z.number().int().min(1).max(1000),
    /** A class such as `DECLINED`, `MANDATE_FAILED` or `SUBSCRIPTION_HALTED`; never the bank's text. */
    reason_class: code,
    /** When it is tried again, in order; empty: not again. */
    retry_schedule: z.array(at).max(20),
    /**
     * Where the reminders for this debt stand. An open code: a consumer shows an unknown one as a
     * stage that is open. `NONE` (`DUNNING_OVER`) says that no reminder is open any more, and the
     * consumer ends its notice on it. The stage is in the key, so such a message is no repeat of the
     * one before it with the same `attempt` (#388; R1-D-704).
     */
    dunning_stage: code.optional(),
  })
  .strict()
  .refine(invoiceRef, "an invoice number (rule 46)")
  .refine(
    (d) => d.retry_schedule.every((x, i, a) => i === 0 || Date.parse(x) > Date.parse(a[i - 1]!)),
    "the tries are in order",
  )
  .superRefine(noPersonalData("ref"))
  .superRefine(paidForIsClean);
export type SubscriptionPaymentFailedData = z.infer<typeof SubscriptionPaymentFailedData>;

/** §6.27's idempotency keys; where it has the tenant in the key, `billingIdempotencyKey` adds it. */
export const BILLING_EVENTS = Object.freeze({
  UsageRecorded: domainEventSpec("billing", "UsageRecorded", UsageRecordedData, [
    "meter",
    "period",
    "statement_version",
  ]),
  PlanChanged: domainEventSpec("billing", "PlanChanged", PlanChangedData, ["plan_change_id"]),
  EntitlementChanged: domainEventSpec("billing", "EntitlementChanged", EntitlementChangedData, [
    "entitlement_id",
    "version",
  ]),
  InvoiceIssued: domainEventSpec("billing", "InvoiceIssued", InvoiceIssuedData, ["invoice_no"]),
  SubscriptionPaymentReceived: domainEventSpec(
    "billing",
    "SubscriptionPaymentReceived",
    SubscriptionPaymentReceivedData,
    ["razorpay_payment_id"],
  ),
  SubscriptionPaymentFailed: domainEventSpec(
    "billing",
    "SubscriptionPaymentFailed",
    SubscriptionPaymentFailedData,
    ["ref", "attempt"],
    // §6.27 as of Specification v1.7: `dunning_stage` where it is given.
    ["dunning_stage"],
  ),
});
export type BillingEventName = keyof typeof BILLING_EVENTS;

const WITH_TENANT: readonly BillingEventName[] = [
  "UsageRecorded",
  "PlanChanged",
  "EntitlementChanged",
];

/** The key of one event, e.g. `tenantid=…|meter=…|period=…|statement_version=1`. */
export function billingIdempotencyKey(
  name: BillingEventName,
  tenantId: string,
  data: Readonly<Record<string, unknown>>,
): string {
  const key = domainIdempotencyKey(BILLING_EVENTS[name], data);
  if (!WITH_TENANT.includes(name)) return key;
  if (!tenantId) throw new RangeError("the envelope's tenantid is missing");
  return `tenantid=${tenantId}|${key}`;
}
