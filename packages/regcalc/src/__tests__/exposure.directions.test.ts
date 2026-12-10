// EXP-M01 as the Concentration Directions read (PR-FBX-85; R1-D-411): R1 no default for a Board
// setting, R2 a Base Layer Board's own limits, R3 the infrastructure room on the infrastructure
// part only and none for an IFC, R4 the Upper Layer limits of paras 33 to 35 and 39, R5 a whole
// book in one call. `exposureMonitor` (the workbook) is unchanged; see exposure.test.ts.
import { describe, expect, it } from "vitest";
import {
  exposureMonitor,
  exposureMonitorDirections as directions,
  type ExposureInput,
} from "../index.js";

const input = (
  over: Partial<ExposureInput["setup"]> = {},
  borrowers?: ExposureInput["borrowers"],
  portfolio?: ExposureInput["portfolio"],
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
    { name: "A", group: "North", sector: "Trade", funded: "24" },
    { name: "B", group: "north", sector: "Trade", funded: "20", secured: false },
  ],
  portfolio: portfolio ?? {
    groups: [{ name: "North" }],
    sectors: [{ name: "Trade", limit: "0.1" }],
    capitalMarket: "10",
  },
});

const BOARD = {
  singlePartyLimit: "0.15",
  groupLimit: "0.30",
  trigger: "0.9",
  top20Limit: "0.3",
  unsecuredLimit: "0.5",
  capitalMarketLimit: "0.4",
  commercialRealEstateLimit: "0.1",
  groupCompaniesLimit: "0.1",
} as const;

describe("R1: a Board setting left blank is not set, never a default", () => {
  it("Base Layer with no limits: every result against them NOT_SET, each listed", () => {
    const r = directions(input({ layer: "Base Layer" }));
    expect(r.reading).toBe("directions");
    expect(r.singlePartyLimit).toBeNull();
    expect(r.groupLimit).toBeNull();
    expect(r.borrowers.map((b) => [b.limit, b.trigger, b.result, b.room])).toEqual([
      [null, null, "NOT_SET", null],
      [null, null, "NOT_SET", null],
    ]);
    expect(r.groups[0]!.result).toBe("NOT_SET");
    expect(r.sensitive.map((x) => x.result)).toEqual(["NOT_SET", "NOT_SET", "NOT_SET", "NOT_SET"]);
    expect(r.top20.result).toBe("NOT_SET");
    expect(r.dashboard.singleRedResult).toBe("NOT_SET");
    expect(r.dashboard.singleAmberResult).toBe("NOT_SET");
    expect(r.dashboard.largestSingleResult).toBe("NOT_SET");
    expect(r.dashboard.groupRedResult).toBe("NOT_SET");
    expect(r.dashboard.capitalMarketResult).toBe("NOT_SET");
    expect(r.notSet).toEqual([
      "setup.singlePartyLimit",
      "setup.groupLimit",
      "setup.trigger",
      "setup.top20Limit",
      "setup.unsecuredLimit",
      "setup.capitalMarketLimit",
      "setup.commercialRealEstateLimit",
      "setup.groupCompaniesLimit",
    ]);
    // The IPO ceiling is the Directions' own figure (para 11), so it stays.
    expect(r.dashboard.ipoRedResult).toBe("GREEN");
  });

  it("the same input under the workbook still takes its defaults", () => {
    const w = exposureMonitor(input({ layer: "Base Layer" }));
    expect(w.singlePartyLimit.toString()).toBe("0.25");
    expect(w.borrowers[0]!.result).toBe("AMBER");
    expect("notSet" in w).toBe(false);
  });

  it("Middle Layer keeps the Directions' 25 and 40 %; a blank trigger means no AMBER", () => {
    const r = directions(input());
    expect(r.singlePartyLimit!.toString()).toBe("0.25");
    expect(r.groupLimit!.toString()).toBe("0.4");
    expect(r.notSet).not.toContain("setup.singlePartyLimit");
    expect(r.notSet).toContain("setup.trigger");
    expect(r.borrowers[0]!.trigger).toBeNull();
    expect(r.borrowers[0]!.result).toBe("GREEN"); // 24 % of 25 %: AMBER only with a trigger
    expect(r.groups[0]!.result).toBe("RED"); // 44 % of 40 %
    expect(r.dashboard.singleAmberResult).toBe("NOT_SET");
    expect(directions(input({ trigger: "0.85" })).borrowers[0]!.result).toBe("AMBER");
  });

  it("a sector without a limit is NOT_SET and listed", () => {
    const r = directions(
      input({ ...BOARD }, undefined, {
        sectors: [{ name: "Trade" }, { name: "Gold", limit: "0.2" }],
      }),
    );
    expect(r.sectors.map((x) => x.result)).toEqual(["NOT_SET", "GREEN"]);
    expect(r.notSet).toEqual(["portfolio.sectors[0].limit"]);
  });

  it("every Board setting given: nothing listed, results as limits say", () => {
    const r = directions(input({ layer: "Base Layer", ...BOARD }));
    expect(r.notSet).toEqual([]);
    expect(r.borrowers.map((b) => b.result)).toEqual(["RED", "RED"]); // 24 and 20 % against 15 %
    expect(r.groups[0]!.result).toBe("RED");
    expect(r.dashboard.singleRedResult).toBe("RED");
  });

  it("Tier 1 of 0 gives no result before NOT_SET", () => {
    const r = directions(input({ layer: "Base Layer", tier1: "0" }));
    expect(r.borrowers[0]!.result).toBeNull();
    expect(r.dashboard.singleRedResult).toBeNull();
  });
});

