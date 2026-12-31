// PAYMENTS port (IPB-01 §01.4.4.2; PL2 plan §8, PL2-D-08 to PL2-D-10). Hosted or tokenised
// checkout only (PCI DSS SAQ A); card data never touches Infrabyx. Payment metadata is REGULATED
// and stays in India (RBI/2017-18/153, P-13). This port never computes invoices (OH8 is the billing
// engine of record) and never moves money out (PAYOUTS is a separate port).
import { z } from "zod";
import { PortError } from "../errors.js";
import type {
  AdapterDescriptor,
  IdempotencyLookup,
  LookupResult,
  Port,
  PortCall,
} from "./common.js";
import { CURRENCY_CODES, type CurrencyCode } from "./currency.js";
import { MoneyAuthorisation } from "./money.js";
import { classed } from "./payload-class.js";

const regulated = <T extends z.ZodType>(s: T): T => classed(s, "REGULATED");
const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");

/** Amount in minor units (paise): a safe integer above zero; never a float (P-04). */
export const AmountMinor = z
  .number()
  .int()
  .positive()
  .refine(Number.isSafeInteger, "amount must be a safe integer");

/** A payment page is in INR (P-04). An order names its currency (`CURRENCY_CODES`). */
export const Currency = z.literal("INR");

export const OrderSpec = z.object({
  /** In the smallest unit of `currency`: paise, cents; whole yen (`CURRENCY_DECIMALS`). */
  amountMinor: regulated(AmountMinor),
  /** One that the adapter takes (`descriptor.currencies`, else INR only); another is refused. */
  currency: regulated(z.enum(CURRENCY_CODES)),
  /** Our customer reference (an ID, never a name or contact detail). */
  customerRef: regulated(z.string().min(1)),
  notes: internal(z.record(z.string(), z.string()).optional()),
  /**
   * When the order stops being payable (PR-UDF-120 (1)), an instant with its offset. Absent: the
   * gateway's own rule, as before. A payment captured after it is still reported by the webhook and
   * the reconciliation, never dropped: whether to keep or refund it is the caller's decision.
   */
  expiresAt: internal(z.iso.datetime({ offset: true }).optional()),
});
export type OrderSpec = z.infer<typeof OrderSpec>;

export const RefundSpec = z.object({
  paymentId: regulated(z.string().min(1)),
  amountMinor: regulated(AmountMinor),
  reason: internal(z.string().min(1).max(255)),
  /** Approved maker-checker request for `payments.refund` (R3, P-07). */
  approvalRef: internal(z.string().min(1)),
});
export type RefundSpec = z.infer<typeof RefundSpec>;

/**
 * A payment page that the gateway hosts, for one amount, reached by its address (PR-OH-41; R1-D-645).
 * For a payment that starts outside our own pages, such as an invoice in a message.
 */
export const PaymentPageSpec = z
  .object({
    amountMinor: regulated(AmountMinor),
    currency: regulated(Currency),
    /** Our customer reference (an id, never a name or contact detail). */
    customerRef: regulated(z.string().min(1).max(120)),
    /** What the payer reads on the page, e.g. the invoice number. No personal data. */
    description: internal(z.string().min(1).max(255)),
    /** Where the browser goes after the payment. It is no proof of a payment. */
    returnUrl: internal(
      z
        .url({ protocol: /^https$/ })
        .max(2048)
        .optional(),
    ),
    expiresAt: internal(z.iso.datetime({ offset: true }).optional()),
    notes: internal(z.record(z.string(), z.string()).optional()),
  })
  .strict();
export type PaymentPageSpec = z.infer<typeof PaymentPageSpec>;

export type PaymentPageState = "open" | "partly_paid" | "paid" | "expired" | "cancelled";

export interface PaymentPage {
  pageId: string;
  adapter: string;
  /** On one of the adapter's `checkoutHosts`. Open it as a page of its own, never in a frame. */
  url: string;
  amountMinor: number;
  currency: "INR";
  state: PaymentPageState;
  reference: string;
  expiresAt?: string;
  /** The captured payments on it: what a refund and `SubscriptionPaymentReceived` need. */
  paymentIds: string[];
}

export type PaymentStatus =
  | "created"
  | "attempted"
  | "authorized"
  | "captured"
  | "failed"
  | "refunded"
  | "partially_refunded";

