// The charts of the data-visualisation sheet (R4, R1-D-494; FinbyxCl PR-FBX-988 R4): column, bar,
// line, area, stacked column (ageing buckets), donut, gauge and sparkline. Server components that
// draw SVG from the tokens: no chart library, no script, nothing in the client bundle, and the same
// markup in a PDF. Every chart has a table view and "Source" and "As of" lines; a segment with an
// `href` is a link to the records behind it. Numbers never animate. The sheet's limits are checked
// before drawing: at most four series (a fifth becomes "Other"), four donut categories, one y-axis.
import type { ReactNode } from "react";
import type { Column } from "../components/data.js";
import { messages, type Messages } from "../i18n/messages.js";
import {
  ChartFrame,
  Hatch,
  Mark,
  Tip,
  VIEW,
  fillClass,
  type Fill,
  type FrameProps,
  type LegendEntry,
} from "./frame.js";
import {
  CHART_LIMITS,
  assertAtMost,
  countFigure,
  exactFigure,
  niceTicks,
  scaled,
  shortFigure,
  spacedLabels,
  tableFigure,
  tickFigure,
  unitCaption,
  type Measure,
} from "./scale.js";

const en = messages("en-IN");

type Common = Omit<FrameProps, "t"> & { measure: Measure; t?: Messages };

/** One category's value, and where its segment leads. */
export interface Datum {
  label: string;
  value: number;
  href?: string;
}

/** A series over the chart's categories: one value (and optional link) per category. */
export interface Series {
  name: string;
  values: readonly number[];
  hrefs?: readonly (string | undefined)[];
}

const SERIES_FILLS: readonly Fill[] = [1, 2, 3, 4];
const seriesFill = (s: { other?: boolean }, i: number): Fill =>
  s.other ? "other" : SERIES_FILLS[i]!;

/** y for a value on a vertical axis from `lo` to `hi`. */
const yScale = (lo: number, hi: number, height: number) => (v: number) =>
  VIEW.top + (height - VIEW.top - VIEW.bottom) * (1 - (v - lo) / (hi - lo || 1));
/** x for the middle of category `i` of `n`. */
const xBand = (n: number) => (i: number) =>
  VIEW.left + ((VIEW.w - VIEW.left - VIEW.right) * (i + 0.5)) / n;

function grid(ticks: readonly number[], y: (v: number) => number, m: Measure): ReactNode {
  return ticks.map((tk) => (
    <g key={tk}>
      <line
        x1={VIEW.left}
        x2={VIEW.w - VIEW.right}
        y1={y(tk)}
        y2={y(tk)}
        className="ibx-viz__grid"
      />
      <text x={VIEW.left - 6} y={y(tk) + 4} textAnchor="end" className="ibx-viz__tick">
        {tickFigure(m, tk)}
      </text>
    </g>
  ));
}

function categoryAxis(labels: readonly string[], height: number): ReactNode {
  const x = xBand(labels.length);
  return labels.map((l, i) => (
    <text key={l} x={x(i)} y={height - 8} textAnchor="middle" className="ibx-viz__tick">
      {l}
    </text>
  ));
}

/** A column with 2 px rounded top corners, from `y0` (the baseline) up to `y1`. */
const columnPath = (cx: number, half: number, y0: number, y1: number) =>
  y0 - y1 < 3
    ? `M${cx - half} ${y0}V${y1}H${cx + half}V${y0}Z`
    : `M${cx - half} ${y0}V${y1 + 2}a2 2 0 0 1 2-2H${cx + half - 2}a2 2 0 0 1 2 2V${y0}Z`;

const valueColumns = (m: Measure, header: string, t: Messages, names: readonly string[]) => {
  const unit = unitCaption(m, t);
  const cols: Column[] = [{ key: "c", header, rowHeader: true }];
  names.forEach((n, i) =>
    cols.push({
      key: `v${i}`,
      header: n ? (unit ? `${n} (${unit})` : n) : unit || t.t("ui.chart.value"),
      numeric: true,
    }),
  );
  return cols;
};

