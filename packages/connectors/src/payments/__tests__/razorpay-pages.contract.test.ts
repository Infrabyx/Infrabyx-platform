// PR-OH-41 (R1-D-645) and PR-OH-43 (R1-D-646) on Razorpay: hosted payment pages, the kinds of
// subscription events, settlements, and a refund looked up by its payment. Against the stub, which
// answers as the vendor's public SDK documents describe; the vendor itself needs a test account.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkRouting } from "@infrabyx/contracts/routing";
import type { PaymentPageSpec, PaymentsPort, RefundSpec } from "@infrabyx/contracts/ports";
import { SecretKey, canonicalDigest, hmacSha256Hex } from "@infrabyx/crypto";
import { startRazorpayStub, type RazorpayStub, type StubSettlementEntry } from "@infrabyx/testing";
import { MemoryIdempotencyStore } from "../../core/idempotency.js";
import { Router } from "../../core/router.js";
import { refundPayload } from "../common.js";
import { RazorpayPayments, type RazorpayOptions } from "../razorpay.js";

let rzp: RazorpayStub;
let killed = false;
const webhookSecret = "rzp-webhook-secret-for-tests-0123456789";
const NOW = Date.parse("2026-12-25T06:00:00Z");
const razorpay = (o: Partial<RazorpayOptions> = {}) =>
  new RazorpayPayments({
    env: "dev",
    keyId: rzp.keyId,
    keySecret: () => rzp.secret,
    webhookSecret,
    paymentPages: true,
    killed: () => killed,
    approvals: {
      get: async (ref) => ({
        action: "payments.refund",
        state: "approved",
        payloadDigest: canonicalDigest(refundPayload(refundOf(ref))),
        delayUntil: null,
      }),
    },
    baseUrl: `${rzp.url}/v1`,
    allowLoopbackHttp: true,
    now: () => NOW,
    ...o,
  });
/** Razorpay's answer to each call whose path starts or ends so; the others go to the stub. */
const answers = (p: RazorpayPayments, path: string, status: number, body: unknown) => {
  const inner = p as unknown as { call: (...a: unknown[]) => Promise<unknown> };
  const real = inner.call.bind(p);
  Object.assign(p, {
    call: async (...a: unknown[]) => {
      const to = String(a[1]);
      if (to !== path && !to.endsWith(path) && !(path.endsWith("?") && to.startsWith(path)))
        return real(...a);
      return { status, json: () => body, text: () => JSON.stringify(body) };
    },
  });
};
/** The approval's reference says which refund it is for. */
const refundOf = (ref: string): RefundSpec => {
  const [paymentId, amount] = ref.split("/");
  return { paymentId: paymentId!, amountMinor: Number(amount), reason: "test", approvalRef: ref };
};
const page = (o: Partial<PaymentPageSpec> = {}): PaymentPageSpec => ({
  amountMinor: 118_000,
  currency: "INR",
  customerRef: "cus_0001",
  description: "Invoice FY27/000123",
  ...o,
});
let n = 0;
const key = () => `key-${++n}`;

beforeAll(async () => {
  rzp = await startRazorpayStub();
});
afterAll(async () => {
  await rzp?.close();
});
beforeEach(() => {
  killed = false;
  rzp.settlements.length = 0;
});

