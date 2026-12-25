// The charts' stylesheet (R4, R1-D-494), shipped as `@infrabyx/ui/charts.css`: a product that draws
// charts links it after `styles.css`. Tokens only. The Chart / Table switch hides the view not chosen
// with `:has()`; where a browser lacks `:has()` both views show and the switch is hidden. Tooltips
// show for the hovered or focused mark: the n-th mark lights the n-th tooltip (up to TIP_RULES
// marks a chart; beyond that the mark's own title and name still carry the figure). Printed and PDF
// output is always light, with the table shown (the sheet's rule).
import { buildTheme } from "../tokens/themes.js";

/** Marks per chart whose tooltip shows on hover and focus. */
export const TIP_RULES = 60;

const FILLS = ["1", "2", "3", "4", "other"] as const;
const STEPS = ["1", "2", "3", "4", "5"] as const;

function tipRules(): string {
  const out: string[] = [];
  for (let n = 1; n <= TIP_RULES; n++)
    out.push(
      `.ibx-viz__plot:has(.ibx-viz__marks > :nth-child(${n}):is(:hover, :focus-visible)) .ibx-viz__tips > :nth-child(${n})`,
    );
  return `${out.join(",\n")} { display: inline; }`;
}

function printTokens(): string {
  const c = buildTheme("GRP", "light").colours;
  const keys = Object.keys(c).filter(
    (k) => k.startsWith("chart-") || ["surface", "text", "text-muted", "border"].includes(k),
  ) as (keyof typeof c)[];
  // A chart colour may be a product's own (PR-EQ-019, PR-LDC-76): its light value, as `themeCss`
  // gives it.
  const value = (k: (typeof keys)[number]) =>
    k.startsWith("chart-") ? `var(--${k}-print, ${c[k]})` : c[k];
  return keys.map((k) => `--color-${k}: ${value(k)};`).join(" ");
}

export const CHARTS_CSS = String.raw`
/* @infrabyx/ui charts (R4, R1-D-494): link after styles.css. */
.ibx-viz { margin: 0; padding: var(--space-4); display: grid; grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2) var(--space-3); align-items: start; min-width: 0; background: var(--color-surface);
  color: var(--color-text); border: 1px solid var(--color-border); border-radius: var(--radius-md); }
.ibx-viz__head { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ibx-viz__title { margin: 0; font-size: var(--text-base); font-weight: 600; }
.ibx-viz__subtitle { color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-viz__switch { display: inline-flex; gap: 2px; margin: 0; padding: 2px; border: 1px solid var(--color-border);
  border-radius: var(--radius-sm); }
.ibx-viz__option { position: relative; display: inline-flex; }
.ibx-viz__option input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.ibx-viz__option span { display: inline-flex; align-items: center; min-height: var(--target-min); padding: 0 var(--space-3);
  border-radius: calc(var(--radius-sm) - 1px); color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-viz__option input:checked + span { background: var(--color-primary); color: var(--color-on-primary); font-weight: 600; }
.ibx-viz__option input:focus-visible + span { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
.ibx-viz__chart, .ibx-viz__table, .ibx-viz__source { grid-column: 1 / -1; min-width: 0; }
@supports selector(:has(*)) {
  .ibx-viz:not(:has(.ibx-viz__view--table:checked)) .ibx-viz__table { display: none; }
  .ibx-viz:has(.ibx-viz__view--table:checked) .ibx-viz__chart { display: none; }
}
@supports not selector(:has(*)) { .ibx-viz__switch { display: none; } }
.ibx-viz__legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0 0 var(--space-2); padding: 0;
  list-style: none; color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-viz__legend li { display: inline-flex; align-items: center; gap: 6px; }
.ibx-viz__swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
${FILLS.map((f) => `.ibx-viz__swatch--${f} { background: var(--color-chart-${f}); }`).join("\n")}
${STEPS.map((s) => `.ibx-viz__swatch--s${s} { background: var(--color-chart-seq-${s}); }`).join("\n")}
.ibx-viz__swatch--hatch { background: repeating-linear-gradient(45deg, var(--color-chart-seq-5) 0 3px, var(--color-surface) 3px 5px); }
.ibx-viz__svg { display: block; width: 100%; height: auto; overflow: visible; font-variant-numeric: tabular-nums; }
.ibx-viz__svg text, .ibx-spark text { font-family: var(--font-body); font-size: 12px; }
.ibx-viz__tick { fill: var(--color-text-muted); }
.ibx-viz__value { fill: var(--color-text); font-weight: 600; font-family: var(--font-mono) !important; }
.ibx-viz__value--lg { font-size: 13px !important; }
.ibx-viz__value--xl { font-size: 28px !important; }
.ibx-viz__grid { stroke: var(--color-chart-grid); stroke-width: 1; }
.ibx-viz__track { fill: none; stroke: var(--color-chart-grid); stroke-width: 14; }
.ibx-viz__arc { fill: none; stroke-width: 14; }
.ibx-viz__limit { stroke: var(--color-text); stroke-width: 2; }
.ibx-viz__line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.ibx-viz__area { opacity: 0.12; }
.ibx-viz__point { stroke: var(--color-surface); stroke-width: 2; }
${FILLS.map((f) => `.ibx-viz__fill-${f} { fill: var(--color-chart-${f}); }\n.ibx-viz__stroke-${f} { stroke: var(--color-chart-${f}); }`).join("\n")}
${STEPS.map((s) => `.ibx-viz__fill-s${s} { fill: var(--color-chart-seq-${s}); }`).join("\n")}
.ibx-viz__fill-surface { fill: var(--color-surface); }
.ibx-viz__decor, .ibx-viz__labels { pointer-events: none; }
.ibx-viz__mark--link { cursor: pointer; }
.ibx-viz__mark--link:hover .ibx-viz__shape { opacity: 0.8; }
.ibx-viz__mark--link:focus { outline: none; }
.ibx-viz__mark--link:focus-visible .ibx-viz__shape { stroke: var(--color-focus); stroke-width: 3px; paint-order: stroke; }
.ibx-viz__mark--link:focus-visible .ibx-viz__arc { stroke: var(--color-focus); stroke-width: 14px; }
.ibx-viz__tip { display: none; pointer-events: none; }
.ibx-viz__tipbox { fill: var(--color-text); }
.ibx-viz__tiphead, .ibx-viz__tipbody { fill: var(--color-surface); }
.ibx-viz__tiphead { font-weight: 600; }
${tipRules()}
.ibx-viz__source { margin: 0; color: var(--color-text-muted); font-size: var(--text-xs); }
.ibx-spark { display: inline-block; vertical-align: middle; overflow: visible; }
@media print {
  .ibx-viz { break-inside: avoid; ${printTokens()} }
  .ibx-viz__switch { display: none !important; }
  .ibx-viz__chart, .ibx-viz__table { display: block !important; }
  .ibx-viz__tip { display: none !important; }
}
`;
