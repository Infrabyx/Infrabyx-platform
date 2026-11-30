// ICAAP-M01, the owner's worked example (fictitious NBFC; owner answer #235, R1-D-356): the figures
// it reads from ST-M01 and that regcalc already computes. Capital Adequacy's CRAR and Tier 1 ratio
// from ICAAP's own Capital Input, and Handover Input's post-stress CRARs, Tier 1 ratio, shortfall,
// total loss, stress capital buffer and reverse stress loss, from ICAAP's capital position with
// ST-M01's stress set-up and losses. Pillar 2 aggregation and the capital plan stay with the
// products (FinbyxCl's Phase 14d), so no other ICAAP cell is an oracle here.
import { describe, expect, it } from "vitest";
import {
  STRESS_RISKS,
  capitalAfterStress,
  reverseStress,
  type StressBase,
  type StressSetup,
} from "../index.js";
import { ORACLES, openOracle } from "./oracle.js";

const st = openOracle(ORACLES.st);
const ic = openOracle(ORACLES.icaap);
const n = (o: typeof st, sheet: string, ref: string) => o.num(sheet, ref).toString();
const s = (o: typeof st, sheet: string, ref: string) => String(o.value(sheet, ref) ?? "");
const BI = "Base Data Input";
const CR = "Combined Result";
const IH = "Handover Input";
const IC = "Capital Input";

const base: StressBase = {
  tier1: n(ic, IC, "B23"),
  tier2: n(ic, IC, "B36"),
  rwa: n(ic, "Risk Weighted Assets Input", "D39"),
  outsideLiabilities: n(ic, IC, "B40"),
  ownedFund: n(ic, IC, "B20"),
  // ICAAP-M01 carries no stress budget: the year's profit and credit cost are ST-M01's.
  operatingProfit: n(st, BI, "B12"),
  creditCost: n(st, BI, "B13"),
};
const setup: StressSetup = {
  minimumCrar: n(st, "Setup", "B8"),
  minimumTier1: n(st, "Setup", "B9"),
  taxRate: n(st, "Setup", "B11"),
  combination: s(st, "Setup", "B12") as StressSetup["combination"],
  countProfit: s(st, "Setup", "B14") === "Yes",
  thresholds: {
    crar: { amber: n(st, "Setup", "B17"), red: n(st, "Setup", "C17") },
    tier1: { amber: n(st, "Setup", "B18"), red: n(st, "Setup", "C18") },
    loss: { amber: n(st, "Setup", "B20"), red: n(st, "Setup", "C20") },
    leverage: { amber: n(st, "Setup", "B22"), red: n(st, "Setup", "C22") },
  },
};
const planning = s(ic, IH, "C20");
const handedLosses = STRESS_RISKS.map((_, j) => n(ic, IH, `C${37 + j}`));
const stLosses = (c: string) => STRESS_RISKS.map((_, j) => n(st, CR, `${c}${7 + j}`));

describe("ICAAP-M01 and ST-M01 are one fictitious NBFC (owner answer #235)", () => {
  it("ICAAP's capital position is the one ST-M01 stressed; only the owned fund differs", () => {
    for (const [ref, key] of [
      ["B6", "tier1"],
      ["B7", "tier2"],
      ["B8", "rwa"],
      ["B10", "outsideLiabilities"],
    ] as const)
      expect(st.num(BI, ref).eq(base[key]), key).toBe(true);
    // A model difference, not a figure ICAAP reads: ST-M01's owned fund is before the intangibles.
    expect([n(st, BI, "B11"), base.ownedFund]).toEqual(["400", "380"]);
  });
  it("the losses ICAAP holds for its planning scenario are ST-M01's for that scenario", () => {
    expect(planning).toBe("Severe");
    handedLosses.forEach((v, j) => st.rate(CR, `D${7 + j}`, v));
  });
});

describe("ICAAP-M01: the figures it reads from ST-M01, computed by regcalc", () => {
  it("Capital Adequacy B11 and B12, and the pre-stress CRAR it is handed", () => {
    const r = capitalAfterStress(base, handedLosses, setup);
    ic.rate("Capital Adequacy", "B11", r.preStressCrar);
    ic.rate("Capital Adequacy", "B12", r.preStressTier1);
    ic.rate(IH, "C21", r.preStressCrar);
  });
  it("Handover Input C22 to C24: the post-stress CRAR of each scenario", () => {
    for (const [c, ref] of [
      ["B", "C22"],
      ["C", "C23"],
    ] as const)
      ic.rate(IH, ref, capitalAfterStress(base, stLosses(c), setup).crar);
    ic.rate(IH, "C24", capitalAfterStress(base, handedLosses, setup).crar);
  });
  it("Handover Input C25 to C28: the planning scenario's loss, buffer, shortfall and Tier 1 ratio", () => {
    const r = capitalAfterStress(base, handedLosses, setup);
    ic.rate(IH, "C25", r.totalLoss);
    ic.rate(IH, "C26", r.tier1Change.neg().gt(0) ? r.tier1Change.neg() : "0");
    ic.rate(IH, "C27", r.shortfall);
    ic.rate(IH, "C28", r.tier1Ratio);
  });
  it("Handover Input C32: the reverse stress loss that breaks the minimum", () => {
    const sc = (k: number) => n(st, "Scenarios", `D${k}`);
    const r = reverseStress(base, setup, {
      grossLoans: n(st, BI, "B18"),
      stage3: n(st, BI, "B19"),
      lgd: n(st, BI, "B22"),
      severeLgdAddOn: sc(11),
      largestBorrowers: Array.from({ length: 20 }, (_, i) => n(st, BI, `B${56 + i}`)),
      largeBorrowerLgd: sc(16),
      severeLoss: n(ic, IH, "C25"),
    });
    ic.rate(IH, "C32", r.lossAfterProfit);
  });
});
