// PAYMENTS reference `razorpay` (PL2 plan §8, P-01): Razorpay over the egress client with HTTP Basic
// auth. Hosted (Standard) Checkout only, auto-capture (P-06), IN residency, REGULATED (P-13).
// Test mode only in PL2: a live key id (`rzp_live_`) is refused outside prod/dr, a test key inside
// them except for the health probe (P-03, P-14).
// - P-05: the order `receipt` is derived from the idempotency key, and `lookup` lists orders by it.
// - P-07: a refund needs an approved R3 request for exactly its payload; at execution time the
//   payment's own refund list is read first, so a refund with our receipt is returned, not repeated,
//   and the amount may not exceed what was captured minus earlier refunds. A refund or mandate whose
//   outcome is unknown is never looked up as "absent": it stays pending for a person.
// - P-09: webhooks verify `X-Razorpay-Signature` over the raw body; checkout returns verify
//   `razorpay_signature` over `order_id|payment_id`. Client-side success is never trusted.
// - P-11: `reconcile` is read-only.
// - PR-UDF-120: Razorpay's orders have no expiry of their own [VERIFY], so `expiresAt` is kept in the
//   order's notes, no checkout opens after it, and the page passes what is left as Checkout's
//   `timeout`. A payment captured late still arrives by webhook and in `reconcile`.
// - PR-UDF-175: Razorpay's published interface of orders creates, reads and edits the notes; it has no
//   call that closes an order. So there is no `cancelOrder` here, and nothing imitates one.
// - PR-OH-41 (R1-D-645): hosted payment pages are Razorpay's payment links. Off unless `paymentPages` is
//   set, and with a test key only. No contact detail of the payer is sent, and Razorpay sends no message.
// - PR-OH-43 (R1-D-646): a settlement's entries, and lines whose entries add up to what was paid out. A
//   refused refund is looked for on the payment before it is called "not made".
// Vendor facts not yet proven against the test-mode API are marked [VERIFY] (sandbox leg).
import type { AppEnv } from "@infrabyx/contracts/env";
import { PortError } from "@infrabyx/contracts/errors";
import {
  OrderSpec,
  RefundSpec,
  assertCheckoutUrl,
  assertCurrencyTaken,
  assertNotExpired,
  PaymentPageSpec,
  SettlementLine,
  type AdapterDescriptor,
  type LookupResult,
  type Order,
  type PaymentDispute,
  type PaymentEvent,
  type PaymentPage,
  type PaymentPageState,
  type PaymentsPort,
  type PaymentStatus,
  type PortCall,
  type PortHealth,
  type ReconcileReport,
  type Refund,
  type SettlementEntry,
} from "@infrabyx/contracts/ports";
import { verifyRazorpaySignature } from "@infrabyx/crypto";
import { createEgress, type EgressResponse } from "../core/http.js";
import { header, parseJson, vendorError, webhookRefused } from "../messaging/common.js";
import {
  assertCredentialMode,
  assertNotKilled,
  assertRefundApproved,
  assertSameAmount,
  methodCategory,
  reference,
  type RefundApprovals,
} from "./common.js";

type Secret = string | (() => Promise<string> | string);
const read = async (s: Secret) => (typeof s === "string" ? s : s());