export interface Order {
  orderId: string;
  /** Adapter that owns the order; in-flight orders complete on it (P-08). */
  adapter: string;
  amountMinor: number;
  currency: CurrencyCode;
  status: PaymentStatus;
  /** Our reference sent to the PA (Razorpay `receipt`); a reference, not a uniqueness guarantee (PL2-D-08). */
  reference: string;
  /** The expiry the order was made with, when one was set (PR-UDF-120). */
  expiresAt?: string;
}

/** Why an order takes no checkout any more (`meta.reason` of `IPB-PORT-001`). */
export const ORDER_EXPIRED = "order_expired";
/** Somebody has paid the order (`meta.reason` of `IPB-PORT-001`). */
export const ORDER_PAID = "order_paid";

/** What the gateway answers to `cancelOrder` (PR-UDF-175). */
export interface OrderCancellation {
  orderId: string;
  adapter: string;
  /**
   * `closed`: nobody can start a payment on it any more. `closing`: the gateway took the request and is
   * still at work, so a payment can still come in; ask again until it is `closed`.
   */
  state: "closed" | "closing";
}

/** Refuses, definitely, an order whose expiry has passed. */
export function assertNotExpired(
  adapter: string,
  expiresAt: string | undefined,
  now: number,
): void {
  if (expiresAt !== undefined && !(Date.parse(expiresAt) > now))
    throw new PortError("IPB-PORT-001", "PAYMENTS", {
      adapter,
      detail: "the order has expired",
      meta: { reason: ORDER_EXPIRED, definite: true },
    });
}

/**
 * Refuses a checkout URL that is not HTTPS on exactly one of the hosts its adapter publishes
 * (PR-UDF-120 (2)): an open redirect would send the customer to somebody else's payment page.
 */
export function assertCheckoutUrl(
  descriptor: Pick<AdapterDescriptor, "adapter" | "checkoutHosts">,
  url: string,
): void {
  let u: URL | null = null;
  try {
    u = new URL(url);
  } catch {
    // refused below
  }
  if (
    !u ||
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !descriptor.checkoutHosts?.includes(u.hostname)
  )
    throw new PortError("IPB-SEC-018", "PAYMENTS", {
      adapter: descriptor.adapter,
      detail: "the checkout page is not on a host this adapter publishes",
      meta: { reason: "checkout_host" },
    });
}

export interface Refund {
  refundId: string;
  paymentId: string;
  amountMinor: number;
  status: "pending" | "processed" | "failed";
}

/**
 * How a payment stands that the payer's bank asks back (PR-EQ-1007 (2)). `action_required`: a person
 * answers at the provider's own page, before `respondBy`. `unknown`: the provider said something new, so a
 * person looks. `closed`: it ended without a winner, for example a suspicion of fraud that was explained or
 * paid back. After `won` the bank can ask once more, under the same or another id.
 */
export const PAYMENT_DISPUTE_STATES = [
  "action_required",
  "under_review",
  "won",
  "lost",
  "accepted",
  "closed",
  "unknown",
] as const;
export type PaymentDisputeState = (typeof PAYMENT_DISPUTE_STATES)[number];

/** Never the payer's name, contact details or the provider's free text. */
export interface PaymentDispute {
  disputeId: string;
  state: PaymentDisputeState;
  /** The last moment for an answer, when the provider names one. No answer means that the money is lost. */
  respondBy?: string;
  /** The code of the reason, as the card network or the provider names it. */
  reasonCode?: string;
}

export interface PaymentEvent {
  /** Vendor event id used for inbox de-duplication (Razorpay `x-razorpay-event-id`, P-09). */
  vendorEventId: string;
  type:
    | "payment.captured"
    | "payment.failed"
    | "refund.processed"
    | "refund.failed"
    | "mandate.updated"
    /** A subscription's cycle was paid (with the payment and its amount). */
    | "subscription.charged"
    /** A cycle's payment failed and is tried again. */
    | "subscription.pending"
    /** Every try failed: nothing is charged until somebody acts. */
    | "subscription.halted"
    /** A payment page changed: read its state (`paymentPage`). The payment has an event of its own. */
    | "payment_page.updated"
    /**
     * A bank asks a payment back, or that changed: read `dispute`. `amountMinor` is what it asks for. A
     * message alone: the port has no call to answer it (owner, 31 Dec 2026; R1-D-804).
     */
    | "payment.disputed"
    | "other";
  orderId?: string;
  paymentId?: string;
  /** For `subscription.*` and `mandate.updated`: the mandate id `createMandate` answered. */
  subscriptionId?: string;
  /** For `payment_page.updated`. */
  pageId?: string;
  /** For `payment.disputed`. */
  dispute?: PaymentDispute;
  amountMinor?: number;
  /** The currency of `amountMinor`, when it is not INR (PR-EQ-1001). Absent: INR. */
  currency?: CurrencyCode;
  /** Method category only (P-10): never card, VPA or account values. */
  method?: "card" | "upi" | "netbanking" | "wallet" | "emi" | "other";
  at: string;
}

