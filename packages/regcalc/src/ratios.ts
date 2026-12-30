// `ratios`: RATIO-M01's rule evaluation (PR-FBX-62; R1-D-346). Each ratio is the owner's numerator
// over the owner's denominator (a rule pack in the language of `expr.ts`), for the current period,
// the previous period and the same period last year; whether it applies to the company's layer and
// category; the comparison with the limit and the internal trigger (RED, AMBER, GREEN); headroom;
// trend; the Dashboard's counts; the Prompt Corrective Action position against the risk thresholds
// of the Miscellaneous Supervisory Directions, 2026, paras 16 and 17; the breach list; the Checks.
// Oracle: RATIO-M01's worked example, every formula cell.
import { z } from "zod";
import { basis, type Basis } from "./basis.js";
import { D, decIn, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";
import { evalExpr, exprNames, parseExpr, type Expr, type ExprValue } from "./expr.js";

const LIMIT_TYPES = ["Minimum", "Maximum", "Information"] as const;
export type RatioLimitType = (typeof LIMIT_TYPES)[number];
/**
 * What a ratio must be against its limit (PR-FBX-84; R1-D-415): `gt` or `gte` for a `Minimum`, `lt`
 * or `lte` for a `Maximum`, as the text says. A rule without one keeps the workbook's reading: a
 * `Minimum` is RED only below its limit (`gte`), a `Maximum` only above it (`lte`).
 */
export const RATIO_COMPARISONS = ["lt", "lte", "gt", "gte"] as const;
export type RatioComparison = (typeof RATIO_COMPARISONS)[number];

/** The workbook's reading for a limit type, or null for `Information`. */
export function defaultRatioComparison(t: RatioLimitType): RatioComparison | null {
  return t === "Minimum" ? "gte" : t === "Maximum" ? "lte" : null;
}

function comparisonFits(t: RatioLimitType, c: RatioComparison): boolean {
  return t === "Minimum"
    ? c === "gt" || c === "gte"
    : t === "Maximum" && (c === "lt" || c === "lte");
}
const decStr = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);

export const RatioPack = z
  .object({
    id: z.string().min(1).max(64),
    version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+$/),
    effectiveFrom: z.iso.date(),
    model: z.string().max(40),
    items: z
      .array(
        z
          .object({ code: z.string().regex(/^[a-z][a-z0-9_]*$/), label: z.string().max(300) })
          .strict(),
      )
      .max(500),
    rules: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Z][0-9]{2}$/),
            family: z.string().min(1).max(100),
            ratio: z.string().min(1).max(200),
            computation: z.string().max(400),
            numerator: z.string().min(1).max(2000),
            /** Null: the numerator is an amount, not a ratio. */
            denominator: z.string().min(1).max(2000).nullable(),
            limitType: z.enum(LIMIT_TYPES),
            /** What the ratio must be against its limit; absent, the limit type's default. */
            comparison: z.enum(RATIO_COMPARISONS).optional(),
            /** A figure, a formula over the profile, or none. */
            limit: z
              .union([decStr, z.object({ expr: z.string().min(1).max(2000) }).strict()])
              .nullable(),
            trigger: decStr.nullable(),
            appliesWhen: z.string().min(1).max(2000),
            reference: z.string().max(400),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
export type RatioPack = z.infer<typeof RatioPack>;

const PROFILE = new Set([
  "layer",
  "category",
  "deposits",
  "gold",
  "lcr",
  "basis",
  "crore",
  "months",
]);
interface Parsed {
  rule: RatioPack["rules"][number];
  num: Expr;
  den: Expr | null;
  limit: Expr | Dec | null;
  applies: Expr;
}
const cache = new WeakMap<object, Parsed[]>();

