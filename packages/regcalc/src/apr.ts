// `apr`: the all-inclusive Annual Percentage Rate (RBI/DOR/2025-26/362, NBFC Responsible Business
// Conduct Directions, para 29(3); R1-regcalc plan §2; owner answer 2, R1-D-301). The rate that
// equates the net amount the borrower receives (the loan less every one-time charge recovered at or
// before disbursement) with what the borrower pays (instalments and every charge, by when it falls
// due). Two methods, each named on the result:
//   - `equal_periods` (the KFS figure, as the Annex illustration): the periodic IRR × periods a
//     year; the illustration's 17.07 per cent is this method;
//   - `actual_dates`: a day-count IRR (Act/365, annual compounding, as XIRR), for information; on
//     the illustration it gives about 18.75 per cent (the model's Method Notes);
//   - `nominal_on_dates` (PR-FBX-60, R1-D-340): the Annex illustration's annualisation on each
//     period's actual share of a year by the product's day count: the annual rate i solving
//     net = Σ amount_k ÷ Π_{j≤k} (1 + i × f_j). With every period a twelfth it is `equal_periods`;
//     with no charge it is the contract rate, whatever the periods' lengths.
// The solver is bisection on a bracketed root with a bounded number of steps: it never loops, and
// it refuses `no_solution` rather than return NaN. PR-UDF-091 (R1-D-341) made it fast without
// changing a digit: the bisection's midpoints and decisions are the same; only the sign of f at a
// midpoint is read from the root, located once at 80 digits, wherever the midpoint is further from
// it than f's 40-digit rounding error can reach (see `locate`). Nearer, f is evaluated as before.
import { basis, type Basis } from "./basis.js";
import type { Decimal } from "decimal.js";
import { D, count, decIn, sum, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";

const CITATION = "RBI/DOR/2025-26/362 para 29(3)(i)";
const STEPS = 400;
const EPS = new D("1e-36");
const ZERO_TOLERANCE = new D("1e-30");

/** A borrower outflow in period `period` (1 = the first instalment period). */
export interface PeriodFlow {
  period: number;
  amount: DecimalInput;
}

/** A borrower outflow on a date (`YYYY-MM-DD`). */
export interface DatedFlow {
  on: string;
  amount: DecimalInput;
}

/** A flow model for `locate`: f and f' at a rate, at any precision. */
interface Model {
  /** The number of flows (bounds the 40-digit rounding error of f). */
  n: number;
  /**
   * The largest exponent applied to a rounded base: in f at 40 digits (the period, or the years,
   * on 1 + r) and in `at` at 80 digits (the period on v, or the days on w). A base's rounding is
   * multiplied by its exponent, so it enters the error bound.
   */
  reach40: number;
  reach80: number;
  /** Σ amounts + net (the error's scale). */
  scale: Dec;
  /**
   * f and f' at `r` in the Decimal class `C`. Every amount is non-negative, so f decreases and |f'|
   * decreases as r grows: on any bracket the smallest slope is at its top.
   */
  at<C extends typeof Decimal>(
    C: C,
    r: InstanceType<C>,
  ): { f: InstanceType<C>; df: InstanceType<C> };
}

/** For locating the root only (never a figure): 20 digits to seed, 80 digits to refine. */
const SEED = D.clone({ precision: 20 });
const HP = D.clone({ precision: 80 });
/** How close the located root is known to be (checked by f's sign either side). */
const ROOT_HALF_WIDTH = new HP("1e-50");
/** Below this distance above the root, the slope bound is taken at root + 2W instead of the top. */
const WINDOW = new HP("1e-12");

/**
 * The bracketed Newton's method (bisection where a step leaves the bracket), in class `C`, from
 * `x`, until a step is under `tol`. Returns null if it does not settle within `steps`.
 */
function newton<C extends typeof Decimal>(
  m: Model,
  C: C,
  lo: InstanceType<C>,
  hi: InstanceType<C>,
  x: InstanceType<C>,
  tol: InstanceType<C>,
  steps: number,
): InstanceType<C> | null {
  let a = lo;
  let b = hi;
  for (let i = 0; i < steps; i++) {
    const { f, df } = m.at(C, x);
    if (!f.isFinite() || !df.isFinite()) return null;
    if (f.isZero()) return x;
    if (f.gt(0)) a = x;
    else b = x;
    let next = df.isZero() ? a.plus(b).div(2) : x.minus(f.div(df));
    if (!next.gt(a) || !next.lt(b)) next = a.plus(b).div(2);
    const step = next.minus(x).abs();
    x = next as InstanceType<C>;
    if (step.lt(tol)) return x;
  }
  return null;
}

/**
 * Where the root of f lies, to decide the bisection's signs without evaluating f (PR-UDF-091).
 * f at 40 digits (`exact`) differs from the true f by at most δ = 4 (4n + 2K + 16) 10⁻³⁹ × scale:
 * each of the n terms is a power or product and a division correctly rounded at 40 digits (at
 * most about 4n ulps of a term for the running product of `nominal_on_dates`), the base 1 + r is
 * rounded once and its error multiplied by the exponent (at most K, `reach40`), and each of the
 * n + 1 additions rounds once; the factor 4 is a margin. Between a midpoint m and the root r*, both in
 * the bracket, |f(m)| ≥ |m − r*| × the smallest |f'| there, which is at the bracket's top. So
 * where |m − r̂| exceeds δ ÷ that slope + |r̂ − r*|, the sign of `exact(m)` is the sign of r* − m.
 * Returns null where the root cannot be located and checked; the bisection then evaluates f.
 */
function locate(m: Model, lo: Dec, hi: Dec) {
  const seed = newton(
    m,
    SEED,
    new SEED(lo),
    new SEED(hi),
    new SEED(lo).plus(hi).div(2),
    new SEED("1e-15"),
    200,
  );
  if (!seed) return null;
  const hLo = new HP(lo);
  const hHi = new HP(hi);
  const root = newton(m, HP, hLo, hHi, new HP(seed), new HP("1e-60"), 12);
  if (!root) return null;
  const below = root.minus(ROOT_HALF_WIDTH);
  const above = root.plus(ROOT_HALF_WIDTH);
  if (!below.gt(hLo) || !above.lt(hHi)) return null;
  // The true root is between `below` and `above` when f changes sign between them at 80 digits by
  // more than f's 80-digit rounding error (δ at 80 digits, the same bound 10⁴⁰ times smaller).
  const delta80 = new HP(4 * (4 * m.n + 2 * m.reach80 + 16)).times("1e-79").times(m.scale);
  if (!m.at(HP, below).f.gt(delta80) || !m.at(HP, above).f.lt(delta80.neg())) return null;
  const delta = new HP(4 * (4 * m.n + 2 * m.reach40 + 16)).times("1e-39").times(m.scale);
  const topSlope = m.at(HP, hHi).df.abs();
  const nearSlope = m.at(HP, root.plus(WINDOW.times(2))).df.abs();
  if (!topSlope.gt(0) || !nearSlope.gt(0)) return null;
  const far = delta.div(topSlope).plus(ROOT_HALF_WIDTH);
  const near = delta.div(nearSlope).plus(ROOT_HALF_WIDTH);
  const nearTop = root.plus(WINDOW);
  /** Whether f(mid) > 0, or null where only f itself can tell. */
  return (mid: Dec, top: Dec): boolean | null => {
    const d = new HP(mid).minus(root);
    const margin = new HP(top).lte(nearTop) ? near : far;
    if (d.abs().lte(margin)) return null;
    return d.isNegative();
  };
}

/** Bisection for the root of a strictly decreasing `f` on (lo, hi]; bounded steps. */
function solve(f: (r: Dec) => Dec, lo: Dec, hi: Dec, model?: Model): Dec {
  let a = lo;
  let b = hi;
  // Widen the upper bound until it brackets the root (a rate above 1e6 per period is refused).
  for (let i = 0; f(b).gt(0); i++) {
    if (i > 60) throw new RegcalcError("no_solution", "no rate repays the net amount");
    b = b.times(2);
  }
  // Flows that repay the net amount exactly (a zero-rate loan without charges) solve at zero; the
  // tolerance absorbs the last digit of a division such as 20000 ÷ 24 × 24.
  const atZero = f(a);
  if (atZero.abs().lte(ZERO_TOLERANCE)) return a;
  if (atZero.lt(0))
    throw new RegcalcError("no_solution", "the flows repay less than the net amount");
  const known = model ? locate(model, a, b) : null;
  for (let i = 0; i < STEPS && b.minus(a).gt(EPS); i++) {
    const m = a.plus(b).div(2);
    if (known?.(m, b) ?? f(m).gt(0)) a = m;
    else b = m;
  }
  return a.plus(b).div(2);
}

const checkedNet = (net: DecimalInput): Dec => decIn(net, "netAmount", "0.01");

function checkedFlows<T extends { amount: DecimalInput }>(flows: readonly T[]): Dec[] {
  if (!flows.length) throw new RegcalcError("no_solution", "no borrower outflows", "flows");
  const out = flows.map((f, i) => decIn(f.amount, `flows[${i}].amount`, "0"));
  if (out.every((a) => a.isZero()))
    throw new RegcalcError("no_solution", "every outflow is zero", "flows");
  return out;
}

/**
 * The periodic rate `r` solving `net = Σ amount_k / (1 + r)^period_k` (Excel's `RATE` for equal
 * flows; any period flows otherwise, e.g. a charge after the last instalment). Zero when the flows
 * just repay the net amount.
 */
export function periodicIrr(netAmount: DecimalInput, flows: readonly PeriodFlow[]): Dec {
  const net = checkedNet(netAmount);
  const amounts = checkedFlows(flows);
  const periods = flows.map((f, i) => count(f.period, `flows[${i}].period`, 100_000));
  const f = (r: Dec) =>
    amounts.reduce((acc, a, i) => acc.plus(a.div(r.plus(1).pow(periods[i]!))), new D(0)).minus(net);
  // The flows by period, so each discount factor is the previous one times a short power.
  const order = periods.map((_, i) => i).sort((x, y) => periods[x]! - periods[y]!);
  const kMax = periods[order[order.length - 1]!]!;
  const model: Model = {
    n: amounts.length,
    reach40: kMax,
    reach80: kMax,
    scale: sum(amounts).plus(net),
    at(C, r) {
      // f = Σ a v^k − net; f' = −Σ k a v^(k+1); v = 1 / (1 + r).
      const v = new C(1).div(r.plus(1));
      let vk = new C(1);
      let k = 0;
      let fv = new C(0).minus(net);
      let df = new C(0);
      for (const i of order) {
        const step = periods[i]! - k;
        if (step > 0) vk = vk.times(step === 1 ? v : v.pow(step));
        k = periods[i]!;
        const t = vk.times(amounts[i]!);
        fv = fv.plus(t);
        df = df.minus(t.times(k));
      }
      return { f: fv as never, df: df.times(v) as never };
    },
  };
  return solve(f, new D(0), new D("0.01"), model);
}

export interface AprResult {
  method: "equal_periods" | "actual_dates" | "nominal_on_dates";
  /** The APR as a fraction (`0.1707…`), unrounded. */
  apr: Dec;
  /** The APR in per cent to two decimals, half-up (the KFS figure, owner answer 2): `"17.07"`. */
  aprPercent: string;
  /** Equal periods only: the periodic rate and the periods a year it is multiplied by. */
  periodicRate?: Dec;
  periodsPerYear?: number;
  basis: Basis;
}

/** The APR in per cent to two decimals, half-up. */
export const aprPercent = (apr: Dec): string => apr.times(100).toFixed(2, D.ROUND_HALF_UP);

/** The APR by equal periods: the periodic IRR × periods a year (the KFS figure). */
export function aprEqualPeriods(
  netAmount: DecimalInput,
  flows: readonly PeriodFlow[],
  periodsPerYear: number,
): AprResult {
  const ppy = count(periodsPerYear, "periodsPerYear", 366);
  const periodicRate = periodicIrr(netAmount, flows);
  const apr = periodicRate.times(ppy);
  return {
    method: "equal_periods",
    apr,
    aprPercent: aprPercent(apr),
    periodicRate,
    periodsPerYear: ppy,
    basis: basis(CITATION, "KFS-M01", "APR!B13"),
  };
}

const dayNumber = (iso: string, field: string): number => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  if (!Number.isFinite(t)) throw RegcalcError.input(field, "not a date (YYYY-MM-DD)");
  return t / 86_400_000;
};