describe("PR-OH-41: payment pages that the gateway hosts", () => {
  it("makes one for one amount, tells the gateway no contact, and reads its state", async () => {
    const p = razorpay();
    const made = await p.createPaymentPage(
      page({ expiresAt: "2026-12-31T18:30:00Z", returnUrl: "https://hub.example.test/thanks" }),
      key(),
    );
    expect(made).toMatchObject({
      adapter: "razorpay",
      amountMinor: 118_000,
      state: "open",
      expiresAt: "2026-12-31T18:30:00.000Z",
      paymentIds: [],
    });
    expect(new URL(made.url).hostname).toBe("rzp.io");
    const link = rzp.links.get(made.pageId)!;
    expect(link.sent).toMatchObject({
      accept_partial: false,
      notify: { sms: false, email: false },
      reminder_enable: false,
      callback_method: "get",
      notes: { ipb_customer: "cus_0001" },
    });
    expect(link.sent).not.toHaveProperty("customer");

    link.status = "paid";
    link.payments.push(
      { payment_id: "pay_1", status: "failed" },
      { payment_id: "pay_2", status: "captured" },
    );
    expect(await p.paymentPage(made.pageId)).toMatchObject({
      state: "paid",
      paymentIds: ["pay_2"],
    });
    link.status = "something_new";
    await expect(p.paymentPage(made.pageId)).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "unexpected_answer" },
    });
  });

  it("answers the same page for the same key, and a conflict for another amount", async () => {
    const p = razorpay();
    const k = key();
    const made = await p.createPaymentPage(page(), k);
    const before = rzp.links.size;
    expect(await p.createPaymentPage(page(), k)).toEqual(made);
    await expect(p.createPaymentPage(page({ amountMinor: 1_000 }), k)).rejects.toMatchObject({
      code: "IPB-PORT-004",
    });
    expect(rzp.links.size).toBe(before);
    expect(await p.lookup("createPaymentPage", k)).toEqual({ status: "found", result: made });
    expect(await p.lookup("createPaymentPage", key())).toEqual({ status: "absent" });
  });

  it("cancels one, again without harm, and refuses to cancel a paid one", async () => {
    const p = razorpay();
    const { pageId } = await p.createPaymentPage(page(), key());
    killed = true; // Cancelling goes on while new payments are stopped.
    expect((await p.cancelPaymentPage(pageId)).state).toBe("cancelled");
    expect((await p.cancelPaymentPage(pageId)).state).toBe("cancelled");
    killed = false;
    const paid = await p.createPaymentPage(page(), key());
    rzp.links.get(paid.pageId)!.status = "paid";
    await expect(p.cancelPaymentPage(paid.pageId)).rejects.toMatchObject({
      meta: { reason: "page_paid", definite: true },
    });
    rzp.links.get(paid.pageId)!.status = "partially_paid";
    await expect(p.cancelPaymentPage(paid.pageId)).rejects.toMatchObject({
      meta: { reason: "vendor_rejected" },
    });
  });

  it("is off by default, for a test key only, and stops with kill.payments", async () => {
    const off = razorpay({ paymentPages: false });
    expect(off.descriptor.checkoutHosts).not.toContain("rzp.io");
    const before = rzp.requests.length;
    for (const call of [
      () => off.createPaymentPage(page(), key()),
      () => off.paymentPage("plink_1"),
      () => off.cancelPaymentPage("plink_1"),
    ])
      await expect(call()).rejects.toMatchObject({ meta: { reason: "payment_pages_off" } });
    expect((await off.lookup("createPaymentPage", key())).status).toBe("unknown");
    expect(rzp.requests.length).toBe(before);

    const live = ["rzp", "live", "0".repeat(14)].join("_");
    expect(() => razorpay({ env: "prod", keyId: live })).toThrow(/test key only/);
    expect(() => razorpay({ env: "prod", keyId: live, paymentPages: false })).not.toThrow();

    killed = true;
    await expect(razorpay().createPaymentPage(page(), key())).rejects.toMatchObject({
      meta: { reason: "kill_switch" },
    });
  });

  it("refuses a page that is over, a return address without HTTPS and a field it does not know", async () => {
    const p = razorpay();
    await expect(
      p.createPaymentPage(page({ expiresAt: "2026-12-25T05:59:59Z" }), key()),
    ).rejects.toMatchObject({ meta: { reason: "order_expired" } });
    for (const bad of [
      { returnUrl: "http://hub.example.test/" },
      { returnUrl: "javascript:alert(1)" },
      { amountMinor: 10.5 },
      { phone: "x" },
    ])
      await expect(p.createPaymentPage(page(bad), key())).rejects.toThrow();
  });

  it("goes through the router once for a key, and only to a host of the gateway", async () => {
    const doc = {
      version: 1,
      ports: {
        PAYMENTS: {
          primary: { adapter: "razorpay", residency: "IN", max_data_class: "REGULATED" },
        },
      },
    };
    const via = async (adapter: RazorpayPayments) =>
      (
        await Router.create({
          routing: { env: "dev", ...checkRouting(doc, { env: "dev" }) },
          factories: { razorpay: () => adapter },
          idempotency: new MemoryIdempotencyStore(),
          module: "billing",
        })
      ).port<PaymentsPort>("PAYMENTS");
    const p = await via(razorpay());
    const k = key();
    const before = rzp.links.size;
    const made = await p.createPaymentPage!(page(), k);
    expect(await p.createPaymentPage!(page(), k)).toEqual(made);
    expect(rzp.links.size).toBe(before + 1);

    const elsewhere = razorpay();
    const evil = await via(
      Object.assign(elsewhere, {
        createPaymentPage: async () => ({ ...made, url: "https://rzp.io.evil.example/i/x" }),
      }),
    );
    await expect(evil.createPaymentPage!(page(), key())).rejects.toMatchObject({
      code: "IPB-SEC-018",
    });
  });
});