describe("R2: a Base Layer Board fixes its own limits", () => {
  it("accepts 30 % single and 45 % group for the Base Layer", () => {
    const r = directions(
      input({ layer: "Base Layer", singlePartyLimit: "0.3", groupLimit: "0.45" }),
    );
    expect([r.singlePartyLimit!.toString(), r.groupLimit!.toString()]).toEqual(["0.3", "0.45"]);
    expect(r.groups[0]!.result).toBe("GREEN");
  });
  it("refuses above 100 %, and a Middle Layer limit looser than the Directions", () => {
    expect(() => directions(input({ layer: "Base Layer", singlePartyLimit: "1.01" }))).toThrow(
      /singlePartyLimit/,
    );
    expect(() => directions(input({ singlePartyLimit: "0.3" }))).toThrow(/singlePartyLimit/);
    expect(() => directions(input({ groupLimit: "0.45" }))).toThrow(/groupLimit/);
    expect(directions(input({ singlePartyLimit: "0.2" })).singlePartyLimit!.toString()).toBe("0.2");
  });
  it("gives a Base Layer no infrastructure room unless its Board sets one", () => {
    const b = [{ name: "I", sector: "Trade", funded: "28", infrastructure: true }];
    const bl = { layer: "Base Layer" as const, singlePartyLimit: "0.25" };
    expect(directions(input(bl, b)).borrowers[0]!.limit!.toString()).toBe("0.25");
    expect(
      directions(input({ ...bl, infraSingleRoom: "0.05" }, b)).borrowers[0]!.limit!.toString(),
    ).toBe("0.3");
  });
});

describe("R3: the infrastructure room on the infrastructure part only, none for an IFC", () => {
  const mixed = (part?: string) => [
    {
      name: "M",
      sector: "Trade",
      funded: "28",
      infrastructure: true,
      ...(part === undefined ? {} : { infrastructureAmount: part }),
    },
  ];
  it("a mixed borrower breaches on its other part (28 against 25 + 2)", () => {
    const r = directions(input({ trigger: "0.85" }, mixed("2")));
    const b = r.borrowers[0]!;
    expect(b.limit!.toString()).toBe("0.27");
    expect(b.result).toBe("RED");
    expect(b.nonInfrastructureShare!.toString()).toBe("0.26");
    expect(b.infrastructureAmount.toString()).toBe("2");
    // The workbook adds the whole room on the flag.
    expect(exposureMonitor(input({}, mixed("2"))).borrowers[0]!.limit.toString()).toBe("0.3");
  });
  it("the room is no more than 5 points, and a flag alone is wholly infrastructure", () => {
    expect(directions(input({}, mixed("10"))).borrowers[0]!.limit!.toString()).toBe("0.3");
    expect(directions(input({}, mixed())).borrowers[0]!.limit!.toString()).toBe("0.3");
    const plain = [{ name: "P", sector: "Trade", funded: "28" }];
    expect(directions(input({}, plain)).borrowers[0]!.limit!.toString()).toBe("0.25");
  });
  it("an IFC has no room, single or group, and refuses one", () => {
    const r = directions(
      input(
        { infrastructureFinanceCompany: true },
        [{ name: "I", group: "G", sector: "Trade", funded: "31", infrastructure: true }],
        { groups: [{ name: "G", infrastructure: true }] },
      ),
    );
    expect(r.borrowers[0]!.limit!.toString()).toBe("0.3");
    expect(r.borrowers[0]!.result).toBe("RED");
    expect(r.groups[0]!.limit!.toString()).toBe("0.5");
    expect(() =>
      directions(input({ infrastructureFinanceCompany: true, infraSingleRoom: "0.05" })),
    ).toThrow(/infraSingleRoom/);
  });
  it("a group's part is its own, or its flag, or its borrowers' parts summed", () => {
    const bs = [
      { name: "A", group: "G", sector: "Trade", funded: "30", infrastructureAmount: "3" },
      { name: "B", group: "G", sector: "Trade", funded: "15" },
    ];
    const g = (x: object) =>
      directions(input({}, bs, { groups: [{ name: "G", ...x }] })).groups[0]!;
    expect(g({}).infrastructureAmount.toString()).toBe("3");
    expect(g({}).limit!.toString()).toBe("0.43");
    expect(g({ infrastructure: true }).limit!.toString()).toBe("0.5");
    expect(g({ infrastructureAmount: "6" }).limit!.toString()).toBe("0.46");
    expect(g({}).nonInfrastructureShare!.toString()).toBe("0.42");
  });
  it("refuses a part above the total", () => {
    expect(() => directions(input({}, mixed("29")))).toThrow(/infrastructureAmount/);
  });
});