function seriesTable(
  m: Measure,
  header: string,
  categories: readonly string[],
  series: readonly { name: string; values: readonly number[] }[],
  t: Messages,
) {
  const columns = valueColumns(
    m,
    header,
    t,
    series.map((s) => s.name),
  );
  const exact = m.kind === "inr" && series.length === 1;
  if (exact) columns.push({ key: "x", header: t.t("ui.chart.exact"), numeric: true });
  const rows = categories.map((c, i) => {
    const r: Record<string, string> = { c };
    series.forEach((s, k) => {
      r[`v${k}`] = tableFigure(m, s.values[i]!);
    });
    if (exact) r["x"] = exactFigure(m, series[0]!.values[i]!);
    return r;
  });
  return { columns, rows };
}

/** Column chart: one series over categories (months, branches). */
export function ColumnChart({
  data,
  measure,
  categoryHeader,
  fill = 1,
  t = en,
  ...frame
}: Common & { data: readonly Datum[]; categoryHeader: string; fill?: 1 | 2 | 3 | 4 }) {
  const top = Math.max(0, ...data.map((d) => scaled(measure, d.value)));
  const ticks = niceTicks(0, top);
  const y = yScale(0, ticks.at(-1)!, VIEW.h);
  const x = xBand(data.length);
  const half = Math.min(11, (VIEW.w - VIEW.left - VIEW.right) / data.length / 3);
  const last = data.at(-1);
  return (
    <ChartFrame
      {...frame}
      t={t}
      plot={{
        linked: data.some((d) => d.href),
        decor: (
          <>
            {grid(ticks, y, measure)}
            {categoryAxis(
              data.map((d) => d.label),
              VIEW.h,
            )}
          </>
        ),
        marks: data.map((d, i) => (
          <Mark key={d.label} href={d.href} label={`${d.label}: ${exactFigure(measure, d.value)}`}>
            <path
              d={columnPath(x(i), half, y(0), y(scaled(measure, d.value)))}
              className={`ibx-viz__shape ${fillClass(fill)}`}
            />
          </Mark>
        )),
        tips: data.map((d, i) => (
          <Tip
            key={d.label}
            x={x(i)}
            y={y(scaled(measure, d.value))}
            head={d.label}
            body={exactFigure(measure, d.value)}
          />
        )),
        labels: last ? (
          <text
            x={x(data.length - 1)}
            y={y(scaled(measure, last.value)) - 6}
            textAnchor="middle"
            className="ibx-viz__value"
          >
            {shortFigure(measure, last.value)}
          </text>
        ) : null,
      }}
      table={seriesTable(
        measure,
        categoryHeader,
        data.map((d) => d.label),
        [{ name: "", values: data.map((d) => d.value) }],
        t,
      )}
    />
  );
}