describe("PR-OH-41: what a webhook says", () => {
  const event = async (name: string, payload: Record<string, unknown>) => {
    const body = new TextEncoder().encode(
      JSON.stringify({ event: name, payload, created_at: 1_766_650_000 }),
    );
    const k = new SecretKey("rzp-webhook", "hmac-sha-256", new TextEncoder().encode(webhookSecret));
    const [e] = await razorpay().verifyWebhook(body, {
      "x-razorpay-signature": hmacSha256Hex(k, body),
      "x-razorpay-event-id": "evt_1",
    });
    return e!;
  };

  it("names the three subscription events, with the subscription and the payment", async () => {
    const subscription = { entity: { id: "sub_1" } };
    const payment = { entity: { id: "pay_1", amount: 118_000, status: "captured", method: "upi" } };
    expect(await event("subscription.charged", { subscription, payment })).toMatchObject({
      type: "subscription.charged",
      subscriptionId: "sub_1",
      paymentId: "pay_1",
      amountMinor: 118_000,
      method: "upi",
    });
    for (const type of ["subscription.pending", "subscription.halted"])
      expect(await event(type, { subscription })).toMatchObject({ type, subscriptionId: "sub_1" });
    for (const name of ["subscription.activated", "subscription.cancelled", "subscription.paused"])
      expect(await event(name, { subscription })).toMatchObject({
        type: "mandate.updated",
        subscriptionId: "sub_1",
      });
  });

  it("says which payment page changed", async () => {
    expect(
      await event("payment_link.paid", { payment_link: { entity: { id: "plink_1" } } }),
    ).toEqual(expect.objectContaining({ type: "payment_page.updated", pageId: "plink_1" }));
    expect((await event("invoice.paid", {})).type).toBe("other");
  });
});