describe("R4: the Upper Layer (CON 33 to 35, 39)", () => {
  const ul = { layer: "Upper Layer" as const, trigger: "1" };
  const group = (pct: string, over = {}, groupOver = {}) =>
    directions(
      input({ ...ul, ...over }, [{ name: "A", group: "G", sector: "Trade", funded: pct }], {
        groups: [{ name: "G", ...groupOver }],
      }),
    ).groups[0]!;
  it("groups: 25 % (26 RED, 24 GREEN); IFC 45 %; infrastructure +10", () => {
    expect(group("26").result).toBe("RED");
    expect(group("24").result).toBe("GREEN");
    expect(group("26").limit!.toString()).toBe("0.25");
    expect(group("44", { infrastructureFinanceCompany: true }).limit!.toString()).toBe("0.45");
    expect(group("34", {}, { infrastructure: true }).limit!.toString()).toBe("0.35");
    expect(() => directions(input({ ...ul, groupLimit: "0.3" }))).toThrow(/groupLimit/);
  });
  it("single: 20 %, the Board 25 %; IFC 25 %, the Board 30 %; infrastructure within 25 %", () => {
    const one = (over = {}, b = {}) =>
      directions(input({ ...ul, ...over }, [{ name: "A", sector: "T", funded: "21", ...b }]))
        .borrowers[0]!;
    expect(one().limit!.toString()).toBe("0.2");
    expect(one().result).toBe("RED");
    expect(one({ singlePartyLimit: "0.25" }).result).toBe("GREEN");
    expect(() => one({ singlePartyLimit: "0.26" })).toThrow(/singlePartyLimit/);
    expect(one({ infrastructureFinanceCompany: true }).limit!.toString()).toBe("0.25");
    expect(
      one({ infrastructureFinanceCompany: true, singlePartyLimit: "0.3" }).limit!.toString(),
    ).toBe("0.3");
    expect(() => one({ infrastructureFinanceCompany: true, singlePartyLimit: "0.31" })).toThrow();
    expect(one({}, { infrastructure: true }).limit!.toString()).toBe("0.25");
    // The Board's 25 % and the infrastructure room together never pass 25 % (para 34).
    expect(one({ singlePartyLimit: "0.25" }, { infrastructure: true }).limit!.toString()).toBe(
      "0.25",
    );
  });
});