// The bar chart's label column. Widths are estimated in view-box units at the charts' 12px text, generously, so a
// label measured in the browser is never wider than its estimate (a few per cent over; tested at 1440 and 390 px): the column sizes to
// its widest label up to 45% of the view, and a longer label wraps, between words, to two balanced lines (more only
// when two cannot hold it); a single word longer than the column widens it, up to 60%.
const LABEL_FONT = 12;
const LABEL_LINE = 14;
const LABEL_PAD = 16;
const charWidth = (ch: string) =>
  /[\sil.,:;'|!()[\]{}]/.test(ch)
    ? 0.3
    : /[MW@%&mw]/.test(ch)
      ? 0.86
      : /[A-Z0-9₹–—]/.test(ch)
        ? 0.62
        : 0.53;
/** A label's estimated width, in view-box units. */
const labelWidth = (s: string) =>
  Math.ceil([...s].reduce((w, ch) => w + charWidth(ch), 0) * LABEL_FONT);

/** A label's lines in a column `width` wide: one line, two balanced lines, or more where two cannot hold it. */
function wrapLabel(label: string, width: number): string[] {
  if (labelWidth(label) <= width) return [label];
  const words = label.split(" ");
  let best: string[] | null = null;
  for (let i = 1; i < words.length; i++) {
    const two = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    if (!best || Math.max(...two.map(labelWidth)) < Math.max(...best.map(labelWidth))) best = two;
  }
  if (best && Math.max(...best.map(labelWidth)) <= width) return best;
  const lines: string[] = [];
  for (const w of words) {
    const last = lines.at(-1);
    if (last !== undefined && labelWidth(`${last} ${w}`) <= width)
      lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  return lines;
}

/** Horizontal bars, longest first is the caller's order: branches, products, regions (never a map). */
export function HorizontalBarChart({
  data,
  measure,
  categoryHeader,
  valueLabel,
  t = en,
  ...frame
}: Common & {
  data: readonly Datum[];
  categoryHeader: string;
  /**
   * The words at the end of a bar, with a unit where it needs one ("0.11 crore"; PR-FBX-1007). The
   * value is the datum's own (paise for an amount). The room beside the bars follows the longest.
   */
  valueLabel?: (value: number) => string;
}) {
  const ends = data.map((d) => valueLabel?.(d.value) ?? shortFigure(measure, d.value));
  // The short figures keep their 64 units; own words take what they need, up to a third of the view.
  const longestEnd = Math.max(0, ...ends.map(labelWidth)) + 12;
  if (longestEnd > VIEW.w / 3)
    throw new RangeError("HorizontalBarChart: a valueLabel is longer than a third of the chart");
  const endW = Math.max(64, longestEnd);
  const widest = Math.max(0, ...data.map((d) => labelWidth(d.label)));
  const column = Math.min(Math.max(96, widest + LABEL_PAD), Math.round(VIEW.w * 0.45));
  const lines = data.map((d) => wrapLabel(d.label, column - LABEL_PAD));
  const longestLine = Math.max(0, ...lines.flat().map(labelWidth));
  const labelW = Math.min(Math.max(column, longestLine + LABEL_PAD), Math.round(VIEW.w * 0.6));
  const rows = lines.map((l) => Math.max(34, l.length * LABEL_LINE + 12));
  const tops = rows.map((_, i) => 12 + rows.slice(0, i).reduce((a, b) => a + b, 0));
  /** The top of a row's bar, centred in its row (18 high). */
  const barTop = (i: number) => (tops[i] as number) + ((rows[i] as number) - 34) / 2;
  const height = rows.reduce((a, b) => a + b, 0) + 16;
  const top = Math.max(0, ...data.map((d) => scaled(measure, d.value)));
  const ticks = niceTicks(0, top);
  const max = ticks.at(-1)!;
  const x = (v: number) => labelW + ((VIEW.w - labelW - endW) * v) / (max || 1);
  return (
    <ChartFrame
      {...frame}
      t={t}
      plot={{
        height,
        linked: data.some((d) => d.href),
        decor: (
          <>
            <line x1={labelW} x2={labelW} y1={6} y2={height - 6} className="ibx-viz__grid" />
            {data.map((d, i) => {
              const l = lines[i] as string[];
              const first = barTop(i) + 13 - ((l.length - 1) * LABEL_LINE) / 2;
              return (
                <text
                  key={d.label}
                  x={labelW - 8}
                  y={first}
                  textAnchor="end"
                  className="ibx-viz__tick"
                >
                  {l.length === 1
                    ? d.label
                    : l.map((line, k) => (
                        <tspan key={k} x={labelW - 8} dy={k === 0 ? 0 : LABEL_LINE}>
                          {line}
                        </tspan>
                      ))}
                </text>
              );
            })}
          </>
        ),
        marks: data.map((d, i) => {
          const y0 = barTop(i);
          const x1 = Math.max(labelW + 2, x(scaled(measure, d.value)));
          return (
            <Mark
              key={d.label}
              href={d.href}
              label={`${d.label}: ${exactFigure(measure, d.value)}`}
            >
              <path
                d={`M${labelW} ${y0}H${x1 - 2}a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H${labelW}Z`}
                className={`ibx-viz__shape ${fillClass(1)}`}
              />
            </Mark>
          );
        }),
        tips: data.map((d, i) => (
          <Tip
            key={d.label}
            x={x(scaled(measure, d.value)) / 2 + labelW / 2}
            y={barTop(i)}
            head={d.label}
            body={exactFigure(measure, d.value)}
          />
        )),
        labels: data.map((d, i) => (
          <text
            key={d.label}
            x={x(scaled(measure, d.value)) + 6}
            y={barTop(i) + 13}
            className="ibx-viz__value"
          >
            {ends[i]}
          </text>
        )),
      }}
      table={seriesTable(
        measure,
        categoryHeader,
        data.map((d) => d.label),
        [{ name: "", values: data.map((d) => d.value) }],
        t,
      )}
    />
  );
}

/**
 * Line chart (or area, for one series): up to four series over the same categories, each point a
 * mark; the last point of each series carries its label. `floor` starts the axis above zero (for
 * per cent near 100), stated by the axis ticks.
 */
export function LineChart({
  categories,
  series,
  measure,
  categoryHeader,
  area = false,
  floor,
  t = en,
  ...frame
}: Common & {
  categories: readonly string[];
  series: readonly (Series & { other?: boolean })[];
  categoryHeader: string;
  /** Fill under the line: one series only. */
  area?: boolean;
  floor?: number;
}) {
  assertAtMost("LineChart series", series.length, CHART_LIMITS.series);
  if (area && series.length !== 1) throw new RangeError("an area chart has one series (R1-D-494)");
  const all = series.flatMap((s) => s.values.map((v) => scaled(measure, v)));
  const ticks = niceTicks(floor ?? 0, Math.max(...all));
  const lo = ticks[0]!;
  const y = yScale(lo, ticks.at(-1)!, VIEW.h);
  const x = xBand(categories.length);
  const marks: ReactNode[] = [];
  const tips: ReactNode[] = [];
  series.forEach((s, k) => {
    const f = seriesFill(s, k);
    s.values.forEach((v, i) => {
      const who = series.length > 1 ? `${s.name} · ${categories[i]}` : categories[i]!;
      marks.push(
        <Mark key={`${k}-${i}`} href={s.hrefs?.[i]} label={`${who}: ${exactFigure(measure, v)}`}>
          <circle
            cx={x(i)}
            cy={y(scaled(measure, v))}
            r={i === s.values.length - 1 ? 4.5 : 3.5}
            className={`ibx-viz__shape ibx-viz__point ${fillClass(f)}`}
          />
        </Mark>,
      );
      tips.push(
        <Tip
          key={`${k}-${i}`}
          x={x(i)}
          y={y(scaled(measure, v)) - 4}
          head={who}
          body={exactFigure(measure, v)}
        />,
      );
    });
  });
  const pathOf = (s: Series) =>
    s.values.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(scaled(measure, v))}`).join("");
  const endLabels = spacedLabels(series.map((s) => y(scaled(measure, s.values.at(-1)!)) - 10));
  return (
    <ChartFrame
      {...frame}
      t={t}
      legend={series.map((s, k): LegendEntry => ({ name: s.name, fill: seriesFill(s, k) }))}
      plot={{
        linked: series.some((s) => s.hrefs?.some(Boolean)),
        decor: (
          <>
            {grid(ticks, y, measure)}
            {categoryAxis(categories, VIEW.h)}
            {area ? (
              <path
                d={`${pathOf(series[0]!)}L${x(categories.length - 1)} ${y(lo)}L${x(0)} ${y(lo)}Z`}
                className={`ibx-viz__area ${fillClass(seriesFill(series[0]!, 0))}`}
              />
            ) : null}
            {series.map((s, k) => (
              <path
                key={s.name}
                d={pathOf(s)}
                className={`ibx-viz__line ibx-viz__stroke-${seriesFill(s, k)}`}
              />
            ))}
          </>
        ),
        marks,
        tips,
        labels: series.map((s, k) => {
          const v = s.values.at(-1)!;
          return (
            <text
              key={s.name}
              x={x(categories.length - 1)}
              y={endLabels[k]}
              textAnchor="middle"
              className="ibx-viz__value"
            >
              {shortFigure(measure, v)}
            </text>
          );
        }),
      }}
      table={seriesTable(measure, categoryHeader, categories, series, t)}
    />
  );
}

/** An area chart: a line chart of one series with the area under it filled. */
export function AreaChart(props: Omit<Parameters<typeof LineChart>[0], "area">) {
  return <LineChart {...props} area />;
}

/**
 * Stacked columns on the sequential ramp: ageing buckets, lightest the best, the last step the
 * worst and hatched when `hatchLast` (NPA). `remainder` is a bucket shown in the table only (for
 * example Standard, when the chart shows the overdue part); say so in the subtitle.
 */
export function StackedColumnChart({
  categories,
  segments,
  remainder,
  measure,
  categoryHeader,
  hatchLast = true,
  t = en,
  ...frame
}: Common & {
  categories: readonly string[];
  segments: readonly Series[];
  remainder?: { name: string; values: readonly number[] };
  categoryHeader: string;
  hatchLast?: boolean;
}) {
  assertAtMost("StackedColumnChart segments", segments.length, CHART_LIMITS.buckets);
  // The ramp's darkest steps carry the worst buckets, whatever their number.
  const steps: Fill[] = (["s1", "s2", "s3", "s4", "s5"] as const).slice(5 - segments.length);
  const fillOf = (k: number): Fill =>
    hatchLast && k === segments.length - 1 ? "hatch" : steps[k]!;
  const totals = categories.map((_, i) =>
    segments.reduce((a, s) => a + scaled(measure, s.values[i]!), 0),
  );
  const ticks = niceTicks(0, Math.max(...totals));
  const y = yScale(0, ticks.at(-1)!, VIEW.h);
  const x = xBand(categories.length);
  const half = Math.min(13, (VIEW.w - VIEW.left - VIEW.right) / categories.length / 3);
  const marks: ReactNode[] = [];
  const tips: ReactNode[] = [];
  categories.forEach((c, i) => {
    let acc = 0;
    segments.forEach((s, k) => {
      const v = s.values[i]!;
      // Nothing to draw, nothing to follow: the table says the zero (PR-FBX-109).
      if (scaled(measure, v) === 0) return;
      const lo = acc;
      acc += scaled(measure, v);
      const f = fillOf(k);
      marks.push(
        <Mark
          key={`${i}-${k}`}
          href={s.hrefs?.[i]}
          label={`${s.name} · ${c}: ${exactFigure(measure, v)}`}
        >
          <rect
            x={x(i) - half}
            y={y(acc) + 1}
            width={half * 2}
            height={Math.max(1, y(lo) - y(acc) - 2)}
            className={`ibx-viz__shape ${f === "hatch" ? "" : fillClass(f)}`}
            {...(f === "hatch" ? { fill: `url(#${frame.id}-hatch)` } : {})}
          />
        </Mark>,
      );
      tips.push(
        <Tip
          key={`${i}-${k}`}
          x={x(i)}
          y={y(acc)}
          head={`${s.name} · ${c}`}
          body={exactFigure(measure, v)}
        />,
      );
    });
  });
  const tableSeries = remainder ? [remainder, ...segments] : segments;
  return (
    <ChartFrame
      {...frame}
      t={t}
      legend={segments.map((s, k) => ({ name: s.name, fill: fillOf(k) }))}
      plot={{
        defs: hatchLast ? <Hatch id={frame.id} /> : undefined,
        linked: segments.some((s) => s.hrefs?.some((h, i) => h && s.values[i] !== 0)),
        decor: (
          <>
            {grid(ticks, y, measure)}
            {categoryAxis(categories, VIEW.h)}
          </>
        ),
        marks,
        tips,
        labels: (
          <text
            x={x(categories.length - 1)}
            y={y(totals.at(-1)!) - 6}
            textAnchor="middle"
            className="ibx-viz__value"
          >
            {measure.kind === "percent"
              ? `${totals.at(-1)!.toFixed(1)}%`
              : measure.kind === "count"
                ? countFigure(totals.at(-1)!)
                : totals.at(-1)!.toFixed(2)}
          </text>
        ),
      }}
      table={seriesTable(measure, categoryHeader, categories, tableSeries, t)}
    />
  );
}

