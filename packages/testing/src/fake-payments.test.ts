// The payments fake and the checkout-host rule (PR-UDF-120; R1-D-561).
import { describe, expect, it } from "vitest";
import { assertCheckoutUrl } from "@infrabyx/contracts/ports";
import { FAKE_CHECKOUT_HOST, FakePayments } from "@infrabyx/fakes";

const urls = { success: "https://a.example.test/s", cancel: "https://a.example.test/c" };
const spec = { amountMinor: 50_000, currency: "INR" as const, customerRef: "cus_1" };

describe("PR-UDF-120: the payments fake", () => {
  it("offers no page after the expiry, and still reports a payment that was under way", async () => {
    let now = Date.parse("2026-12-23T10:00:00Z");
    const p = new FakePayments({ now: () => now });
    const o = await p.createOrder({ ...spec, expiresAt: "2026-12-23T10:30:00Z" }, "k1");
    const page = await p.createCheckoutSession(o.orderId, urls);
    expect(page).toMatchObject({ expiresAt: "2026-12-23T10:30:00Z" });
    now += 31 * 60_000;
    const expired = { code: "IPB-PORT-001", meta: { reason: "order_expired" } };
    await expect(p.createCheckoutSession(o.orderId, urls)).rejects.toMatchObject(expired);
    expect(() => p.pay(o.orderId)).toThrow(/order has expired/);
    const late = p.pay(o.orderId, { late: true });
    expect(await p.verifyWebhook(late.body, late.headers)).toEqual([
      expect.objectContaining({ type: "payment.captured", amountMinor: 50_000 }),
    ]);
    await expect(p.verifyWebhook(late.body, {})).rejects.toMatchObject({ code: "IPB-API-018" });
    expect((await p.reconcile({ from: "a", to: "b" })).payments).toBe(1);
    const free = await p.createOrder(spec, "k2");
    now += 400 * 86_400_000;
    await expect(p.createCheckoutSession(free.orderId, urls)).resolves.not.toHaveProperty(
      "expiresAt",
    );
  });

  it("takes an order in a foreign currency, and its webhook says which (PR-EQ-1001)", async () => {
    const p = new FakePayments();
    const usd = await p.createOrder({ ...spec, currency: "USD" }, "k-usd");
    expect(usd).toMatchObject({ currency: "USD", amountMinor: 50_000 });
    await expect(p.createOrder(spec, "k-usd")).rejects.toMatchObject({ code: "IPB-PORT-004" });
    const paid = p.pay(usd.orderId);
    expect(await p.verifyWebhook(paid.body, paid.headers)).toEqual([
      expect.objectContaining({ currency: "USD", amountMinor: 50_000 }),
    ]);
  });

  it("allows a checkout page only on a published host", async () => {
    const p = new FakePayments();
    const o = await p.createOrder(spec, "k");
    const { url } = await p.createCheckoutSession(o.orderId, urls);
    expect(() => assertCheckoutUrl(p.descriptor, url)).not.toThrow();
    for (const bad of [
      `http://${FAKE_CHECKOUT_HOST}/pay`,
      `https://${FAKE_CHECKOUT_HOST}.evil.example/pay`,
      `https://${FAKE_CHECKOUT_HOST}@evil.example/pay`,
      `https://u:p@${FAKE_CHECKOUT_HOST}/pay`,
      `https://${FAKE_CHECKOUT_HOST}:8443/pay`,
      "//evil.example",
      "",
    ])
      expect(() => assertCheckoutUrl(p.descriptor, bad), bad).toThrow(
        expect.objectContaining({ code: "IPB-SEC-018" }) as Error,
      );
    expect(() => assertCheckoutUrl({ adapter: "x" }, url)).toThrow();
  });

  it("PR-UDF-175: closes an order that nobody has paid", async () => {
    const p = new FakePayments();
    const o = await p.createOrder(spec, "c1");
    expect((await p.cancelOrder(o.orderId)).state).toBe("closed");
    expect((await p.cancelOrder(o.orderId)).state).toBe("closed");
    expect(() => p.pay(o.orderId)).toThrow("closed");
    // The payment that was under way is captured all the same.
    p.pay(o.orderId, { late: true });
    await expect(p.cancelOrder(o.orderId)).rejects.toMatchObject({
      meta: { reason: "order_paid" },
    });
  });

  it("PR-OH-41: has a hosted page that is paid once, cancelled, or over", async () => {
    let now = Date.parse("2026-12-25T10:00:00Z");
    const p = new FakePayments({ now: () => now });
    const ask = { ...spec, description: "Invoice 1", expiresAt: "2026-12-25T11:00:00Z" };
    const page = await p.createPaymentPage(ask, "k1");
    expect(() => assertCheckoutUrl(p.descriptor, page.url)).not.toThrow();
    expect(await p.createPaymentPage(ask, "k1")).toEqual(page);
    await expect(p.createPaymentPage({ ...ask, amountMinor: 1 }, "k1")).rejects.toMatchObject({
      code: "IPB-PORT-004",
    });
    const { paymentId } = p.payPage(page.pageId);
    expect(await p.paymentPage(page.pageId)).toMatchObject({
      state: "paid",
      paymentIds: [paymentId],
    });
    expect(() => p.payPage(page.pageId)).toThrow();
    await expect(p.cancelPaymentPage(page.pageId)).rejects.toMatchObject({
      meta: { reason: "page_paid" },
    });
    const other = await p.createPaymentPage(ask, "k2");
    expect((await p.cancelPaymentPage(other.pageId)).state).toBe("cancelled");
    expect(() => p.payPage(other.pageId)).toThrow();
    const late = await p.createPaymentPage(ask, "k3");
    now += 3_600_000;
    expect((await p.paymentPage(late.pageId)).state).toBe("expired");

    const refund = { paymentId, amountMinor: 100, reason: "r", approvalRef: "a" };
    const made = await p.refund(refund, "r1");
    expect(await p.findRefund(paymentId, "r1")).toEqual({ status: "found", result: made });
    expect(await p.findRefund(paymentId, "r2")).toEqual({ status: "absent" });
  });
});

