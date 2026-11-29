// SEC-M01, the owner's worked example (fictitious NBFC): every formula cell of Pool Test, Retention,
// Dashboard and Checks reproduced from its Setup, Pool Input and Retention inputs (PR-FBX-62;
// R1-D-346). The Setup sheet's rates and periods are the pack, and must pass the floor check.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SECURITISATION_PACK,
  securitisationPack,
  securitisationPool,
  type SecuritisationLoan,
  type SecuritisationPack,
} from "../index.js";
import { ORACLES, openOracle } from "./oracle.js";

const o = openOracle(ORACLES.sec);
const s = (sheet: string, ref: string) => {
  const v = o.value(sheet, ref);
  return v === null ? "" : String(v);
};
const n = (sheet: string, ref: string) => o.num(sheet, ref).toString();
const date = (sheet: string, ref: string) => s(sheet, ref).slice(0, 10) || undefined;
const yes = (sheet: string, ref: string) => s(sheet, ref) === "Yes";
const yn = (sheet: string, ref: string) => (s(sheet, ref) === "" ? undefined : yes(sheet, ref));

const pack: SecuritisationPack = {
  ...DEFAULT_SECURITISATION_PACK,
  mrrShort: n("Setup", "B9"),
  maturityLimitMonths: Number(n("Setup", "B10")),
  mrrLong: n("Setup", "B11"),
  mrrRmbs: n("Setup", "B12"),
  orderShare: n("Setup", "B13"),
  mhpShortMonths: Number(n("Setup", "B15")),
  tenorLimitMonths: Number(n("Setup", "B16")),
  mhpLongMonths: Number(n("Setup", "B17")),
  mhpAcquiredMonths: Number(n("Setup", "B18")),
  minResidualDays: Number(n("Setup", "B19")),
};
const R0 = 7;
const LAST = 506;
const rows: number[] = [];
for (let r = R0; r <= LAST && s("Pool Input", `A${r}`) !== ""; r++) rows.push(r);
const loans: SecuritisationLoan[] = rows.map((r) => {
  const c = (col: string) => s("Pool Input", `${col}${r}`);
  return {
    loanId: c("A"),
    borrower: c("B"),
    bookValue: n("Pool Input", `C${r}`),
    originalMaturityMonths: Number(n("Pool Input", `D${r}`)),
    residualMaturityDays: Number(n("Pool Input", `E${r}`)),
    classification: c("F"),
    ineligibleType: c("G"),
    bulletAtMaturity: c("H") === "Yes",
    bulletProviso: c("I") === "Yes",
    acquired: c("J") === "Yes",
    bookedOn: date("Pool Input", `K${r}`),
    projectLoan: c("L") === "Yes",
    commercialOperationsOn: date("Pool Input", `M${r}`),
    mortgage: c("N") === "Yes",
    fullyDisbursedOn: date("Pool Input", `O${r}`),
    cersaiRegistered: c("P") === "Yes",
    cersaiOn: date("Pool Input", `Q${r}`),
    firstRepaymentOn: date("Pool Input", `R${r}`),
  };
});
const out = securitisationPool(
  loans,
  {
    transferOn: date("Setup", "B5"),
    rmbs: yes("Setup", "B6"),
    basis:
      s("Setup", "B7") === "Higher rate on the whole pool" ? "higher_rate_on_pool" : "loan_by_loan",
  },
  {
    firstLoss: n("Retention", "B12"),
    firstLossWhole: yn("Retention", "B13"),
    equity: n("Retention", "B14"),
    equityWhole: yn("Retention", "B15"),
    otherTranches: n("Retention", "B16"),
    interestOnlyStrip: n("Retention", "B17"),
    heldByOriginator: yn("Retention", "B24"),
    notHedgedOrEncumbered: yn("Retention", "B25"),
    formUnchanged: yn("Retention", "B26"),
    disclosed: yn("Retention", "B27"),
  },
  pack,
);
const cell = (sheet: string, ref: string, v: string | number | null) =>
  v === null ? o.blank(sheet, ref) : o.exact(sheet, ref, v);