/**
 * The APR by actual dates: the annual rate `R` solving `net = Σ amount / (1 + R)^(days / 365)`,
 * days counted from disbursement (Act/365, as XIRR). For information beside the KFS figure.
 */
export function aprActualDates(
  netAmount: DecimalInput,
  disbursedOn: string,
  flows: readonly DatedFlow[],
): AprResult {
  const net = checkedNet(netAmount);
  const amounts = checkedFlows(flows);
  const start = dayNumber(disbursedOn, "disbursedOn");
  const years = flows.map((f, i) => {
    const d = dayNumber(f.on, `flows[${i}].on`) - start;
    if (d <= 0) throw RegcalcError.range(`flows[${i}].on`, "must fall after disbursement");
    return new D(d).div(365);
  });
  const f = (r: Dec) =>
    amounts.reduce((acc, a, i) => acc.plus(a.div(r.plus(1).pow(years[i]!))), new D(0)).minus(net);
  // By day, so each factor is the previous one times an integer power of w = (1 + r)^(-1/365).
  const days = flows.map((f) => dayNumber(f.on, "on") - start);
  const order = days.map((_, i) => i).sort((x, y) => days[x]! - days[y]!);
  const dMax = days[order[order.length - 1]!]!;
  const model: Model = {
    n: amounts.length,
    // f rounds each year count (d ÷ 365 at 40 digits) where `at` uses d / 365 exactly: a change of
    // at most 5 10⁻⁴⁰ × ln(1 + r) per rupee, ln(1 + r) under 42 on any bracket the solve reaches.
    reach40: Math.ceil(dMax / 365) + 21,
    reach80: dMax,
    scale: sum(amounts).plus(net),
    at(C, r) {
      // f = Σ a w^d − net; f' = −Σ (d / 365) a w^d / (1 + r).
      const one = r.plus(1);
      const w = one.pow(new C(-1).div(365));
      let wd = new C(1);
      let d = 0;
      let fv = new C(0).minus(net);
      let df = new C(0);
      for (const i of order) {
        const step = days[i]! - d;
        if (step > 0) wd = wd.times(step === 1 ? w : w.pow(step));
        d = days[i]!;
        const t = wd.times(amounts[i]!);
        fv = fv.plus(t);
        df = df.minus(t.times(d));
      }
      return { f: fv as never, df: df.div(one.times(365)) as never };
    },
  };
  const apr = solve(f, new D(0), new D("0.5"), model);
  return {
    method: "actual_dates",
    apr,
    aprPercent: aprPercent(apr),
    basis: basis("RBI/DOR/2025-26/362 para 29(3); day-count IRR for information", "KFS-M01"),
  };
}