describe("PR-OH-43: settlements", () => {
  const range = { from: "2026-12-01T00:00:00Z", to: "2026-12-31T00:00:00Z" };
  // 26 Dec, 01:30 in India; still 25 Dec in UTC.
  const at = Date.parse("2026-12-25T20:00:00Z") / 1000;
  const payment = (o: Partial<StubSettlementEntry> = {}): StubSettlementEntry => ({
    entity_id: "pay_1",
    type: "payment",
    debit: 0,
    credit: 115_216,
    amount: 118_000,
    fee: 2_784,
    tax: 424,
    settlement_id: "setl_1",
    order_id: "order_1",
    order_receipt: "ipb_x",
    ...o,
  });
  const refund = payment({
    entity_id: "rfnd_1",
    type: "refund",
    debit: 10_000,
    credit: 0,
    amount: 10_000,
    fee: 0,
    tax: 0,
    payment_id: "pay_0",
  });
  const settle = (amount: number, entries: StubSettlementEntry[], status = "processed") =>
    rzp.settlements.push({ id: "setl_1", amount, status, utr: "UTR0001", at, entries });

  it("answers the entries of a day in India, the fee apart from its GST", async () => {
    settle(105_216, [payment(), refund, payment({ settled: false, entity_id: "pay_9" })]);
    const p = razorpay();
    expect(await p.settlementEntries("2026-12-25")).toEqual([]);
    const all = await p.settlementEntries("2026-12-26");
    expect(all).toEqual([
      {
        settlementId: "setl_1",
        utr: "UTR0001",
        entryId: "pay_1",
        kind: "payment",
        amountMinor: 118_000,
        feeMinor: 2_360,
        taxMinor: 424,
        netMinor: 115_216,
        paymentId: "pay_1",
        orderId: "order_1",
        orderReference: "ipb_x",
        settledOn: "2026-12-26",
      },
      expect.objectContaining({ kind: "refund", paymentId: "pay_0", netMinor: -10_000 }),
    ]);
    await expect(p.settlementEntries("26 Dec 2026")).rejects.toThrow(/YYYY-MM-DD/);
    const [first] = rzp.settlements[0]!.entries;
    for (const wrong of [{ currency: "USD" }, { amount: "118000" as unknown as number }]) {
      rzp.settlements[0]!.entries[0] = { ...first!, ...wrong };
      await expect(p.settlementEntries("2026-12-26")).rejects.toMatchObject({
        meta: { reason: "unexpected_answer" },
      });
    }
  });

  it("makes a line for each settlement whose entries add up to what was paid out", async () => {
    settle(105_216, [payment(), refund]);
    const off = await razorpay().reconcile(range);
    expect(off).toMatchObject({ settlements: 1, differences: [] });
    expect(off.settlementLines).toBeUndefined();
    const r = await razorpay({ settlementLines: true }).reconcile(range);
    expect(r.differences).toEqual([]);
    expect(r.settlementLines).toEqual([
      {
        settlementId: "setl_1",
        source: "gateway",
        utr: "UTR0001",
        grossMinor: 118_000,
        feesMinor: 2_360,
        taxMinor: 424,
        adjustmentsMinor: -10_000,
        netMinor: 105_216,
        settledOn: "2026-12-26",
      },
    ]);
  });

  it("counts the fee and GST of every entry, and gives each the bank's reference", async () => {
    const transfer = payment({
      entity_id: "trf_1",
      type: "transfer",
      debit: 10_296,
      credit: 0,
      amount: 10_000,
      fee: 296,
      tax: 46,
    });
    const adjustment = payment({
      entity_id: "adj_1",
      type: "adjustment",
      debit: 0,
      credit: 1_000,
      amount: 1_000,
      fee: 0,
      tax: 0,
      settlement_utr: null,
    });
    settle(105_920, [payment(), transfer, adjustment]);
    const p = razorpay({ settlementLines: true });
    expect((await p.settlementEntries("2026-12-26")).map((e) => e.utr)).toEqual(
      Array(3).fill("UTR0001"),
    );
    expect((await p.reconcile(range)).settlementLines).toEqual([
      expect.objectContaining({
        grossMinor: 118_000,
        feesMinor: 2_360 + 250,
        taxMinor: 424 + 46,
        adjustmentsMinor: -9_000,
        netMinor: 105_920,
      }),
    ]);
  });

  it("reports one that does not add up, and makes no line of it", async () => {
    settle(105_217, [payment(), refund]);
    const r = await razorpay({ settlementLines: true }).reconcile(range);
    expect(r.settlementLines).toEqual([]);
    expect(r.differences).toEqual([
      { ref: "setl_1", kind: "settlement_mismatch", ours: 105_216, theirs: 105_217 },
    ]);
    rzp.settlements.length = 0;
    settle(0, []);
    expect((await razorpay({ settlementLines: true }).reconcile(range)).differences).toHaveLength(
      1,
    );
    rzp.settlements.length = 0;
    settle(5, [], "failed");
    const failed = await razorpay({ settlementLines: true }).reconcile(range);
    expect(failed).toMatchObject({ settlements: 1, settlementLines: [], differences: [] });
  });

  it("reads every page of a day", async () => {
    const many = Array.from({ length: 1_001 }, (_, i) => payment({ entity_id: `pay_${i}` }));
    settle(115_216 * 1_001, many);
    const r = await razorpay({ settlementLines: true }).reconcile(range);
    expect(r.settlementLines![0]!.grossMinor).toBe(118_000 * 1_001);
  });

  it("refuses a time with more than it reads, instead of calling the rest missing", async () => {
    const o = await razorpay().createOrder(
      { amountMinor: 100, currency: "INR", customerRef: "c" },
      key(),
    );
    const first = rzp.pay(o.orderId);
    for (let i = 0; i < 1_000; i++)
      rzp.payments.set(`pay_more_${i}`, { ...first, id: `pay_more_${i}`, orderId: `order_m${i}` });
    expect((await razorpay().reconcile(range)).payments).toBe(rzp.payments.size);
    const endless = razorpay();
    const page100 = Array.from({ length: 100 }, () => ({}));
    Object.assign(endless, { json: async () => ({ items: page100 }) });
    await expect(endless.reconcile(range)).rejects.toMatchObject({
      meta: { reason: "range_too_long" },
    });
  });
});

