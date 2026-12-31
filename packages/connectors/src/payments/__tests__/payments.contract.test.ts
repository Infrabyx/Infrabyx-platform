// PAYMENTS contract legs (PL2 plan §8, P-15). Hermetic: Razorpay and Cashfree stubs built from the
// vendors' official SDKs (PL2-D-66), test mode only, no live key anywhere (P-03). The sandbox legs
// (Razorpay test mode, Cashfree sandbox) skip themselves until the accounts exist (IPB-DEV-04).
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PortError } from "@infrabyx/contracts/errors";
import { checkRouting } from "@infrabyx/contracts/routing";
import type { OrderSpec, PaymentsPort, RefundSpec } from "@infrabyx/contracts/ports";
import { SecretKey, canonicalDigest, hmacSha256, hmacSha256Hex } from "@infrabyx/crypto";
import {
  defineContractSuite,
  startCashfreeStub,
  startRazorpayStub,
  type ContractCase,
  type PaymentsStub,
} from "@infrabyx/testing";
import { MemoryIdempotencyStore, type IdempotencyRequest } from "../../core/idempotency.js";
import { Router } from "../../core/router.js";
import { CashfreePayments } from "../cashfree.js";
import { refundPayload, type RefundApprovals } from "../common.js";
import { RazorpayPayments } from "../razorpay.js";

let rzp: PaymentsStub;
let cf: PaymentsStub;
let killed = false;
const webhookSecret = "rzp-webhook-secret-for-tests-0123456789";
const approved = new Map<
  string,
  { action: string; state: string; payloadDigest: string; delayUntil: Date | null }
>();
const approvals: RefundApprovals = {
  get: async (id) => {
    const a = approved.get(id);
    if (!a) throw new Error("not found");
    return a;
  },
};
const approve = (
  spec: Omit<RefundSpec, "approvalRef">,
  over: Partial<{ action: string; state: string }> = {},
) => {
  const id = `apr_${approved.size + 1}`;
  approved.set(id, {
    action: over.action ?? "payments.refund",
    state: over.state ?? "approved",
    payloadDigest: canonicalDigest(refundPayload({ ...spec, approvalRef: id })),
    delayUntil: null,
  });
  return id;
};

const razorpay = (o: Partial<{ env: "dev" | "prod"; keyId: string; healthProbe: boolean }> = {}) =>
  new RazorpayPayments({
    env: o.env ?? "dev",
    keyId: o.keyId ?? rzp.keyId,
    keySecret: () => rzp.secret,
    webhookSecret,
    approvals,
    killed: () => killed,
    ...(o.healthProbe ? { healthProbe: true } : {}),
    baseUrl: `${rzp.url}/v1`,
    allowLoopbackHttp: true,
  });
const cashfree = (
  o: Partial<{
    env: "dev" | "prod";
    environment: "sandbox" | "production";
    orderCancel: boolean;
  }> = {},
) =>
  new CashfreePayments({
    env: o.env ?? "dev",
    environment: o.environment ?? "sandbox",
    appId: cf.keyId,
    secretKey: () => cf.secret,
    customerContact: async () => ({ phone: "9999900001", email: "customer@example.test" }),
    approvals,
    killed: () => killed,
    ...(o.orderCancel ? { orderCancel: true } : {}),
    baseUrl: `${cf.url}/pg`,
    allowLoopbackHttp: true,
  });

const spec = (amountMinor = 12345): OrderSpec => ({
  amountMinor,
  currency: "INR",
  customerRef: "cus_0001",
});
let n = 0;
const key = (p: string) => `${p}-${Date.now()}-${++n}`;