/** The pack, checked: every expression parsed, every item and profile name known, ids unique. */
export function ratioPack(raw: unknown): { pack: RatioPack; parsed: Parsed[] } {
  if (raw !== null && typeof raw === "object" && cache.has(raw))
    return { pack: raw as RatioPack, parsed: cache.get(raw)! };
  const r = RatioPack.safeParse(raw);
  if (!r.success) throw new RegcalcError("rule_pack_invalid", r.error.issues[0]!.message, "pack");
  const p = r.data;
  const items = new Set(p.items.map((x) => x.code));
  const ids = new Set<string>();
  const parsed = p.rules.map((rule) => {
    if (ids.has(rule.id))
      throw new RegcalcError("rule_pack_invalid", `${rule.id} repeated`, "pack");
    ids.add(rule.id);
    if (rule.comparison !== undefined && !comparisonFits(rule.limitType, rule.comparison))
      throw new RegcalcError(
        "rule_pack_invalid",
        `${rule.id}: comparison ${rule.comparison} does not fit a ${rule.limitType} limit`,
        "pack",
      );
    const num = parseExpr(rule.numerator);
    const den = rule.denominator === null ? null : parseExpr(rule.denominator);
    const limit =
      rule.limit === null
        ? null
        : typeof rule.limit === "string"
          ? new D(rule.limit)
          : parseExpr(rule.limit.expr);
    const applies = parseExpr(rule.appliesWhen);
    for (const e of [num, den, applies, limit])
      if (e && !(e instanceof D)) {
        const n = exprNames(e as Expr);
        for (const x of n.items)
          if (!items.has(x))
            throw new RegcalcError("rule_pack_invalid", `${rule.id}: unknown item ${x}`, "pack");
        for (const x of n.profile)
          if (!PROFILE.has(x))
            throw new RegcalcError("rule_pack_invalid", `${rule.id}: unknown @${x}`, "pack");
      }
    return { rule, num, den, limit, applies };
  });
  if (raw !== null && typeof raw === "object") cache.set(raw, parsed);
  return { pack: p, parsed };
}

export const RATIO_CATEGORIES = [
  "Investment and Credit Company",
  "Microfinance Institution",
  "Factor",
  "Infrastructure Finance Company",
  "Infrastructure Debt Fund",
  "Housing Finance Company",
  "Core Investment Company",
  "Mortgage Guarantee Company",
  "Other",
] as const;

/** RATIO-M01's Setup. */
export interface RatioProfile {
  company?: string;
  /** `YYYY-MM-DD`. */
  reportingOn?: string;
  units: "₹ crore" | "₹ lakh" | "₹";
  layer: "Base Layer" | "Middle Layer" | "Upper Layer";
  category: (typeof RATIO_CATEGORIES)[number];
  acceptsPublicDeposits: boolean;
  /** Primarily lends against gold jewellery (50 per cent or more of financial assets). */
  goldLender: boolean;
  lcrApplies: boolean;
  pcaApplies: boolean;
  accounting: "Ind AS" | "IGAAP";
}

export type RatioPeriod = "current" | "previous" | "lastYear";
export interface RatioInput {
  profile: RatioProfile;
  /** The months each period's profit and loss covers (default 12). */
  months?: Partial<Record<RatioPeriod, number>>;
  /** Each period's figures by item code, in the units of the profile; a blank figure is 0. */
  data: Partial<Record<RatioPeriod, Readonly<Record<string, DecimalInput | undefined>>>>;
  /**
   * The company's own settings per ratio (RATIO-M01's yellow cells H to K): limit type, limit,
   * trigger (null clears it) and an override of whether it applies.
   */
  lines?: Readonly<
    Record<
      string,
      {
        limitType?: RatioLimitType;
        /** Fits the line's limit type; absent, the pack's (when the type is the pack's) or the default. */
        comparison?: RatioComparison;
        limit?: DecimalInput | null;
        trigger?: DecimalInput | null;
        override?: boolean;
      }
    >
  >;
  /** The Prompt Corrective Action position's own inputs (PR-FBX-89 (1); R1-D-415). */
  pca?: RatioPcaInput;
}

/** The PCA indicators of MSD para 17, by key. */
export const PCA_INDICATOR_KEYS = ["CRAR", "TIER1", "ANW_RWA", "LEVERAGE", "NNPA"] as const;
export type PcaIndicatorKey = (typeof PCA_INDICATOR_KEYS)[number];

export interface RatioPcaInput {
  /**
   * A band before risk threshold 1, in basis points of the indicator (for the leverage ratio, ten
   * thousandths of a time), within which an indicator still at threshold 0 is reported as near it
   * (FinbyxCl's FBX-B09: 150). One figure for every indicator or one per key; absent, none.
   */
  proximityBps?: number | Partial<Record<PcaIndicatorKey, number>>;
  /**
   * Non-performing investments for the NNPA indicator. MSD para 17's table names the indicator
   * "NNPA Ratio (including Non-Performing Investments)" and gives no formula: `net` (net of
   * provisions) is added to the net NPAs, and `base` (default `net`) to the net advances
   * `[OWNER-DECIDED 30 Dec 2026, on research]` (owner #261 (a), 10 Dec 2026: NPIs count in the indicator; this default kept).
   * Absent, the company has none to count and the indicator is RATIO-M01's A02.
   */
  nonPerformingInvestments?: { net: DecimalInput; base?: DecimalInput };
}

