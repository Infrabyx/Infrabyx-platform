---
"@infrabyx/ui": minor
---

R4 of the opt-in style (PR-FBX-988; R1-D-494): the data-visualisation sheet's charts and the domain icons.

- `@infrabyx/ui/charts`: `ColumnChart`, `HorizontalBarChart`, `LineChart`, `AreaChart`, `StackedColumnChart`,
  `DonutChart`, `GaugeChart` and `Sparkline`, server-rendered SVG with no chart library and no script. Every chart
  has a Chart / Table switch, "Source" and "As of" lines, a legend when it has more than one series, and clickable
  segments: a datum with `href` is a link, with its tooltip on hover and keyboard focus. Amounts in paise, axes in
  ₹ lakh or ₹ crore, exact rupees and paise in tooltips and tables. Printed output is light with the table shown.
- `@infrabyx/ui/charts.css`: link it after `styles.css` to use the charts.
- Eleven chart tokens in every token stylesheet (`--color-chart-1` to `-4`, `-other`, `-seq-1` to `-5`, `-grid`),
  the same for every product and tenant.
- `@infrabyx/ui/icons`: `DomainIcon` and the 23 lending domain icons at 1.75 px stroke.

Nothing changes for a product that does not import the new subpaths; no client code is added. See guide §7iz.
