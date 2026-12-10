// `parseExpr` and `ratios` beyond the worked example (PR-FBX-62; R1-D-346): the language refuses
// anything outside it; IF takes only its branch; the PCA thresholds of the Miscellaneous
// Supervisory Directions, 2026, paras 16 and 17, for an NBFC and a Core Investment Company; "No
// data", overrides and the trend words.
import { describe, expect, it } from "vitest";
import {
  D,
  ALM_STOCK_RULES,
  RATIO_M01,
  RATIO_M01_ALM,
  RegcalcError,
  evalExpr,
  parseExpr,
  ratioPack,
  ratios,
  type RatioInput,
  type RatioProfile,
} from "../index.js";

const scope = (items: Record<string, string> = {}, prof: Record<string, string> = {}) => ({
  item: (n: string) => (items[n] === undefined ? undefined : new D(items[n]!)),
  profile: (n: string) => prof[n],
});

describe("the rule language", () => {
  it("evaluates the owner's forms in decimal", () => {
    const v = (src: string, i?: Record<string, string>, p?: Record<string, string>) =>
      String(evalExpr(parseExpr(src), scope(i, p)));
    expect(v("{t1}+MIN({t2},{t1})", { t1: "10", t2: "12" })).toBe("20");
    expect(v("(0.1+0.2)*3")).toBe("0.9");
    expect(v("-{a}-2", { a: "1" })).toBe("-3");
    expect(v('OR(@layer<>"Base Layer",@gold="Yes")', {}, { layer: "base layer", gold: "No" })).toBe(
      "false",
    );
    expect(v('IF(@layer="Base Layer",0.0025,0.004)', {}, { layer: "Middle Layer" })).toBe("0.004");
    // IF evaluates only its branch: no division by zero from the other.
    expect(v("IF(({l}-{p})=0,0,({g}-{p})/({l}-{p}))", { l: "5", p: "5", g: "1" })).toBe("0");
    expect(() => v("{a}/{b}", { a: "1" })).toThrow(RegcalcError);
    expect(v("{missing}")).toBe("0");
  });

  it("refuses anything outside the language", () => {
    for (const bad of [
      "process.exit()",
      "SUM({a})",
      "{A}",
      "@x;1",
      "IF(1,2)",
      "1+",
      "(1",
      "1 2",
      "'Setup'!$B$7",
      "constructor",
      "x".repeat(2001),
    ])
      expect(() => parseExpr(bad), bad).toThrow(RegcalcError);
  });

  it("refuses a pack with an unknown item, profile name or a repeated id", () => {
    const r0 = RATIO_M01.rules[0]!;
    const withRule = (over: Partial<typeof r0>) => ({ ...RATIO_M01, rules: [{ ...r0, ...over }] });
    expect(() => ratioPack(withRule({ numerator: "{nope}" }))).toThrow(/unknown item/);
    expect(() => ratioPack(withRule({ appliesWhen: '@nope="x"' }))).toThrow(/unknown @nope/);
    expect(() => ratioPack({ ...RATIO_M01, rules: [r0, r0] })).toThrow(/repeated/);
    expect(() => ratioPack({ ...RATIO_M01, extra: 1 })).toThrow(RegcalcError);
  });
});

const profile = (over: Partial<RatioProfile> = {}): RatioProfile => ({
  company: "Test NBFC (synthetic)",
  reportingOn: "2026-03-31",
  units: "₹ crore",
  layer: "Middle Layer",
  category: "Investment and Credit Company",
  acceptsPublicDeposits: false,
  goldLender: false,
  lcrApplies: false,
  pcaApplies: true,
  accounting: "Ind AS",
  ...over,
});
const base: Record<string, string> = {
  ta: "1000",
  loans: "800",
  std: "780",
  gnpa: "20",
  npaprov: "10",
  t1: "150",
  t2: "20",
  rwa: "1000",
  of: "160",
  nof: "150",
  fa: "950",
  inc: "100",
  finc: "98",
};
const run = (data: Record<string, string>, over: Partial<RatioInput> = {}, p = profile()) =>
  ratios({ profile: p, data: { current: { ...base, ...data } }, ...over }, RATIO_M01);
const line = (r: ReturnType<typeof ratios>, id: string) => r.ratios.find((x) => x.id === id)!;