/**
 * Donut: shares of a whole, four categories at most (the last may be "Other"), the total in the
 * centre. More categories: use bars.
 */
export function DonutChart({
  data,
  measure,
  categoryHeader,
  centreLabel,
  centreValue,
  t = en,
  ...frame
}: Common & {
  data: readonly (Datum & { other?: boolean })[];
  categoryHeader: string;
  centreLabel: string;
  /** Default: the total, exact. */
  centreValue?: string;
}) {
  assertAtMost("DonutChart categories", data.length, CHART_LIMITS.donut);
  const total = data.reduce((a, d) => a + d.value, 0);
  const share = (v: number) => (total ? (100 * v) / total : 0);
  const height = 200;
  const cx = VIEW.w / 2;
  const cy = 100;
  const r = 78;
  const r2 = 50;
  const gap = data.length > 1 ? 0.02 : 0;
  const pt = (rad: number, a: number) => `${cx + rad * Math.cos(a)} ${cy + rad * Math.sin(a)}`;
  let a = -Math.PI / 2;
  const arcs = data.map((d, i) => {
    const a2 = a + (share(d.value) / 100) * 2 * Math.PI;
    const s1 = a + gap;
    const e1 = Math.max(s1 + 0.001, Math.min(a2 - gap, s1 + 2 * Math.PI - 0.001));
    const large = e1 - s1 > Math.PI ? 1 : 0;
    const mid = (a + a2) / 2;
    const out = {
      d,
      fill: d.other ? ("other" as const) : SERIES_FILLS[i]!,
      path: `M${pt(r, s1)}A${r} ${r} 0 ${large} 1 ${pt(r, e1)}L${pt(r2, e1)}A${r2} ${r2} 0 ${large} 0 ${pt(r2, s1)}Z`,
      mid,
    };
    a = a2;
    return out;
  });
  const columns: Column[] = [
    { key: "c", header: categoryHeader, rowHeader: true },
    { key: "s", header: t.t("ui.chart.share"), numeric: true },
  ];
  if (measure.kind === "inr")
    columns.push({ key: "x", header: t.t("ui.chart.exact"), numeric: true });
  return (
    <ChartFrame
      {...frame}
      t={t}
      legend={arcs.map((x) => ({ name: x.d.label, fill: x.fill }))}
      plot={{
        height,
        linked: data.some((d) => d.href),
        decor: null,
        marks: arcs.map((x) => (
          <Mark
            key={x.d.label}
            href={x.d.href}
            label={`${x.d.label}: ${share(x.d.value).toFixed(2)}%, ${exactFigure(measure, x.d.value)}`}
          >
            <path d={x.path} className={`ibx-viz__shape ${fillClass(x.fill)}`} />
          </Mark>
        )),
        tips: arcs.map((x) => (
          <Tip
            key={x.d.label}
            x={cx + r * Math.cos(x.mid)}
            y={cy + r * Math.sin(x.mid)}
            head={x.d.label}
            body={`${share(x.d.value).toFixed(2)}% · ${exactFigure(measure, x.d.value)}`}
          />
        )),
        labels: (
          <>
            {arcs.map((x) => {
              const c = Math.cos(x.mid);
              return (
                <text
                  key={x.d.label}
                  x={cx + (r + 14) * c}
                  y={cy + (r + 14) * Math.sin(x.mid) + 4}
                  textAnchor={c > 0.2 ? "start" : c < -0.2 ? "end" : "middle"}
                  className="ibx-viz__value"
                >
                  {`${Math.round(share(x.d.value))}%`}
                </text>
              );
            })}
            <text x={cx} y={cy - 2} textAnchor="middle" className="ibx-viz__tick">
              {centreLabel}
            </text>
            <text
              x={cx}
              y={cy + 15}
              textAnchor="middle"
              className="ibx-viz__value ibx-viz__value--lg"
            >
              {centreValue ?? exactFigure(measure, total)}
            </text>
          </>
        ),
      }}
      table={{
        columns,
        rows: data.map((d) => ({
          c: d.label,
          s: share(d.value).toFixed(2),
          ...(measure.kind === "inr" ? { x: exactFigure(measure, d.value) } : {}),
        })),
      }}
    />
  );
}

