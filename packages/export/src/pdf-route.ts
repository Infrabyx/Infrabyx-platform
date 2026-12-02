// PDF routing for vernacular documents (OWNER-QUESTIONS #117, R1-D-96). `toPdf` sets Latin text
// and the rupee sign with its bundled fonts but cannot shape Indic scripts (conjuncts, matras,
// reordering). A KFS or a notice in the borrower's language goes through the DOCGEN port instead:
// `blocksToHtml` writes the same blocks as a self-contained HTML page (no script, no external
// resource, a CSP that forbids fetching anything), and the DOCGEN adapter (Gotenberg's Chromium,
// with Noto Sans Devanagari and Gurmukhi installed) shapes and prints it. `renderPdf` picks the
// path: in-process when the fonts can show every character, DOCGEN when any text needs shaping.
// Running headers and footers (PR-LDC-72, R1-D-391) take the same path: in the HTML they are CSS
// page-margin boxes of a named page per stretch of pages, with `counter(page)` and
// `counter(pages)`, and every character of their text written as a CSS escape.
import type { DocgenPort, RenderedDocument } from "@infrabyx/contracts/ports";
import type { PortCall } from "@infrabyx/contracts/ports";
import { assertHttpsUrl, type DocxListItem, type DocxRun } from "./docx.js";
import { OfficeExportError } from "./ooxml.js";
import {
  PDF_LANG_TAG,
  needsShaping,
  runningOf,
  toPdf,
  type PdfBlock,
  type PdfDocument,
  type PdfOptions,
  type PdfRunningText,
} from "./pdf.js";

/** The running texts of the first page, as `toPdf` and `blocksToHtml` take them. */
export interface PdfRunning {
  header?: PdfRunningText;
  footer?: PdfRunningText;
}

const runningTexts = (r: PdfRunningText | undefined): string[] =>
  r ? [r.left, r.center, r.right].filter((t): t is string => typeof t === "string") : [];

