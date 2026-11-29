// EXP-M01, the owner's worked example (fictitious NBFC): every formula cell of Setup, Borrower
// Limits, Group Limits, Sector and State, Largest Borrowers, Dashboard, Handover and Checks
// reproduced from its Setup, Borrower Input and Portfolio Input (PR-FBX-71).
import { describe, expect, it } from "vitest";
import {
  exposureMonitor,
  type Dec,
  type ExposureBorrower,
  type ExposureInput,
  type ExposureLayer,
  type ExposureUnits,
} from "../index.js";
import { ORACLES, openOracle } from "./oracle.js";

const o = openOracle(ORACLES.exp);
const s = (sheet: string, ref: string) => {
  const v = o.value(sheet, ref);
  return v === null ? "" : String(v);
};
const n = (sheet: string, ref: string) => o.num(sheet, ref).toString();
const opt = (sheet: string, ref: string) => (s(sheet, ref) === "" ? undefined : n(sheet, ref));
const yes = (sheet: string, ref: string) =>
  s(sheet, ref) === "" ? undefined : s(sheet, ref) === "Yes";

function expInput(): ExposureInput {
  const borrowers: ExposureBorrower[] = [];
  for (let r = 7; r <= 306; r++) {
    if (s("Borrower Input", `A${r}`) === "") continue;
    borrowers.push({
      name: s("Borrower Input", `A${r}`),
      group: s("Borrower Input", `B${r}`) || undefined,
      sector: s("Borrower Input", `C${r}`),
      state: s("Borrower Input", `D${r}`) || undefined,
      funded: n("Borrower Input", `E${r}`),
      nonFunded: opt("Borrower Input", `F${r}`),
      investment: opt("Borrower Input", `G${r}`),
      infrastructure: yes("Borrower Input", `H${r}`),
      ipoLoan: opt("Borrower Input", `I${r}`),
      secured: yes("Borrower Input", `J${r}`),
    });
  }
  const P = "Portfolio Input";
  const groups = [];
  for (let r = 7; r < 47; r++)
    if (s(P, `A${r}`)) groups.push({ name: s(P, `A${r}`), infrastructure: yes(P, `B${r}`) });
  const area = (nc: string, rc: string, lc: string, last: number) => {
    const out = [];
    for (let r = 7; r <= last; r++)
      if (s(P, `${nc}${r}`))
        out.push({
          name: s(P, `${nc}${r}`),
          retail: opt(P, `${rc}${r}`),
          limit: s(P, `${lc}${r}`) === "" ? null : n(P, `${lc}${r}`),
        });
    return out;
  };
  const S = "Setup";
  return {
    setup: {
      company: s(S, "B4"),
      positionOn: s(S, "B5").slice(0, 10),
      units: s(S, "B6") as ExposureUnits,
      layer: s(S, "B7") as ExposureLayer,
      infrastructureFinanceCompany: s(S, "B8") === "Yes",
      tier1: n(S, "B9"),
      ownedFund: n(S, "B10"),
      netWorth: n(S, "B11"),
      book: n(S, "B12"),
      singlePartyLimit: s(S, "B14") === "" ? null : n(S, "B14"),
      groupLimit: s(S, "B15") === "" ? null : n(S, "B15"),
      infraSingleRoom: n(S, "B16"),
      infraGroupRoom: n(S, "B17"),
      trigger: n(S, "B18"),
      ipoCeilingCrore: n(S, "B19"),
      top20Limit: n(S, "B20"),
      unsecuredLimit: n(S, "B21"),
      capitalMarketLimit: n(S, "B22"),
      commercialRealEstateLimit: n(S, "B23"),
      groupCompaniesLimit: n(S, "B24"),
    },
    borrowers,
    portfolio: {
      groups,
      sectors: area("D", "E", "F", 26),
      states: area("H", "I", "J", 21),
      capitalMarket: opt(P, "M7"),
      commercialRealEstate: opt(P, "M8"),
      groupCompanies: opt(P, "M9"),
      loansAgainstShares: opt(P, "M10"),
      loansAgainstGold: opt(P, "M11"),
      unsecuredRetail: opt(P, "M12"),
    },
  };
}

const out = exposureMonitor(expInput());
const cell = (sheet: string, ref: string, v: Dec | string | number | null) => {
  if (v === null || v === "") o.blank(sheet, ref);
  else if (typeof v === "string" || typeof v === "number") o.exact(sheet, ref, v);
  else o.rate(sheet, ref, v);
};