interface Harness {
  stub(): PaymentsStub;
  /** A signed webhook for a captured payment of `orderId`. */
  captured(
    orderId: string,
    amountMinor: number,
    eventId: string,
  ): { body: Uint8Array; headers: Record<string, string> };
  /** The return parameters the browser posts back after paying `orderId`. */
  checkoutReturn(orderId: string, paymentId: string): Record<string, string>;
  /** Refund target: Razorpay refunds a payment, Cashfree an order. */
  refundTarget(orderId: string, paymentId: string): string;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const rzpHarness: Harness = {
  stub: () => rzp,
  captured: (orderId, amountMinor, eventId) => {
    const body = enc({
      entity: "event",
      event: "payment.captured",
      contains: ["payment"],
      payload: {
        payment: {
          entity: {
            id: "pay_X",
            order_id: orderId,
            amount: amountMinor,
            status: "captured",
            method: "upi",
          },
        },
      },
      created_at: Math.floor(Date.now() / 1000),
    });
    const k = new SecretKey("rzp-webhook", "hmac-sha-256", new TextEncoder().encode(webhookSecret));
    return {
      body,
      headers: { "X-Razorpay-Signature": hmacSha256Hex(k, body), "X-Razorpay-Event-Id": eventId },
    };
  },
  checkoutReturn: (orderId, paymentId) => {
    const k = new SecretKey("rzp-key", "hmac-sha-256", new TextEncoder().encode(rzp.secret));
    return {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: hmacSha256Hex(k, `${orderId}|${paymentId}`),
    };
  },
  refundTarget: (_o, p) => p,
};
const cfHarness: Harness = {
  stub: () => cf,
  captured: (orderId, amountMinor, eventId) => {
    const raw = `{"data":{"order":{"order_id":"${orderId}","order_amount":${(amountMinor / 100).toFixed(2)}},"payment":{"cf_payment_id":"77","payment_status":"SUCCESS","payment_amount":${(amountMinor / 100).toFixed(2)},"payment_group":"upi"}},"event_time":"${new Date().toISOString()}","type":"PAYMENT_SUCCESS_WEBHOOK"}`;
    const body = new TextEncoder().encode(raw);
    const ts = String(Math.floor(Date.now() / 1000));
    const k = new SecretKey("cf-secret", "hmac-sha-256", new TextEncoder().encode(cf.secret));
    const sig = b64(hmacSha256(k, Buffer.concat([Buffer.from(ts), Buffer.from(body)])));
    return {
      body,
      headers: {
        "x-webhook-signature": sig,
        "x-webhook-timestamp": ts,
        "x-idempotency-header": eventId,
      },
    };
  },
  checkoutReturn: (orderId) => ({ order_id: orderId }),
  refundTarget: (o) => o,
};

const cases = (h: () => Harness): Array<ContractCase<PaymentsPort>> => [
  {
    name: "P-04 createOrder: integer paise in, the same paise back; the reference comes from the key",
    async run(p) {
      const k = key("order");
      const o = await p.createOrder(spec(12345), k);
      expect(o).toMatchObject({
        amountMinor: 12345,
        currency: "INR",
        status: "created",
        adapter: p.descriptor.adapter,
      });
      expect(o.reference).toMatch(/^ipb_[0-9a-f]{32}$/);
      if (p.descriptor.adapter === "cashfree") {
        const raw = cf.requests
          .filter((r) => r.path === "/pg/orders")
          .at(-1)!
          .body.toString();
        expect(raw).toContain('"order_amount":123.45');
      }
      await expect(p.createOrder({ ...spec(), amountMinor: 1.5 }, key("bad"))).rejects.toThrow();
      // Neither adapter names a currency, so each takes INR only (PR-EQ-1001).
      await expect(p.createOrder({ ...spec(), currency: "USD" }, key("bad"))).rejects.toMatchObject(
        {
          code: "IPB-PORT-001",
          meta: { reason: "currency_not_taken", definite: true },
        },
      );
    },
  },
  {
    name: "P-09 checkout return: verified server-side, never trusted from the client",
    async run(p) {
      const o = await p.createOrder(spec(), key("ret"));
      const { sessionRef } = await p.createCheckoutSession(o.orderId, {
        success: "https://ld.example.test/paid",
        cancel: "https://ld.example.test/cancel",
      });
      expect(sessionRef).not.toBe("");
      await expect(
        p.createCheckoutSession(o.orderId, {
          success: "http://plain.example.test",
          cancel: "https://x.example.test",
        }),
      ).rejects.toMatchObject({ code: "IPB-SEC-018" });
      const pm = h().stub().pay(o.orderId);
      expect(await p.verifySignature(h().checkoutReturn(o.orderId, pm.id))).toBe(true);
      if (p.descriptor.adapter === "razorpay")
        expect(
          await p.verifySignature({
            ...h().checkoutReturn(o.orderId, pm.id),
            razorpay_payment_id: "pay_forged",
          }),
        ).toBe(false);
      const unpaid = await p.createOrder(spec(), key("unpaid"));
      if (p.descriptor.adapter === "cashfree")
        expect(await p.verifySignature(h().checkoutReturn(unpaid.orderId, "x"))).toBe(false);
    },
  },
  {
    name: "PR-UDF-120 an order's expiry: kept, no checkout after it, and a late payment still reported",
    async run(p) {
      const urls = { success: "https://ld.example.test/p", cancel: "https://ld.example.test/c" };
      const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
      const o = await p.createOrder({ ...spec(), expiresAt }, key("exp"));
      expect(o.expiresAt).toBe(expiresAt);
      expect((await p.createCheckoutSession(o.orderId, urls)).expiresAt).toBe(expiresAt);
      const order = h().stub().orders.get(o.orderId)!;
      if (p.descriptor.adapter === "cashfree") {
        expect(order.expiry).toBe(expiresAt);
        order.status = "EXPIRED";
      } else order.notes = { ipb_expires_at: new Date(Date.now() - 1000).toISOString() };
      await expect(p.createCheckoutSession(o.orderId, urls)).rejects.toMatchObject({
        meta: { reason: "order_expired", definite: true },
      });
      const late = h().captured(o.orderId, 12345, "evt_late");
      expect(await p.verifyWebhook(late.body, late.headers)).toEqual([
        expect.objectContaining({
          type: "payment.captured",
          orderId: o.orderId,
          amountMinor: 12345,
        }),
      ]);
      await expect(
        p.createOrder({ ...spec(), expiresAt: "2020-01-01T00:00:00Z" }, key("past")),
      ).rejects.toMatchObject({ meta: { reason: "order_expired" } });
      const plain = await p.createOrder(spec(), key("noexp"));
      expect(plain).not.toHaveProperty("expiresAt");
      expect(await p.createCheckoutSession(plain.orderId, urls)).not.toHaveProperty("expiresAt");
      expect(p.descriptor.checkoutHosts?.length).toBeGreaterThan(0);
    },
  },
  {
    name: "P-07 refund: refused without an approved R3 request for exactly this payload",
    async run(p) {
      const o = await p.createOrder(spec(50000), key("rf"));
      const pm = h().stub().pay(o.orderId);
      const base = {
        paymentId: h().refundTarget(o.orderId, pm.id),
        amountMinor: 10000,
        reason: "duplicate charge",
      };
      const n0 = h().stub().refunds.length;
      await expect(
        p.refund({ ...base, approvalRef: "apr_missing" }, key("r")),
      ).rejects.toMatchObject({ code: "IPB-SEC-006" });
      const pendingRef = approve(base, { state: "pending" });
      await expect(p.refund({ ...base, approvalRef: pendingRef }, key("r"))).rejects.toMatchObject({
        code: "IPB-SEC-006",
      });
      const otherAction = approve(base, { action: "payments.payout" });
      await expect(p.refund({ ...base, approvalRef: otherAction }, key("r"))).rejects.toMatchObject(
        { code: "IPB-SEC-006" },
      );
      const ok = approve(base);
      await expect(
        p.refund({ ...base, amountMinor: 20000, approvalRef: ok }, key("r")),
      ).rejects.toMatchObject({ code: "IPB-SEC-006" });
      expect(h().stub().refunds.length).toBe(n0);
    },
  },
  {
    name: "P-07 refund: an approved refund runs once; a retry returns it; more than captured is refused",
    async run(p) {
      const o = await p.createOrder(spec(50000), key("rf2"));
      const pm = h().stub().pay(o.orderId);
      const base = {
        paymentId: h().refundTarget(o.orderId, pm.id),
        amountMinor: 30000,
        reason: "goodwill",
      };
      const ref = approve(base);
      const k = key("refund");
      const n0 = h().stub().refunds.length;
      const a = await p.refund({ ...base, approvalRef: ref }, k);
      expect(a).toMatchObject({ amountMinor: 30000, status: "processed" });
      const b = await p.refund({ ...base, approvalRef: ref }, k);
      expect(b.refundId).toBe(a.refundId);
      expect(h().stub().refunds.length).toBe(n0 + 1);
      const more = { ...base, amountMinor: 30000 };
      await expect(
        p.refund({ ...more, approvalRef: approve(more) }, key("refund")),
      ).rejects.toMatchObject({
        meta: { reason: "exceeds_captured" },
      });
    },
  },
  {
    name: "P-12 kill.payments: new money operations get a maintenance error; webhooks and reconcile go on",
    async run(p) {
      const o = await p.createOrder(spec(), key("kill"));
      killed = true;
      try {
        await expect(p.createOrder(spec(), key("k"))).rejects.toMatchObject({
          code: "IPB-PORT-002",
          meta: { reason: "kill_switch" },
        });
        await expect(
          p.createMandate(
            { customerRef: "cus_1", planRef: "plan_1", maxAmountMinor: 100000 },
            key("k"),
          ),
        ).rejects.toMatchObject({ meta: { reason: "kill_switch" } });
        await expect(
          p.refund({ paymentId: "x", amountMinor: 100, reason: "r", approvalRef: "a" }, key("k")),
        ).rejects.toMatchObject({ meta: { reason: "kill_switch" } });
        const w = h().captured(o.orderId, 12345, `evt_${key("e")}`);
        expect(await p.verifyWebhook(w.body, w.headers)).toHaveLength(1);
        expect(
          await p.reconcile({ from: "2026-10-01T00:00:00Z", to: "2026-10-27T00:00:00Z" }),
        ).toMatchObject({ differences: [] });
      } finally {
        killed = false;
      }
    },
  },
  {
    name: "@IPB-02-AT-05 webhooks: signature on the raw body, a stable event id on replay, tampering refused",
    async run(p) {
      const o = await p.createOrder(spec(), key("wh"));
      const id = `evt_${key("e")}`;
      const w = h().captured(o.orderId, 12345, id);
      const [a] = await p.verifyWebhook(w.body, w.headers);
      expect(a).toMatchObject({
        vendorEventId: id,
        type: "payment.captured",
        orderId: o.orderId,
        amountMinor: 12345,
        method: "upi",
      });
      const [b] = await p.verifyWebhook(w.body, w.headers);
      expect(b!.vendorEventId).toBe(a!.vendorEventId);
      const tampered = new TextEncoder().encode(
        new TextDecoder().decode(w.body).replace("12345", "99999").replace("123.45", "999.99"),
      );
      await expect(p.verifyWebhook(tampered, w.headers)).rejects.toMatchObject({
        code: "IPB-API-018",
      });
    },
  },
  {
    name: "createMandate (UPI AutoPay / eNACH) is idempotent by our reference and found by lookup",
    async run(p) {
      const k = key("md");
      const { mandateId } = await p.createMandate(
        { customerRef: "cus_1", planRef: "plan_1", maxAmountMinor: 500000 },
        k,
      );
      expect(mandateId).not.toBe("");
      const found = await p.lookup("createMandate", k);
      if (p.descriptor.adapter === "cashfree")
        expect(found).toEqual({ status: "found", result: { mandateId } });
      else expect(found.status).toBe("unknown");
    },
  },
  {
    name: "P-11 reconcile is read-only and reports differences against our records",
    async run(p) {
      const before = h()
        .stub()
        .requests.filter((r) => r.method !== "GET" && !r.path.endsWith("/settlements")).length;
      const r = await p.reconcile({ from: "2026-10-01T00:00:00Z", to: "2026-10-27T00:00:00Z" });
      expect(r.differences).toEqual([]);
      const after = h()
        .stub()
        .requests.filter((x) => x.method !== "GET" && !x.path.endsWith("/settlements")).length;
      expect(after).toBe(before);
    },
  },
];

beforeAll(async () => {
  [rzp, cf] = await Promise.all([startRazorpayStub(), startCashfreeStub()]);
});
afterAll(async () => {
  await Promise.all([rzp?.close(), cf?.close()]);
});

describe("@IPB-01-15 PAYMENTS hermetic leg: razorpay (stub, test mode)", () => {
  defineContractSuite(
    "PAYMENTS",
    () => razorpay(),
    cases(() => rzpHarness),
    { leg: "hermetic" },
  );

  it("P-03: a live key id is refused outside prod/dr; a test key id in prod except for the probe", () => {
    const live = ["rzp", "live", "0".repeat(14)].join("_");
    expect(() => razorpay({ keyId: live })).toThrow(/outside prod\/dr/);
    expect(() => razorpay({ env: "prod" })).toThrow(/health probe/);
    expect(() => razorpay({ env: "prod", healthProbe: true })).not.toThrow();
    expect(() => razorpay({ keyId: "not_a_key" })).toThrow(/neither a test nor a live/);
  });

  it("P-05 lookup finds an order by its receipt and says absent when there is none", async () => {
    const p = razorpay();
    const k = key("lk");
    const o = await p.createOrder(spec(), k);
    expect(await p.lookup("createOrder", k)).toMatchObject({
      status: "found",
      result: { orderId: o.orderId },
    });
    expect(await p.lookup("createOrder", key("none"))).toEqual({ status: "absent" });
    expect((await p.lookup("refund", k)).status).toBe("unknown");
  });
});

describe("PR-UDF-175: razorpay has no call that closes an order", () => {
  it("says so before anybody asks", () => {
    const p: PaymentsPort = razorpay();
    expect(p.cancelOrder).toBeUndefined();
    expect(p.descriptor.capabilities?.cancelOrder).toBe("unsupported");
  });
});

describe("@IPB-01-15 PAYMENTS hermetic leg: cashfree (stub, sandbox)", () => {
  defineContractSuite(
    "PAYMENTS",
    () => cashfree(),
    cases(() => cfHarness),
    { leg: "hermetic" },
  );

  it("P-03: the production host is refused outside prod/dr; the sandbox in prod", () => {
    expect(() => cashfree({ environment: "production" })).toThrow(/outside prod\/dr/);
    expect(() => cashfree({ env: "prod" })).toThrow(/health probe/);
  });

  it("P-05 a retried create returns the existing order (409) and an idempotency key with another body is a conflict", async () => {
    const p = cashfree();
    const k = key("dup");
    const a = await p.createOrder(spec(20000), k);
    const b = await p.createOrder(spec(20000), k);
    expect(b.orderId).toBe(a.orderId);
    await expect(p.createOrder(spec(30000), k)).rejects.toMatchObject({ code: "IPB-PORT-004" });
    expect(await p.lookup("createOrder", key("none"))).toEqual({ status: "absent" });
  });

  it("PR-UDF-175: closes an open order, may be asked again, and refuses one that is paid", async () => {
    const p = cashfree({ orderCancel: true });
    expect(p.descriptor.capabilities?.cancelOrder).toBe("native");
    const urls = { success: "https://a.example.test/ok", cancel: "https://a.example.test/no" };
    const a = await p.createOrder(spec(), key("close"));
    killed = true;
    try {
      // Also while payments are paused: it takes a way to pay away.
      expect(await p.cancelOrder(a.orderId)).toEqual({
        orderId: a.orderId,
        adapter: "cashfree",
        state: "closed",
      });
    } finally {
      killed = false;
    }
    expect((await p.cancelOrder(a.orderId)).state).toBe("closed");
    await expect(p.createCheckoutSession(a.orderId, urls)).rejects.toMatchObject({
      meta: { reason: "order_not_active" },
    });
    const b = await p.createOrder(spec(), key("paid"));
    cf.pay(b.orderId);
    await expect(p.cancelOrder(b.orderId)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "order_paid", definite: true },
    });
    const over = await p.createOrder(spec(), key("over"));
    cf.orders.get(over.orderId)!.status = "EXPIRED";
    expect((await p.cancelOrder(over.orderId)).state).toBe("closed");
    const busy = await p.createOrder(spec(), key("busy"));
    cf.orders.get(busy.orderId)!.status = "TERMINATION_REQUESTED";
    expect((await p.cancelOrder(busy.orderId)).state).toBe("closing");
    await expect(p.cancelOrder("ipb_nobody")).rejects.toMatchObject({ code: "IPB-PORT-001" });
  });

