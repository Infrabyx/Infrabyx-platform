// ST-M01, the owner's worked example (fictitious NBFC): Combined Result's capital after stress
// (rows 20 and 23 to 41, three scenarios), Reverse Stress (every formula cell) and the ranks of the
// twenty largest borrowers, from Setup, Base Data Input, Scenarios and the scenario losses of
// Combined Result rows 7 to 19 (PR-FBX-63). The losses by risk come from the risk sheets, which
// stay with the product (FinbyxCl's Phase 14d), so those rows are inputs here, not outputs.
import { describe, expect, it } from "vitest";
import {
  STRESS_RISKS,
  capitalAfterStress,
  lossToFloor,
  reverseStress,
  type StressBase,
  type StressSetup,
} from "../index.js";
import { ORACLES, openOracle } from "./oracle.js";

const o = openOracle(ORACLES.st);
const n = (sheet: string, ref: string) => o.num(sheet, ref).toString();
const s = (sheet: string, ref: string) => String(o.value(sheet, ref) ?? "");
const BI = "Base Data Input";
const CR = "Combined Result";
const RS = "Reverse Stress";
const base: StressBase = {
  tier1: n(BI, "B6"),
  tier2: n(BI, "B7"),
  rwa: n(BI, "B8"),
  outsideLiabilities: n(BI, "B10"),
  ownedFund: n(BI, "B11"),
  operatingProfit: n(BI, "B12"),
  creditCost: n(BI, "B13"),
};
const setup: StressSetup = {
  minimumCrar: n("Setup", "B8"),
  minimumTier1: n("Setup", "B9"),
  taxRate: n("Setup", "B11"),
  combination: s("Setup", "B12") as StressSetup["combination"],
  countProfit: s("Setup", "B14") === "Yes",
  thresholds: {
    crar: { amber: n("Setup", "B17"), red: n("Setup", "C17") },
    tier1: { amber: n("Setup", "B18"), red: n("Setup", "C18") },
    loss: { amber: n("Setup", "B20"), red: n("Setup", "C20") },
    leverage: { amber: n("Setup", "B22"), red: n("Setup", "C22") },
  },
};
const losses = (c: string) => STRESS_RISKS.map((_, j) => n(CR, `${c}${7 + j}`));

describe("ST-M01: capital after stress, the worked example's three scenarios (PR-FBX-63)", () => {
  for (const c of ["B", "C", "D"]) {
    it(`scenario ${c}: rows 23 to 41`, () => {
      const r = capitalAfterStress(base, losses(c), setup);
      const rows = [
        r.totalLoss,
        r.operatingProfit,
        r.creditCost,
        r.profitBeforeTax,
        r.tier1Change,
        r.provisions,
        r.tier1,
        r.tier2,
        r.rwa,
        r.crar,
        r.crarResult,
        r.tier1Ratio,
        r.tier1Result,
        r.leverage,
        r.leverageResult,
        r.lossToProfit,
        r.lossResult,
        r.shortfall,
        r.ratioFall,
      ];
      rows.forEach((v, j) =>
        typeof v === "string" ? o.exact(CR, `${c}${23 + j}`, v) : o.rate(CR, `${c}${23 + j}`, v),
      );
      if (c === "B") {
        o.rate(CR, "B20", r.preStressCrar);
        o.rate(CR, "D20", r.preStressTier1);
      }
    });
  }
  it("the severe scenario breaks the minimum: RED on CRAR and Tier 1, with a shortfall", () => {
    const r = capitalAfterStress(base, losses("D"), setup);
    expect([r.crarResult, r.tier1Result]).toEqual(["RED", "RED"]);
    expect(r.shortfall.gt(0)).toBe(true);
  });
});

describe("ST-M01: the reverse stress test", () => {
  const sc = (k: number) => n("Scenarios", `D${k}`);
  const r = reverseStress(base, setup, {
    grossLoans: n(BI, "B18"),
    stage3: n(BI, "B19"),
    lgd: n(BI, "B22"),
    severeLgdAddOn: sc(11),
    largestBorrowers: Array.from({ length: 20 }, (_, i) => n(BI, `B${56 + i}`)),
    largeBorrowerLgd: sc(16),
    severeLoss: n(CR, "D23"),
  });
  it("Reverse Stress B7 to B17, F7 to F26, and the ranks on Base Data Input", () => {
    [
      r.capital,
      r.rwa,
      r.lossToMinimumCrar,
      r.lossToMinimumTier1,
      r.bindingLoss,
      r.lossAfterProfit,
      r.multipleOfProfit,
      r.slippage,
      r.impliedStage3,
      r.multipleOfSevere,
    ].forEach((v, j) => o.rate(RS, `B${7 + j}`, v));
    o.exact(RS, "B17", r.largestBorrowers);
    r.cumulativeLoss.forEach((v, k) => o.rate(RS, `F${7 + k}`, v));
    r.ranks.forEach((v, i) => o.exact(BI, `C${56 + i}`, v));
  });
  it("leaves no formula cell of Reverse Stress, or of rows 20 to 41 of Combined Result, unchecked", () => {
    const left = o
      .uncovered([RS, CR, BI])
      .filter((ref) => !/^Combined Result!.([7-9]|1[0-9])$/.test(ref));
    expect(left).toEqual([]);
  });
  it("the bisection gives the closed form's loss after profit (all of it a provision)", () => {
    const b = lossToFloor(base, setup);
    expect(b.loss.minus(r.lossAfterProfit).abs().lt("1e-9")).toBe(true);
    expect(b.after.crar.minus(setup.minimumCrar!).abs().lt("1e-12")).toBe(true);
    expect(b.iterations).toBeLessThan(400);
  });
});