describe("ratios: results and the PCA position", () => {
  it("places CRAR and Tier 1 against the thresholds 3 and 6, and 2 and 4, points below the minimum", () => {
    // CRAR: t1 + min(t2, t1) over rwa; Tier 1 minimum 10 per cent.
    const at = (t1: string, t2: string) => run({ t1, t2 }).pca.indicators.map((x) => x.threshold);
    expect(at("150", "0")).toEqual([0, 0, 0]); // 15 %, 15 %
    expect(at("130", "0")).toEqual([1, 0, 0]); // 13 %: under 15, not 3 points under
    expect(at("110", "0")).toEqual([2, 0, 0]); // 11 %: more than 3, not 6 points under
    expect(at("85", "0")).toEqual([3, 1, 0]); // 8.5 %: more than 6 under; Tier 1 1.5 under
    expect(at("55", "0")).toEqual([3, 3, 0]);
    const r = run({ t1: "110", t2: "0" });
    expect([r.pca.highest, r.pca.status]).toEqual([2, "RED"]);
  });

  it("places net NPA above 6, 9 and 12 per cent; a Core Investment Company on ANW and leverage", () => {
    const nnpa = (g: string) =>
      run({ gnpa: g, npaprov: "0", loans: "1000" }).pca.indicators[2]!.threshold;
    expect([nnpa("60"), nnpa("61"), nnpa("91"), nnpa("121")]).toEqual([0, 1, 2, 3]);
    const cic = (anw: string, osl: string) =>
      run(
        { anw, osl, rwa: "1000" },
        {},
        profile({ category: "Core Investment Company" }),
      ).pca.indicators.map((x) => x.threshold);
    expect(cic("300", "750")).toEqual([0, 1, 0]); // ANW/RWA 30 %; leverage 2.5 times
    expect(cic("250", "750")).toEqual([1, 2, 0]); // 25 %; 3 times
    expect(cic("200", "900")).toEqual([2, 3, 0]); // 20 %; 4.5 times
    expect(cic("170", "0")[0]).toBe(3);
    expect(run({}, {}, profile({ pcaApplies: false })).pca.highest).toBe("Not applicable");
  });

  it("shows No data where a limit applies but the figures are missing, and fails the check", () => {
    const r = run({ t1: "150", rwa: "0" });
    expect(line(r, "C01").result).toBe("No data");
    expect(r.checks.at(-1)!.ok).toBe(false);
    expect(r.total.noData).toBeGreaterThan(0);
  });

  it("takes the company's own limit, trigger, type and override", () => {
    const r = run(
      { unsec: "220", stdprov: "4" },
      {
        lines: {
          E06: { limitType: "Maximum", limit: "0.3", trigger: "0.25" },
          C05: { override: true },
        },
      },
    );
    expect(line(r, "E06").result).toBe("AMBER");
    expect(line(r, "E06").headroom!.toString()).toBe("0.025");
    expect(line(r, "E06").breachNo).toBe(1);
    expect(line(r, "C05").applies).toBe(true);
    expect(line(r, "C05").result).toBe("GREEN");
    expect(run({}, { lines: { C01: { override: false } } }).ratios[0]!.result).toBe(
      "Not applicable",
    );
  });

  it("lists a blank trigger as null and NOT_SET, never 0 (owner #234 (2))", () => {
    const r = run(
      { unsec: "220", stdprov: "4" },
      { lines: { E06: { limitType: "Maximum", limit: "0.2", trigger: null } } },
    );
    expect(line(r, "E06").result).toBe("RED");
    const b = r.breaches.find((x) => x.id === "E06")!;
    expect(b.limit!.toString()).toBe("0.2");
    expect(b.limitStatus).toBe("SET");
    expect(b.trigger).toBeNull();
    expect(b.triggerStatus).toBe("NOT_SET");
    // With the trigger blank there is no AMBER band: under the limit is GREEN.
    const g = run(
      { unsec: "220", stdprov: "4" },
      { lines: { E06: { limitType: "Maximum", limit: "0.9", trigger: null } } },
    );
    expect(line(g, "E06").result).toBe("GREEN");
    expect(g.breaches.some((x) => x.id === "E06")).toBe(false);
  });

  it("never lists a blank limit: the line is Information, not a breach of 0", () => {
    const r = run(
      { unsec: "220", stdprov: "4" },
      { lines: { E06: { limitType: "Maximum", limit: null, trigger: null } } },
    );
    expect(line(r, "E06").result).toBe("Information");
    expect(line(r, "E06").limit).toBeNull();
    expect(r.breaches.some((x) => x.id === "E06")).toBe(false);
  });

  it("words the trend: stable within 1 per cent, else improving or worsening against the limit", () => {
    const t = (cur: string, prev: string) =>
      line(
        ratios(
          {
            profile: profile(),
            data: { current: { ...base, t1: cur }, previous: { ...base, t1: prev } },
          },
          RATIO_M01,
        ),
        "C02",
      ).trend;
    expect([t("150", "149"), t("150", "120"), t("120", "150")]).toEqual([
      "Stable",
      "Improving",
      "Worsening",
    ]);
    expect(line(run({}), "C02").trend).toBeNull();
  });

  it("refuses a bad figure, month or date", () => {
    expect(() => run({ ta: "abc" })).toThrow(RegcalcError);
    expect(() => run({}, { months: { current: 1.5 } })).toThrow(RegcalcError);
    expect(() => run({}, {}, profile({ reportingOn: "31-03-2026" }))).toThrow(RegcalcError);
  });
});