describe("@infrabyx/regcalc reproduces SEC-M01 (worked example)", () => {
  it("the Setup pack is not looser than the Directions", () => {
    expect(() => securitisationPack(pack)).not.toThrow();
    expect(rows.length).toBeGreaterThan(50);
  });

  it("every loan of Pool Test: eligibility, holding period and retention rate", () => {
    out.loans.forEach((x, j) => {
      const r = R0 + j;
      o.exact("Pool Test", `A${r}`, x.loanId);
      o.money("Pool Test", `B${r}`, x.bookValue);
      o.exact("Pool Test", `C${r}`, x.eligibility);
      o.exact("Pool Test", `D${r}`, x.eligible ? "Yes" : "No");
      o.exact("Pool Test", `E${r}`, x.holdingFrom);
      cell("Pool Test", `F${r}`, x.holdingStart);
      cell("Pool Test", `G${r}`, x.monthsRequired);
      cell("Pool Test", `H${r}`, x.holdingEnds);
      o.exact("Pool Test", `I${r}`, x.holdingStatus);
      cell("Pool Test", `J${r}`, x.daysShort);
      if (x.retentionRate === null) o.blank("Pool Test", `K${r}`);
      else o.rate("Pool Test", `K${r}`, x.retentionRate);
      if (x.retentionRequired === null) o.blank("Pool Test", `L${r}`);
      else o.money("Pool Test", `L${r}`, x.retentionRequired);
    });
    for (let r = R0 + out.loans.length; r <= LAST; r++)
      for (const c of "ABCDEFGHIJKL") o.blank("Pool Test", `${c}${r}`);
    // The worked example has loans of each kind the model tells apart.
    const kinds = new Set(out.loans.map((x) => `${x.eligibility}|${x.holdingStatus}`));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
  });

  it("the Retention sheet: requirement, what is counted and the tests", () => {
    const t = out.retention;
    o.money("Retention", "B5", t.eligibleBookValue);
    o.money("Retention", "B6", t.loanByLoan);
    o.rate("Retention", "B7", t.highestRate);
    o.money("Retention", "B8", t.requirement);
    o.rate("Retention", "B9", t.requirementShare);
    o.money("Retention", "B18", t.counted);
    o.money("Retention", "B19", t.surplus);
    cell("Retention", "B22", t.amountTest);
    cell("Retention", "B23", t.formTest);
    t.conditions.forEach((c, j) => cell("Retention", `C${24 + j}`, c.status));
  });

  it("the Dashboard and the Checks", () => {
    const d = out.dashboard;
    o.exact("Dashboard", "B5", d.loans);
    o.money("Dashboard", "B6", d.bookValue);
    o.exact("Dashboard", "B7", d.notEligible);
    o.exact("Dashboard", "C7", d.notEligibleStatus);
    o.money("Dashboard", "B8", d.notEligibleBookValue);
    o.exact("Dashboard", "B9", d.holdingIncomplete);
    o.exact("Dashboard", "C9", d.holdingIncompleteStatus);
    o.exact("Dashboard", "B10", d.dateMissing);
    o.exact("Dashboard", "C10", d.dateMissingStatus);
    o.exact("Dashboard", "B11", d.longestWaitDays);
    o.money("Dashboard", "B12", out.retention.requirement);
    o.money("Dashboard", "B13", out.retention.counted);
    cell("Dashboard", "C13", out.retention.amountTest);
    o.exact("Dashboard", "B14", "see Retention");
    cell("Dashboard", "C14", out.retention.formTest);
    o.exact("Dashboard", "B15", `${d.conditionsMet} of 4 met`);
    o.exact("Dashboard", "C15", d.conditionsStatus);
    o.blank("Dashboard", "B16");
    cell("Dashboard", "C16", d.ready);
    out.checks.forEach((c, j) => {
      expect(s("Checks", `B${6 + j}`)).toBe(c.name);
      o.exact("Checks", `C${6 + j}`, c.ok ? "OK" : "CHECK");
    });
  });

  it("leaves no formula cell unchecked", () => {
    expect(o.uncovered()).toEqual([]);
  });
});