/** Technical outcome counted by the failover success rate (P-08); customer and issuer declines are not. */
export type PaTechnicalOutcome = "ok" | "api_error" | "timeout" | "gateway_failure";

/** Where a settlement comes from: the payment gateway's payout to us, or an NPCI settlement. */
export const SETTLEMENT_SOURCES = ["gateway", "npci"] as const;
export type SettlementSource = (typeof SETTLEMENT_SOURCES)[number];

const PaiseAmount = z
  .number()
  .int()
  .nonnegative()
  .refine(Number.isSafeInteger, "amount must be a safe integer");

/**
 * One settlement credited to the settlement account (Finbyx PR-FBX-34 (2), R1-D-80), for three-way
 * reconciliation against the bank statement (DISBURSEMENT_RAIL `statementLines`) and our ledger.
 * All amounts are integer paise; `netMinor` is `grossMinor - feesMinor - taxMinor +
 * adjustmentsMinor` exactly.
 */
export const SettlementLine = z
  .object({
    settlementId: regulated(z.string().min(1).max(120)),
    source: internal(z.enum(SETTLEMENT_SOURCES)),
    /** The bank transfer's UTR, once the settlement is paid out to the account. */
    utr: regulated(z.string().min(1).max(64).nullable()),
    grossMinor: regulated(PaiseAmount),
    feesMinor: regulated(PaiseAmount),
    /** GST on the fees. */
    taxMinor: regulated(PaiseAmount),
    /** Refunds, chargebacks, reserves or other adjustments, signed; absent when none. */
    adjustmentsMinor: regulated(z.number().int().refine(Number.isSafeInteger)).optional(),
    netMinor: regulated(z.number().int().refine(Number.isSafeInteger)),
    settledOn: internal(z.iso.date()),
  })
  .strict()
  .refine(
    (l) => l.netMinor === l.grossMinor - l.feesMinor - l.taxMinor + (l.adjustmentsMinor ?? 0),
    "net is gross less fees and tax, plus adjustments",
  );
export type SettlementLine = z.infer<typeof SettlementLine>;

/**
 * One entry of a settlement (PR-OH-43): a payment, a refund or an adjustment with what it added or
 * took. `netMinor` is signed. All of a settlement's entries add up to what the bank received.
 */
export interface SettlementEntry {
  settlementId: string;
  /** The bank transfer's reference, once paid out. */
  utr: string | null;
  entryId: string;
  kind: "payment" | "refund" | "transfer" | "adjustment" | "other";
  amountMinor: number;
  /** Without the tax on it. */
  feeMinor: number;
  /** GST on the fee. */
  taxMinor: number;
  netMinor: number;
  /** For a refund: the payment it belongs to; for a payment: itself. */
  paymentId?: string;
  orderId?: string;
  /** Our reference of the order (`Order.reference`). */
  orderReference?: string;
  settledOn: string;
}

export interface ReconcileReport {
  from: string;
  to: string;
  payments: number;
  refunds: number;
  settlements: number;
  differences: Array<{ ref: string; kind: string; ours?: number; theirs?: number }>;
  /**
   * The settlements in the range as typed lines (PR-FBX-34 (2)); optional, so adapters that only
   * count settlements stay valid. One line for each that was paid out and whose entries add up; one
   * that does not add up is in `differences` as `settlement_mismatch`.
   */
  settlementLines?: SettlementLine[];
}

/**
 * Mandate channels (Finbyx PR-FBX-29, R1-D-52): eNACH by net banking, debit card or Aadhaar, UPI
 * AutoPay, and physical NACH through the sponsor bank. IPB-01 puts mandates on PAYMENTS
 * (`createMandate`); the lifecycle below is optional on the port and no adapter provides it until
 * the owner approves one (locked list: money movement).
 */
export const MANDATE_CHANNELS = [
  "ENACH_NETBANKING",
  "ENACH_DEBIT_CARD",
  "ENACH_AADHAAR",
  "UPI_AUTOPAY",
  "PHYSICAL_NACH",
] as const;
export type MandateChannel = (typeof MANDATE_CHANNELS)[number];