/**
 * Gauge: one ratio against a limit (CRAR against the Board limit), with the number written out.
 * `note` says what the reader needs ("3.40 percentage points above the Board limit").
 */
export function GaugeChart({
  label,
  value,
  max,
  limit,
  note,
  href,
  measure = { kind: "percent" },
  t = en,
  ...frame
}: Omit<Common, "measure"> & {
  measure?: Measure;
  label: string;
  value: number;
  max: number;
  limit?: { label: string; value: number };
  note?: string;
  href?: string;
}) {
  const height = 200;
  const cx = VIEW.w / 2;
  const cy = 150;
  const r = 110;
  const at = (v: number) => Math.PI * (1 - Math.min(Math.max(v, 0), max) / max);
  const pt = (rad: number, v: number) =>
    `${cx + rad * Math.cos(at(v))} ${cy - rad * Math.sin(at(v))}`;
  const rows: Record<string, string>[] = [{ c: label, v: exactFigure(measure, value) }];
  if (limit) rows.push({ c: limit.label, v: exactFigure(measure, limit.value) });
  return (
    <ChartFrame
      {...frame}
      t={t}
      plot={{
        height,
        linked: Boolean(href),
        decor: (
          <>
            <path d={`M${pt(r, 0)}A${r} ${r} 0 0 1 ${pt(r, max)}`} className="ibx-viz__track" />
            <text x={cx - r} y={cy + 16} textAnchor="middle" className="ibx-viz__tick">
              {tickFigure(measure, 0)}
            </text>
            <text x={cx + r} y={cy + 16} textAnchor="middle" className="ibx-viz__tick">
              {tickFigure(measure, scaled(measure, max))}
            </text>
          </>
        ),
        marks: [
          <Mark key="v" href={href} label={`${label}: ${exactFigure(measure, value)}`}>
            <path
              d={`M${pt(r, 0)}A${r} ${r} 0 0 1 ${pt(r, value)}`}
              className="ibx-viz__shape ibx-viz__arc ibx-viz__stroke-1"
            />
          </Mark>,
        ],
        tips: [<Tip key="v" x={cx} y={cy - r} head={label} body={exactFigure(measure, value)} />],
        labels: (
          <>
            {limit ? (
              <>
                <line
                  x1={cx + (r - 14) * Math.cos(at(limit.value))}
                  y1={cy - (r - 14) * Math.sin(at(limit.value))}
                  x2={cx + (r + 14) * Math.cos(at(limit.value))}
                  y2={cy - (r + 14) * Math.sin(at(limit.value))}
                  className="ibx-viz__limit"
                />
                <text
                  x={cx + (r + 22) * Math.cos(at(limit.value))}
                  y={cy - (r + 22) * Math.sin(at(limit.value))}
                  textAnchor="middle"
                  className="ibx-viz__tick"
                >
                  {`${limit.label} ${exactFigure(measure, limit.value)}`}
                </text>
              </>
            ) : null}
            <text
              x={cx}
              y={cy - 22}
              textAnchor="middle"
              className="ibx-viz__value ibx-viz__value--xl"
            >
              {exactFigure(measure, value)}
            </text>
            {note ? (
              <text x={cx} y={cy + 34} textAnchor="middle" className="ibx-viz__tick">
                {note}
              </text>
            ) : null}
          </>
        ),
      }}
      table={{
        columns: [
          { key: "c", header: t.t("ui.chart.measure"), rowHeader: true },
          { key: "v", header: t.t("ui.chart.value"), numeric: true },
        ],
        rows,
      }}
    />
  );
}