/** Whether any text of the document is in an Indic script (and so needs DOCGEN). */
export function pdfNeedsShaping(doc: PdfDocument, running: PdfRunning = {}): boolean {
  const texts: string[] = [];
  const runs = (rs: readonly DocxRun[]) => {
    for (const r of rs) texts.push(typeof r === "string" ? r : r.text);
  };
  const items = (is: readonly DocxListItem[]) => {
    for (const it of is) {
      if (Array.isArray(it)) runs(it);
      else {
        const o = it as { runs: readonly DocxRun[]; items?: ReadonlyArray<readonly DocxRun[]> };
        runs(o.runs);
        for (const sub of o.items ?? []) runs(sub);
      }
    }
  };
  if (doc.title) texts.push(doc.title);
  texts.push(...runningTexts(running.header), ...runningTexts(running.footer));
  for (const b of doc.blocks) {
    if (b.type === "heading") texts.push(b.text);
    else if (b.type === "paragraph") runs(b.runs);
    else if (b.type === "bulletList" || b.type === "numberedList") items(b.items);
    else if (b.type === "table") texts.push(...b.header, ...b.rows.flat());
    else if (b.type === "pageBreak")
      texts.push(...runningTexts(b.header), ...runningTexts(b.footer));
  }
  for (const t of texts)
    if (typeof t === "string")
      for (const ch of t) if (needsShaping(ch.codePointAt(0)!)) return true;
  return false;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

function runsHtml(rs: readonly DocxRun[]): string {
  return rs
    .map((r) => {
      const run = typeof r === "string" ? { text: r } : r;
      let h = esc(run.text).replace(/\r\n?|\n/g, "<br>");
      if (run.bold) h = `<b>${h}</b>`;
      if (run.italic) h = `<i>${h}</i>`;
      if (run.underline) h = `<u>${h}</u>`;
      if (run.href !== undefined) h = `<a href="${esc(assertHttpsUrl(run.href))}">${h}</a>`;
      return h;
    })
    .join("");
}

function listHtml(items: readonly DocxListItem[], tag: "ul" | "ol"): string {
  const li = items.map((it) => {
    if (Array.isArray(it)) return `<li>${runsHtml(it)}</li>`;
    const o = it as { runs: readonly DocxRun[]; items?: ReadonlyArray<readonly DocxRun[]> };
    const sub = o.items?.length
      ? `<${tag}>${o.items.map((s) => `<li>${runsHtml(s)}</li>`).join("")}</${tag}>`
      : "";
    return `<li>${runsHtml(o.runs)}${sub}</li>`;
  });
  return `<${tag}>${li.join("")}</${tag}>`;
}

/** A CSS string of `s`, every character other than a letter, a digit or a space escaped. */
const cssText = (s: string) =>
  `"${[...s].map((c) => (/[A-Za-z0-9 ]/.test(c) ? c : `\\${c.codePointAt(0)!.toString(16)} `)).join("")}"`;

/** A running text's `content`: its text with `{page}` and `{pages}` as CSS counters. */
const cssContent = (s: string) =>
  s
    .split(/(\{pages?\})/)
    .filter(Boolean)
    .map((p) =>
      p === "{page}" ? "counter(page)" : p === "{pages}" ? "counter(pages)" : cssText(p),
    )
    .join(" ");

const MARGIN_BOXES = [
  ["header", "left", "top-left"],
  ["header", "center", "top-center"],
  ["header", "right", "top-right"],
  ["footer", "left", "bottom-left"],
  ["footer", "center", "bottom-center"],
  ["footer", "right", "bottom-right"],
] as const;

/** The `@page` rule of a named page with these running texts. */
function pageRule(name: string, r: PdfRunning): string {
  const boxes = MARGIN_BOXES.flatMap(([which, part, box]) => {
    const t = r[which]?.[part];
    return t
      ? [
          `@${box}{content:${cssContent(t)};font-family:'Noto Sans Devanagari','Noto Sans Gurmukhi','Noto Sans',sans-serif;font-size:8.5pt}`,
        ]
      : [];
  });
  return `@page ${name}{${boxes.join("")}}`;
}

/**
 * The blocks as one self-contained HTML page for DOCGEN's `renderHtml`: A4, 2.54 cm margins,
 * Noto Sans with the Indic Noto families first, the table header repeated on each page, no script
 * and no external resource (the CSP forbids any fetch). `lang` is the document's language (BCP 47,
 * e.g. `hi`, `pa`), which the renderer uses to choose fonts and shaping.
 */
export function blocksToHtml(doc: PdfDocument, o: { lang: string } & PdfRunning): string {
  if (!PDF_LANG_TAG.test(o.lang))
    throw new OfficeExportError("block_invalid", "lang is a BCP 47 tag");
  const html = (b: PdfBlock) => {
    switch (b.type) {
      case "heading":
        return `<h${b.level}>${esc(b.text)}</h${b.level}>`;
      case "paragraph":
        return `<p>${runsHtml(b.runs)}</p>`;
      case "bulletList":
        return listHtml(b.items, "ul");
      case "numberedList":
        return listHtml(b.items, "ol");
      case "table":
        return (
          `<table><thead><tr>${b.header.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>` +
          `<tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
        );
      case "pageBreak":
        return '<div class="page-break"></div>';
      default:
        throw new OfficeExportError("block_invalid", "unknown block type");
    }
  };
  // Stretches of pages with the same running texts: a page break that names new ones starts a
  // named page, which itself breaks the page. Without running texts the page is as before.
  const running: PdfRunning = {
    ...(runningOf(o.header, "the header") ? { header: runningOf(o.header, "the header")! } : {}),
    ...(runningOf(o.footer, "the footer") ? { footer: runningOf(o.footer, "the footer")! } : {}),
  };
  const sections: Array<{ running: PdfRunning; parts: string[] }> = [{ running, parts: [] }];
  let any = running.header !== undefined || running.footer !== undefined;
  for (const b of doc.blocks) {
    if (b.type === "pageBreak" && (b.header !== undefined || b.footer !== undefined)) {
      const prev = sections.at(-1)!;
      const header = runningOf(b.header, "a page break's header") ?? prev.running.header;
      const footer = runningOf(b.footer, "a page break's footer") ?? prev.running.footer;
      const next = { ...(header ? { header } : {}), ...(footer ? { footer } : {}) };
      any = true;
      if (prev.parts.length) sections.push({ running: next, parts: [] });
      else prev.running = next;
      continue;
    }
    sections.at(-1)!.parts.push(html(b));
  }
  const body = any
    ? sections
        .filter((s, i) => i === 0 || s.parts.length)
        .map((s, i) => `<div style="page:r${i}">\n${s.parts.join("\n")}\n</div>`)
        .join("\n")
    : sections[0]!.parts.join("\n");
  const pages = any
    ? sections
        .filter((s, i) => i === 0 || s.parts.length)
        .map((s, i) => pageRule(`r${i}`, s.running))
        .join("")
    : "";
  const title = doc.title !== undefined ? `<title>${esc(doc.title)}</title>` : "";
  return (
    `<!doctype html><html lang="${o.lang}"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` +
    title +
    "<style>@page{size:A4;margin:2.54cm}" +
    "body{font-family:'Noto Sans Devanagari','Noto Sans Gurmukhi','Noto Sans',sans-serif;font-size:10.5pt;line-height:1.35}" +
    "table{border-collapse:collapse;width:100%;font-size:9pt}th,td{border:0.5pt solid #000;padding:4pt;text-align:left;vertical-align:top}" +
    "thead{display:table-header-group}tr{break-inside:avoid}.page-break{break-after:page}" +
    pages +
    "</style>" +
    `</head><body>\n${body}\n</body></html>`
  );
}

export type PdfRoute =
  { via: "inline"; pdf: Buffer } | { via: "docgen"; document: RenderedDocument };

/**
 * A PDF of `doc` on the right path: `toPdf` in process when its fonts can show every character;
 * DOCGEN (`renderHtml`, format `pdf` or `pdfa`) when any text is in an Indic script. The DOCGEN
 * path needs the port, the document's `lang` and the STORAGE `outputPrefix` it writes to. In
 * process, `pdfa: "2b"` gives PDF/A-2b with `lang` as its language (PR-FBX-52); `format` applies
 * to the DOCGEN path only.
 */
export async function renderPdf(
  doc: PdfDocument,
  o: PdfOptions & {
    docgen?: DocgenPort;
    lang?: string;
    outputPrefix?: string;
    format?: "pdf" | "pdfa";
    call?: PortCall;
  } = {},
): Promise<PdfRoute> {
  const running: PdfRunning = {
    ...(o.header !== undefined ? { header: o.header } : {}),
    ...(o.footer !== undefined ? { footer: o.footer } : {}),
  };
  if (!pdfNeedsShaping(doc, running)) {
    const { docgen: _d, outputPrefix: _p, format: _f, call: _c, ...pdf } = o;
    return { via: "inline", pdf: toPdf(doc, pdf) };
  }
  if (!o.docgen || !o.lang || !o.outputPrefix)
    throw new OfficeExportError(
      "shaping_required",
      "the document has Indic text: pass docgen, lang and outputPrefix to render it through DOCGEN",
    );
  const document = await o.docgen.renderHtml(
    {
      html: blocksToHtml(doc, { lang: o.lang, ...running }),
      format: o.format ?? "pdf",
      outputPrefix: o.outputPrefix,
    },
    o.call,
  );
  return { via: "docgen", document };
}
