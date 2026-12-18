// `@infrabyx/ui/charts` (R4, R1-D-494): the data-visualisation sheet's charts as server components
// (no chart library, no script). Link `@infrabyx/ui/charts.css` after `styles.css`.
export * from "./charts.js";
export { CHARTS_CSS, TIP_RULES } from "./styles.js";
export { ChartFrame, Mark, Tip, VIEW, type Fill, type LegendEntry } from "./frame.js";
export {
  CHART_LIMITS,
  exactFigure,
  niceTicks,
  scaled,
  shortFigure,
  tickFigure,
  unitCaption,
  type Measure,
} from "./scale.js";
