// A PAYMENTS fake for fixtures and tests (Udofin PR-UDF-112 (4), PR-UDF-120; R1-D-561): orders with an
// expiry, a hosted checkout on a reserved host it publishes, and webhooks signed with a test secret.
// No refund approval is checked here; the reference adapters prove that. Never above `test`.
// The numbers of payments and events differ in every process unless a `seed` fixes them, `remember` puts a
// payment of an earlier process back, and `settle` makes the entries of a day (PR-EQ-1004, PR-EQ-1007).
import { PortError } from "@infrabyx/contracts/errors";
import {
  CURRENCY_CODES,
  ORDER_EXPIRED,
  ORDER_PAID,
  OrderSpec,
  PaymentPageSpec,
  RefundSpec,
  assertNotExpired,
  type AdapterDescriptor,
  type LookupResult,
  type Order,
  type OrderCancellation,
  type PaymentDispute,
  type PaymentEvent,
  type PaymentPage,
  type PaymentsPort,
  type PortHealth,
  type ReconcileReport,
  type Refund,
  type SettlementEntry,
} from "@infrabyx/contracts/ports";
import { SecretKey, hmacSha256Hex, sha256Hex, ulid } from "@infrabyx/crypto";

export const FAKE_CHECKOUT_HOST = "checkout.payments-fake.example";
const SIGNATURE = "x-fake-payments-signature";

export class FakePayments implements PaymentsPort {
  readonly descriptor: AdapterDescriptor = {
    port: "PAYMENTS",
    adapter: "fake-payments",
    residency: "IN",
    maxDataClass: "REGULATED",
    checkoutHosts: [FAKE_CHECKOUT_HOST],
    capabilities: { cancelOrder: "native" },
    currencies: CURRENCY_CODES,
  };
  readonly orders = new Map<string, Order>();
  private readonly payments = new Map<
    string,
    { orderId: string; amountMinor: number; refunded: number; settled?: boolean }
  >();
  private readonly refunds = new Map<string, Refund>();
  private readonly settledRefunds = new Set<string>();
  private readonly entries: SettlementEntry[] = [];
  readonly pages = new Map<string, PaymentPage>();
  private readonly closed = new Set<string>();
  private readonly key: SecretKey;
  private readonly now: () => number;
  private readonly run: string;
  private seq = 0;

  /** `seed`: the same numbers in every run, for a test that compares them; without it no two processes share one. */
  constructor(o: { webhookSecret?: string; now?: () => number; seed?: string } = {}) {
    if (o.seed !== undefined && !/^[a-z0-9]{1,40}$/.test(o.seed))
      throw new RangeError("a seed is 1 to 40 lower-case letters and digits");
    this.run = o.seed ?? ulid().toLowerCase();
    this.key = new SecretKey(
      "fake-payments",
      "hmac-sha-256",
      new TextEncoder().encode(o.webhookSecret ?? "fake-payments-webhook-secret-for-tests"),
    );
    this.now = o.now ?? Date.now;
  }

  private refuse(detail: string, reason: string): never {
    throw new PortError("IPB-PORT-001", "PAYMENTS", {
      adapter: "fake-payments",
      detail,
      meta: { reason, definite: true },
    });
  }
  private order(id: string): Order {
    return this.orders.get(id) ?? this.refuse("no such order", "not_found");
  }
  private pageOf(id: string): PaymentPage {
    const p = this.pages.get(id) ?? this.refuse("no such payment page", "not_found");
    if (p.state === "open" && p.expiresAt && Date.parse(p.expiresAt) <= this.now())
      p.state = "expired";
    return p;
  }
  private next(): string {
    return `pay_fake_${this.run}_${++this.seq}`;
  }

  /**
   * A captured payment that an earlier process made, from the product's own table, so that it can be
   * refunded after a restart. The same payment twice changes nothing.
   */
  remember(p: {
    paymentId: string;
    orderId: string;
    amountMinor: number;
    currency?: Order["currency"];
    refundedMinor?: number;
  }): void {
    const refunded = p.refundedMinor ?? 0;
    if (
      !p.paymentId ||
      !p.orderId ||
      !Number.isSafeInteger(p.amountMinor) ||
      p.amountMinor < 1 ||
      !Number.isSafeInteger(refunded) ||
      refunded < 0 ||
      refunded > p.amountMinor
    )
      throw new RangeError("a payment has an id, an order and an amount, and gave back no more");
    if (this.payments.has(p.paymentId)) return;
    this.payments.set(p.paymentId, { orderId: p.orderId, amountMinor: p.amountMinor, refunded });
    if (!this.orders.has(p.orderId))
      this.orders.set(p.orderId, {
        orderId: p.orderId,
        adapter: "fake-payments",
        amountMinor: p.amountMinor,
        currency: p.currency ?? "INR",
        status: "captured",
        reference: p.orderId,
      });
  }

