// ALM-M01, the owner's worked example (fictitious NBFC): every formula cell of Liquidity Input,
// Rate Input, Coverage Input, Structural Liquidity, Rate Sensitivity, Coverage Ratio, Dashboard,
// Handover and Checks reproduced from its Setup and inputs (PR-FBX-71). The example has no
// Liquidity Coverage Ratio (it does not apply), so `alm.test.ts` covers that path.
import { describe, expect, it } from "vitest";
import {
  ALM_BUCKETS,
  almModel,
  D,
  DURATION_GAP_SHOCKS_BP,
  durationGap,
  type AlmInput,
  type Dec,
} from "../index.js";
import { ORACLES, openOracle } from "./oracle.js";

const o = openOracle(ORACLES.alm);
const s = (sheet: string, ref: string) => {
  const v = o.value(sheet, ref);
  return v === null ? "" : String(v);
};
const n = (sheet: string, ref: string) => o.num(sheet, ref).toString();
const opt = (sheet: string, ref: string) => (s(sheet, ref) === "" ? null : n(sheet, ref));
const CL = [..."BCDEFGHIJK"];
const line = (sheet: string, r: number) => CL.map((c) => opt(sheet, `${c}${r}`));
const S = "Setup";
const CI = "Coverage Input";

const input: AlmInput = {
  setup: {
    company: s(S, "B4"),
    statementOn: s(S, "B5").slice(0, 10),
    units: s(S, "B6") as AlmInput["setup"]["units"],
    lcrApplies: s(S, "B7") === "Yes",
    lcrMinimum: n(S, "B8"),
    outflowFactor: n(S, "B9"),
    inflowFactor: n(S, "B10"),
    inflowCap: n(S, "B11"),
    shockBp: Number(n(S, "B12")),
    tier1: n(S, "B13"),
    netInterestIncome: n(S, "B14"),
    totalAssets: n(S, "B15"),
    regulatoryLimits: ALM_BUCKETS.map((_, i) => opt(S, `B${18 + i}`)),
    internalTriggers: ALM_BUCKETS.map((_, i) => opt(S, `C${18 + i}`)),
    thresholds: Object.fromEntries(
      (["eve", "ear", "top10", "shortTerm", "liquidAssets", "lcr"] as const).map((k, j) => [
        k,
        { amber: n(S, `B${31 + j}`), red: n(S, `C${31 + j}`) },
      ]),
    ),
  },
  outflows: Array.from({ length: 11 }, (_, j) => line("Liquidity Input", 6 + j)),
  inflows: Array.from({ length: 9 }, (_, j) => line("Liquidity Input", 20 + j)),
  rateSensitiveAssets: line("Rate Input", 6),
  rateSensitiveLiabilities: line("Rate Input", 7),
  coverage: {
    hqla: [6, 7, 8, 9, 10].map((r) => opt(CI, `B${r}`)),
    haircuts: [6, 7, 8, 9, 10].map((r) => opt(CI, `C${r}`)),
    approvedHeld: opt(CI, "B11"),
    approvedRequired: opt(CI, "C11"),
    outflows30: opt(CI, "B14"),
    inflows30: opt(CI, "B15"),
  },
  funding: {
    total: n(CI, "B19"),
    top10: n(CI, "B20"),
    dueIn12Months: n(CI, "B21"),
    commercialPaper: n(CI, "B22"),
    banks: n(CI, "B23"),
    liquidAssets: n(CI, "B24"),
    undrawnLines: n(CI, "B25"),
    repaymentsIn3Months: n(CI, "B26"),
  },
};

const out = almModel(input);
const cell = (sheet: string, ref: string, v: Dec | string | number | null) => {
  if (v === null || v === "") o.blank(sheet, ref);
  else if (typeof v === "string" || typeof v === "number") o.exact(sheet, ref, v);
  else o.rate(sheet, ref, v);
};

