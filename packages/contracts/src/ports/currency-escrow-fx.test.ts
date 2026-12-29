// The currency of an order, and the ESCROW and FX ports' own rules (Equator PR-EQ-1001 to 1003;
// ADR-0022; R1-D-747).
import { describe, expect, it } from "vitest";
import { PORT_CATALOGUE, R1_PORTS } from "./catalogue.js";
import { portDefaultDataClass } from "./common.js";
import { assertCurrencyTaken, currenciesOf } from "./currency.js";
import { EscrowDayLine, escrowInstructionKey } from "./escrow.js";
import { FxRate, fxRateAnswers } from "./fx.js";
import { MoneyIdempotencyKey } from "./money.js";
import { OrderSpec, PaymentPageSpec } from "./payments.js";

const d = { port: "PAYMENTS", adapter: "a" };

describe("the currency of an order (PR-EQ-1001)", () => {
  it("is one we know, and one that the adapter takes; INR when it says nothing", () => {
    const order = { amountMinor: 100, currency: "USD", customerRef: "c" };
    expect(OrderSpec.parse(order).currency).toBe("USD");
    expect(OrderSpec.safeParse({ ...order, currency: "XAU" }).success).toBe(false);
    expect(PaymentPageSpec.safeParse(order).success).toBe(false);
    expect(currenciesOf({})).toEqual(["INR"]);
    expect(() => assertCurrencyTaken(d, "INR")).not.toThrow();
    expect(() => assertCurrencyTaken(d, "USD")).toThrow(
      expect.objectContaining({
        code: "IPB-PORT-001",
        meta: expect.objectContaining({ reason: "currency_not_taken", definite: true }),
      }),
    );
    expect(() => assertCurrencyTaken({ ...d, currencies: ["USD"] }, "USD")).not.toThrow();
    expect(() => assertCurrencyTaken({ ...d, currencies: ["USD"] }, "INR")).toThrow();
  });
});

describe("ESCROW and FX (PR-EQ-1002, PR-EQ-1003)", () => {
  it("are registered without an adapter, with their data class", () => {
    for (const name of ["ESCROW", "FX"] as const) {
      expect(R1_PORTS).toContain(name);
      expect(PORT_CATALOGUE[name].ownerFile).toMatch(/^ADR-0022/);
    }
    expect(portDefaultDataClass("ESCROW")).toBe("REGULATED");
    expect(portDefaultDataClass("FX")).toBe("INTERNAL");
  });

  it("make one key for one instruction, and refuse a day that does not add up", () => {
    const key = escrowInstructionKey("esc_1", 2);
    expect(MoneyIdempotencyKey.safeParse(key).success).toBe(true);
    expect(key).not.toBe(escrowInstructionKey("esc_1", 3));
    const line = {
      accountId: "esc_1",
      currency: "INR",
      openingMinor: 10,
      inMinor: 5,
      releasedMinor: 3,
      returnedMinor: 2,
      closingMinor: 10,
      creditIds: ["cr_1"],
      instructions: [1, 2],
    };
    expect(EscrowDayLine.safeParse(line).success).toBe(true);
    expect(EscrowDayLine.safeParse({ ...line, closingMinor: 11 }).success).toBe(false);
  });

  it("take a rate as a decimal text above zero, for ten days and never for an earlier day", () => {
    const rate = {
      currency: "USD",
      per: 1,
      inr: "90.1234",
      on: "2026-12-28",
      publishedAt: "2026-12-28T13:00:00+05:30",
      source: "fbil",
      sha256: "b".repeat(64),
      fetchedAt: "2026-12-28T13:05:00+05:30",
      adapter: "a",
    };
    expect(FxRate.safeParse(rate).success).toBe(true);
    for (const inr of ["0", "0.00", "01.5", "-1", "9e1", "90,1", 90.1])
      expect(FxRate.safeParse({ ...rate, inr }).success, String(inr)).toBe(false);
    expect(fxRateAnswers("2026-12-18", "2026-12-28")).toBe(true);
    expect(fxRateAnswers("2026-12-17", "2026-12-28")).toBe(false);
    expect(fxRateAnswers("2026-12-29", "2026-12-28")).toBe(false);
  });
});