export type RatioResult = "GREEN" | "AMBER" | "RED" | "Information" | "No data" | "Not applicable";
export interface RatioLine {
  id: string;
  family: string;
  ratio: string;
  current: Dec | null;
  previous: Dec | null;
  lastYear: Dec | null;
  limitType: RatioLimitType;
  /** What the ratio must be against the limit (null for `Information`). */
  comparison: RatioComparison | null;
  limit: Dec | null;
  trigger: Dec | null;
  applies: boolean;
  result: RatioResult;
  headroom: Dec | null;
  trend: "Stable" | "Higher" | "Lower" | "Improving" | "Worsening" | null;
  /** Its place in the breach list (RED and AMBER, in order), else null. */
  breachNo: number | null;
  reference: string;
  basis: Basis;
}

/** `SET` when the line has the threshold; `NOT_SET` when it is blank (owner #234 (2)). */
export type RatioThresholdStatus = "SET" | "NOT_SET";

/**
 * One entry of the Dashboard's breach list. A blank limit or trigger is `null` with status
 * `NOT_SET`, and gives no RAG band: a blank Board limit is not a limit of 0 (owner #234 (2)). The
 * workbook's `INDEX` shows 0 for it; that is a model difference, not followed here.
 */
export interface RatioBreach {
  no: number;
  /** The rule's id (`RATIO_M01.rules[].id`). */
  id: string;
  ratio: string;
  current: Dec;
  limit: Dec | null;
  trigger: Dec | null;
  limitStatus: RatioThresholdStatus;
  triggerStatus: RatioThresholdStatus;
  result: RatioResult;
  reference: string;
}