describe("the comparison at the limit, per rule (PR-FBX-84; R1-D-415)", () => {
  const run = (cur: Record<string, string>, lines?: RatioInput["lines"]) =>
    ratios({ profile: profile(), data: { current: cur }, ...(lines ? { lines } : {}) }, RATIO_M01);
  const line = (r: ReturnType<typeof run>, id: string) => r.ratios.find((l) => l.id === id)!;

  it("P01 at exactly 50 per cent is RED: SBR 38 says more than 50 per cent", () => {
    const r = run({ fa: "50", ta: "100", intang: "0" });
    expect(line(r, "P01")).toMatchObject({ comparison: "gt", result: "RED" });
    expect(String(line(r, "P01").current)).toBe("0.5");
    expect(line(run({ fa: "50.01", ta: "100", intang: "0" }), "P01").result).toBe("AMBER");
  });

  it("V02 at exactly 6 per cent is RED: DIV 8 says below 6 per cent", () => {
    const r = run({ nn1: "0.06", nn2: "0.01", loans: "100", npaprov: "0", gnpa: "1" });
    expect(line(r, "V02")).toMatchObject({ comparison: "lt", result: "RED" });
    expect(
      line(run({ nn1: "0.0599", nn2: "0", loans: "100", npaprov: "0", gnpa: "1" }), "V02").result,
    ).toBe("AMBER");
  });

  it("a rule without one keeps the workbook's reading; a company's own line may set one", () => {
    const r = run({ nn1: "0.06", nn2: "0", loans: "100", npaprov: "0", gnpa: "6" });
    expect(line(r, "A02")).toMatchObject({ comparison: "lte" });
    expect(line(r, "A02").result).not.toBe("RED");
    const own = run(
      { nn1: "0.06", nn2: "0", loans: "100", npaprov: "0", gnpa: "6" },
      {
        A02: { comparison: "lt" },
      },
    );
    expect(line(own, "A02").result).toBe("RED");
    // A company that turns a Maximum into a Minimum gets the Minimum's default, not the pack's lt.
    expect(line(run({ nn1: "0.06" }, { V02: { limitType: "Minimum" } }), "V02").comparison).toBe(
      "gte",
    );
    expect(line(run({}, { V02: { limitType: "Information" } }), "V02").comparison).toBeNull();
  });

  it("refuses a comparison that does not fit the limit type, in the pack or a line", () => {
    const r0 = RATIO_M01.rules.find((r) => r.id === "P01")!;
    expect(() => ratioPack({ ...RATIO_M01, rules: [{ ...r0, comparison: "lt" }] })).toThrow(
      /does not fit a Minimum/,
    );
    expect(() => run({}, { V02: { comparison: "gt" } })).toThrow(RegcalcError);
  });
});

