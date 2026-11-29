// `securitisationPool` beyond the worked example (PR-FBX-62; R1-D-346): the paths SEC-M01's example
// does not take (the bullet proviso, acquired, project and mortgage loans, RMBS, the higher rate on
// the whole pool, the form test), and the pack's floor.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SECURITISATION_PACK,
  RegcalcError,
  edate,
  securitisationPack,
  securitisationPool,
  type SecuritisationLoan,
} from "../index.js";

const loan = (over: Partial<SecuritisationLoan> = {}): SecuritisationLoan => ({
  loanId: "L1",
  bookValue: "1000000",
  originalMaturityMonths: 36,
  residualMaturityDays: 700,
  classification: "Standard",
  ineligibleType: "None",
  firstRepaymentOn: "2026-01-30",
  ...over,
});
const on = { transferOn: "2026-11-30" };

describe("SEC-M01 pool test paths", () => {
  it("EDATE keeps the day, or the last day of a shorter month", () => {
    expect(edate("2026-08-31", 6)).toBe("2027-02-28");
    expect(edate("2027-08-31", 6)).toBe("2028-02-29");
    expect(edate("2026-04-11", 6)).toBe("2026-10-11");
  });

  it("refuses an ineligible loan with the model's reason", () => {
    const r = (o: Partial<SecuritisationLoan>) =>
      securitisationPool([loan(o)], on).loans[0]!.eligibility;
    expect(r({ classification: "Not standard" })).toBe("Not eligible: not a standard asset");
    expect(r({ ineligibleType: "Revolving credit facility" })).toBe(
      "Not eligible: Revolving credit facility",
    );
    expect(r({ bulletAtMaturity: true })).toBe("Not eligible: bullet repayment loan");
    expect(r({ residualMaturityDays: 364 })).toBe(
      "Not eligible: residual maturity below the minimum",
    );
    expect(r({ residualMaturityDays: 365 })).toBe("Eligible");
  });

  it("a bullet loan under the proviso: eligible below 365 days, no holding period, the higher rate", () => {
    const [x] = securitisationPool(
      [
        loan({
          bulletAtMaturity: true,
          bulletProviso: true,
          residualMaturityDays: 200,
          originalMaturityMonths: 12,
        }),
      ],
      on,
    ).loans;
    expect(x!.eligible).toBe(true);
    expect(x!.holdingStatus).toBe("Not applicable");
    expect(x!.holdingStart).toBeNull();
    expect(x!.monthsRequired).toBeNull();
    expect(x!.retentionRate!.toString()).toBe("0.1");
  });

  it("starts the holding period from the right date for each kind of loan", () => {
    const one = (o: Partial<SecuritisationLoan>) => securitisationPool([loan(o)], on).loans[0]!;
    const acq = one({ acquired: true, bookedOn: "2026-06-01", originalMaturityMonths: 12 });
    expect([acq.holdingFrom, acq.holdingStart, acq.monthsRequired, acq.holdingEnds]).toEqual([
      "Date taken into the books",
      "2026-06-01",
      6,
      "2026-12-01",
    ]);
    expect(acq.holdingStatus).toBe("RED");
    expect(acq.daysShort).toBe(1);
    const prj = one({ projectLoan: true, commercialOperationsOn: "2026-03-15" });
    expect([prj.holdingFrom, prj.holdingStart]).toEqual([
      "Commencement of commercial operations",
      "2026-03-15",
    ]);
    const mtg = one({
      mortgage: true,
      fullyDisbursedOn: "2026-05-20",
      cersaiRegistered: true,
      cersaiOn: "2026-04-01",
    });
    expect(mtg.holdingStart).toBe("2026-05-20");
    expect(one({ mortgage: true, fullyDisbursedOn: "2026-05-20" }).holdingStatus).toBe("CHECK");
    expect(one({ cersaiRegistered: true, cersaiOn: "2026-02-02" }).holdingFrom).toBe(
      "Registration with CERSAI",
    );
    expect(securitisationPool([loan()]).loans[0]!.holdingStatus).toBe("CHECK");
  });

  it("RMBS takes 5 per cent whatever the maturity; a mixed pool may take the higher rate throughout", () => {
    const pool = [
      loan({ loanId: "S", originalMaturityMonths: 24 }),
      loan({ loanId: "L", originalMaturityMonths: 120 }),
    ];
    const rmbs = securitisationPool(pool, { ...on, rmbs: true });
    expect(rmbs.loans.map((x) => x.retentionRate!.toString())).toEqual(["0.05", "0.05"]);
    const byLoan = securitisationPool(pool, on).retention;
    expect(byLoan.requirement.toString()).toBe("150000");
    const higher = securitisationPool(pool, { ...on, basis: "higher_rate_on_pool" }).retention;
    expect(higher.requirement.toString()).toBe("200000");
    expect(higher.requirementShare.toString()).toBe("0.1");
  });

  it("the form test: the first 5 per cent in first loss and equity, unless both are held whole", () => {
    const pool = [loan({ originalMaturityMonths: 120 })]; // 10 %: 100,000; the first 5 %: 50,000
    const t = (r: Parameters<typeof securitisationPool>[2]) =>
      securitisationPool(pool, on, r).retention;
    expect(t({ firstLoss: "30000", equity: "20000", otherTranches: "50000" }).formTest).toBe(
      "GREEN",
    );
    const short = t({ firstLoss: "20000", equity: "10000", otherTranches: "70000" });
    expect([short.amountTest, short.formTest]).toEqual(["GREEN", "RED"]);
    expect(
      t({
        firstLoss: "20000",
        firstLossWhole: true,
        equity: "10000",
        equityWhole: true,
        otherTranches: "70000",
      }).formTest,
    ).toBe("GREEN");
    const io = t({ firstLoss: "50000", interestOnlyStrip: "60000" });
    expect([io.counted.toString(), io.amountTest, io.surplus.toString()]).toEqual([
      "50000",
      "RED",
      "-50000",
    ]);
  });

  it("an empty pool has no tests and no readiness; unanswered conditions are AMBER", () => {
    const r = securitisationPool([], on);
    expect([r.retention.amountTest, r.retention.formTest, r.dashboard.ready]).toEqual([
      null,
      null,
      null,
    ]);
    expect(r.retention.requirementShare.toString()).toBe("0");
    expect(r.dashboard.conditionsStatus).toBe("AMBER");
    expect(r.checks.find((c) => c.name.startsWith("The four"))!.ok).toBe(false);
  });

  it("checks a duplicate loan id (as COUNTIF: case-insensitive) and a missing transfer date", () => {
    const r = securitisationPool([loan({ loanId: "a1" }), loan({ loanId: "A1" })]);
    expect(r.checks.map((c) => c.ok).slice(0, 3)).toEqual([false, true, false]);
  });

  it("refuses a pack looser than the Directions, and bad inputs", () => {
    const p = DEFAULT_SECURITISATION_PACK;
    for (const bad of [
      { ...p, mrrShort: "0.04" },
      { ...p, mrrLong: "0.09" },
      { ...p, mhpShortMonths: 2 },
      { ...p, minResidualDays: 300 },
      { ...p, maturityLimitMonths: 36 },
      { ...p, tenorLimitMonths: 36 },
      { ...p, extra: 1 },
    ])
      expect(() => securitisationPack(bad)).toThrow(RegcalcError);
    expect(securitisationPack({ ...p, mrrLong: "0.12", mhpLongMonths: 9 }).mrrLong).toBe("0.12");
    expect(() => securitisationPool([loan({ bookValue: "-1" })])).toThrow(RegcalcError);
    expect(() => securitisationPool([loan({ originalMaturityMonths: 1.5 })])).toThrow(RegcalcError);
    expect(() => securitisationPool([loan({ firstRepaymentOn: "30/01/2026" })])).toThrow(
      RegcalcError,
    );
    expect(() => securitisationPool([loan({ loanId: "" })])).toThrow(RegcalcError);
  });
});