export interface RazorpayOptions {
  env: AppEnv;
  /** `PAYMENTS_RAZORPAY_KEY_ID` (not secret). */
  keyId: string;
  /** `secrets/<env>/payments/razorpay/key_secret` */
  keySecret: Secret;
  /** `secrets/<env>/payments/razorpay/webhook_secret` */
  webhookSecret: Secret;
  /** PL1 approvals engine view for refunds (P-07). */
  approvals?: RefundApprovals;
  /** `kill.payments` (P-12). */
  killed?: () => boolean | Promise<boolean>;
  /** The production health probe's separate test-mode credential (P-14). */
  healthProbe?: boolean;
  /** Hosted payment pages (payment links). Off by default; refused with a live key (R1-D-645). */
  paymentPages?: boolean;
  /** `reconcile` also answers `settlementLines`, one more read for each day with a settlement. */
  settlementLines?: boolean;
  /** UPI AutoPay / eNACH: billing cycles of a mandate (default 120) [VERIFY]. */
  mandateTotalCount?: number;
  /** Our side of reconciliation: orders we believe were paid in the range. */
  ours?: (range: {
    from: string;
    to: string;
  }) => Promise<Array<{ orderId: string; amountMinor: number }>>;
  /** Tests only: the Razorpay stub. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
  now?: () => number;
}

const BASE = "https://api.razorpay.com/v1";
/** The most pages of one list that are read: 10,000 payments, or 100,000 settlement entries. */
const MAX_PAGES = 100;
const ORDER_STATUS: Readonly<Record<string, PaymentStatus>> = {
  created: "created",
  attempted: "attempted",
  paid: "captured",
};
const REFUND_STATUS: Readonly<Record<string, Refund["status"]>> = {
  pending: "pending",
  processed: "processed",
  failed: "failed",
};
const EVENTS: Readonly<Record<string, PaymentEvent["type"]>> = {
  "payment.captured": "payment.captured",
  "order.paid": "payment.captured",
  "payment.failed": "payment.failed",
  "refund.processed": "refund.processed",
  "refund.failed": "refund.failed",
  "subscription.charged": "subscription.charged",
  "subscription.pending": "subscription.pending",
  "subscription.halted": "subscription.halted",
};
/**
 * [RAZORPAY, "Disputes Webhook Events"] The end of `payment.dispute.<...>`. `action_required` is sent when the
 * proof was not enough; the status of the dispute is `open` then, as after `created`.
 */
const DISPUTE_STATE: Readonly<Record<string, PaymentDispute["state"]>> = {
  created: "action_required",
  action_required: "action_required",
  under_review: "under_review",
  won: "won",
  lost: "lost",
  closed: "closed",
};
const DISPUTE = "payment.dispute.";
/** [VERIFY] `issued` is what a UPI link starts with. */
const PAGE_STATE: Readonly<Record<string, PaymentPageState>> = {
  created: "open",
  issued: "open",
  partially_paid: "partly_paid",
  paid: "paid",
  expired: "expired",
  cancelled: "cancelled",
};
/** [VERIFY] The host of a payment link's `short_url`. */
const PAGE_HOST = "rzp.io";
const ENTRY_KINDS = ["payment", "refund", "transfer", "adjustment"] as const;

interface RzpOrder {
  id: string;
  amount: number;
  currency: string;
  receipt?: string;
  status: string;
  /** An empty array when there are none. */
  notes?: Record<string, string> | unknown[];
}
interface RzpRefund {
  id: string;
  payment_id: string;
  amount: number;
  receipt?: string | null;
  status: string;
}
interface RzpPayment {
  id: string;
  order_id?: string;
  amount: number;
  amount_refunded?: number;
  status: string;
  method?: string;
  created_at?: number;
}

interface RzpDispute {
  id: string;
  payment_id?: string;
  amount?: number;
  currency?: string;
  reason_code?: string;
  /** Seconds since 1970. */
  respond_by?: number;
}

interface RzpLink {
  id: string;
  amount: number;
  currency: string;
  reference_id?: string;
  short_url: string;
  status: string;
  expire_by?: number;
  payments?: Array<{ payment_id?: string; status?: string }> | null;
}
interface RzpSettlement {
  id: string;
  amount: number;
  status: string;
  fees?: number;
  tax?: number;
  utr?: string | null;
  created_at: number;
}
interface RzpEntry {
  entity_id: string;
  type: string;
  debit: number;
  credit: number;
  amount: number;
  currency: string;
  /** The tax is part of it. */
  fee: number;
  tax: number;
  settled: boolean;
  settled_at: number;
  settlement_id: string | null;
  settlement_utr?: string | null;
  payment_id?: string | null;
  order_id?: string | null;
  order_receipt?: string | null;
}

const EXPIRY_NOTE = "ipb_expires_at";
const expiryOf = (o: RzpOrder): string | undefined =>
  Array.isArray(o.notes) ? undefined : o.notes?.[EXPIRY_NOTE];

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);
/** The date in India of a time in seconds. */
const indiaDay = (s: number) => new Date((s + 19_800) * 1000).toISOString().slice(0, 10);
const sum = (n: readonly number[]) => n.reduce((a, b) => a + b, 0);

export class RazorpayPayments implements PaymentsPort {
  readonly descriptor: AdapterDescriptor;
  private readonly egress;

