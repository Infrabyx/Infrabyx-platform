// Measures, scales and figures for the charts (R4, R1-D-494; the data-visualisation sheet's rules).
// Amounts are integer paise, as everywhere in `ui`; axes show ₹ lakh or ₹ crore with the unit stated
// and never million or billion; tooltips and tables show the exact rupees and paise. Pure functions.
import { formatAmountInr } from "../i18n/format.js";
import type { Messages } from "../i18n/messages.js";

/**
 * What the values are. `inr`: integer paise, drawn in ₹ lakh or ₹ crore. `percent`: per cent.
 * `count`: plain numbers, with an optional unit for the axis caption.
 */
export type Measure =
  { kind: "inr"; unit: "lakh" | "crore" } | { kind: "percent" } | { kind: "count"; unit?: string };

const PAISE = { lakh: 10_000_000, crore: 1_000_000_000 } as const;

/** A value in the axis unit (₹ crore for `{ kind: "inr", unit: "crore" }`). */
export function scaled(m: Measure, v: number): number {
  return m.kind === "inr" ? v / PAISE[m.unit] : v;
}

/** The axis caption: "₹ crore", "₹ lakh", "%" or the count's unit. */
export function unitCaption(m: Measure, t: Messages): string {
  if (m.kind === "inr") return t.t(`ui.chart.unit_${m.unit}`);
  if (m.kind === "percent") return "%";
  return m.unit ?? "";
}

/** A count: a whole number without decimals ("3", not "3.00"); a fraction with two places. */
export function countFigure(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/**
 * A short figure for direct labels: an amount with two places in the axis unit; per cent with one
 * place; a count as `countFigure`.
 */
export function shortFigure(m: Measure, v: number): string {
  const s = scaled(m, v);
  if (m.kind === "percent") return `${s.toFixed(1)}%`;
  return m.kind === "count" ? countFigure(s) : s.toFixed(2);
}

/** A table-view cell: an amount or per cent with two places in the column's unit; a count as `countFigure`. */
export function tableFigure(m: Measure, v: number): string {
  return m.kind === "count" ? countFigure(v) : scaled(m, v).toFixed(2);
}

/** The exact figure for tooltips and tables: rupees and paise, per cent with two places, or a count. */
export function exactFigure(m: Measure, v: number): string {
  if (m.kind === "inr") return formatAmountInr(v);
  if (m.kind === "percent") return `${v.toFixed(2)}%`;
  return countFigure(v);
}

/** A tick label: no trailing zeros; per cent with its sign. */
export function tickFigure(m: Measure, v: number): string {
  const s = String(Number(v.toFixed(2)));
  return m.kind === "percent" ? `${s}%` : s;
}

/**
 * Round ticks from `lo` to at least `hi` in the axis unit: four to six of 1, 2, 2.5 or 5 times a
 * power of ten. `lo` is 0 unless the chart says otherwise (a line chart may start above it).
 */
export function niceTicks(lo: number, hi: number): number[] {
  const span = Math.max(hi - lo, 1e-9);
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => span / s <= 5) ?? 10 * mag;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = start; v < hi + step - 1e-9; v += step) ticks.push(Number(v.toFixed(10)));
  if (ticks.length < 2) ticks.push(start + step);
  return ticks;
}

/** The sheet's rules a chart checks before it draws (R1-D-494). */
export const CHART_LIMITS = {
  /** "Never more than four series. A fifth becomes Other, or the chart becomes small multiples." */
  series: 4,
  /** "Donut: four categories at most." */
  donut: 4,
  /** The sequential ramp has five steps. */
  buckets: 5,
} as const;

export function assertAtMost(what: string, n: number, max: number): void {
  if (n > max)
    throw new RangeError(
      `${what}: ${n} given, at most ${max} (R1-D-494): fold the rest into "Other" or use small multiples`,
    );
}

/** Between two labels' baselines: the 12 px text and a little air. */
const LABEL_GAP = 14;
/** The highest baseline at which a label is whole inside the drawing. */
const LABEL_TOP = 12;

/**
 * Baselines for labels that would touch: each stays where it is unless the one below needs the room,
 * then it moves up; what no longer fits at the top moves the others down (PR-FBX-109). In the order
 * given; two labels at the same place keep the first one on top.
 */
export function spacedLabels(at: readonly number[]): number[] {
  const order = at.map((_, i) => i).sort((a, b) => at[a]! - at[b]! || a - b);
  const out = [...at];
  for (let k = order.length - 2; k >= 0; k--)
    out[order[k]!] = Math.min(out[order[k]!]!, out[order[k + 1]!]! - LABEL_GAP);
  order.forEach((i, k) => {
    out[i] = Math.max(out[i]!, k ? out[order[k - 1]!]! + LABEL_GAP : LABEL_TOP);
  });
  return out;
}