describe("Owner #259: an Upper Layer IFC's infrastructure room, a setting off by default", () => {
  const ul = { layer: "Upper Layer" as const, trigger: "1", infrastructureFinanceCompany: true };
  const run = (over = {}, funded = "29", groupFunded = "54") =>
    directions(
      input(
        { ...ul, ...over },
        [
          { name: "I", sector: "Trade", funded, infrastructure: true },
          { name: "J", group: "G", sector: "Trade", funded: groupFunded, infrastructure: true },
        ],
        { groups: [{ name: "G" }] },
      ),
    );
  it("off (absent or false): no room; the second provisos to CON 34 and 35 are not applied", () => {
    for (const r of [run(), run({ upperLayerIfcInfrastructureRoom: false })]) {
      expect(r.upperLayerIfcInfrastructureRoom).toBe(false);
      expect(r.borrowers[0]!.limit!.toString()).toBe("0.25");
      expect(r.borrowers[0]!.result).toBe("RED");
      expect(r.groups[0]!.limit!.toString()).toBe("0.45");
      expect(r.groups[0]!.result).toBe("RED");
    }
    expect(() => run({ infraSingleRoom: "0.05" })).toThrow(/infraSingleRoom/);
  });
  it("on: 5 points single within CON 34's 30 % cap, 10 points group, on the infrastructure part", () => {
    const r = run({ upperLayerIfcInfrastructureRoom: true });
    expect(r.upperLayerIfcInfrastructureRoom).toBe(true);
    expect(r.borrowers[0]!.limit!.toString()).toBe("0.3");
    expect(r.borrowers[0]!.result).toBe("GREEN");
    expect(r.groups[0]!.limit!.toString()).toBe("0.55");
    expect(r.groups[0]!.result).toBe("GREEN");
    // The Board's 30 % and the room together never pass 30 % (para 34, second proviso).
    const capped = run({ upperLayerIfcInfrastructureRoom: true, singlePartyLimit: "0.3" }, "31");
    expect(capped.borrowers[0]!.limit!.toString()).toBe("0.3");
    expect(capped.borrowers[0]!.result).toBe("RED");
    // Only the infrastructure part carries room: 29 with 2 of infrastructure is 25 + 2.
    const mixed = directions(
      input({ ...ul, upperLayerIfcInfrastructureRoom: true }, [
        { name: "M", sector: "Trade", funded: "29", infrastructureAmount: "2" },
      ]),
    );
    expect(mixed.borrowers[0]!.limit!.toString()).toBe("0.27");
    expect(mixed.borrowers[0]!.result).toBe("RED");
  });
  it("changes nothing for a Middle Layer IFC (CON 14) or a company that is not an IFC", () => {
    const mid = directions(
      input({ infrastructureFinanceCompany: true, upperLayerIfcInfrastructureRoom: true }, [
        { name: "I", sector: "Trade", funded: "31", infrastructure: true },
      ]),
    );
    expect(mid.upperLayerIfcInfrastructureRoom).toBe(false);
    expect(mid.borrowers[0]!.limit!.toString()).toBe("0.3");
    const plain = directions(
      input({ layer: "Upper Layer", upperLayerIfcInfrastructureRoom: true }, [
        { name: "P", sector: "Trade", funded: "21", infrastructure: true },
      ]),
    );
    expect(plain.upperLayerIfcInfrastructureRoom).toBe(false);
    expect(plain.borrowers[0]!.limit!.toString()).toBe("0.25");
    expect(() =>
      directions(input({ upperLayerIfcInfrastructureRoom: "yes" as unknown as boolean })),
    ).toThrow(/upperLayerIfcInfrastructureRoom/);
  });
});

describe("R5: a whole book in one call", () => {
  const book = Array.from({ length: 5000 }, (_, i) => ({
    name: `B${i}`,
    group: `G${i % 600}`,
    sector: "Trade",
    funded: String(((i * 7919) % 97) / 10),
  }));
  const groups = Array.from({ length: 600 }, (_, i) => ({ name: `g${i}` }));
  const setup = { tier1: "1000", trigger: "0.85" };

  it("takes 5,000 borrowers in 600 groups; equal to calls chunked by whole groups", () => {
    const whole = directions(input(setup, book, { groups }));
    expect(whole.borrowers).toHaveLength(5000);
    expect(whole.groups).toHaveLength(600);
    expect(whole.checks.every((c) => c.name.includes("sector") || c.ok)).toBe(true);
    for (let k = 0; k < 10; k++) {
      const gs = groups.slice(k * 60, k * 60 + 60);
      const keys = new Set(gs.map((g) => g.name.toUpperCase()));
      const part = directions(
        input(
          setup,
          book.filter((b) => keys.has(b.group.toUpperCase())),
          { groups: gs },
        ),
      );
      part.groups.forEach((g, j) => {
        const w = whole.groups[k * 60 + j]!;
        expect([g.name, g.borrowers, g.total.toString(), g.result]).toEqual([
          w.name,
          w.borrowers,
          w.total.toString(),
          w.result,
        ]);
      });
      for (const b of part.borrowers) {
        const w = whole.borrowers[Number(b.name.slice(1))]!;
        expect([b.total.toString(), b.result]).toEqual([w.total.toString(), w.result]);
      }
    }
  });

  it("ranks the whole book, ties in the order entered", () => {
    const r = directions(input(setup, book, { groups }));
    const ranks = r.borrowers.map((b) => b.rank);
    expect(new Set(ranks).size).toBe(5000);
    const first = r.borrowers.find((b) => b.rank === 1)!;
    expect(r.largest[0]!.name).toBe(first.name);
    const sorted = [...r.borrowers].sort((a, b) => a.rank - b.rank);
    for (let i = 1; i < sorted.length; i++)
      expect(sorted[i - 1]!.total.gte(sorted[i]!.total)).toBe(true);
  });

  it("the workbook keeps its 300 and 40", () => {
    expect(() => exposureMonitor(input(setup, book.slice(0, 301)))).toThrow(/borrowers/);
    expect(() =>
      exposureMonitor(input(setup, book.slice(0, 10), { groups: groups.slice(0, 41) })),
    ).toThrow(/groups/);
  });
});
