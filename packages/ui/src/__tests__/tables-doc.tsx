// The R2c page as a document (R1-D-488): server markup, the token, component and workbench
// stylesheets, and an optional strict CSP that drops inline style attributes.
import { renderToString } from "react-dom/server";
import { COMPONENT_CSS, WORKBENCH_CSS } from "../index.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";
import { TablesPage, type TablesView } from "./tables-page.js";

export function tablesDocument(o: {
  product: Product;
  theme: Theme;
  style: "default" | "workbench";
  view: TablesView;
  strictCsp?: boolean;
}): string {
  const body = renderToString(<TablesPage view={o.view} />);
  const wb = o.style === "workbench";
  const csp = o.strictCsp
    ? `<meta http-equiv="Content-Security-Policy" content="style-src-attr 'none'">`
    : "";
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme}"${wb ? ' data-ibx-style="workbench" data-density="comfortable"' : ""}><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1"><title>Loans · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body><div id="root" data-view="${o.view}">${body}</div></body></html>`;
}
