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
