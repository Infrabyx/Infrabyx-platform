// The R3 page as a document (R1-D-489): server markup with the token, component and workbench
// stylesheets, and a two-column layout of the page and the Vidhi panel.
import { renderToString } from "react-dom/server";
import { COMPONENT_CSS, WORKBENCH_CSS } from "../index.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";
import { R3Page, type R3View } from "./r3-page.js";

export function r3Document(o: {
  product: Product;
  theme: Theme;
  style: "default" | "workbench";
  view: R3View;
  toastTimeout?: number;
}): string {
  const props = { view: o.view, ...(o.toastTimeout ? { toastTimeout: o.toastTimeout } : {}) };
  const body = renderToString(<R3Page {...props} />);
  const wb = o.style === "workbench";
  const layout =
    ".r3-layout { display: flex; gap: var(--space-4); } .r3-layout main { flex: 1 1 auto; min-width: 0; padding: var(--space-4); }";
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme}"${wb ? ' data-ibx-style="workbench" data-density="comfortable"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Settings · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}\n${layout}</style></head><body><div id="root" data-props='${JSON.stringify(props)}'>${body}</div></body></html>`;
}