  /**
   * The provider pays out everything that is not paid out yet, on `day` (India's date): one settlement
   * with an entry for each payment and refund. The fee is `feeBasisPoints` of a payment and the tax
   * `taxPercent` of the fee, each rounded half up; a refund has neither. Answers the entries.
   */
  settle(day: string, o: { feeBasisPoints?: number; taxPercent?: number } = {}): SettlementEntry[] {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new RangeError("a day is written 2026-12-31");
    const bps = o.feeBasisPoints ?? 200;
    const tax = o.taxPercent ?? 18;
    if (![bps, tax].every((n) => Number.isInteger(n) && n >= 0 && n <= 10_000))
      throw new RangeError("a fee and a tax are whole numbers");
    const settlementId = `setl_fake_${this.run}_${++this.seq}`;
    const of = (paymentId: string, orderId: string | undefined) => ({
      settlementId,
      utr: `UTR${sha256Hex(settlementId).slice(0, 16).toUpperCase()}`,
      paymentId,
      ...(orderId ? { orderId } : {}),
      settledOn: day,
    });
    const made: SettlementEntry[] = [];
    for (const [paymentId, p] of this.payments) {
      if (p.settled) continue;
      p.settled = true;
      const feeMinor = Math.floor((p.amountMinor * bps + 5_000) / 10_000);
      const taxMinor = Math.floor((feeMinor * tax + 50) / 100);
      made.push({
        ...of(paymentId, p.orderId),
        entryId: paymentId,
        kind: "payment",
        amountMinor: p.amountMinor,
        feeMinor,
        taxMinor,
        netMinor: p.amountMinor - feeMinor - taxMinor,
      });
    }
    for (const [refundId, r] of this.refunds) {
      if (this.settledRefunds.has(refundId)) continue;
      this.settledRefunds.add(refundId);
      made.push({
        ...of(r.paymentId, this.payments.get(r.paymentId)?.orderId),
        entryId: refundId,
        kind: "refund",
        amountMinor: r.amountMinor,
        feeMinor: 0,
        taxMinor: 0,
        netMinor: -r.amountMinor,
      });
    }
    this.entries.push(...made);
    return structuredClone(made);
  }

  async settlementEntries(day: string): Promise<SettlementEntry[]> {
    return structuredClone(this.entries.filter((e) => e.settledOn === day));
  }

  private id(key: string): string {
    return `ord_fake_${sha256Hex(key).slice(0, 20)}`;
  }

