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
});
