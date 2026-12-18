// Writes dist/styles.css (components), dist/workbench.css (the opt-in style), dist/charts.css (R4) and dist/tokens/<product>.css (one per product, all four
// themes) from the compiled modules, so products link plain stylesheets (no inline styles; CSP).
import { mkdirSync, writeFileSync } from "node:fs";
import { COMPONENT_CSS } from "../dist/styles.js";
import { WORKBENCH_CSS } from "../dist/workbench.js";
import { CHARTS_CSS } from "../dist/charts/styles.js";
import { PRODUCTS, themeCss } from "../dist/tokens/index.js";

const dist = new URL("../dist/", import.meta.url);
writeFileSync(new URL("styles.css", dist), COMPONENT_CSS.trimStart());
// The opt-in workbench style (R1-D-480): every rule scoped under [data-ibx-style="workbench"].
writeFileSync(new URL("workbench.css", dist), WORKBENCH_CSS.trimStart());
// The charts (R1-D-494): linked after styles.css by products that draw them.
writeFileSync(new URL("charts.css", dist), CHARTS_CSS.trimStart());
mkdirSync(new URL("tokens/", dist), { recursive: true });
for (const p of PRODUCTS)
  writeFileSync(new URL(`tokens/${p.toLowerCase()}.css`, dist), themeCss(p));
console.log(
  `ui: wrote styles.css, workbench.css, charts.css and ${PRODUCTS.length} token stylesheets`,
);