  async createOrder(spec: OrderSpec, idempotencyKey: string): Promise<Order> {
    const s = OrderSpec.parse(spec);
    const orderId = this.id(idempotencyKey);
    const seen = this.orders.get(orderId);
    if (seen) {
      if (
        seen.amountMinor !== s.amountMinor ||
        seen.currency !== s.currency ||
        seen.expiresAt !== s.expiresAt
      )
        throw new PortError("IPB-PORT-004", "PAYMENTS", { adapter: "fake-payments" });
      return { ...seen };
    }
    assertNotExpired("fake-payments", s.expiresAt, this.now());
    const o: Order = {
      orderId,
      adapter: "fake-payments",
      amountMinor: s.amountMinor,
      currency: s.currency,
      status: "created",
      reference: orderId,
      ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}),
    };
    this.orders.set(orderId, o);
    return { ...o };
  }

  async createCheckoutSession(orderId: string, returnUrls: { success: string; cancel: string }) {
    for (const u of [returnUrls.success, returnUrls.cancel])
      if (new URL(u).protocol !== "https:")
        throw new PortError("IPB-SEC-018", "PAYMENTS", { detail: "return URLs must be HTTPS" });
    const o = this.order(orderId);
    if (o.status === "captured") this.refuse("the order is already paid", ORDER_PAID);
    if (this.closed.has(orderId)) this.refuse("the order is closed", "order_not_active");
    assertNotExpired("fake-payments", o.expiresAt, this.now());
    return {
      sessionRef: orderId,
      url: `https://${FAKE_CHECKOUT_HOST}/pay/${orderId}`,
      ...(o.expiresAt ? { expiresAt: o.expiresAt } : {}),
    };
  }

  /** Nobody can start a payment on it any more (PR-UDF-175). */
  async cancelOrder(orderId: string): Promise<OrderCancellation> {
    const o = this.order(orderId);
    if (o.status === "captured") this.refuse("the order is already paid", ORDER_PAID);
    o.status = "failed";
    this.closed.add(orderId);
    return { orderId, adapter: "fake-payments", state: "closed" };
  }

  /**
   * The customer pays: answers the webhook the gateway would send. After the order's expiry, or
   * once it is closed, the page refuses, as a gateway's does; `late` is the payment that was already under way, and is captured.
   */
  pay(
    orderId: string,
    o: { late?: boolean } = {},
  ): { paymentId: string; body: Uint8Array; headers: Record<string, string> } {
    const order = this.order(orderId);
    if (order.status === "captured") this.refuse("the order is already paid", ORDER_PAID);
    if (!o.late && this.closed.has(orderId)) this.refuse("the order is closed", "order_not_active");
    if (!o.late && order.expiresAt && Date.parse(order.expiresAt) <= this.now())
      this.refuse("the order has expired", ORDER_EXPIRED);
    order.status = "captured";
    const paymentId = this.next();
    this.payments.set(paymentId, { orderId, amountMinor: order.amountMinor, refunded: 0 });
    const event: PaymentEvent = {
      vendorEventId: `evt_fake_${this.run}_${this.seq}`,
      type: "payment.captured",
      orderId,
      paymentId,
      amountMinor: order.amountMinor,
      ...(order.currency === "INR" ? {} : { currency: order.currency }),
      method: order.currency === "INR" ? "upi" : "card",
      at: new Date(this.now()).toISOString(),
    };
    return { paymentId, ...this.signed(event) };
  }

  private signed(event: PaymentEvent): { body: Uint8Array; headers: Record<string, string> } {
    const body = new TextEncoder().encode(JSON.stringify(event));
    return { body, headers: { [SIGNATURE]: hmacSha256Hex(this.key, body) } };
  }

  /**
   * The payer's bank asks a payment back, or that changed (PR-EQ-1007 (2)): answers the webhook. The
   * payment itself stays as it is. Call it again with the same `disputeId` for the next state.
   */
  dispute(
    paymentId: string,
    o: Partial<PaymentDispute> & { amountMinor?: number } = {},
  ): { disputeId: string; body: Uint8Array; headers: Record<string, string> } {
    const p = this.payments.get(paymentId) ?? this.refuse("no such payment", "not_found");
    const { amountMinor = p.amountMinor, ...given } = o;
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > p.amountMinor)
      throw new RangeError("a bank asks for the amount of the payment, or a part of it");
    const n = ++this.seq;
    const currency = this.orders.get(p.orderId)?.currency ?? "INR";
    const dispute: PaymentDispute = {
      disputeId: `disp_fake_${this.run}_${n}`,
      state: "action_required",
      respondBy: new Date(this.now() + 3 * 86_400_000).toISOString(),
      ...given,
    };
    return {
      disputeId: dispute.disputeId,
      ...this.signed({
        vendorEventId: `evt_fake_${this.run}_${n}`,
        type: "payment.disputed",
        orderId: p.orderId,
        paymentId,
        amountMinor,
        ...(currency === "INR" ? {} : { currency }),
        dispute,
        at: new Date(this.now()).toISOString(),
      }),
    };
  }

  /** A hosted page of one amount (PR-OH-41). */
  async createPaymentPage(spec: PaymentPageSpec, idempotencyKey: string): Promise<PaymentPage> {
    const s = PaymentPageSpec.parse(spec);
    const pageId = `page_fake_${sha256Hex(idempotencyKey).slice(0, 20)}`;
    const seen = this.pages.get(pageId);
    if (seen) {
      if (seen.amountMinor !== s.amountMinor)
        throw new PortError("IPB-PORT-004", "PAYMENTS", { adapter: "fake-payments" });
      return structuredClone(this.pageOf(pageId));
    }
    assertNotExpired("fake-payments", s.expiresAt, this.now());
    const p: PaymentPage = {
      pageId,
      adapter: "fake-payments",
      url: `https://${FAKE_CHECKOUT_HOST}/page/${pageId}`,
      amountMinor: s.amountMinor,
      currency: "INR",
      state: "open",
      reference: pageId,
      ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}),
      paymentIds: [],
    };
    this.pages.set(pageId, p);
    return structuredClone(p);
  }

  async paymentPage(pageId: string): Promise<PaymentPage> {
    return structuredClone(this.pageOf(pageId));
  }

  async cancelPaymentPage(pageId: string): Promise<PaymentPage> {
    const p = this.pageOf(pageId);
    if (p.state === "paid") this.refuse("the page is already paid", "page_paid");
    if (p.state === "open") p.state = "cancelled";
    return structuredClone(p);
  }

  /** Somebody pays on the page; the page's state then says it. */
  payPage(pageId: string): { paymentId: string } {
    const p = this.pageOf(pageId);
    if (p.state !== "open") this.refuse(`the page is ${p.state}`, "page_closed");
    const paymentId = this.next();
    this.payments.set(paymentId, { orderId: pageId, amountMinor: p.amountMinor, refunded: 0 });
    p.state = "paid";
    p.paymentIds.push(paymentId);
    return { paymentId };
  }

  async verifyWebhook(
    rawBody: Uint8Array,
    headers: Readonly<Record<string, string>>,
  ): Promise<PaymentEvent[]> {
    const sig = Object.entries(headers).find(([k]) => k.toLowerCase() === SIGNATURE)?.[1] ?? "";
    if (sha256Hex(sig) !== sha256Hex(hmacSha256Hex(this.key, rawBody)))
      throw new PortError("IPB-API-018", "PAYMENTS", {
        adapter: "fake-payments",
        detail: `${SIGNATURE} does not verify`,
      });
    return [JSON.parse(new TextDecoder().decode(rawBody)) as PaymentEvent];
  }

  async verifySignature(payload: Readonly<Record<string, string>>): Promise<boolean> {
    return this.orders.get(payload.order_id ?? "")?.status === "captured";
  }

  async capture(paymentId: string, amountMinor: number): Promise<void> {
    if (this.payments.get(paymentId)?.amountMinor !== amountMinor)
      this.refuse("no such payment of this amount", "not_found");
  }

  async refund(spec: RefundSpec, idempotencyKey: string): Promise<Refund> {
    const s = RefundSpec.parse(spec);
    const refundId = `rf_fake_${sha256Hex(idempotencyKey).slice(0, 20)}`;
    const seen = this.refunds.get(refundId);
    if (seen) return { ...seen };
    const p = this.payments.get(s.paymentId) ?? this.refuse("no such payment", "not_captured");
    if (s.amountMinor > p.amountMinor - p.refunded)
      this.refuse("the refund exceeds what was captured", "exceeds_captured");
    p.refunded += s.amountMinor;
    const r: Refund = {
      refundId,
      paymentId: s.paymentId,
      amountMinor: s.amountMinor,
      status: "processed",
    };
    this.refunds.set(refundId, r);
    return { ...r };
  }

  async findRefund(paymentId: string, idempotencyKey: string): Promise<LookupResult<Refund>> {
    const r = this.refunds.get(`rf_fake_${sha256Hex(idempotencyKey).slice(0, 20)}`);
    return r?.paymentId === paymentId
      ? { status: "found", result: { ...r } }
      : { status: "absent" };
  }

  async createMandate(
    _spec: { customerRef: string; planRef: string; maxAmountMinor: number },
    idempotencyKey: string,
  ): Promise<{ mandateId: string }> {
    return { mandateId: `mnd_fake_${sha256Hex(idempotencyKey).slice(0, 20)}` };
  }

  async lookup(operation: string, idempotencyKey: string): Promise<LookupResult<unknown>> {
    if (operation !== "createOrder")
      return { status: "unknown", reason: "the fake keeps orders only" };
    const o = this.orders.get(this.id(idempotencyKey));
    return o ? { status: "found", result: { ...o } } : { status: "absent" };
  }

  async reconcile(range: { from: string; to: string }): Promise<ReconcileReport> {
    return {
      ...range,
      payments: this.payments.size,
      refunds: this.refunds.size,
      settlements: new Set(
        this.entries
          .filter((e) => e.settledOn >= range.from && e.settledOn <= range.to)
          .map((e) => e.settlementId),
      ).size,
      differences: [],
    };
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date(this.now()).toISOString() };
  }
}