describe("EXP-M01: the worked example, every formula cell (PR-FBX-71)", () => {
  it("Setup: the limits for the layer and one crore in the units", () => {
    o.rate("Setup", "C14", out.singlePartyLimit);
    o.rate("Setup", "C15", out.groupLimit);
    o.rate("Setup", "B26", out.croreFactor);
  });

  it("Borrower Limits: each borrower's exposure, share, limit, trigger, result, room, IPO, rank", () => {
    expect(out.borrowers.length).toBeGreaterThan(20);
    for (let r = 7; r <= 306; r++) {
      const b = out.borrowers[r - 7];
      const v = b
        ? [
            b.name,
            b.group,
            b.total,
            b.shareOfTier1,
            b.limit,
            b.trigger,
            b.result,
            b.room,
            b.ipoResult,
            b.rank,
          ]
        : Array(10).fill(null);
      [..."ABCDEFGHIJ"].forEach((c, i) => cell("Borrower Limits", `${c}${r}`, v[i]));
    }
    expect(new Set(out.borrowers.map((b) => b.result))).toContain("AMBER");
    expect(out.borrowers.some((b) => b.ipoResult === "RED")).toBe(true);
  });

  it("Group Limits: each group's borrowers, exposure, share, limit, trigger, result, room", () => {
    for (let r = 7; r <= 46; r++) {
      const g = out.groups[r - 7];
      const v = g
        ? [g.name, g.borrowers, g.total, g.shareOfTier1, g.limit, g.trigger, g.result, g.room]
        : Array(8).fill(null);
      [..."ABCDEFGH"].forEach((c, i) => cell("Group Limits", `${c}${r}`, v[i]));
    }
  });

  it("Sector and State: each against its internal limit, and the sensitive sectors", () => {
    const area = (cols: string, last: number, xs: typeof out.sectors) => {
      for (let r = 7; r <= last; r++) {
        const x = xs[r - 7];
        const v = x
          ? [x.name, x.large, x.retail, x.total, x.shareOfBook, x.limit, x.result]
          : [null, 0, 0, 0, 0, null, null];
        [...cols].forEach((c, i) => {
          if (!x && typeof v[i] === "number") o.rate("Sector and State", `${c}${r}`, "0");
          else cell("Sector and State", `${c}${r}`, v[i] as Dec | string | null);
        });
      }
    };
    area("ABCDEFG", 26, out.sectors);
    area("IJKLMNO", 21, out.states);
    out.sensitive.forEach((x, j) => {
      const r = 30 + j;
      o.rate("Sector and State", `B${r}`, x.amount);
      o.rate("Sector and State", `C${r}`, x.base);
      o.rate("Sector and State", `D${r}`, x.ratio);
      o.rate("Sector and State", `E${r}`, x.limit);
      cell("Sector and State", `F${r}`, x.result);
    });
  });

  it("Largest Borrowers: the twenty largest, their total, the internal limit and the indices", () => {
    out.largest.forEach((x, k) => {
      const r = 7 + k;
      cell("Largest Borrowers", `B${r}`, x.name);
      cell("Largest Borrowers", `C${r}`, x.group);
      o.rate("Largest Borrowers", `D${r}`, x.total);
      o.rate("Largest Borrowers", `E${r}`, x.shareOfTier1);
      o.rate("Largest Borrowers", `F${r}`, x.shareOfBook);
    });
    o.rate("Largest Borrowers", "D27", out.top20.total);
    o.rate("Largest Borrowers", "E27", out.top20.shareOfTier1);
    o.rate("Largest Borrowers", "F27", out.top20.shareOfBook);
    cell("Largest Borrowers", "D29", out.top20.result);
    o.rate("Largest Borrowers", "D30", out.concentration.borrower);
    o.rate("Largest Borrowers", "D31", out.concentration.sector);
    o.rate("Largest Borrowers", "D32", out.concentration.state);
  });

  it("Dashboard: the heading, thirteen indicators and their results", () => {
    o.exact("Dashboard", "A3", out.heading);
    const d = out.dashboard;
    const rows: Array<[Dec | number, string | null]> = [
      [d.largestSingle, d.largestSingleResult],
      [d.singleRed, d.singleRedResult],
      [d.singleAmber, d.singleAmberResult],
      [d.largestGroup, d.largestGroupResult],
      [d.groupRed, d.groupRedResult],
      [d.ipoRed, d.ipoRedResult],
      [d.top20Share, d.top20Result],
      [d.sectorRed, d.sectorRedResult],
      [d.stateRed, d.stateRedResult],
      [d.capitalMarket, d.capitalMarketResult],
      [d.commercialRealEstate, d.commercialRealEstateResult],
      [d.groupCompanies, d.groupCompaniesResult],
      [d.openChecks, d.openChecksResult],
    ];
    rows.forEach(([v, r], j) => {
      cell("Dashboard", `B${6 + j}`, v);
      cell("Dashboard", `C${6 + j}`, r);
    });
  });

  it("Handover: the twenty largest, ten sectors and states, and three totals", () => {
    const h = out.handover;
    h.largest.forEach((x, k) => {
      cell("Handover", `B${6 + k}`, x.name);
      o.rate("Handover", `C${6 + k}`, x.total);
    });
    for (let k = 0; k < 10; k++) {
      const sec = h.sectors[k];
      const sta = h.states[k];
      cell("Handover", `E${6 + k}`, sec?.name ?? null);
      o.rate("Handover", `F${6 + k}`, sec?.total ?? "0");
      cell("Handover", `H${6 + k}`, sta?.name ?? null);
      o.rate("Handover", `I${6 + k}`, sta?.total ?? "0");
    }
    o.rate("Handover", "C28", h.largestSingle);
    o.rate("Handover", "C29", h.largestGroup);
    o.rate("Handover", "C30", h.top20);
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