describe("PR-OH-43: a refund looked up by its payment", () => {
  const captured = async (amountMinor = 50_000) => {
    const o = await razorpay().createOrder(
      { amountMinor, currency: "INR", customerRef: "c" },
      key(),
    );
    return rzp.pay(o.orderId).id;
  };
  const refund = (paymentId: string, amount: number) => refundOf(`${paymentId}/${amount}`);

  it("finds it, says absent only when the whole list has none, and fails without an answer", async () => {
    const p = razorpay();
    const pay = await captured();
    const k = key();
    // More refunds than one page of the gateway's list has.
    for (let i = 0; i < 101; i++) await p.refund(refund(pay, 100), key());
    const made = await p.refund(refund(pay, 200), k);
    expect(await p.findRefund(pay, k)).toEqual({ status: "found", result: made });
    expect(await p.findRefund(pay, key())).toEqual({ status: "absent" });
    await expect(p.findRefund("pay_none", k)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    // The retry finds it too, behind the first page, and pays nothing back twice.
    const before = rzp.refunds.length;
    expect(await p.refund(refund(pay, 200), k)).toEqual(made);
    await expect(p.refund(refund(pay, 300), k)).rejects.toMatchObject({ code: "IPB-PORT-004" });
    expect(rzp.refunds.length).toBe(before);
  });

  /** The next read of a payment's refunds shows none: another call made one just after it. */
  const hideOnce = () => {
    Object.defineProperty(rzp.refunds, "filter", {
      configurable: true,
      value: () => {
        Reflect.deleteProperty(rzp.refunds, "filter");
        return [];
      },
    });
  };

  it("answers the refund that a call with the same key made a moment before", async () => {
    const p = razorpay();
    const pay = await captured();
    const k = key();
    const made = await p.refund(refund(pay, 200), k);
    const before = rzp.refunds.length;
    hideOnce();
    expect(await p.refund(refund(pay, 200), k)).toEqual(made);
    expect(rzp.refunds.length).toBe(before);
  });

  it("never calls a refund with a used reference 'not made' when it cannot find it", async () => {
    const p = razorpay();
    const [one, other] = [await captured(), await captured()];
    const k = key();
    await p.refund(refund(one, 200), k);
    const e = await p.refund(refund(other, 200), k).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "refund_unknown" } });
    expect((e as { meta: Record<string, unknown> }).meta["definite"]).toBeUndefined();
  });

  it("takes an answer without a list for no answer, never for 'none'", async () => {
    const p = razorpay();
    const pay = await captured();
    const before = rzp.refunds.length;
    const real = (p as unknown as { json: (...a: unknown[]) => Promise<unknown> }).json;
    Object.assign(p, {
      json: async (...a: unknown[]) =>
        String(a[1]).includes("/refunds") || String(a[1]).startsWith("/payment_links?")
          ? {}
          : real.apply(p, a),
    });
    const noList = { code: "IPB-PORT-002", meta: { reason: "unexpected_answer" } };
    await expect(p.findRefund(pay, key())).rejects.toMatchObject(noList);
    await expect(p.refund(refund(pay, 200), key())).rejects.toMatchObject(noList);
    expect(rzp.refunds.length).toBe(before);
    expect((await p.lookup("createPaymentPage", key())).status).toBe("unknown");

    answers(p, "/orders?", 200, {});
    expect((await p.lookup("createOrder", key())).status).toBe("unknown");
  });

  it("calls a conflict that it cannot explain unknown, for a refund and for a page", async () => {
    const p = razorpay();
    const pay = await captured();
    answers(p, "/refund", 409, { error: { description: "in progress" } });
    await expect(p.refund(refund(pay, 200), key())).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "refund_unknown" },
    });
    const pageUnknown = { code: "IPB-PORT-002", meta: { reason: "payment_page_unknown" } };
    const q = razorpay();
    answers(q, "/payment_links", 409, {});
    await expect(q.createPaymentPage(page(), key())).rejects.toMatchObject(pageUnknown);
    const s = razorpay();
    answers(s, "/payment_links", 400, { error: { description: "reference_id already exists" } });
    await expect(s.createPaymentPage(page(), key())).rejects.toMatchObject(pageUnknown);
    const t = razorpay();
    answers(t, "/payment_links", 400, { error: { description: "amount too low" } });
    await expect(t.createPaymentPage(page(), key())).rejects.toMatchObject({
      meta: { reason: "vendor_rejected", definite: true },
    });
  });

  it("never says 'not made' of a page that Razorpay made but whose address we do not take", async () => {
    const p = razorpay();
    answers(p, "/payment_links", 200, {
      id: "plink_x",
      amount: 118_000,
      currency: "INR",
      status: "created",
      short_url: "https://elsewhere.example.test/x",
    });
    const e = await p.createPaymentPage(page(), key()).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "payment_page_unknown" } });
    expect((e as { meta: Record<string, unknown> }).meta["definite"]).toBeUndefined();
  });

  it("keeps a refusal for another reason definite", async () => {
    const p = razorpay();
    const pay = await captured();
    // The gateway knows of a refund that the payment's record does not show yet.
    const pm = rzp.payments.get(pay)!;
    Object.defineProperty(pm, "refunded", {
      configurable: true,
      get: (() => {
        let reads = 0;
        return () => (++reads > 2 ? pm.amount : 0);
      })(),
    });
    await expect(p.refund(refund(pay, 200), key())).rejects.toMatchObject({
      meta: { reason: "vendor_rejected", definite: true },
    });
  });
});
