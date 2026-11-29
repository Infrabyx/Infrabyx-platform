// `parseExpr` and `ratios` beyond the worked example (PR-FBX-62; R1-D-346): the language refuses
// anything outside it; IF takes only its branch; the PCA thresholds of the Miscellaneous
// Supervisory Directions, 2026, paras 16 and 17, for an NBFC and a Core Investment Company; "No
// data", overrides and the trend words.
import { describe, expect, it } from "vitest";
import {
  D,
  RATIO_M01,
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