/**
 * A sparkline for a table cell ("the table is the chart"): the trend of a few values, the last
 * point marked. An image named with the first and last figures (or `label`).
 */
export function Sparkline({
  values,
  from,
  to,
  label,
  t = en,
}: {
  values: readonly number[];
  /**
   * The first and last figures as the table shows them (default: whole numbers without decimals
   * when every value is one, as for counts; otherwise two places).
   */
  from?: string;
  to?: string;
  label?: string;
  t?: Messages;
}) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const y = (v: number) => 20 - (16 * (v - lo)) / (hi - lo || 1);
  const x = (i: number) => 4 + (i * 92) / Math.max(1, values.length - 1);
  const whole = values.every(Number.isInteger);
  const figure = (v: number) => (whole ? String(v) : v.toFixed(2));
  const name =
    label ??
    t.t("ui.chart.trend", {
      from: from ?? figure(values[0]!),
      to: to ?? figure(values.at(-1)!),
    });
  return (
    <svg
      width={100}
      height={24}
      viewBox="0 0 100 24"
      role="img"
      aria-label={name}
      className="ibx-spark"
    >
      <path
        d={values.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join("")}
        className="ibx-viz__line ibx-viz__stroke-1"
      />
      <circle
        cx={x(values.length - 1)}
        cy={y(values.at(-1)!)}
        r={3}
        className="ibx-viz__point ibx-viz__fill-1"
      />
    </svg>
  );
}