export const MandateRegistration = z
  .object({
    customerRef: regulated(z.string().min(1).max(120)),
    channel: internal(z.enum(MANDATE_CHANNELS)),
    /** The debit ceiling per presentation, in paise. */
    maxAmountMinor: regulated(AmountMinor),
    frequency: internal(z.enum(["ADHOC", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"])),
    startDate: internal(z.iso.date()),
    endDate: internal(z.iso.date()).optional(),
    /** The debtor account by reference (the product's verified bank account id). */
    debtorAccountRef: regulated(z.string().min(1).max(120)),
    /** For physical NACH: the signed mandate form in STORAGE. */
    formRef: regulated(z.string().min(1).max(1024)).optional(),
    authorisation: MoneyAuthorisation,
  })
  .strict()
  .refine((m) => m.channel !== "PHYSICAL_NACH" || m.formRef, "physical NACH needs the signed form")
  .refine((m) => !m.endDate || m.endDate > m.startDate, "the end date is after the start date");

/**
 * The one approval action for mandates (owner answer #100's gap, 4 Nov 2026; R1-D-66): register,
 * amend and cancel each need an approved maker-checker request on `payments.mandate.change` whose
 * payload is the `MandateApprovalSubject`. The mandate adapter verifies it against the approvals
 * engine before any vendor call and consumes it once; the product's own maker-checker still runs
 * first (defence in depth).
 */
export const MANDATE_APPROVAL_ACTION = "payments.mandate.change";
/** The lowest risk class a mandate approval may carry (money movement: dual control, IPB-02). */
export const MANDATE_APPROVAL_MIN_RISK = "R3";

/** What a mandate approval allows: one operation on one mandate for one ceiling in paise. */
export const MandateApprovalSubject = z
  .object({
    operation: internal(z.enum(["register", "amend", "cancel"])),
    /**
     * Register: the registration's idempotency key (the mandate has no vendor id yet). Amend and
     * cancel: the vendor's mandate id.
     */
    mandate: internal(z.string().min(3).max(128)),
    /** The ceiling in paise: the new one to register or amend to, the current one to cancel. */
    maxAmountMinor: regulated(AmountMinor),
  })
  .strict();
export type MandateApprovalSubject = z.infer<typeof MandateApprovalSubject>;

/**
 * The approvals engine's side of a mandate call (`ApprovalsEngine.mandateVerifier` in
 * `@infrabyx/tenancy`). `consume` refuses unless the request is on `MANDATE_APPROVAL_ACTION`,
 * approved and past its delay, not yet consumed, in the same tenant, and its subject equals
 * `subject` exactly; then it marks the request executed (consumed) in the same transaction and
 * ledgers it. A refusal never reaches the vendor.
 */
export interface MandateApprovalVerifier {
  consume(input: {
    tenantId: string;
    approvalRef: string;
    subject: MandateApprovalSubject;
  }): Promise<void>;
}

export type MandateState =
  | "initiated"
  | "pending_customer"
  | "pending_bank"
  | "active"
  | "rejected"
  | "paused"
  | "cancelled"
  | "expired";

export interface Mandate {
  mandateId: string;
  channel: MandateChannel;
  state: MandateState;
  /** NPCI's Unique Mandate Reference Number, once the bank registers it. */
  umrn: string | null;
  maxAmountMinor: number;
  /** Where the customer authorises (eNACH, UPI AutoPay); null for physical NACH. */
  authorisationUrl: string | null;
  rejectionReason: string | null;
  vendorRef: string;
  adapter: string;
}

/** The mandate lifecycle a PAYMENTS adapter may add (`capabilities.registerMandate`). */
export interface MandateLifecycle {
  /** Authorises future debits: a money-moving call (`assertMoneyCall` first). */
  registerMandate(
    spec: z.infer<typeof MandateRegistration>,
    idempotencyKey: string,
    call?: PortCall,
  ): Promise<Mandate>;
  mandateStatus(mandateId: string): Promise<Mandate>;
  cancelMandate(
    mandateId: string,
    reason: string,
    authorisation: z.infer<typeof MoneyAuthorisation>,
    idempotencyKey: string,
  ): Promise<Mandate>;
}

/** Hosted payment pages, where an adapter has them and the product turned them on (PR-OH-41). */
export interface PaymentPages {
  /** The same key answers the same page; with another amount it is a conflict. */
  createPaymentPage(
    spec: PaymentPageSpec,
    idempotencyKey: string,
    call?: PortCall,
  ): Promise<PaymentPage>;
  paymentPage(pageId: string): Promise<PaymentPage>;
  /** Nobody can pay on it any more. A page that is paid is refused (`page_paid`). */
  cancelPaymentPage(pageId: string): Promise<PaymentPage>;
}

export interface PaymentsPort
  extends Port, IdempotencyLookup, Partial<MandateLifecycle>, Partial<PaymentPages> {
  createOrder(spec: OrderSpec, idempotencyKey: string, call?: PortCall): Promise<Order>;
  createCheckoutSession(
    orderId: string,
    returnUrls: { success: string; cancel: string },
  ): Promise<{
    sessionRef: string;
    /** On one of the adapter's `checkoutHosts`; the router refuses any other. */
    url?: string;
    /** The order's expiry, when one was set: a page of your own stops offering payment at it. */
    expiresAt?: string;
  }>;
  /**
   * Closes an open order before its end, so that nobody can pay on it any more (PR-UDF-175). Only where
   * the gateway has such a call and the product turned it on: `capabilities.cancelOrder` says so, and
   * otherwise the router refuses with `unsupported`. Ask the gateway that made the order (`portFor` with
   * `Order.adapter`). It may be called again; an order that ended by itself is `closed` too, and one that
   * is paid is refused (`order_paid`). A payment that was under way can still arrive by webhook.
   */
  cancelOrder?(orderId: string): Promise<OrderCancellation>;
  /** Checkout-return signature check; the final state still comes from a webhook or a server fetch (P-09). */
  verifySignature(payload: Readonly<Record<string, string>>): Promise<boolean>;
  capture(paymentId: string, amountMinor: number): Promise<void>;
  /** Checks the PA's own refund list at execution time before refunding (P-07). */
  refund(spec: RefundSpec, idempotencyKey: string, call?: PortCall): Promise<Refund>;
  createMandate(
    spec: { customerRef: string; planRef: string; maxAmountMinor: number },
    idempotencyKey: string,
    call?: PortCall,
  ): Promise<{ mandateId: string }>;
  verifyWebhook(
    rawBody: Uint8Array,
    headers: Readonly<Record<string, string>>,
  ): Promise<PaymentEvent[]>;
  /** Read-only; never corrects anything (P-11). */
  reconcile(range: { from: string; to: string }): Promise<ReconcileReport>;
  /** Read-only: the entries of every settlement paid out on one day (India's date; PR-OH-43). */
  settlementEntries?(day: string): Promise<SettlementEntry[]>;
  /**
   * Read-only: whether the refund with this idempotency key was made on this payment (PR-OH-43), for
   * one whose outcome is unknown. `lookup("refund", key)` cannot say it without the payment.
   *
   * `absent` means that the gateway's list has none at this moment. A refund that was asked for just
   * before may still appear, so `absent` is never a reason to refund again under a new key: a person
   * looks at the payment at the gateway first (P-07).
   */
  findRefund?(paymentId: string, idempotencyKey: string): Promise<LookupResult<Refund>>;
}

/**
 * Minor units to a decimal string with integer arithmetic only (P-04): 12345 → "123.45".
 * Cashfree takes rupees as a decimal; never divide a float.
 */
export function minorToDecimal(amountMinor: number, exponent = 2): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0)
    throw new PortError("IPB-PORT-001", "PAYMENTS", {
      detail: "amount must be a non-negative safe integer",
    });
  const v = BigInt(amountMinor);
  const base = 10n ** BigInt(exponent);
  const whole = v / base;
  const frac = (v % base).toString().padStart(exponent, "0");
  return exponent === 0 ? whole.toString() : `${whole}.${frac}`;
}

/** Decimal string to minor units, refusing anything that is not exact (P-04 exact-equality check). */
export function decimalToMinor(value: string, exponent = 2): number {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m)
    throw new PortError("IPB-PORT-001", "PAYMENTS", { detail: `not a decimal amount: ${value}` });
  const frac = m[2] ?? "";
  if (frac.length > exponent && /[^0]/.test(frac.slice(exponent)))
    throw new PortError("IPB-PORT-001", "PAYMENTS", {
      detail: `more than ${exponent} decimals: ${value}`,
    });
  const minor =
    BigInt(m[1] as string) * 10n ** BigInt(exponent) +
    BigInt((frac.slice(0, exponent) || "0").padEnd(exponent, "0"));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER))
    throw new PortError("IPB-PORT-001", "PAYMENTS", { detail: "amount exceeds a safe integer" });
  return Number(minor);
}