  constructor(private readonly o: RazorpayOptions) {
    this.descriptor = {
      port: "PAYMENTS",
      adapter: "razorpay",
      residency: "IN",
      maxDataClass: "REGULATED",
      capabilities: { cancelOrder: "unsupported" },
      checkoutHosts: [
        "api.razorpay.com",
        "checkout.razorpay.com",
        ...(o.paymentPages ? [PAGE_HOST] : []),
      ],
    };
    const mode = o.keyId.startsWith("rzp_live_")
      ? "live"
      : o.keyId.startsWith("rzp_test_")
        ? "test"
        : null;
    if (!mode)
      throw new PortError("IPB-PORT-005", "PAYMENTS", {
        adapter: "razorpay",
        detail: "the key id is neither a test nor a live Razorpay key id",
      });
    assertCredentialMode(this.descriptor, o.env, mode, { healthProbe: o.healthProbe === true });
    if (o.paymentPages && mode === "live")
      throw new PortError("IPB-PORT-005", "PAYMENTS", {
        adapter: "razorpay",
        detail: "payment pages are for a test key only, until the owner allows them (R1-D-645)",
      });
    this.egress = createEgress({
      port: "PAYMENTS",
      adapter: "razorpay",
      allow: ["api.razorpay.com"],
      ...(o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
  }

  private async call(method: string, path: string, body?: unknown): Promise<EgressResponse> {
    const auth = Buffer.from(`${this.o.keyId}:${await read(this.o.keySecret)}`).toString("base64");
    return this.egress(`${(this.o.baseUrl ?? BASE).replace(/\/$/, "")}${path}`, {
      method,
      headers: {
        authorization: `Basic ${auth}`,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  private async json<T>(method: string, path: string, what: string, body?: unknown): Promise<T> {
    const r = await this.call(method, path, body);
    if (r.status >= 300) throw vendorError("PAYMENTS", "razorpay", r.status, what);
    return r.json<T>();
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private order(o: RzpOrder, ours?: number): Order {
    if (o.currency !== "INR")
      throw new PortError("IPB-PORT-002", "PAYMENTS", {
        adapter: "razorpay",
        detail: `unexpected currency ${o.currency}`,
      });
    if (ours !== undefined) assertSameAmount(this.descriptor, ours, o.amount);
    const expiresAt = expiryOf(o);
    return {
      orderId: o.id,
      adapter: "razorpay",
      amountMinor: o.amount,
      currency: "INR",
      status: ORDER_STATUS[o.status] ?? "created",
      reference: o.receipt ?? "",
      ...(expiresAt ? { expiresAt } : {}),
    };
  }

  async createOrder(spec: OrderSpec, idempotencyKey: string, _call?: PortCall): Promise<Order> {
    await assertNotKilled(this.descriptor, this.o.killed, "createOrder");
    const s = OrderSpec.parse(spec);
    assertCurrencyTaken(this.descriptor, s.currency);
    assertNotExpired("razorpay", s.expiresAt, this.now());
    const receipt = reference("ipb_", idempotencyKey);
    const o = await this.json<RzpOrder>("POST", "/orders", "createOrder", {
      amount: s.amountMinor,
      currency: s.currency,
      receipt,
      notes: {
        ...s.notes,
        ipb_customer: s.customerRef,
        ...(s.expiresAt ? { [EXPIRY_NOTE]: s.expiresAt } : {}),
      },
    });
    return {
      ...this.order(o, s.amountMinor),
      ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}),
    };
  }

  async createCheckoutSession(
    orderId: string,
    returnUrls: { success: string; cancel: string },
  ): Promise<{ sessionRef: string; url?: string; expiresAt?: string }> {
    await assertNotKilled(this.descriptor, this.o.killed, "createCheckoutSession");
    for (const u of [returnUrls.success, returnUrls.cancel])
      if (new URL(u).protocol !== "https:")
        throw new PortError("IPB-SEC-018", "PAYMENTS", {
          adapter: "razorpay",
          detail: "return URLs must be HTTPS",
        });
    const o = await this.json<RzpOrder>("GET", `/orders/${encodeURIComponent(orderId)}`, "order");
    if (o.status === "paid")
      throw new PortError("IPB-PORT-001", "PAYMENTS", {
        adapter: "razorpay",
        detail: "the order is already paid",
        meta: { reason: "order_paid", definite: true },
      });
    const expiresAt = expiryOf(o);
    assertNotExpired("razorpay", expiresAt, this.now());
    // Standard Checkout opens on the browser with key id and order id (hosted, SAQ A).
    return { sessionRef: o.id, ...(expiresAt ? { expiresAt } : {}) };
  }

  async verifySignature(payload: Readonly<Record<string, string>>): Promise<boolean> {
    const order = payload.razorpay_order_id;
    const payment = payload.razorpay_payment_id;
    const sig = payload.razorpay_signature;
    if (!order || !payment || !sig) return false;
    return verifyRazorpaySignature(
      await read(this.o.keySecret),
      new TextEncoder().encode(`${order}|${payment}`),
      sig,
    );
  }

  async capture(paymentId: string, amountMinor: number): Promise<void> {
    const p = await this.json<RzpPayment>(
      "POST",
      `/payments/${encodeURIComponent(paymentId)}/capture`,
      "capture",
      { amount: amountMinor, currency: "INR" },
    );
    assertSameAmount(this.descriptor, amountMinor, p.amount);
  }

  async refund(spec: RefundSpec, idempotencyKey: string, _call?: PortCall): Promise<Refund> {
    await assertNotKilled(this.descriptor, this.o.killed, "refund");
    const s = RefundSpec.parse(spec);
    await assertRefundApproved(this.descriptor, this.o.approvals, s, this.o.now);
    const receipt = reference("ipb_rf_", idempotencyKey, 30);
    const pid = encodeURIComponent(s.paymentId);
    // The PA's own record at execution time (P-07).
    const p = await this.json<RzpPayment>("GET", `/payments/${pid}`, "refund");
    const mine = await this.refundWith(s.paymentId, receipt);
    if (mine) return this.sameRefund(mine, s.amountMinor);
    if (p.status !== "captured" && p.status !== "refunded")
      throw new PortError("IPB-PORT-001", "PAYMENTS", {
        adapter: "razorpay",
        detail: `payment is ${p.status}, not captured`,
        meta: { reason: "not_captured", definite: true },
      });
    const remaining = p.amount - (p.amount_refunded ?? 0);
    if (s.amountMinor > remaining)
      throw new PortError("IPB-PORT-001", "PAYMENTS", {
        adapter: "razorpay",
        detail: "refund exceeds the captured amount minus earlier refunds",
        meta: { reason: "exceeds_captured", definite: true },
      });
    const answer = await this.call("POST", `/payments/${pid}/refund`, {
      amount: s.amountMinor,
      speed: "normal",
      receipt,
      notes: { ipb_approval: s.approvalRef },
    });
    if (answer.status >= 300) return this.refused(answer, s, receipt);
    const r = answer.json<RzpRefund>();
    assertSameAmount(this.descriptor, s.amountMinor, r.amount);
    return this.refundOf(r);
  }

  /**
   * Razorpay refused the refund. Another call with the same key may have made it a moment before, and
   * then our receipt is refused as a repeated one; so the payment's own list is asked again. When the
   * refusal is about the receipt, or is a conflict (409), and no refund has it, the outcome is unknown,
   * never "not made".
   */
  private async refused(answer: EgressResponse, s: RefundSpec, receipt: string): Promise<Refund> {
    const refusal = vendorError("PAYMENTS", "razorpay", answer.status, "refund");
    if (refusal.meta?.["reason"] !== "vendor_rejected") throw refusal;
    const mine = await this.refundWith(s.paymentId, receipt);
    if (mine) return this.sameRefund(mine, s.amountMinor);
    if (answer.status === 409 || /receipt/i.test(answer.text()))
      throw new PortError("IPB-PORT-002", "PAYMENTS", {
        adapter: "razorpay",
        detail: "the refund's reference is in use, and no refund of this payment has it",
        meta: { reason: "refund_unknown", vendorStatus: answer.status },
      });
    throw refusal;
  }

  /** The refund that our key made; with another amount the key was used for something else. */
  private sameRefund(r: RzpRefund, amountMinor: number): Refund {
    if (r.amount !== amountMinor)
      throw new PortError("IPB-PORT-004", "PAYMENTS", {
        adapter: "razorpay",
        detail: "this idempotency key made a refund of another amount",
      });
    return this.refundOf(r);
  }

  /** A payment's refund with our receipt; every page of its list is read. */
  private async refundWith(paymentId: string, receipt: string): Promise<RzpRefund | undefined> {
    const path = `/payments/${encodeURIComponent(paymentId)}/refunds`;
    return (await this.pages<RzpRefund>(path, "", 100, "refund")).find(
      (r) => r.receipt === receipt,
    );
  }

  /** Throws when Razorpay does not answer: the router tries again and counts it. */
  async findRefund(paymentId: string, idempotencyKey: string): Promise<LookupResult<Refund>> {
    const mine = await this.refundWith(paymentId, reference("ipb_rf_", idempotencyKey, 30));
    return mine ? { status: "found", result: this.refundOf(mine) } : { status: "absent" };
  }

  private refundOf(r: RzpRefund): Refund {
    return {
      refundId: r.id,
      paymentId: r.payment_id,
      amountMinor: r.amount,
      status: REFUND_STATUS[r.status] ?? "pending",
    };
  }

  async createMandate(
    spec: { customerRef: string; planRef: string; maxAmountMinor: number },
    idempotencyKey: string,
    _call?: PortCall,
  ): Promise<{ mandateId: string }> {
    await assertNotKilled(this.descriptor, this.o.killed, "createMandate");
    if (!Number.isSafeInteger(spec.maxAmountMinor) || spec.maxAmountMinor <= 0)
      throw new PortError("IPB-PORT-001", "PAYMENTS", {
        adapter: "razorpay",
        detail: "the mandate maximum is a positive integer in minor units (P-04)",
      });
    const sub = await this.json<{ id: string }>("POST", "/subscriptions", "createMandate", {
      plan_id: spec.planRef,
      total_count: this.o.mandateTotalCount ?? 120,
      customer_notify: 1,
      notes: {
        ipb_ref: reference("ipb_md_", idempotencyKey, 30),
        ipb_customer: spec.customerRef,
        ipb_max_minor: String(spec.maxAmountMinor),
      },
    });
    return { mandateId: sub.id };
  }

  // ---- hosted payment pages (PR-OH-41) ----

  private assertPages(): void {
    if (!this.o.paymentPages)
      throw new PortError("IPB-PORT-001", "PAYMENTS", {
        adapter: "razorpay",
        detail: "payment pages are off (`paymentPages`)",
        meta: { reason: "payment_pages_off", definite: true },
      });
  }

  private page(l: RzpLink): PaymentPage {
    const state = PAGE_STATE[l.status];
    if (l.currency !== "INR" || !state)
      throw new PortError("IPB-PORT-002", "PAYMENTS", {
        adapter: "razorpay",
        detail: "the payment page has a currency or a state that is not known",
        meta: { reason: "unexpected_answer" },
      });
    assertCheckoutUrl(this.descriptor, l.short_url);
    return {
      pageId: l.id,
      adapter: "razorpay",
      url: l.short_url,
      amountMinor: l.amount,
      currency: "INR",
      state,
      reference: l.reference_id ?? "",
      ...(l.expire_by ? { expiresAt: new Date(l.expire_by * 1000).toISOString() } : {}),
      paymentIds: (l.payments ?? []).flatMap((p) =>
        p.payment_id && p.status === "captured" ? [p.payment_id] : [],
      ),
    };
  }

  /** The page with our reference [VERIFY: `reference_id` is searched and is unique]. */
  private async linkWith(referenceId: string): Promise<RzpLink | undefined> {
    const r = await this.json<{ payment_links?: RzpLink[]; items?: RzpLink[] }>(
      "GET",
      `/payment_links?reference_id=${encodeURIComponent(referenceId)}`,
      "paymentPage",
    );
    return this.listOf(r.payment_links ?? r.items, "paymentPage").find(
      (l) => l.reference_id === referenceId,
    );
  }

  async createPaymentPage(
    spec: PaymentPageSpec,
    idempotencyKey: string,
    _call?: PortCall,
  ): Promise<PaymentPage> {
    this.assertPages();
    await assertNotKilled(this.descriptor, this.o.killed, "createPaymentPage");
    const s = PaymentPageSpec.parse(spec);
    assertNotExpired("razorpay", s.expiresAt, this.now());
    const referenceId = reference("ipb_pl_", idempotencyKey, 30);
    const answer = await this.call("POST", "/payment_links", {
      amount: s.amountMinor,
      currency: s.currency,
      accept_partial: false,
      reference_id: referenceId,
      description: s.description,
      // No contact detail leaves us, and Razorpay writes to nobody.
      notify: { sms: false, email: false },
      reminder_enable: false,
      ...(s.expiresAt ? { expire_by: unix(s.expiresAt) } : {}),
      ...(s.returnUrl ? { callback_url: s.returnUrl, callback_method: "get" } : {}),
      notes: { ...s.notes, ipb_customer: s.customerRef },
    });
    let link: RzpLink;
    if (answer.status < 300) link = answer.json<RzpLink>();
    else {
      const refusal = vendorError("PAYMENTS", "razorpay", answer.status, "createPaymentPage");
      if (refusal.meta?.["reason"] !== "vendor_rejected") throw refusal;
      // A reference that was used before is refused: it is our own page, made by the same key.
      const mine = await this.linkWith(referenceId);
      if (!mine && (answer.status === 409 || /reference/i.test(answer.text())))
        throw this.pageUnknown("its reference is in use, and no page has it");
      if (!mine) throw refusal;
      if (mine.amount !== s.amountMinor)
        throw new PortError("IPB-PORT-004", "PAYMENTS", { adapter: "razorpay" });
      link = mine;
    }
    assertSameAmount(this.descriptor, s.amountMinor, link.amount);
    try {
      return this.page(link);
    } catch {
      // The page exists by now, so this is never a definite "not made".
      throw this.pageUnknown("its address, currency or state is not one that we take");
    }
  }

  private pageUnknown(why: string): PortError {
    return new PortError("IPB-PORT-002", "PAYMENTS", {
      adapter: "razorpay",
      detail: `a payment page may exist: ${why}`,
      meta: { reason: "payment_page_unknown" },
    });
  }

  async paymentPage(pageId: string): Promise<PaymentPage> {
    this.assertPages();
    return this.page(
      await this.json<RzpLink>(
        "GET",
        `/payment_links/${encodeURIComponent(pageId)}`,
        "paymentPage",
      ),
    );
  }

  /** Also while `kill.payments` is on: it takes a way to pay away. */
  async cancelPaymentPage(pageId: string): Promise<PaymentPage> {
    this.assertPages();
    const answer = await this.call("POST", `/payment_links/${encodeURIComponent(pageId)}/cancel`);
    if (answer.status < 300) return this.page(answer.json<RzpLink>());
    const refusal = vendorError("PAYMENTS", "razorpay", answer.status, "cancelPaymentPage");
    if (refusal.meta?.["reason"] !== "vendor_rejected") throw refusal;
    const now = await this.paymentPage(pageId);
    if (now.state === "cancelled" || now.state === "expired") return now;
    if (now.state !== "paid") throw refusal;
    throw new PortError("IPB-PORT-001", "PAYMENTS", {
      adapter: "razorpay",
      detail: "the page is already paid",
      meta: { reason: "page_paid", definite: true },
    });
  }

  /**
   * Router lookup for a pending operation (P-05, P-07). Orders and payment pages are found by our
   * reference; a refund needs its payment (`findRefund`) and a mandate cannot be searched, so those two
   * are never reported absent.
   */
  async lookup(operation: string, idempotencyKey: string): Promise<LookupResult<unknown>> {
    if (operation === "createPaymentPage" && this.o.paymentPages) {
      try {
        const l = await this.linkWith(reference("ipb_pl_", idempotencyKey, 30));
        return l ? { status: "found", result: this.page(l) } : { status: "absent" };
      } catch {
        return { status: "unknown", reason: "razorpay payment page search failed" };
      }
    }
    if (operation !== "createOrder")
      return { status: "unknown", reason: `razorpay cannot search ${operation} by our reference` };
    const receipt = reference("ipb_", idempotencyKey);
    const r = await this.call("GET", `/orders?receipt=${encodeURIComponent(receipt)}`).catch(
      () => null,
    );
    if (!r || r.status >= 300) return { status: "unknown", reason: "razorpay order search failed" };
    const orders = r.json<{ items?: RzpOrder[] }>().items;
    if (!Array.isArray(orders))
      return { status: "unknown", reason: "razorpay's order search has no list" };
    const hit = orders.find((o) => o.receipt === receipt);
    return hit ? { status: "found", result: this.order(hit) } : { status: "absent" };
  }

  async verifyWebhook(
    rawBody: Uint8Array,
    headers: Readonly<Record<string, string>>,
  ): Promise<PaymentEvent[]> {
    const sig = header(headers, "x-razorpay-signature") ?? "";
    if (!verifyRazorpaySignature(await read(this.o.webhookSecret), rawBody, sig))
      throw webhookRefused("PAYMENTS", "razorpay", "X-Razorpay-Signature does not verify");
    const eventId = header(headers, "x-razorpay-event-id");
    if (!eventId) throw webhookRefused("PAYMENTS", "razorpay", "no X-Razorpay-Event-Id");
    const b = parseJson("PAYMENTS", "razorpay", rawBody) as {
      event?: string;
      created_at?: number;
      payload?: {
        payment?: { entity?: RzpPayment };
        refund?: { entity?: RzpRefund };
        subscription?: { entity?: { id?: string } };
        payment_link?: { entity?: { id?: string } };
        dispute?: { entity?: RzpDispute };
      };
    };
    const at = new Date((b.created_at ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
    const subscription = b.payload?.subscription?.entity?.id;
    const page = b.payload?.payment_link?.entity?.id;
    const payment = b.payload?.payment?.entity;
    const refund = b.payload?.refund?.entity;
    const event = b.event ?? "";
    const asked = b.payload?.dispute?.entity;
    if (event.startsWith(DISPUTE) && asked) {
      const of = asked.payment_id ?? payment?.id;
      return [
        {
          vendorEventId: eventId,
          type: "payment.disputed",
          ...(payment?.order_id ? { orderId: payment.order_id } : {}),
          ...(of ? { paymentId: of } : {}),
          // An amount in another currency is left out, never misread.
          ...(asked.currency === "INR" && asked.amount !== undefined
            ? { amountMinor: asked.amount }
            : {}),
          dispute: {
            disputeId: asked.id,
            state: DISPUTE_STATE[event.slice(DISPUTE.length)] ?? "unknown",
            ...(asked.respond_by
              ? { respondBy: new Date(asked.respond_by * 1000).toISOString() }
              : {}),
            ...(asked.reason_code ? { reasonCode: asked.reason_code } : {}),
          },
          at,
        },
      ];
    }
    const type: PaymentEvent["type"] =
      EVENTS[event] ??
      (event.startsWith("subscription.")
        ? "mandate.updated"
        : event.startsWith("payment_link.")
          ? "payment_page.updated"
          : "other");
    const amount = refund?.amount ?? payment?.amount;
    const paymentId = refund?.payment_id ?? payment?.id;
    return [
      {
        vendorEventId: eventId,
        type,
        ...(payment?.order_id ? { orderId: payment.order_id } : {}),
        ...(paymentId ? { paymentId } : {}),
        ...(subscription ? { subscriptionId: subscription } : {}),
        ...(page ? { pageId: page } : {}),
        ...(amount !== undefined ? { amountMinor: amount } : {}),
        ...(payment?.method ? { method: methodCategory(payment.method) } : {}),
        at,
      },
    ];
  }

  /** An answer without its list is no answer: read as "none", it would let something be made twice. */
  private listOf<T>(list: T[] | undefined, what: string): T[] {
    if (Array.isArray(list)) return list;
    throw new PortError("IPB-PORT-002", "PAYMENTS", {
      adapter: "razorpay",
      detail: `${what}: the answer has no list`,
      meta: { reason: "unexpected_answer" },
    });
  }

  /**
   * Every page of a list. A list that does not end is refused: a part of it would show payments and
   * refunds as missing that are there.
   */
  private async pages<T>(path: string, query: string, size: number, what: string): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.json<{ items?: T[] }>(
        "GET",
        `${path}?${query}count=${size}&skip=${i * size}`,
        what,
      );
      const items = this.listOf(page.items, what);
      out.push(...items);
      if (items.length < size) return out;
    }
    throw new PortError("IPB-PORT-001", "PAYMENTS", {
      adapter: "razorpay",
      detail: `${what}: more than ${MAX_PAGES * size} entries; ask for a shorter time`,
      meta: { reason: "range_too_long", definite: true },
    });
  }

  private all<T>(path: string, range: { from: string; to: string }): Promise<T[]> {
    return this.pages<T>(path, `from=${unix(range.from)}&to=${unix(range.to)}&`, 100, "reconcile");
  }

  async settlementEntries(day: string): Promise<SettlementEntry[]> {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m)
      throw new PortError("IPB-PORT-001", "PAYMENTS", {
        adapter: "razorpay",
        detail: "the day is a date, YYYY-MM-DD",
      });
    const rows = await this.pages<RzpEntry>(
      "/settlements/recon/combined",
      `year=${m[1]}&month=${m[2]}&day=${m[3]}&`,
      1000,
      "settlementEntries",
    );
    // An adjustment comes without the bank's reference, which its settlement's other entries have.
    const utrs = new Map(
      rows.flatMap((x) =>
        x.settlement_id && x.settlement_utr ? [[x.settlement_id, x.settlement_utr] as const] : [],
      ),
    );
    return rows.flatMap((x) => {
      if (!x.settled || !x.settlement_id) return [];
      const amounts = [x.amount, x.debit, x.credit, x.fee, x.tax];
      if (x.currency !== "INR" || !amounts.every(Number.isSafeInteger))
        throw new PortError("IPB-PORT-002", "PAYMENTS", {
          adapter: "razorpay",
          detail: "a settlement entry is not in whole paise",
          meta: { reason: "unexpected_answer" },
        });
      const kind = ENTRY_KINDS.find((k) => k === x.type) ?? "other";
      const paymentId = kind === "payment" ? x.entity_id : x.payment_id;
      return [
        {
          settlementId: x.settlement_id,
          utr: utrs.get(x.settlement_id) ?? null,
          entryId: x.entity_id,
          kind,
          amountMinor: x.amount,
          feeMinor: x.fee - x.tax,
          taxMinor: x.tax,
          netMinor: x.credit - x.debit,
          ...(paymentId ? { paymentId } : {}),
          ...(x.order_id ? { orderId: x.order_id } : {}),
          ...(x.order_receipt ? { orderReference: x.order_receipt } : {}),
          settledOn: indiaDay(x.settled_at),
        },
      ];
    });
  }

  /**
   * One line for each settlement that was paid out, from its own entries. The payments are the gross
   * amount; the fees and their GST are those of all entries; everything else that moved it is the
   * adjustment. The entries must add up to what Razorpay
   * says it paid: one that does not is reported and gets no line, so that no figure is made up.
   */
  private async linesOf(
    settlements: readonly RzpSettlement[],
    differences: ReconcileReport["differences"],
  ): Promise<SettlementLine[]> {
    const paid = settlements.filter((s) => s.status === "processed");
    const entries = new Map<string, SettlementEntry[]>();
    for (const day of new Set(paid.map((s) => indiaDay(s.created_at))))
      for (const e of await this.settlementEntries(day)) {
        const mine = entries.get(e.settlementId);
        if (mine) mine.push(e);
        else entries.set(e.settlementId, [e]);
      }
    return paid.flatMap((s) => {
      const mine = entries.get(s.id) ?? [];
      const net = sum(mine.map((e) => e.netMinor));
      if (mine.length === 0 || net !== s.amount) {
        differences.push({ ref: s.id, kind: "settlement_mismatch", ours: net, theirs: s.amount });
        return [];
      }
      const gross = sum(mine.filter((e) => e.kind === "payment").map((e) => e.amountMinor));
      const fees = sum(mine.map((e) => e.feeMinor));
      const tax = sum(mine.map((e) => e.taxMinor));
      const adjustments = net - (gross - fees - tax);
      return [
        SettlementLine.parse({
          settlementId: s.id,
          source: "gateway",
          utr: s.utr || null,
          grossMinor: gross,
          feesMinor: fees,
          taxMinor: tax,
          ...(adjustments ? { adjustmentsMinor: adjustments } : {}),
          netMinor: net,
          settledOn: indiaDay(s.created_at),
        }),
      ];
    });
  }

  async reconcile(range: { from: string; to: string }): Promise<ReconcileReport> {
    const [payments, refunds, settlements] = await Promise.all([
      this.all<RzpPayment>("/payments", range),
      this.all<RzpRefund>("/refunds", range),
      this.all<RzpSettlement>("/settlements", range),
    ]);
    const differences: ReconcileReport["differences"] = [];
    if (this.o.ours) {
      const captured = new Map<string, number>();
      for (const p of payments)
        if (p.status === "captured" && p.order_id)
          captured.set(p.order_id, (captured.get(p.order_id) ?? 0) + p.amount);
      const ours = await this.o.ours(range);
      for (const x of ours) {
        const theirs = captured.get(x.orderId);
        if (theirs === undefined)
          differences.push({ ref: x.orderId, kind: "missing_at_pa", ours: x.amountMinor });
        else if (theirs !== x.amountMinor)
          differences.push({
            ref: x.orderId,
            kind: "amount_mismatch",
            ours: x.amountMinor,
            theirs,
          });
        captured.delete(x.orderId);
      }
      for (const [ref, theirs] of captured)
        differences.push({ ref, kind: "unknown_to_us", theirs });
    }
    const settlementLines = this.o.settlementLines
      ? await this.linesOf(settlements, differences)
      : undefined;
    return {
      from: range.from,
      to: range.to,
      payments: payments.length,
      refunds: refunds.length,
      settlements: settlements.length,
      differences,
      ...(settlementLines ? { settlementLines } : {}),
    };
  }

  async health(): Promise<PortHealth> {
    const t0 = Date.now();
    let status: PortHealth["status"];
    try {
      const r = await this.call("GET", "/orders?count=1");
      status = r.status === 200 ? "up" : r.status === 429 ? "degraded" : "down";
    } catch {
      status = "down";
    }
    return { status, latency_ms: Date.now() - t0, checked_at: new Date().toISOString() };
  }
}