describe("the PCA proximity band and NNPA with non-performing investments (PR-FBX-89 (1); R1-D-415)", () => {
  const base = { t1: "12.2", t2: "3", rwa: "100", gnpa: "5", npaprov: "0", loans: "100" };
  const run = (cur: Record<string, string>, pca?: RatioInput["pca"]) =>
    ratios({ profile: profile(), data: { current: cur }, ...(pca ? { pca } : {}) }, RATIO_M01).pca;
  const at = (p: ReturnType<typeof run>, k: string) => p.indicators.find((i) => i.key === k)!;

  it("reports each indicator's distance to threshold 1 in basis points", () => {
    const p = run(base);
    expect(p.indicators.map((i) => i.key)).toEqual(["CRAR", "TIER1", "NNPA"]);
    expect(String(at(p, "NNPA").proximityBps)).toBe("100"); // 6 % − 5 %
    expect(at(p, "NNPA").nearThreshold1).toBeNull(); // no band set
    expect(p.nnpaIncludesNpi).toBe(false);
  });

  it("with a 150 bps band, an indicator still at threshold 0 inside it is near; one past it is not", () => {
    const p = run(base, { proximityBps: 150 });
    expect(at(p, "NNPA")).toMatchObject({ threshold: 0, nearThreshold1: true });
    const far = run({ ...base, gnpa: "4" }, { proximityBps: { NNPA: 150 } });
    expect(at(far, "NNPA").nearThreshold1).toBe(false); // 200 bps away
    expect(at(far, "CRAR").nearThreshold1).toBeNull(); // no band for CRAR
    const past = run({ ...base, gnpa: "7" }, { proximityBps: 150 });
    expect(at(past, "NNPA")).toMatchObject({ threshold: 1, nearThreshold1: false });
    expect(String(at(past, "NNPA").proximityBps)).toBe("-100");
    // Exactly at 6 per cent is not yet threshold 1 (MSD 17: "> 6 per cent"), and is near.
    expect(at(run({ ...base, gnpa: "6" }, { proximityBps: 150 }), "NNPA")).toMatchObject({
      threshold: 0,
      nearThreshold1: true,
    });
    expect(() => run(base, { proximityBps: -1 })).toThrow(RegcalcError);
    expect(() => run(base, { proximityBps: { CRAR: 1.5 } })).toThrow(RegcalcError);
  });

  it("adds net non-performing investments to the NNPA indicator only", () => {
    const p = run(base, { nonPerformingInvestments: { net: "2" } });
    expect(String(at(p, "NNPA").value)).toBe(String(new D(7).div(102)));
    expect(at(p, "NNPA").threshold).toBe(1);
    expect(p.nnpaIncludesNpi).toBe(true);
    const withBase = run(base, { nonPerformingInvestments: { net: "2", base: "40" } });
    expect(String(at(withBase, "NNPA").value)).toBe("0.05");
    // RATIO-M01's own A02 line is unchanged.
    const r = ratios(
      {
        profile: profile(),
        data: { current: base },
        pca: { nonPerformingInvestments: { net: "2" } },
      },
      RATIO_M01,
    );
    expect(String(r.ratios.find((l) => l.id === "A02")!.current)).toBe("0.05");
  });

  it("is not applicable when PCA does not apply", () => {
    const p = ratios(
      {
        profile: profile({ pcaApplies: false }),
        data: { current: base },
        pca: { proximityBps: 150 },
      },
      RATIO_M01,
    ).pca;
    expect(p.indicators.every((i) => i.proximityBps === null && i.nearThreshold1 === null)).toBe(
      true,
    );
  });
});

describe("RATIO_M01_ALM: para 43's stock ratios (PR-FBX-80; R1-D-416)", () => {
  it("is RATIO-M01 with L11 to L16 after L10, each Information with no limit", () => {
    expect(() => ratioPack(RATIO_M01_ALM)).not.toThrow();
    const ids = RATIO_M01_ALM.rules.map((r) => r.id);
    expect(ids.length).toBe(RATIO_M01.rules.length + 6);
    expect(ids.slice(ids.indexOf("L10"), ids.indexOf("L10") + 8)).toEqual([
      "L10",
      ...ALM_STOCK_RULES.map((r) => r.id),
      "E01",
    ]);
    for (const r of ALM_STOCK_RULES)
      expect(r).toMatchObject({
        family: "Liquidity and funding",
        limitType: "Information",
        limit: null,
        trigger: null,
      });
    expect(RATIO_M01.rules.some((r) => r.id === "L11")).toBe(false);
  });

  it("computes the six ratios, and checks a Board's limit entered as the line's own", () => {
    const r = ratios(
      {
        profile: profile(),
        data: {
          current: { ta: "1000", stl: "300", lta: "600", cp: "50", ncdst: "20", tl: "850" },
        },
        lines: { L11: { limitType: "Maximum", limit: "0.25" } },
      },
      RATIO_M01_ALM,
    );
    const v = (id: string) => r.ratios.find((x) => x.id === id)!;
    expect(
      ["L11", "L12", "L13", "L14", "L15", "L16"].map((id) => v(id).current!.toFixed(4)),
    ).toEqual(["0.3000", "0.5000", "0.0500", "0.0200", "0.3529", "0.6000"]);
    expect(v("L11").result).toBe("RED");
    expect(v("L12").result).toBe("Information");
  });
});