describe("PR-EQ-1004 and PR-EQ-1007 (1): numbers, an earlier payment, and what was paid out", () => {
  it("two processes share no number, and a seed repeats them", async () => {
    const paid = async (o: { seed?: string } = {}) => {
      const p = new FakePayments(o);
      const r = p.pay((await p.createOrder(spec, "k")).orderId);
      const [event] = await p.verifyWebhook(r.body, r.headers);
      return [r.paymentId, event!.vendorEventId];
    };
    const [a, b] = [await paid(), await paid()];
    expect(a[0]).not.toBe(b[0]);
    expect(a[1]).not.toBe(b[1]);
    expect(await paid({ seed: "run1" })).toEqual(["pay_fake_run1_1", "evt_fake_run1_1"]);
    expect(() => new FakePayments({ seed: "Not one" })).toThrow(/seed/);
  });

  it("a payment of an earlier process can be given back, and never more than it was", async () => {
    const p = new FakePayments();
    const old = { paymentId: "pay_old", orderId: "ord_old", amountMinor: 10_000 };
    p.remember({ ...old, refundedMinor: 4_000 });
    p.remember({ ...old, refundedMinor: 0 });
    const refund = (amountMinor: number, key: string) =>
      p.refund({ paymentId: "pay_old", amountMinor, reason: "test", approvalRef: "a1" }, key);
    await expect(refund(6_001, "r1")).rejects.toMatchObject({
      meta: { reason: "exceeds_captured" },
    });
    expect(await refund(6_000, "r2")).toMatchObject({ status: "processed" });
    expect(await p.verifySignature({ order_id: "ord_old" })).toBe(true);
    expect(() => p.remember({ ...old, paymentId: "x", refundedMinor: 10_001 })).toThrow();
  });

  it("a bank asks a payment back: the signed message, one id through its states, no more than was paid", async () => {
    const p = new FakePayments({ seed: "s", now: () => Date.parse("2026-12-31T06:00:00Z") });
    const { orderId } = await p.createOrder({ ...spec, amountMinor: 10_000 }, "k");
    const { paymentId } = p.pay(orderId);
    const asked = p.dispute(paymentId, { amountMinor: 4_000 });
    expect(await p.verifyWebhook(asked.body, asked.headers)).toEqual([
      {
        vendorEventId: "evt_fake_s_2",
        type: "payment.disputed",
        orderId,
        paymentId,
        amountMinor: 4_000,
        dispute: {
          disputeId: "disp_fake_s_2",
          state: "action_required",
          respondBy: "2027-01-03T06:00:00.000Z",
        },
        at: "2026-12-31T06:00:00.000Z",
      },
    ]);
    const lost = p.dispute(paymentId, { disputeId: asked.disputeId, state: "lost" });
    const [event] = await p.verifyWebhook(lost.body, lost.headers);
    expect(event?.dispute).toMatchObject({ disputeId: asked.disputeId, state: "lost" });
    expect(event?.vendorEventId).toBe("evt_fake_s_3");
    expect(() => p.dispute(paymentId, { amountMinor: 10_001 })).toThrow(/amount of the payment/);
    expect(() => p.dispute("pay_none")).toThrow();
  });

  it("answers the entries of a day with the fee and the tax, each payment and refund once", async () => {
    const p = new FakePayments({ seed: "s" });
    const { orderId } = await p.createOrder({ ...spec, amountMinor: 99_999 }, "k");
    const { paymentId } = p.pay(orderId);
    // 2% of 99,999 is 1,999.98 and 18% of 2,000 is 360.
    expect(p.settle("2026-12-30")).toEqual([
      expect.objectContaining({
        entryId: paymentId,
        kind: "payment",
        orderId,
        feeMinor: 2_000,
        taxMinor: 360,
        netMinor: 97_639,
      }),
    ]);
    await p.refund({ paymentId, amountMinor: 500, reason: "test", approvalRef: "a1" }, "r");
    expect(p.settle("2026-12-31")).toEqual([
      expect.objectContaining({ kind: "refund", amountMinor: 500, netMinor: -500, paymentId }),
    ]);
    expect(p.settle("2027-01-01")).toEqual([]);
    expect(await p.settlementEntries("2026-12-30")).toHaveLength(1);
    expect(await p.settlementEntries("2026-12-29")).toEqual([]);
    expect(await p.reconcile({ from: "2026-12-30", to: "2026-12-31" })).toMatchObject({
      settlements: 2,
    });
    expect(() => p.settle("31-12-2026")).toThrow(/day/);
  });
});
