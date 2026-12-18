// The frame every chart shares (R4, R1-D-494): title and unit, a Chart / Table switch, the legend
// when there is more than one series, the plot, the table and the "Source" and "As of" lines.
// Server markup only. The switch is a pair of native radio buttons; `charts.css` hides the view not
// chosen (`:has()`), so it works without script and both views show where `:has()` does not. Each
// segment with an `href` is a real SVG link (Tab reaches it, Enter follows it), named with its
// category, series and exact figure; its tooltip shows on hover and on keyboard focus through CSS.
import type { ReactNode } from "react";
import { DataTable, type Column } from "../components/data.js";
import type { Messages } from "../i18n/messages.js";

/** The plot's coordinate space (the sheet's): a 440 × 220 view box that scales to the card. */
export const VIEW = { w: 440, h: 220, left: 44, right: 16, top: 16, bottom: 26 } as const;

/** A colour for a mark or a swatch: a series (1 to 4), "Other", a sequential step (s1 to s5), or the hatch. */
export type Fill = 1 | 2 | 3 | 4 | "other" | "s1" | "s2" | "s3" | "s4" | "s5" | "hatch";

export const fillClass = (f: Fill) => `ibx-viz__fill-${f}`;

export interface LegendEntry {
  name: string;
  fill: Fill;
}

export interface FrameProps {
  id: string;
  title: string;
  /** The unit and anything the reader needs first ("₹ crore", "Per cent of outstanding"). */
  subtitle?: string;
  /** What the chart shows, in a sentence: the image's text alternative. */
  summary: string;
  /** "Source: …" (required by the sheet: every chart carries "Source" and "As of"). */
  source: string;
  /** "As of …": a display date (DD-MM-YYYY), as the caller shows dates. */
  asOf: string;
  /** Render the title as a heading of this level (default: plain text in the caption). */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  t: Messages;
}

export interface TableSpec {
  columns: readonly Column[];
  rows: readonly Record<string, string>[];
}

/** One mark: a link when the segment opens something, a titled group otherwise. */
export function Mark({
  href,
  label,
  children,
}: {
  href?: string | undefined;
  label: string;
  children: ReactNode;
}) {
  if (href)
    return (
      <a href={href} className="ibx-viz__mark ibx-viz__mark--link" aria-label={label}>
        {children}
      </a>
    );
  return (
    <g className="ibx-viz__mark">
      <title>{label}</title>
      {children}
    </g>
  );
}

/** Rough text width at 12 px in tabular figures, enough to size a tooltip box. */
const textWidth = (s: string) => Math.ceil([...s].length * 6.8);

/**
 * A tooltip for one mark, drawn in the layer above every mark (SVG has no z-index): hidden until
 * the mark at the same position in the marks layer is hovered or focused (`charts.css`).
 */
export function Tip({
  x,
  y,
  head,
  body,
  width = VIEW.w,
}: {
  x: number;
  y: number;
  head: string;
  body: string;
  width?: number;
}) {
  const w = Math.max(textWidth(head), textWidth(body)) + 16;
  const h = 40;
  const left = Math.max(4, Math.min(x - w / 2, width - w - 4));
  const top = Math.max(4, y - h - 6);
  return (
    <g className="ibx-viz__tip" transform={`translate(${left} ${top})`}>
      <rect width={w} height={h} rx={4} className="ibx-viz__tipbox" />
      <text x={8} y={16} className="ibx-viz__tiphead">
        {head}
      </text>
      <text x={8} y={32} className="ibx-viz__tipbody">
        {body}
      </text>
    </g>
  );
}

export interface PlotLayers {
  /** Grid, axes and lines: decoration, hidden from assistive technology. */
  decor: ReactNode;
  /** One element per mark, in reading order. */
  marks: ReactNode[];
  /** One tooltip per mark, in the same order. */
  tips: ReactNode[];
  /** Direct labels (endpoint, extreme, total): decoration, the figures are in the marks' names. */
  labels?: ReactNode;
  defs?: ReactNode;
  height?: number;
  /** Any mark a link: the SVG is then a group of links, not one image. */
  linked: boolean;
}

/** The chart card. */
export function ChartFrame({
  id,
  title,
  subtitle,
  summary,
  source,
  asOf,
  headingLevel,
  t,
  legend,
  plot,
  table,
}: FrameProps & { legend?: readonly LegendEntry[]; plot: PlotLayers; table: TableSpec }) {
  const Heading = headingLevel ? (`h${headingLevel}` as const) : "span";
  const h = plot.height ?? VIEW.h;
  return (
    <figure className="ibx-viz" id={id} aria-labelledby={`${id}-title`}>
      <figcaption className="ibx-viz__head">
        <Heading id={`${id}-title`} className="ibx-viz__title">
          {title}
        </Heading>
        {subtitle ? <span className="ibx-viz__subtitle">{subtitle}</span> : null}
      </figcaption>
      <fieldset className="ibx-viz__switch">
        <legend className="ibx-visually-hidden">{t.t("ui.chart.view_for", { title })}</legend>
        <label className="ibx-viz__option">
          <input
            type="radio"
            name={`${id}-view`}
            value="chart"
            className="ibx-viz__view ibx-viz__view--chart"
            defaultChecked
          />
          <span>{t.t("ui.chart.chart")}</span>
        </label>
        <label className="ibx-viz__option">
          <input
            type="radio"
            name={`${id}-view`}
            value="table"
            className="ibx-viz__view ibx-viz__view--table"
          />
          <span>{t.t("ui.chart.table")}</span>
        </label>
      </fieldset>
      <div className="ibx-viz__chart">
        {legend && legend.length > 1 ? (
          <ul className="ibx-viz__legend">
            {legend.map((l) => (
              <li key={l.name}>
                <span className={`ibx-viz__swatch ibx-viz__swatch--${l.fill}`} aria-hidden="true" />
                {l.name}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="ibx-viz__plot">
          <svg
            viewBox={`0 0 ${VIEW.w} ${h}`}
            className="ibx-viz__svg"
            {...(plot.linked
              ? { role: "group", "aria-label": summary }
              : { role: "img", "aria-label": summary })}
          >
            {plot.defs ? <defs>{plot.defs}</defs> : null}
            <g aria-hidden="true" className="ibx-viz__decor">
              {plot.decor}
            </g>
            <g className="ibx-viz__marks">{plot.marks}</g>
            {plot.labels ? (
              <g aria-hidden="true" className="ibx-viz__labels">
                {plot.labels}
              </g>
            ) : null}
            <g aria-hidden="true" className="ibx-viz__tips">
              {plot.tips}
            </g>
          </svg>
        </div>
      </div>
      <div className="ibx-viz__table">
        <DataTable caption={title} columns={table.columns} rows={table.rows} density="compact" />
      </div>
      <p className="ibx-viz__source">
        {t.t("ui.chart.source", { source })} · {t.t("ui.chart.as_of", { date: asOf })}
      </p>
    </figure>
  );
}

/** The hatch for the worst sequential step (NPA): step 5 over the surface, 45°. */
export function Hatch({ id }: { id: string }) {
  return (
    <pattern
      id={`${id}-hatch`}
      width={5}
      height={5}
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(45)"
    >
      <rect width={5} height={5} className="ibx-viz__fill-surface" />
      <rect width={3} height={5} className="ibx-viz__fill-s5" />
    </pattern>
  );
}
