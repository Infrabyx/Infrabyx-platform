// EXP-M01 beyond the worked example (PR-FBX-71): the limits by layer and type (paras 13, 14, 33,
// 34), names matched without case, ties ranked in the order entered, and refusals.
import { describe, expect, it } from "vitest";
import { exposureMonitor, excelThousands, D, type ExposureInput } from "../index.js";

const input = (
  over: Partial<ExposureInput["setup"]> = {},
  borrowers?: ExposureInput["borrowers"],
): ExposureInput => ({
  setup: {
    company: "Synthetic NBFC",
    positionOn: "2026-03-31",
    units: "₹ crore",
    layer: "Middle Layer",
    tier1: "100",
    ownedFund: "100",
    netWorth: "110",
    book: "1000",
    ...over,
  },
  borrowers: borrowers ?? [
    { name: "A", group: "north group", sector: "Trade", state: "Goa", funded: "24" },
    { name: "B", group: "North Group", sector: "trade", funded: "20", secured: false },
    { name: "C", sector: "Trade", funded: "20", infrastructure: true, ipoLoan: "1.5" },
  ],
  portfolio: {
    groups: [{ name: "North Group" }],
    sectors: [{ name: "Trade", retail: "100", limit: "0.1" }],
    states: [{ name: "Goa", retail: "10", limit: "0.5" }],
  },
});

describe("EXP-M01: limits by layer and type", () => {
  it("takes 25 % (Middle Layer), 30 % (IFC) and 20 % (Upper Layer), and infrastructure room", () => {
    expect(exposureMonitor(input()).singlePartyLimit.toString()).toBe("0.25");
    expect(
      exposureMonitor(input({ infrastructureFinanceCompany: true })).singlePartyLimit.toString(),
    ).toBe("0.3");
    const ul = exposureMonitor(input({ layer: "Upper Layer" }));
    expect(ul.singlePartyLimit.toString()).toBe("0.2");
    // No infrastructure room in the Upper Layer.
    expect(ul.borrowers[2]!.limit.toString()).toBe("0.2");
    expect(exposureMonitor(input()).borrowers[2]!.limit.toString()).toBe("0.3");
    expect(
      exposureMonitor(input({ infrastructureFinanceCompany: true })).groupLimit.toString(),
    ).toBe("0.5");
  });

  it("lets the Upper Layer's Board allow 25 % (para 34) and refuses anything looser", () => {
    expect(
      exposureMonitor(
        input({ layer: "Upper Layer", singlePartyLimit: "0.25" }),
      ).singlePartyLimit.toString(),
    ).toBe("0.25");
    expect(() => exposureMonitor(input({ singlePartyLimit: "0.3" }))).toThrow(/singlePartyLimit/);
    expect(() => exposureMonitor(input({ groupLimit: "0.45" }))).toThrow(/groupLimit/);
    expect(() => exposureMonitor(input({ infraSingleRoom: "0.06" }))).toThrow(/infraSingleRoom/);
    expect(() => exposureMonitor(input({ ipoCeilingCrore: "2" }))).toThrow(/ipoCeilingCrore/);
    expect(exposureMonitor(input({ singlePartyLimit: "0.2" })).singlePartyLimit.toString()).toBe(
      "0.2",
    );
  });
});

describe("EXP-M01: results", () => {
  const r = exposureMonitor(input());
  it("tests each borrower: AMBER past the trigger, RED past the limit, the IPO ceiling", () => {
    expect(r.borrowers.map((b) => b.result)).toEqual(["AMBER", "GREEN", "GREEN"]);
    expect(r.borrowers[2]!.ipoResult).toBe("RED");
    expect(r.borrowers[0]!.room!.toString()).toBe("1");
  });
  it("matches group, sector and state names without case", () => {
    expect(r.groups[0]!.borrowers).toBe(2);
    expect(r.groups[0]!.total.toString()).toBe("44");
    expect(r.sectors[0]!.large.toString()).toBe("64");
    expect(r.sectors[0]!.result).toBe("RED"); // 164 / 1000 against 10 %
    expect(r.checks.every((c) => c.ok)).toBe(true);
  });
  it("ranks ties in the order entered", () => {
    expect(r.borrowers.map((b) => b.rank)).toEqual([1, 2, 3]);
    expect(r.largest.slice(0, 3).map((x) => x.name)).toEqual(["A", "B", "C"]);
    expect(r.largest[3]!.name).toBe("");
  });
  it("counts only borrowers marked unsecured against Tier 1", () => {
    expect(r.sensitive[3]!.amount.toString()).toBe("20");
  });
  it("gives no result when Tier 1 is 0", () => {
    const z = exposureMonitor(input({ tier1: "0" }));
    expect(z.borrowers[0]!.shareOfTier1).toBeNull();
    expect(z.borrowers[0]!.result).toBeNull();
    expect(z.dashboard.singleRedResult).toBeNull();
    expect(z.checks[0]!.ok).toBe(false);
  });
  it("flags an unlisted group or sector in the Checks", () => {
    const u = exposureMonitor(
      input({}, [{ name: "X", group: "South", sector: "Mining", funded: "1" }]),
    );
    expect(u.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual([
      "Every group named on Borrower Input is listed on Portfolio Input",
      "Every sector named on Borrower Input is listed on Portfolio Input",
    ]);
  });
});

describe("EXP-M01: input", () => {
  it("refuses a number, a blank name and more than 300 borrowers", () => {
    expect(() =>
      exposureMonitor(input({}, [{ name: "A", sector: "T", funded: 1 as unknown as string }])),
    ).toThrow();
    expect(() => exposureMonitor(input({}, [{ name: " ", sector: "T", funded: "1" }]))).toThrow(
      /name/,
    );
    expect(() =>
      exposureMonitor(
        input(
          {},
          Array.from({ length: 301 }, (_, i) => ({ name: `B${i}`, sector: "T", funded: "1" })),
        ),
      ),
    ).toThrow(/borrowers/);
  });
  it("writes Tier 1 as Excel's #,##0.00", () => {
    expect(excelThousands(new D("1234567.005"))).toBe("1,234,567.01");
    expect(excelThousands(new D("380"))).toBe("380.00");
  });
});