describe("ALM-M01: the worked example, every formula cell (PR-FBX-71)", () => {
  it("Liquidity Input, Rate Input and Coverage Input: the totals and values counted", () => {
    out.outflowLineTotals.forEach((v, j) => o.rate("Liquidity Input", `L${6 + j}`, v));
    out.inflowLineTotals.forEach((v, j) => o.rate("Liquidity Input", `L${20 + j}`, v));
    CL.forEach((c, i) => {
      o.rate("Liquidity Input", `${c}17`, out.outflowTotals[i]!);
      o.rate("Liquidity Input", `${c}29`, out.inflowTotals[i]!);
    });
    o.rate("Liquidity Input", "L17", out.totalOutflows);
    o.rate("Liquidity Input", "L29", out.totalInflows);
    o.rate("Rate Input", "L6", out.rate.totalAssets);
    o.rate("Rate Input", "L7", out.rate.totalLiabilities);
    out.coverage.hqlaCounted.forEach((v, j) => o.rate(CI, `D${6 + j}`, v));
    o.rate(CI, "D11", out.coverage.approvedDeduction);
    o.rate(CI, "D12", out.coverage.hqla);
  });

  it("Structural Liquidity: each bucket's mismatch, cumulative share, limits and result", () => {
    out.structural.forEach((b, i) => {
      const c = CL[i]!;
      const v = [
        b.outflows,
        b.inflows,
        b.mismatch,
        b.cumulativeOutflows,
        b.cumulativeMismatch,
        b.cumulativeShare,
        b.regulatoryLimit,
        b.internalTrigger,
        b.result,
      ];
      v.forEach((x, j) => cell("Structural Liquidity", `${c}${6 + j}`, x));
    });
    o.rate("Structural Liquidity", "B16", out.fundingNeeded);
    expect(out.structural.map((b) => b.result)).toContain("No limit");
  });

  it("Rate Sensitivity: gaps, the effects of the shock and their results", () => {
    out.rate.buckets.forEach((b, i) => {
      const c = CL[i]!;
      [
        b.assets,
        b.liabilities,
        b.gap,
        b.cumulativeGap,
        b.gapShare,
        b.midpoint,
        b.niiChange,
        b.eveChange,
      ].forEach((x, j) => o.rate("Rate Sensitivity", `${c}${6 + j}`, x));
    });
    const r = out.rate;
    o.rate("Rate Sensitivity", "L6", r.totalAssets);
    o.rate("Rate Sensitivity", "L7", r.totalLiabilities);
    o.rate("Rate Sensitivity", "L8", r.totalGap);
    o.rate("Rate Sensitivity", "L12", r.niiChange);
    o.rate("Rate Sensitivity", "L13", r.eveChange);
    o.rate("Rate Sensitivity", "B17", r.earningsAtRisk);
    o.exact("Rate Sensitivity", "B18", r.earningsDirection);
    o.rate("Rate Sensitivity", "B19", r.earningsAtRiskShare);
    cell("Rate Sensitivity", "C19", r.earningsResult);
    o.rate("Rate Sensitivity", "B20", r.eveFall);
    o.exact("Rate Sensitivity", "B21", r.eveDirection);
    o.rate("Rate Sensitivity", "B22", r.eveFallShare);
    cell("Rate Sensitivity", "C22", r.eveResult);
  });

  it("Coverage Ratio: the Liquidity Coverage Ratio and the funding ratios", () => {
    const c = out.coverage;
    const R = "Coverage Ratio";
    [
      c.hqla,
      c.stressedOutflows,
      c.stressedInflows,
      c.netOutflows,
      c.lcr,
      c.top10Share,
      c.shortTermShare,
      c.commercialPaperShare,
      c.bankShare,
      c.liquidAssetsShare,
      c.threeMonthCover,
    ].forEach((v, j) => o.rate(R, `B${6 + j}`, v));
    cell(R, "C10", c.lcrResult);
    cell(R, "C11", c.top10Result);
    cell(R, "C12", c.shortTermResult);
    cell(R, "C15", c.liquidAssetsResult);
  });

  it("Dashboard: the heading, thirteen indicators and their results", () => {
    o.exact("Dashboard", "A3", out.heading);
    const st = out.structural;
    const c = out.coverage;
    const r = out.rate;
    const rows: Array<[Dec | number, string | null | undefined]> = [
      [st[0]!.cumulativeShare, st[0]!.result],
      [st[1]!.cumulativeShare, st[1]!.result],
      [st[2]!.cumulativeShare, st[2]!.result],
      [st[6]!.cumulativeShare, st[6]!.result],
      [out.dashboard.redBuckets, out.dashboard.redBucketsResult],
      [out.fundingNeeded, undefined],
      [c.lcr, c.lcrResult],
      [c.top10Share, c.top10Result],
      [c.shortTermShare, c.shortTermResult],
      [c.liquidAssetsShare, c.liquidAssetsResult],
      [r.earningsAtRiskShare, r.earningsResult],
      [r.eveFallShare, r.eveResult],
      [out.dashboard.openChecks, out.dashboard.openChecksResult],
    ];
    rows.forEach(([v, res], j) => {
      cell("Dashboard", `B${6 + j}`, v);
      if (res !== undefined) cell("Dashboard", `C${6 + j}`, res);
    });
  });

  it("Handover: the bucket tables and the figures for the Ratio model", () => {
    const h = out.handover;
    [
      h.loanCollections,
      h.otherInflows,
      h.borrowingOutflows,
      h.otherOutflows,
      h.rateSensitiveAssets,
      h.rateSensitiveLiabilities,
    ].forEach((xs, j) => xs.forEach((v, i) => o.rate("Handover", `${CL[i]}${6 + j}`, v)));
    [
      out.coverage.hqla,
      out.coverage.netOutflows,
      out.inflowTotals[0]!,
      out.outflowTotals[0]!,
      out.inflowTotals[1]!,
      out.outflowTotals[1]!,
      out.inflowTotals[2]!,
      out.outflowTotals[2]!,
    ].forEach((v, j) => o.rate("Handover", `B${15 + j}`, v));
  });

  it("the Checks", () => {
    out.checks.forEach((c, j) => {
      expect(s("Checks", `B${6 + j}`)).toBe(c.name);
      o.exact("Checks", `C${6 + j}`, c.ok ? "OK" : "CHECK");
    });
  });

  it("leaves no formula cell unchecked", () => {
    expect(o.uncovered()).toEqual([]);
  });
});