/** A borrower outflow with the share of a year its period runs (`fraction`, by the product's day count). */
export interface FractionFlow {
  amount: DecimalInput;
  /** The period ending on this flow, as a share of a year (1/12 for a month at 30/360); positive. */
  fraction: DecimalInput;
}

/**
 * The APR on actual dates annualised as the Annex illustration annualises (PR-FBX-60, owner
 * answer #192 (d) of Finbyx; R1-D-340): the annual rate i solving
 * `net = Σ amount_k ÷ Π_{j≤k} (1 + i × fraction_j)`, the flows in order, the first period from
 * disbursement. Each period counts as the share of a year it runs by the product's own day count,
 * so a 15-day or a 45-day first period counts as what it is. With every fraction a twelfth it is
 * `aprEqualPeriods` at 12 a year; with no charge it is the contract rate (the loan charges i on
 * each period's fraction). Not `aprActualDates`, which compounds yearly on Act/365.
 */
export function aprNominalOnDates(
  netAmount: DecimalInput,
  flows: readonly FractionFlow[],
): AprResult {
  const net = checkedNet(netAmount);
  const amounts = checkedFlows(flows);
  const fractions = flows.map((f, i) => {
    const x = decIn(f.fraction, `flows[${i}].fraction`, "0", "100");
    if (x.isZero()) throw RegcalcError.range(`flows[${i}].fraction`, "must be positive");
    return x;
  });
  const f = (r: Dec) => {
    let p = new D(1);
    let pv = new D(0);
    amounts.forEach((a, i) => {
      p = p.times(r.times(fractions[i]!).plus(1));
      pv = pv.plus(a.div(p));
    });
    return pv.minus(net);
  };
  const model: Model = {
    n: amounts.length,
    reach40: amounts.length,
    reach80: amounts.length,
    scale: sum(amounts).plus(net),
    at(C, r) {
      // f = Σ a_k / P_k − net, P_k = Π_{j≤k} (1 + r f_j); f' = −Σ (a_k / P_k) Σ_{j≤k} f_j / (1 + r f_j).
      let p = new C(1);
      let share = new C(0);
      let fv = new C(0).minus(net);
      let df = new C(0);
      amounts.forEach((a, i) => {
        const q = r.times(fractions[i]!).plus(1);
        p = p.times(q);
        share = share.plus(new C(fractions[i]!).div(q));
        const t = new C(a).div(p);
        fv = fv.plus(t);
        df = df.minus(t.times(share));
      });
      return { f: fv as never, df: df as never };
    },
  };
  const apr = solve(f, new D(0), new D("0.5"), model);
  return {
    method: "nominal_on_dates",
    apr,
    aprPercent: aprPercent(apr),
    basis: basis(
      `${CITATION}; Annex illustration annualisation on each period's share of a year`,
      "KFS-M01",
      "APR!B13",
    ),
  };
}

/** The effective annual rate of a periodic rate (the model's APR!B14; not the APR disclosed). */
export const effectiveAnnualRate = (periodicRate: Dec, periodsPerYear: number): Dec =>
  periodicRate.plus(1).pow(periodsPerYear).minus(1);
