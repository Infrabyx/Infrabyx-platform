// RATIO-M01, the owner's worked example (fictitious NBFC): every formula cell of Setup, Ratios,
// Dashboard and Checks reproduced from its Setup, Data Input and the company's own limit, trigger
// and override cells (PR-FBX-62; R1-D-346). The default pack (scripts/ratio-pack.mjs) is checked
// against the master workbook: each ratio's three period formulas, its "applies" rule and its limit
// formula, rebuilt from the pack as build_ratio.py writes them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  RATIO_M01,
  ratios,
  type Dec,
  type RatioInput,
  type RatioLimitType,
  type RatioPeriod,
  type RatioProfile,
} from "../index.js";
import { D } from "../decimal.js";
import { MODELS_ROOT, ORACLES, formulaText, openOracle } from "./oracle.js";

const ZERO = new D(0);

const o = openOracle(ORACLES.ratio);
const s = (sheet: string, ref: string) => {
  const v = o.value(sheet, ref);
  return v === null ? "" : String(v);
};
const P = RATIO_M01;
const R0 = 7;

// Data Input rows by item label (column B).
const rowOf = new Map<string, number>();
for (let r = 7; r < 200; r++) if (s("Data Input", `B${r}`)) rowOf.set(s("Data Input", `B${r}`), r);
const data = (col: string) => {
  const out: Record<string, string> = {};
  for (const it of P.items) {
    const r = rowOf.get(it.label);
    if (r === undefined) throw new Error(`no Data Input row for ${it.code}`);
    const v = o.value("Data Input", `${col}${r}`);
    if (v !== null && v !== "") out[it.code] = o.num("Data Input", `${col}${r}`).toString();
  }
  return out;
};
const profile: RatioProfile = {
  company: s("Setup", "B4"),
  reportingOn: s("Setup", "B5").slice(0, 10),
  units: s("Setup", "B6") as RatioProfile["units"],
  layer: s("Setup", "B7") as RatioProfile["layer"],
  category: s("Setup", "B8") as RatioProfile["category"],
  acceptsPublicDeposits: s("Setup", "B9") === "Yes",
  goldLender: s("Setup", "B10") === "Yes",
  lcrApplies: s("Setup", "B11") === "Yes",
  pcaApplies: s("Setup", "B12") === "Yes",
  accounting: s("Setup", "B13") as RatioProfile["accounting"],
};
const formulaRefs = new Set(o.formulas.get("Ratios") ?? []);
const lines: Record<string, NonNullable<RatioInput["lines"]>[string]> = {};
P.rules.forEach((x, j) => {
  const r = R0 + j;
  const own: NonNullable<RatioInput["lines"]>[string] = {};
  own.limitType = s("Ratios", `H${r}`) as RatioLimitType;
  if (!formulaRefs.has(`I${r}`))
    own.limit = s("Ratios", `I${r}`) === "" ? null : o.num("Ratios", `I${r}`).toString();
  own.trigger = s("Ratios", `J${r}`) === "" ? null : o.num("Ratios", `J${r}`).toString();
  if (s("Ratios", `K${r}`)) own.override = s("Ratios", `K${r}`) === "Yes";
  lines[x.id] = own;
});
const input: RatioInput = {
  profile,
  months: {
    current: Number(s("Setup", "B14")),
    previous: Number(s("Setup", "B15")),
    lastYear: Number(s("Setup", "B16")),
  },
  data: { current: data("E"), previous: data("F"), lastYear: data("G") },
  lines,
};
const out = ratios(input, P);
const rate = (sheet: string, ref: string, v: Dec | null) =>
  v === null ? o.blank(sheet, ref) : o.rate(sheet, ref, v);
const cell = (sheet: string, ref: string, v: string | number | null) =>
  v === null || v === "" ? o.blank(sheet, ref) : o.exact(sheet, ref, v);

