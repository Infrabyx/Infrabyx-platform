// ALM-M01 beyond the worked example (PR-FBX-71): the Liquidity Coverage Ratio where Chapter III
// applies (paras 62, 68 to 71, 76), a breached bucket and the funding that cures it, and refusals.
import { describe, expect, it } from "vitest";
import { almModel, type AlmInput } from "../index.js";

const zero10 = Array(10).fill("0");
const base = (over: Partial<AlmInput> = {}, setup: Partial<AlmInput["setup"]> = {}): AlmInput => ({
  setup: {
    company: "Synthetic NBFC",
    statementOn: "2026-03-31",
    units: "₹ crore",
    tier1: "100",
    netInterestIncome: "50",
    totalAssets: "1000",
    ...setup,
  },
  outflows: [["10", "10", "20", "50", "50", "100", "200", "300", "100", "160"]],
  inflows: [["100", "20", "30", "40", "60", "90", "210", "250", "90", "110"]],
  rateSensitiveAssets: ["10", "10", "20", "40", "40", "100", "200", "300", "100", "50"],
  rateSensitiveLiabilities: ["20", "20", "30", "40", "40", "90", "150", "250", "80", "40"],
  ...over,
});

describe("ALM-M01: the Liquidity Coverage Ratio (Chapter III)", () => {
  it("counts HQLA after haircuts, stresses the 30-day flows and caps the inflows", () => {
    const r = almModel(
      base(
        {
          coverage: {
            hqla: ["50", "100", "0", "40", "20"],
            outflows30: "200",
            inflows30: "300",
          },
        },
        { lcrApplies: true },
      ),
    );
    // 50 + 100 + 40 x 0.85 + 20 x 0.5 = 194
    expect(r.coverage.hqla.toString()).toBe("194");
    expect(r.coverage.stressedOutflows.toString()).toBe("230");
    // min(300 x 0.75, 0.75 x 230) = 172.5: the cap binds
    expect(r.coverage.stressedInflows.toString()).toBe("172.5");
    expect(r.coverage.netOutflows.toString()).toBe("57.5");
    expect(r.coverage.lcr.toFixed(6)).toBe("3.373913");
    expect(r.coverage.lcrResult).toBe("GREEN");
  });

  it("is RED below the minimum and AMBER below the amber threshold", () => {
    const lcrOf = (hqla: string) =>
      almModel(
        base(
          { coverage: { hqla: [hqla], outflows30: "100", inflows30: "0" } },
          { lcrApplies: true },
        ),
      ).coverage;
    expect(lcrOf("100").lcrResult).toBe("RED"); // 100 / 115
    expect(lcrOf("120").lcrResult).toBe("AMBER"); // 1.043
    expect(lcrOf("130").lcrResult).toBe("GREEN"); // 1.130
  });

  it("counts only 80 per cent of the section 45-IB holding a deposit-taker must keep (para 71)", () => {
    const r = almModel(
      base(
        {
          coverage: {
            hqla: ["0", "100"],
            approvedHeld: "60",
            approvedRequired: "50",
            outflows30: "50",
          },
        },
        { lcrApplies: true },
      ),
    );
    expect(r.coverage.approvedDeduction.toString()).toBe("-10");
    expect(r.coverage.hqla.toString()).toBe("90");
  });

  it("is Not applicable where Chapter III does not apply", () => {
    expect(almModel(base()).coverage.lcrResult).toBe("Not applicable");
  });

  it("refuses a haircut, outflow factor or minimum looser than the Directions", () => {
    expect(() =>
      almModel(
        base({ coverage: { hqla: ["0", "0", "0", "10"], haircuts: [null, null, null, "0.10"] } }),
      ),
    ).toThrow(/haircuts\[3\]/);
    expect(() => almModel(base({}, { outflowFactor: "1.10" }))).toThrow(/outflowFactor/);
    expect(() => almModel(base({}, { inflowFactor: "0.80" }))).toThrow(/inflowFactor/);
    expect(() => almModel(base({}, { lcrMinimum: "0.9" }))).toThrow(/lcrMinimum/);
  });
});

describe("ALM-M01: structural liquidity", () => {
  it("is RED past the regulatory limit, and gives the funding that cures the bucket", () => {
    const r = almModel(
      base({
        outflows: [["100", "10", "20", "50", "50", "100", "200", "300", "100", "70"]],
        inflows: [["80", "20", "30", "40", "60", "90", "210", "250", "90", "130"]],
      }),
    );
    // 1 to 7 days: -20 / 100 = -20 % against a 10 % limit
    expect(r.structural[0]!.cumulativeShare.toString()).toBe("-0.2");
    expect(r.structural[0]!.result).toBe("RED");
    expect(r.fundingNeeded.toString()).toBe("10");
    expect(r.dashboard.redBuckets).toBeGreaterThanOrEqual(1);
  });

  it("gives no result with no outflows, and No limit where neither limit is set", () => {
    const empty = almModel(base({ outflows: [zero10], inflows: [zero10] }));
    expect(empty.structural.every((b) => b.result === null)).toBe(true);
    expect(almModel(base()).structural[9]!.result).toBe("No limit");
  });

  it("refuses a blank or looser regulatory limit for the first three buckets", () => {
    expect(() => almModel(base({}, { regulatoryLimits: [null, "0.1", "0.2"] }))).toThrow(
      /regulatoryLimits\[0\]/,
    );
    expect(() => almModel(base({}, { regulatoryLimits: ["0.15", "0.1", "0.2"] }))).toThrow(
      /regulatoryLimits\[0\]/,
    );
    const stricter = almModel(base({}, { regulatoryLimits: ["0.05", "0.05", "0.1"] }));
    expect(stricter.structural[0]!.regulatoryLimit!.toString()).toBe("0.05");
  });

  it("refuses a number where a decimal string belongs", () => {
    expect(() => almModel(base({ outflows: [[10 as unknown as string]] }))).toThrow();
  });
});