describe("ALM-M01 rate sensitivity both ways, and the duration gap (PR-FBX-961; R1-D-461)", () => {
  const up = almModel(input);
  const down = almModel({
    ...input,
    setup: { ...input.setup, shockBp: -(input.setup.shockBp ?? 200) },
  });

  it("a fall of the same size negates every bucket's effect and keeps the adverse direction", () => {
    expect(down.rate.shockBp).toBe(-(input.setup.shockBp ?? 200));
    for (const [i, b] of down.rate.buckets.entries()) {
      expect(b.niiChange.eq(up.rate.buckets[i]!.niiChange.neg())).toBe(true);
      expect(b.eveChange.eq(up.rate.buckets[i]!.eveChange.neg())).toBe(true);
    }
    expect(down.rate.earningsAtRisk.eq(up.rate.earningsAtRisk)).toBe(true);
    expect(down.rate.eveFall.eq(up.rate.eveFall)).toBe(true);
    expect(down.rate.earningsDirection).toBe(up.rate.earningsDirection);
    expect(down.rate.eveDirection).toBe(up.rate.eveDirection);
    expect(down.rate.earningsResult).toBe(up.rate.earningsResult);
  });

  it("gives both directions in one call, whichever sign was asked", () => {
    for (const r of [up, down]) {
      expect(r.rate.rise.shockBp).toBe(Math.abs(r.rate.shockBp));
      expect(r.rate.fall.shockBp).toBe(-Math.abs(r.rate.shockBp));
      expect(r.rate.rise.niiChange.eq(up.rate.niiChange)).toBe(true);
      expect(r.rate.rise.eveChange.eq(up.rate.eveChange)).toBe(true);
      expect(r.rate.fall.niiChange.eq(up.rate.niiChange.neg())).toBe(true);
      expect(r.rate.fall.eveChange.eq(up.rate.eveChange.neg())).toBe(true);
    }
  });

  it("refuses a zero shock and one beyond 10,000 either way", () => {
    for (const shockBp of [0, 10_001, -10_001, 1.5])
      expect(() => almModel({ ...input, setup: { ...input.setup, shockBp } })).toThrow(/shockBp/);
  });

  it("works DGAP = D_A − (L ÷ A) × D_L and ΔEVE ≈ −DGAP × A × Δr ÷ (1 + r) on the example's book", () => {
    const A = up.rate.totalAssets;
    const L = up.rate.totalLiabilities;
    const g = durationGap({
      assets: A.toString(),
      liabilities: L.toString(),
      assetDuration: "2.5",
      liabilityDuration: "1.5",
      discountRate: "0.1",
    });
    expect(g.leverage.eq(L.div(A))).toBe(true);
    expect(g.dgap.eq(new D("2.5").minus(L.div(A).times("1.5")))).toBe(true);
    expect(g.shocks.map((s) => s.shockBp)).toEqual([...DURATION_GAP_SHOCKS_BP]);
    for (const s of g.shocks)
      expect(
        s.eveChange.eq(g.dgap.neg().times(A).times(new D(s.shockBp).div(10_000)).div("1.1")),
      ).toBe(true);
  });

  it("matches a hand-worked case and refuses what is not defined", () => {
    const g = durationGap({
      assets: "1000",
      liabilities: "800",
      assetDuration: "2.5",
      liabilityDuration: "1.5",
      discountRate: "0.1",
      shocksBp: [100, -200],
    });
    expect(g.leverage.toString()).toBe("0.8");
    expect(g.dgap.toString()).toBe("1.3");
    expect(g.shocks[0]!.eveChange.toFixed(6)).toBe("-11.818182");
    expect(g.shocks[1]!.eveChange.toFixed(6)).toBe("23.636364");
    const base = {
      assets: "1000",
      liabilities: "800",
      assetDuration: "2",
      liabilityDuration: "1",
      discountRate: "0.08",
    };
    expect(() => durationGap({ ...base, assets: "0" })).toThrow(/assets/);
    expect(() => durationGap({ ...base, assetDuration: "51" })).toThrow(/assetDuration/);
    expect(() => durationGap({ ...base, discountRate: "1.5" })).toThrow(/discountRate/);
    expect(() => durationGap({ ...base, shocksBp: [100, 100] })).toThrow(/once/);
    expect(() => durationGap({ ...base, shocksBp: [0] })).toThrow(/shocksBp/);
    expect(() => durationGap({ ...base, shocksBp: [] })).toThrow(/shocksBp/);
  });
});