export interface RatioReport {
  croreFactor: Dec;
  heading: string;
  ratios: RatioLine[];
  families: Array<{
    family: string;
    applicable: number;
    green: number;
    amber: number;
    red: number;
    noData: number;
  }>;
  total: { applicable: number; green: number; amber: number; red: number; noData: number };
  overall: "GREEN" | "AMBER" | "RED" | null;
  pca: {
    indicators: Array<{
      key: PcaIndicatorKey;
      indicator: string;
      value: Dec | null;
      threshold: number | null | "Not applicable";
      thresholds: string;
      /** Basis points on the safe side of risk threshold 1 (negative once past it); null if unknown. */
      proximityBps: Dec | null;
      /** At threshold 0 and within the band; null when no band is set or PCA does not apply. */
      nearThreshold1: boolean | null;
    }>;
    /** True when the NNPA indicator took the non-performing investments given. */
    nnpaIncludesNpi: boolean;
    highest: number | null | "Not applicable";
    status: "GREEN" | "AMBER" | "RED" | null;
  };
  breaches: RatioBreach[];
  checks: Array<{ name: string; ok: boolean }>;
  openChecks: number;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ddMmmYyyy = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)))
    throw RegcalcError.input("profile.reportingOn", "not a date (YYYY-MM-DD)");
  return `${iso.slice(8, 10)}-${MONTH[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;
};
const yn = (b: boolean) => (b ? "Yes" : "No");

/** RATIO-M01: every ratio, its result against its limit and trigger, the Dashboard and the Checks. */
export function ratios(input: RatioInput, pack: unknown): RatioReport {
  const { parsed } = ratioPack(pack);
  const pr = input.profile;
  const crore = new D(pr.units === "₹ crore" ? 1 : pr.units === "₹ lakh" ? 100 : 10_000_000);
  const months = (k: RatioPeriod) => {
    const m = input.months?.[k] ?? 12;
    if (!Number.isInteger(m) || m < 0)
      throw RegcalcError.input(`months.${k}`, "a whole number of months");
    return m;
  };
  const profile: Record<string, ExprValue> = {
    layer: pr.layer,
    category: pr.category,
    deposits: yn(pr.acceptsPublicDeposits),
    gold: yn(pr.goldLender),
    lcr: yn(pr.lcrApplies),
    basis: pr.accounting,
    crore,
  };
  const figures = (k: RatioPeriod) => {
    const raw = input.data[k] ?? {};
    const out = new Map<string, Dec>();
    for (const [code, v] of Object.entries(raw))
      if (v !== undefined && v !== "")
        out.set(code, decIn(v, `data.${k}.${code}`, "-1e15", "1e15"));
    return out;
  };
  const F = {
    current: figures("current"),
    previous: figures("previous"),
    lastYear: figures("lastYear"),
  };
  const scope = (k: RatioPeriod) => ({
    item: (n: string) => F[k].get(n),
    profile: (n: string) => (n === "months" ? new D(months(k)) : profile[n]),
  });
  const asDec = (v: ExprValue, what: string) => {
    if (typeof v === "string" || typeof v === "boolean")
      throw new RegcalcError("rule_pack_invalid", `${what} is not a figure`, "pack");
    return v;
  };
  const value = (x: Parsed, k: RatioPeriod): Dec | null => {
    const s = scope(k);
    if (x.den === null) return asDec(evalExpr(x.num, s), x.rule.id);
    const d = asDec(evalExpr(x.den, s), x.rule.id);
    return d.isZero() ? null : asDec(evalExpr(x.num, s), x.rule.id).div(d);
  };
  const opt = (v: DecimalInput | null | undefined, f: string) =>
    v === null || v === undefined || v === "" ? null : decIn(v, f, "-1e15", "1e15");

  let breaches = 0;
  const lines = parsed.map((x): RatioLine => {
    const own = input.lines?.[x.rule.id] ?? {};
    const limitType = own.limitType ?? x.rule.limitType;
    const comparison =
      limitType === "Information"
        ? null
        : (own.comparison ??
          (limitType === x.rule.limitType ? x.rule.comparison : undefined) ??
          defaultRatioComparison(limitType));
    if (comparison !== null && !comparisonFits(limitType, comparison))
      throw new RegcalcError(
        "input_invalid",
        `comparison ${comparison} does not fit a ${limitType} limit`,
        `lines.${x.rule.id}.comparison`,
      );
    const limit =
      own.limit !== undefined
        ? opt(own.limit, `lines.${x.rule.id}.limit`)
        : x.limit === null
          ? null
          : x.limit instanceof D
            ? x.limit
            : asDec(evalExpr(x.limit, scope("current")), `${x.rule.id} limit`);
    const trigger =
      own.trigger !== undefined
        ? opt(own.trigger, `lines.${x.rule.id}.trigger`)
        : x.rule.trigger === null
          ? null
          : new D(x.rule.trigger);
    const applies = own.override ?? evalExpr(x.applies, scope("current")) === true;
    const cur = value(x, "current");
    const prev = value(x, "previous");
    const ly = value(x, "lastYear");
    const info = limitType === "Information";
    let result: RatioResult;
    if (!applies) result = "Not applicable";
    else if (cur === null || info || limit === null)
      result = !info && limit !== null && cur === null ? "No data" : "Information";
    else if (limitType === "Minimum")
      result = (comparison === "gt" ? cur.lte(limit) : cur.lt(limit))
        ? "RED"
        : trigger !== null && cur.lt(trigger)
          ? "AMBER"
          : "GREEN";
    else
      result = (comparison === "lt" ? cur.gte(limit) : cur.gt(limit))
        ? "RED"
        : trigger !== null && cur.gt(trigger)
          ? "AMBER"
          : "GREEN";
    const headroom =
      !applies || cur === null || limit === null || info
        ? null
        : limitType === "Minimum"
          ? cur.minus(limit)
          : limit.minus(cur);
    let trend: RatioLine["trend"] = null;
    if (cur !== null && prev !== null)
      trend = cur.minus(prev).abs().lte(D.max(prev.abs(), "0.0001").times("0.01"))
        ? "Stable"
        : info
          ? cur.gt(prev)
            ? "Higher"
            : "Lower"
          : cur.gt(prev) === (limitType === "Minimum")
            ? "Improving"
            : "Worsening";
    return {
      id: x.rule.id,
      family: x.rule.family,
      ratio: x.rule.ratio,
      current: cur,
      previous: prev,
      lastYear: ly,
      limitType,
      comparison,
      limit,
      trigger,
      applies,
      result,
      headroom,
      trend,
      breachNo: result === "RED" || result === "AMBER" ? ++breaches : null,
      reference: x.rule.reference,
      basis: basis(x.rule.reference, "RATIO-M01", `Ratios!${x.rule.id}`),
    };
  });

  const fams: string[] = [];
  for (const l of lines) if (!fams.includes(l.family)) fams.push(l.family);
  const count = (xs: RatioLine[], r: RatioResult) => xs.filter((l) => l.result === r).length;
  const families = fams.map((family) => {
    const xs = lines.filter((l) => l.family === family);
    return {
      family,
      applicable: xs.filter((l) => l.applies).length,
      green: count(xs, "GREEN"),
      amber: count(xs, "AMBER"),
      red: count(xs, "RED"),
      noData: count(xs, "No data"),
    };
  });
  const total = families.reduce(
    (a, f) => ({
      applicable: a.applicable + f.applicable,
      green: a.green + f.green,
      amber: a.amber + f.amber,
      red: a.red + f.red,
      noData: a.noData + f.noData,
    }),
    { applicable: 0, green: 0, amber: 0, red: 0, noData: 0 },
  );
  const overall =
    total.applicable === 0 ? null : total.red > 0 ? "RED" : total.amber > 0 ? "AMBER" : "GREEN";

  // Prompt Corrective Action (Miscellaneous Supervisory Directions, 2026, paras 16 and 17).
  const L = (id: string) => {
    const l = lines.find((x) => x.id === id);
    if (!l) throw new RegcalcError("rule_pack_invalid", `the pack has no ${id}`, "pack");
    return l;
  };
  const cic = pr.category === "Core Investment Company";
  const below = (v: Dec, min: Dec | null, steps: [string, string]) =>
    min === null
      ? null
      : v.lt(min.minus(steps[1]))
        ? 3
        : v.lt(min.minus(steps[0]))
          ? 2
          : v.lt(min)
            ? 1
            : 0;
  const pcaOn = pr.pcaApplies;
  const pcaIn = input.pca ?? {};
  const band = (k: PcaIndicatorKey): number | null => {
    const b = pcaIn.proximityBps;
    const v = b === undefined ? undefined : typeof b === "number" ? b : b[k];
    if (v === undefined) return null;
    if (!Number.isInteger(v) || v < 0 || v > 10_000)
      throw RegcalcError.input(
        typeof b === "number" ? "pca.proximityBps" : `pca.proximityBps.${k}`,
        "a whole number of basis points from 0 to 10000",
      );
    return v;
  };
  const npi = pcaIn.nonPerformingInvestments;
  let nnpa = L("A02").current;
  if (npi !== undefined) {
    const net = decIn(npi.net, "pca.nonPerformingInvestments.net", "0", "1e15");
    const base =
      npi.base === undefined
        ? net
        : decIn(npi.base, "pca.nonPerformingInvestments.base", "0", "1e15");
    const f = (k: string) => F.current.get(k) ?? new D(0);
    const den = f("loans").minus(f("npaprov")).plus(base);
    nnpa = den.isZero() ? null : f("gnpa").minus(f("npaprov")).plus(net).div(den);
  }
  const BP = new D(10_000);
  const ind = (
    key: PcaIndicatorKey,
    indicator: string,
    v: Dec | null,
    t: (v: Dec) => number | null,
    thresholds: string,
    /** The safe side of threshold 1 in basis points, from the value. */
    toThreshold1: (v: Dec) => Dec | null,
  ) => {
    const threshold = !pcaOn ? ("Not applicable" as const) : v === null ? null : t(v);
    const proximityBps = !pcaOn || v === null ? null : toThreshold1(v);
    const b = band(key);
    return {
      key,
      indicator,
      value: v,
      threshold,
      thresholds,
      proximityBps,
      nearThreshold1:
        b === null || typeof threshold !== "number" || proximityBps === null
          ? null
          : threshold === 0 && proximityBps.lte(b),
    };
  };
  const above = (min: Dec | null) => (v: Dec) => (min === null ? null : v.minus(min).times(BP));
  const under = (max: string) => (v: Dec) => new D(max).minus(v).times(BP);
  const indicators = [
    ind(
      cic ? "ANW_RWA" : "CRAR",
      cic ? "Adjusted net worth to risk-weighted assets" : "Capital to risk-weighted assets ratio",
      cic ? L("C08").current : L("C01").current,
      (v) =>
        cic
          ? below(v, L("C08").limit, ["0.06", "0.12"])
          : below(v, L("C01").limit, ["0.03", "0.06"]),
      cic
        ? "Threshold 1: up to 6 points below the minimum ANW / RWA; 2: up to 12 points below; 3: more than 12 points below"
        : "Threshold 1: up to 3 points below the minimum CRAR; 2: up to 6 points below; 3: more than 6 points below",
      above(cic ? L("C08").limit : L("C01").limit),
    ),
    ind(
      cic ? "LEVERAGE" : "TIER1",
      cic ? "Leverage ratio (outside liabilities / adjusted net worth)" : "Tier 1 capital ratio",
      cic ? L("C07").current : L("C02").current,
      (v) =>
        cic
          ? v.gte("3.5")
            ? 3
            : v.gte(3)
              ? 2
              : v.gte("2.5")
                ? 1
                : 0
          : below(v, L("C02").limit, ["0.02", "0.04"]),
      cic
        ? "Threshold 1: 2.5 times or more but below 3; 2: 3 times or more but below 3.5; 3: 3.5 times or more"
        : "Threshold 1: up to 2 points below the minimum Tier 1 ratio; 2: up to 4 points below; 3: more than 4 points below",
      cic ? under("2.5") : above(L("C02").limit),
    ),
    ind(
      "NNPA",
      "Net NPA ratio (including non-performing investments)",
      nnpa,
      (v) => (v.gt("0.12") ? 3 : v.gt("0.09") ? 2 : v.gt("0.06") ? 1 : 0),
      "Threshold 1: above 6 up to 9 per cent; 2: above 9 up to 12 per cent; 3: above 12 per cent",
      under("0.06"),
    ),
  ];
  const nums = indicators.flatMap((x) => (typeof x.threshold === "number" ? [x.threshold] : []));
  const highest = !pcaOn ? "Not applicable" : nums.length === 0 ? null : Math.max(...nums);
  const pcaStatus =
    typeof highest !== "number" ? null : highest >= 2 ? "RED" : highest === 1 ? "AMBER" : "GREEN";

  const zero = new D(0);
  const breachList = lines
    .filter((l) => l.breachNo !== null && l.breachNo <= 20)
    .map((l): RatioBreach => ({
      no: l.breachNo!,
      id: l.id,
      ratio: l.ratio,
      // On the list only when RED or AMBER, which needs a current value.
      current: l.current ?? zero,
      limit: l.limit,
      trigger: l.trigger,
      limitStatus: l.limit === null ? "NOT_SET" : "SET",
      triggerStatus: l.trigger === null ? "NOT_SET" : "SET",
      result: l.result,
      reference: l.reference,
    }));

  const g = (k: string) => F.current.get(k) ?? zero;
  const within1pc = (a: Dec, b: Dec) => a.minus(b).abs().lte(D.max(1, b).times("0.01"));
  const checks = [
    { name: "Company name and reporting date are entered", ok: !!pr.company && !!pr.reportingOn },
    { name: "Total assets are entered", ok: g("ta").gt(0) },
    {
      name: "Gross loans do not exceed total assets plus provisions",
      ok: g("loans").lte(g("ta").plus(g("npaprov")).plus(g("stdprov")).plus("0.5")),
    },
    {
      name: "Secured plus unsecured loans equal gross loans (within 1 per cent)",
      ok: g("sec").plus(g("unsec")).isZero() || within1pc(g("sec").plus(g("unsec")), g("loans")),
    },
    {
      name: "Standard assets plus gross NPA equal gross loans (within 1 per cent)",
      ok: g("std").isZero() || within1pc(g("std").plus(g("gnpa")), g("loans")),
    },
    { name: "Financial assets do not exceed total assets", ok: g("fa").lte(g("ta").plus("0.5")) },
    {
      name: "Income from financial assets does not exceed total income",
      ok: g("finc").lte(g("inc").plus("0.005")),
    },
    { name: "Net owned fund does not exceed owned fund", ok: g("nof").lte(g("of").plus("0.005")) },
    {
      name: "Capital figures are entered where capital ratios apply",
      ok: !L("C01").applies || (g("t1").gt(0) && g("rwa").gt(0)),
    },
    {
      name: "Months covered by the profit and loss figures are between 1 and 12",
      ok: months("current") >= 1 && months("current") <= 12,
    },
    {
      name: 'No applicable ratio shows "No data"',
      ok: total.noData === 0 && count(lines, "No data") === 0,
    },
  ];

  return {
    croreFactor: crore,
    heading: `Company: ${pr.company ?? ""}   |   As at: ${pr.reportingOn ? ddMmmYyyy(pr.reportingOn) : ""}   |   ${pr.layer}   |   ${pr.category}`,
    ratios: lines,
    families,
    total,
    overall,
    pca: { indicators, nnpaIncludesNpi: npi !== undefined, highest, status: pcaStatus },
    breaches: breachList,
    checks,
    openChecks: checks.filter((c) => !c.ok).length,
  };
}
