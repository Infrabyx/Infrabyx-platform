// ST-M01 beyond the worked example (PR-FBX-63): the square-root combination, a stressed year's
// profit counted, the Tier 1 floor, losses that are not provisions, and refusals.
import { describe, expect, it } from "vitest";
import {
  STRESS_RISKS,
  capitalAfterStress,
  lossToFloor,
  reverseStress,
  type StressBase,
} from "../index.js";

const base: StressBase = {
  tier1: "100",
  tier2: "20",
  rwa: "600",
  outsideLiabilities: "500",
  ownedFund: "100",
  operatingProfit: "30",
  creditCost: "10",
};
const zeros = STRESS_RISKS.map(() => "0");
const only = (i: number, v: string) => zeros.map((z, j) => (j === i ? v : z));

describe("capitalAfterStress", () => {
  it("combines by the square root of the sum of squares when chosen", () => {
    const l = zeros.map((z, j) => (j === 0 ? "30" : j === 5 ? "40" : z));
    expect(capitalAfterStress(base, l, { taxRate: "0.25" }).totalLoss.toString()).toBe("70");
    expect(
      capitalAfterStress(base, l, {
        taxRate: "0.25",
        combination: "Square root of sum of squares",
      }).totalLoss.toString(),
    ).toBe("50");
  });
  it("counts a stressed year's profit after tax only when asked", () => {
    expect(capitalAfterStress(base, only(5, "4"), { taxRate: "0.25" }).tier1.toString()).toBe(
      "100",
    );
    expect(
      capitalAfterStress(base, only(5, "4"), {
        taxRate: "0.25",
        countProfit: true,
      }).tier1.toString(),
    ).toBe("112");
  });
  it("reduces RWA only by provisions, and only up to the fall in Tier 1", () => {
    const credit = capitalAfterStress(base, only(0, "50"), { taxRate: "0.25" });
    expect(credit.tier1Change.toString()).toBe("-30");
    expect(credit.rwa.toString()).toBe("570");
    const operational = capitalAfterStress(base, only(5, "50"), { taxRate: "0.25" });
    expect(operational.rwa.toString()).toBe("600");
    expect(operational.crar.lt(credit.crar)).toBe(true);
  });
  it("refuses a minimum below the Directions and a list of the wrong length", () => {
    expect(() => capitalAfterStress(base, zeros, { taxRate: "0.25", minimumCrar: "0.12" })).toThrow(
      /minimumCrar/,
    );
    expect(() => capitalAfterStress(base, ["1"], { taxRate: "0.25" })).toThrow(/losses/);
    expect(() =>
      capitalAfterStress(
        base,
        zeros.map(() => 0 as unknown as string),
        { taxRate: "0.25" },
      ),
    ).toThrow();
  });
});

describe("lossToFloor (the reverse stress by bisection)", () => {
  it("finds the Tier 1 floor and any other floor", () => {
    const t = lossToFloor(base, { taxRate: "0.25" }, { ratio: "tier1" });
    expect(t.after.tier1Ratio.minus("0.10").abs().lt("1e-12")).toBe(true);
    const f = lossToFloor(base, { taxRate: "0.25" }, { floor: "0.18" });
    expect(f.after.crar.minus("0.18").abs().lt("1e-12")).toBe(true);
    expect(f.loss.lt(lossToFloor(base, { taxRate: "0.25" }).loss)).toBe(true);
  });
  it("needs a smaller loss when the loss is not a provision", () => {
    const all = lossToFloor(base, { taxRate: "0.25" }).loss;
    const none = lossToFloor(base, { taxRate: "0.25" }, { provisionShare: "0" }).loss;
    expect(none.lt(all)).toBe(true);
  });
  it("gives 0 when the ratio is already at or below the floor", () => {
    expect(
      lossToFloor({ ...base, tier1: "50", tier2: "0" }, { taxRate: "0.25" }).loss.toString(),
    ).toBe("0");
  });
  it("agrees with the closed form", () => {
    const r = reverseStress(base, { taxRate: "0.25" });
    expect(
      lossToFloor(base, { taxRate: "0.25" }).loss.minus(r.lossAfterProfit).abs().lt("1e-9"),
    ).toBe(true);
    expect(r.largestBorrowers).toBe("n/a");
  });
});
