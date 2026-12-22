// The controls page as a document (R1-D-487): server markup, the token, component and workbench
// stylesheets, and an optional strict CSP that drops inline style attributes.
import { renderToString } from "react-dom/server";
import { COMPONENT_CSS, WORKBENCH_CSS } from "../index.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";
import { ControlsPage } from "./controls-page.js";

export function controlsDocument(o: {
  product: Product;
  theme: Theme;
  style: "default" | "workbench";
  serverErrors?: boolean;
  groups?: boolean;
  /** A strict CSP: no inline style attributes (`style-src-attr 'none'`). */
  strictCsp?: boolean;
}): string {
  const body = renderToString(
    <ControlsPage serverErrors={o.serverErrors === true} groups={o.groups === true} />,
  );
  const wb = o.style === "workbench";
  const csp = o.strictCsp
    ? `<meta http-equiv="Content-Security-Policy" content="style-src-attr 'none'">`
    : "";
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme}"${wb ? ' data-ibx-style="workbench" data-density="comfortable"' : ""}><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1"><title>New application · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body><div id="root" data-server-errors="${o.serverErrors ? "1" : ""}" data-groups="${o.groups ? "1" : ""}">${body}</div></body></html>`;
}