  it("PR-UDF-175: never says closed when cashfree does not, and is off by default", async () => {
    const o = await cashfree().createOrder(spec(), key("off"));
    await expect(cashfree().cancelOrder(o.orderId)).rejects.toMatchObject({
      meta: { reason: "order_cancel_off" },
    });
    expect(cashfree().descriptor.capabilities?.cancelOrder).toBe("unsupported");
    // A 200 whose order is still open, a refusal of an open order, and no answer.
    for (const [status, reason] of [
      [200, "order_still_open"],
      [400, "vendor_rejected"],
      [503, undefined],
    ] as const) {
      const server = createServer((req, res) => {
        res.writeHead(req.method === "GET" ? 200 : status, { "content-type": "application/json" });
        res.end(JSON.stringify({ order_id: "o", order_status: "ACTIVE" }));
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const { port } = server.address() as AddressInfo;
      const p = new CashfreePayments({
        env: "dev",
        environment: "sandbox",
        appId: "a",
        secretKey: "s",
        customerContact: async () => ({ phone: "9999900001" }),
        orderCancel: true,
        baseUrl: `http://127.0.0.1:${port}/pg`,
        allowLoopbackHttp: true,
      });
      const e = await p.cancelOrder("o").then(
        () => null,
        (x: unknown) => x,
      );
      server.close();
      expect(e, String(status)).toBeInstanceOf(PortError);
      if (reason) expect(e).toMatchObject({ meta: { reason } });
    }
  });

  // The bodies are those of Razorpay's page "Disputes Webhook Events", read on 31 Dec 2026.
  it("razorpay tells that a bank asks a payment back (PR-EQ-1007)", async () => {
    const p = razorpay();
    const key = new SecretKey(
      "rzp-webhook",
      "hmac-sha-256",
      new TextEncoder().encode(webhookSecret),
    );
    const tell = async (event: string, dispute: Record<string, unknown> = {}) => {
      const body = Buffer.from(
        JSON.stringify({
          entity: "event",
          event,
          contains: ["payment", "dispute"],
          payload: {
            payment: {
              entity: {
                id: "pay_1",
                amount: 5297600,
                currency: "INR",
                status: "captured",
                order_id: "order_1",
                method: "card",
                email: "payer@example.com",
                contact: "+919900000000",
              },
            },
            dispute: {
              entity: {
                id: "disp_1",
                payment_id: "pay_1",
                amount: 39000,
                currency: "INR",
                amount_deducted: 0,
                reason_code: "processed_invalid_expired_card",
                respond_by: 1590431400,
                status: "open",
                phase: "chargeback",
                ...dispute,
              },
            },
          },
          created_at: 1589907977,
        }),
      );
      const [e] = await p.verifyWebhook(body, {
        "x-razorpay-signature": hmacSha256Hex(key, body),
        "x-razorpay-event-id": "evt_1",
      });
      return e!;
    };
    expect(await tell("payment.dispute.created")).toEqual({
      vendorEventId: "evt_1",
      type: "payment.disputed",
      orderId: "order_1",
      paymentId: "pay_1",
      amountMinor: 39000,
      dispute: {
        disputeId: "disp_1",
        state: "action_required",
        respondBy: "2020-05-25T18:30:00.000Z",
        reasonCode: "processed_invalid_expired_card",
      },
      at: "2020-05-19T17:06:17.000Z",
    });
    for (const [event, state] of [
      ["action_required", "action_required"],
      ["under_review", "under_review"],
      ["won", "won"],
      ["lost", "lost"],
      ["closed", "closed"],
      ["something_new", "unknown"],
    ] as const)
      expect((await tell(`payment.dispute.${event}`)).dispute?.state, event).toBe(state);
    expect(
      (await tell("payment.dispute.created", { currency: "USD" })).amountMinor,
    ).toBeUndefined();
  });

  // The bodies are those of Cashfree's page "Dispute Webhooks", version 2023-08-01.
  it("a bank asks a payment back: a message with the last day, and nothing about the payer (PR-EQ-1007)", async () => {
    const p = cashfree();
    const key = new SecretKey("cf-secret", "hmac-sha-256", new TextEncoder().encode(cf.secret));
    const tell = async (type: string, dispute: Record<string, unknown>) => {
      const body = Buffer.from(
        JSON.stringify({
          data: {
            dispute: {
              dispute_id: "433475258",
              dispute_type: "DISPUTE",
              reason_code: "1402",
              reason_description: "Duplicate Processing",
              dispute_amount: 3,
              respond_by: "2023-06-18T23:59:59+05:30",
              cf_dispute_remarks: "free text",
              dispute_action_on: "MERCHANT",
              ...dispute,
            },
            order_details: {
              order_id: "order_1",
              order_amount: 30,
              order_currency: "INR",
              cf_payment_id: 885473311,
              payment_amount: 30,
              payment_currency: "INR",
            },
            customer_details: {
              customer_name: "A Payer",
              customer_phone: "8000000000",
              customer_email: "payer@example.com",
            },
          },
          event_time: "2023-06-15T21:50:04+05:30",
          type,
        }),
      );
      const at = String(Math.floor(Date.now() / 1000));
      const [event] = await p.verifyWebhook(body, {
        "x-webhook-timestamp": at,
        "x-webhook-signature": b64(hmacSha256(key, Buffer.concat([Buffer.from(at), body]))),
      });
      return event!;
    };
    const made = await tell("DISPUTE_CREATED", { dispute_status: "DISPUTE_CREATED" });
    expect(made).toEqual({
      vendorEventId: made.vendorEventId,
      type: "payment.disputed",
      orderId: "order_1",
      paymentId: "885473311",
      amountMinor: 300,
      dispute: {
        disputeId: "433475258",
        state: "action_required",
        respondBy: "2023-06-18T18:29:59.000Z",
        reasonCode: "1402",
      },
      at: "2023-06-15T16:20:04.000Z",
    });
    for (const [type, dispute_status, state] of [
      ["DISPUTE_UPDATED", "PRE_ARBITRATION_CREATED", "action_required"],
      ["DISPUTE_UPDATED", "CHARGEBACK_INSUFFICIENT_EVIDENCE", "action_required"],
      ["DISPUTE_UPDATED", "CHARGEBACK_DOCS_RECEIVED", "under_review"],
      ["DISPUTE_UPDATED", "SOMETHING_NEW", "unknown"],
      ["DISPUTE_CLOSED", "CHARGEBACK_MERCHANT_WON", "won"],
      ["DISPUTE_CLOSED", "DISPUTE_MERCHANT_LOST", "lost"],
      ["DISPUTE_CLOSED", "DISPUTE_MERCHANT_ACCEPTED", "accepted"],
    ] as const)
      expect((await tell(type, { dispute_status })).dispute?.state, dispute_status).toBe(state);
    const foreign = await tell("DISPUTE_CREATED", { dispute_amount_currency: "USD" });
    expect(foreign).toMatchObject({ type: "payment.disputed", dispute: { state: "unknown" } });
    expect(foreign.amountMinor).toBeUndefined();
  });

  it("webhooks outside ±5 minutes are refused", async () => {
    const p = cashfree();
    const w = cfHarness.captured("ipb_x", 100, "e1");
    const old = String(Math.floor(Date.now() / 1000) - 600);
    const k = new SecretKey("cf-secret", "hmac-sha-256", new TextEncoder().encode(cf.secret));
    const sig = b64(hmacSha256(k, Buffer.concat([Buffer.from(old), Buffer.from(w.body)])));
    await expect(
      p.verifyWebhook(w.body, {
        ...w.headers,
        "x-webhook-timestamp": old,
        "x-webhook-signature": sig,
      }),
    ).rejects.toMatchObject({ code: "IPB-API-018" });
  });
});

describe("PAYMENTS through the router (P-05, P-07, P-08)", () => {
  const doc = {
    version: 1,
    ports: {
      PAYMENTS: {
        primary: { adapter: "razorpay", residency: "IN", max_data_class: "REGULATED" },
        secondary: {
          adapter: "cashfree",
          residency: "IN",
          max_data_class: "REGULATED",
          mode: "active_failover",
        },
      },
    },
  };
  const router = async (
    extra: { onUnresolved?: (req: IdempotencyRequest, reason: string) => void } = {},
  ) => {
    const events: Array<{ e: string; d: Record<string, string> }> = [];
    const store = new MemoryIdempotencyStore();
    const r = await Router.create({
      routing: { env: "dev", ...checkRouting(doc, { env: "dev" }) },
      factories: { razorpay: () => razorpay(), cashfree: () => cashfree() },
      idempotency: store,
      events: { emit: (e, d) => void events.push({ e, d }) },
      module: "billing",
      ...extra,
    });
    return { r, events, store };
  };

  it("@IPB-02-AT-05 scenario 1: the same key creates one order; the same key with another amount is a conflict", async () => {
    const { r } = await router();
    const p = r.port<PaymentsPort>("PAYMENTS");
    const k = key("rt");
    const n0 = rzp.orders.size;
    const a = await p.createOrder(spec(), k);
    const b = await p.createOrder(spec(), k);
    expect(b).toEqual(a);
    expect(rzp.orders.size).toBe(n0 + 1);
    await expect(p.createOrder(spec(99900), k)).rejects.toMatchObject({ code: "IPB-PORT-004" });
  });

  it("PR-UDF-120 a checkout page on a host the adapter does not publish never reaches the caller", async () => {
    const answers = async (url: string, hosts?: readonly string[]) => {
      const a = razorpay();
      const r = await Router.create({
        routing: { env: "dev", ...checkRouting(doc, { env: "dev" }) },
        factories: {
          razorpay: () =>
            Object.assign(a, {
              descriptor: { ...a.descriptor, checkoutHosts: hosts },
              createCheckoutSession: async () => ({ sessionRef: "s", url }),
            }),
          cashfree: () => cashfree(),
        },
        idempotency: new MemoryIdempotencyStore(),
        module: "billing",
      });
      const urls = { success: "https://ld.example.test/p", cancel: "https://ld.example.test/c" };
      return r.port<PaymentsPort>("PAYMENTS").createCheckoutSession("order_1", urls);
    };
    const hosts = ["checkout.razorpay.com"];
    await expect(answers("https://checkout.razorpay.com/x", hosts)).resolves.toMatchObject({
      sessionRef: "s",
    });
    for (const [url, h] of [
      ["https://checkout.razorpay.com.evil.example/x", hosts],
      ["http://checkout.razorpay.com/x", hosts],
      ["https://checkout.razorpay.com/x", undefined],
    ] as const)
      await expect(answers(url, h)).rejects.toMatchObject({ code: "IPB-SEC-018" });
  });

  it("a pending order is looked up at the PA before any new call; it is never created twice", async () => {
    const { r, store } = await router();
    const p = r.port<PaymentsPort>("PAYMENTS");
    const k = key("pend");
    // The earlier attempt created the order at the PA but its answer was lost: the record is pending.
    const earlier = await razorpay().createOrder(spec(), k);
    await store.reserve({
      port: "PAYMENTS",
      adapter: "razorpay",
      operation: "createOrder",
      key: k,
      request: [spec()],
      dataClass: "REGULATED",
      money: true,
    });
    const n0 = rzp.orders.size;
    expect((await p.createOrder(spec(), k)).orderId).toBe(earlier.orderId);
    expect(rzp.orders.size).toBe(n0);
  });

  it("a pending refund the PA cannot resolve is never retried: it goes to the human queue", async () => {
    const unresolved: string[] = [];
    const { r, store } = await router({
      onUnresolved: (req, reason) => void unresolved.push(`${req.operation}: ${reason}`),
    });
    const p = r.port<PaymentsPort>("PAYMENTS");
    const o = await razorpay().createOrder(spec(50000), key("q"));
    const pm = rzp.pay(o.orderId);
    const base = { paymentId: pm.id, amountMinor: 1000, reason: "r" };
    const refund = { ...base, approvalRef: approve(base) };
    const k = key("qrf");
    await store.reserve({
      port: "PAYMENTS",
      adapter: "razorpay",
      operation: "refund",
      key: k,
      request: [refund],
      dataClass: "REGULATED",
      money: true,
    });
    const n0 = rzp.refunds.length;
    await expect(p.refund(refund, k)).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "pending_unresolved" },
    });
    expect(rzp.refunds.length).toBe(n0);
    expect(unresolved).toHaveLength(1);
  });

  it("@IPB-01-AT-08 after repeated 5xx from razorpay the next order goes to cashfree and AdapterFailedOver is emitted; refunds stay with their PA", async () => {
    const { r, events } = await router();
    const p = r.port<PaymentsPort>("PAYMENTS");
    rzp.failNext(6, 503);
    try {
      for (let i = 0; i < 5; i++)
        await expect(p.createOrder(spec(), key("fo"))).rejects.toMatchObject({
          code: "IPB-PORT-002",
        });
      const o = await p.createOrder(spec(), key("fo"));
      expect(o.adapter).toBe("cashfree");
      expect(events.find((x) => x.e === "AdapterFailedOver")?.d).toMatchObject({
        from_adapter: "razorpay",
        to_adapter: "cashfree",
      });
      // A refund never fails over; the cashfree order is refunded on cashfree.
      const base = { paymentId: "pay_any", amountMinor: 100, reason: "r" };
      await expect(
        p.refund({ ...base, approvalRef: approve(base) }, key("x")),
      ).rejects.toMatchObject({ code: "IPB-PORT-002" });
      cf.pay(o.orderId);
      const cfBase = { paymentId: o.orderId, amountMinor: 100, reason: "r" };
      const rf = await r
        .portFor<PaymentsPort>("PAYMENTS", "cashfree")
        .refund({ ...cfBase, approvalRef: approve(cfBase) }, key("cfr"));
      expect(rf.status).toBe("processed");
    } finally {
      rzp.failNext(0);
    }
  });
});