describe("@infrabyx/regcalc reproduces RATIO-M01 (worked example)", () => {
  it("the units factor on Setup", () => o.rate("Setup", "B19", out.croreFactor));

  it("every ratio: three periods, limit, applies, result, headroom, trend, breach order", () => {
    out.ratios.forEach((x, j) => {
      const r = R0 + j;
      expect(s("Ratios", `A${r}`)).toBe(x.id);
      const per: Array<[string, RatioPeriod]> = [
        ["E", "current"],
        ["F", "previous"],
        ["G", "lastYear"],
      ];
      for (const [c, k] of per) rate("Ratios", `${c}${r}`, x[k]);
      if (formulaRefs.has(`I${r}`)) rate("Ratios", `I${r}`, x.limit);
      o.exact("Ratios", `L${r}`, x.applies ? "Yes" : "No");
      o.exact("Ratios", `M${r}`, x.result);
      rate("Ratios", `N${r}`, x.headroom);
      cell("Ratios", `O${r}`, x.trend);
      cell("Ratios", `Q${r}`, x.breachNo);
    });
    expect(new Set(out.ratios.map((x) => x.result)).size).toBeGreaterThanOrEqual(4);
  });

  it("the Dashboard: families, total, overall, PCA position, breaches, open checks", () => {
    o.exact("Dashboard", "A3", out.heading);
    out.families.forEach((f, j) => {
      const r = 6 + j;
      expect(s("Dashboard", `B${r}`)).toBe(f.family);
      [f.applicable, f.green, f.amber, f.red, f.noData].forEach((v, i) =>
        o.exact("Dashboard", `${"CDEFG"[i]}${r}`, v),
      );
    });
    const t = 6 + out.families.length;
    const T = out.total;
    [T.applicable, T.green, T.amber, T.red, T.noData].forEach((v, i) =>
      o.exact("Dashboard", `${"CDEFG"[i]}${t}`, v),
    );
    cell("Dashboard", `C${t + 1}`, out.overall);
    const p0 = t + 4;
    out.pca.indicators.forEach((x, j) => {
      const r = p0 + 1 + j;
      if (j < 2) o.exact("Dashboard", `B${r}`, x.indicator);
      rate("Dashboard", `C${r}`, x.value);
      cell("Dashboard", `D${r}`, x.threshold);
      if (j < 2) o.exact("Dashboard", `G${r}`, x.thresholds);
    });
    cell("Dashboard", `D${p0 + 4}`, out.pca.highest);
    cell("Dashboard", `E${p0 + 4}`, out.pca.status);
    const b0 = p0 + 8;
    for (let k = 1; k <= 20; k++) {
      const r = b0 + k;
      const b = out.breaches.find((x) => x.no === k);
      if (!b) {
        for (const c of "BCDEFG") o.blank("Dashboard", `${c}${r}`);
        continue;
      }
      o.exact("Dashboard", `B${r}`, b.ratio);
      o.rate("Dashboard", `C${r}`, b.current);
      // A blank limit or trigger is null and NOT_SET here; the workbook's INDEX shows 0 (a model
      // difference, owner #234 (2)).
      expect(b.limitStatus).toBe(b.limit === null ? "NOT_SET" : "SET");
      expect(b.triggerStatus).toBe(b.trigger === null ? "NOT_SET" : "SET");
      o.rate("Dashboard", `D${r}`, b.limit ?? ZERO);
      o.rate("Dashboard", `E${r}`, b.trigger ?? ZERO);
      o.exact("Dashboard", `F${r}`, b.result);
      o.exact("Dashboard", `G${r}`, b.reference);
    }
    o.exact("Dashboard", `C${b0 + 22}`, out.openChecks);
    o.exact("Dashboard", `D${b0 + 22}`, out.openChecks === 0 ? "OK" : "CHECK");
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

describe("the RATIO-M01 pack against the master model's formulas (build_ratio.py)", () => {
  const rel = ORACLES.ratioMaster;
  const bytes = new Uint8Array(readFileSync(`${MODELS_ROOT}${rel}`));
  const m = openOracle(rel, bytes);
  const f = formulaText(bytes);
  const rows = new Map<string, number>();
  for (let r = 7; r < 200; r++) {
    const v = m.value("Data Input", `B${r}`);
    if (typeof v === "string" && v) rows.set(v, r);
  }
  const SETUP: Record<string, string> = {
    layer: "$B$7",
    category: "$B$8",
    deposits: "$B$9",
    gold: "$B$10",
    lcr: "$B$11",
    basis: "$B$13",
    crore: "$B$19",
  };
  const MONTHS: Record<string, string> = { E: "$B$14", F: "$B$15", G: "$B$16" };
  const X = (e: string, col: string) =>
    e
      .replace(/@months/g, `'Setup'!${MONTHS[col]}`)
      .replace(/@([a-z]+)/g, (_, n: string) => `'Setup'!${SETUP[n]}`)
      .replace(/\{([a-z0-9_]+)\}/g, (_, k: string) => {
        const label = P.items.find((x) => x.code === k)!.label;
        return `N('Data Input'!${col}${rows.get(label)})`;
      });

  it("each ratio's three period formulas, its applies rule and its limit formula", () => {
    const sheet = f.get("Ratios")!;
    P.rules.forEach((x, j) => {
      const r = R0 + j;
      for (const c of ["E", "F", "G"]) {
        const want = x.denominator
          ? `IF((${X(x.denominator, c)})=0,"",(${X(x.numerator, c)})/(${X(x.denominator, c)}))`
          : X(x.numerator, c);
        expect(sheet.get(`${c}${r}`), `${x.id} ${c}`).toBe(want);
      }
      expect(sheet.get(`L${r}`), x.id).toBe(
        `IF(K${r}="Yes","Yes",IF(K${r}="No","No",IF(${X(x.appliesWhen, "E")},"Yes","No")))`,
      );
      if (x.limit !== null && typeof x.limit === "object")
        expect(sheet.get(`I${r}`), x.id).toBe(X(x.limit.expr, "E"));
      else
        expect(m.value("Ratios", `I${r}`) ?? null, x.id).toBe(
          x.limit === null ? null : Number(x.limit),
        );
      expect(m.value("Ratios", `H${r}`), x.id).toBe(x.limitType);
      const t = m.value("Ratios", `J${r}`);
      expect(t === null || t === "" ? null : String(t), x.id).toBe(x.trigger);
    });
  });
});
