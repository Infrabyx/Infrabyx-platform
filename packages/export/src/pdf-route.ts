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
import {
  PAPER_LINE_SPACING,
  PAPER_TEXT_SIZE,
  resolveLook,
  type PaperLook,
  type ResolvedLook,
} from "./look.js";
import { OfficeExportError } from "./ooxml.js";
import { bundledFont } from "./ttf.js";
import {
  PDF_LANG_TAG,
  needsShaping,
  limitQrs,
  qrOf,
  toPdf,
  type PdfBlock,
  type PdfOptions,
  type PdfQrBlock,
  type PdfQrDocument,
} from "./pdf.js";
import {
  STATUS_LOOKS,
  coverFirst,
  coverOf,
  orientationOf,
  runningOf,
  statusOf,
  type CoverBlock,
  type PaperOrientation,
  type PdfRunningText,
  type StatusBlock,
} from "./paper.js";

/** The running texts of the first page, as `toPdf` and `blocksToHtml` take them. */
export interface PdfRunning {
  header?: PdfRunningText;
  footer?: PdfRunningText;
}

/** A typeface that the page brings with it. */
export interface PaperFont {
  /** Its name, for the style sheet and before the platform's own typefaces. */
  family: string;
  /** WOFF2, TrueType or OpenType. */
  bytes: Uint8Array;
  weight?: number;
  style?: "normal" | "italic";
}
/** How the HTML page looks (PR-UDF-156, R1-D-665). */
export interface PdfPageLook {
  look?: PaperLook;
  /**
   * The product's own style sheet, after the platform's. It can load nothing: an address in it is
   * `data:` or the sheet is refused, and the page's CSP forbids any other all the same.
   */
  css?: string;
  /** Embedded typefaces, the first one before the others. */
  fonts?: readonly PaperFont[];
}

const runningTexts = (r: PdfRunningText | undefined): string[] =>
  r ? [r.left, r.center, r.right].filter((t): t is string => typeof t === "string") : [];

/** Whether any text of the document is in an Indic script (and so needs DOCGEN). */
export function pdfNeedsShaping(doc: PdfQrDocument, running: PdfRunning = {}): boolean {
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
    else if (b.type === "qr") texts.push(b.caption ?? "");
    else if (b.type === "status") texts.push(b.word, b.note ?? "");
    else if (b.type === "cover") texts.push(b.title, b.subtitle ?? "", ...(b.lines ?? []));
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

/** A QR code as a drawing in the page: the CSP needs to allow nothing for it. */
function qrHtml(b: PdfQrBlock): string {
  const q = qrOf(b);
  const path = q.runs.map(([x, y, w]) => `M${x} ${y}h${w}v1h-${w}z`).join("");
  const edge = Math.round(q.points * 100) / 100;
  return (
    `<figure class="qr" style="margin:0 0 6pt;break-inside:avoid"><svg xmlns="http://www.w3.org/2000/svg" ` +
    `role="img" aria-label="${esc(q.alt)}" width="${edge}pt" height="${edge}pt" ` +
    `viewBox="0 0 ${q.modules} ${q.modules}" style="display:block;background:#fff">` +
    `<path fill="#000" d="${path}"/></svg>` +
    (q.caption ? `<figcaption style="font-size:0.85em">${esc(q.caption)}</figcaption>` : "") +
    "</figure>"
  );
}

/** A status: the bar is the border, the sign a drawing that a screen reader leaves out. */
function statusHtml(b: StatusBlock): string {
  const s = statusOf(b);
  const { bar, colour, lines } = STATUS_LOOKS[s.tone];
  const path = lines.map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join("");
  return (
    `<p class="status" style="border-left:3pt ${bar} #${colour};padding:3pt 0 3pt 8pt;break-inside:avoid">` +
    `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="0.8em" height="0.8em" viewBox="0 0 10 10" ` +
    `style="margin-right:0.5em"><path fill="none" stroke="#${colour}" stroke-width="1.5" stroke-linecap="square" d="${path}"/></svg>` +
    `<b>${esc(s.word)}</b>${s.note ? ` ${esc(s.note)}` : ""}</p>`
  );
}
function coverHtml(b: CoverBlock, logo: string): string {
  const c = coverOf(b);
  return (
    `<section class="cover">${logo}<p class="cover-title">${esc(c.title)}</p>` +
    (c.subtitle ? `<p class="cover-subtitle">${esc(c.subtitle)}</p>` : "") +
    `<div class="cover-lines">${c.lines.map((l) => `<p>${esc(l)}</p>`).join("")}</div></section>`
  );
}

const coverRules = (lies: PaperOrientation, colour: string | undefined, size: number): string =>
  `@page cover{size:A4${lies === "landscape" ? " landscape" : ""}}.cover{page:cover;break-after:page}` +
  `.cover p{margin:0 0 2pt}.cover-title{font-size:${(28 * size) / PAPER_TEXT_SIZE}pt;font-weight:bold;` +
  `margin:${lies === "landscape" ? 100 : 180}pt 0 8pt!important${colour ? `;color:#${colour}` : ""}}` +
  `.cover-subtitle{font-size:${(14 * size) / PAPER_TEXT_SIZE}pt}` +
  `.cover-lines{margin-top:8pt;padding-top:16pt${colour ? `;border-top:1pt solid #${colour}` : ""}}`;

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

const FACES = {
  sans: "'Noto Sans Devanagari','Noto Sans Gurmukhi','Noto Sans',sans-serif",
  serif: "'Noto Serif Devanagari','Noto Serif Gurmukhi','Noto Serif',serif",
  // The page brings it (`plexRules`); the Indic letters come from the converter, as for the others.
  plex: "'Infrabyx Paper Sans','Noto Sans Devanagari','Noto Sans Gurmukhi','Noto Sans',sans-serif",
};
const plexRules = () =>
  (["Regular", "Bold", "Italic", "BoldItalic"] as const)
    .map(
      (s) =>
        `@font-face{font-family:'Infrabyx Paper Sans';font-weight:${s.startsWith("Bold") ? 700 : 400};` +
        `font-style:${s.endsWith("Italic") ? "italic" : "normal"};` +
        `src:url(data:font/ttf;base64,${bundledFont(s, "plex").bytes.toString("base64")})}`,
    )
    .join("");
const badLook = (why: string) => new OfficeExportError("look_invalid", why);

/** The page's families, what it embeds, and the rules that its look adds. */
function lookOf(o: PdfPageLook): {
  faces: string;
  rules: string;
  csp: string;
  top: string;
  head?: HeadLogo;
  colour?: string;
} {
  const look = resolveLook(o.look);
  const css = o.css ?? "";
  if (css.length > 200_000) throw badLook("the style sheet is at most 200,000 characters");
  // `<` could end the style element; a backslash could spell what is looked for here.
  if (/[<\\]|@import|@charset|image-set\(|\bsrc\(/i.test(css))
    throw badLook("the style sheet has a <, a backslash, an @import, image-set() or src()");
  for (const [, address = ""] of css.matchAll(/url\(\s*['"]?([^)]{0,12})/gi))
    if (!/^data:/i.test(address)) throw badLook("an address in the style sheet is a data: one");
  const own = look.face === "plex" ? [plexRules()] : [];
  for (const f of o.fonts ?? []) {
    if (!/^[A-Za-z][A-Za-z0-9 -]{0,59}$/.test(f.family)) throw badLook("the name of a typeface");
    if (!Number.isInteger(f.weight ?? 400) || (f.weight ?? 400) < 1 || (f.weight ?? 400) > 1000)
      throw badLook("the weight of a typeface is 1 to 1000");
    const b = Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength);
    const kind = { "774f4632": "woff2", "00010000": "ttf", "4f54544f": "otf" }[
      b.toString("hex", 0, 4)
    ];
    if (!kind) throw badLook("a typeface is WOFF2, TrueType or OpenType");
    own.push(
      `@font-face{font-family:'${f.family}';font-weight:${f.weight ?? 400};` +
        `font-style:${f.style === "italic" ? "italic" : "normal"};` +
        `src:url(data:font/${kind};base64,${b.toString("base64")})}`,
    );
  }
  const families = [...new Set((o.fonts ?? []).map((f) => `'${f.family}',`))].join("");
  const colour =
    (look.colour ? `h1,h2,h3,h4,h5,h6{color:#${look.colour}}` : "") +
    (look.headerFill
      ? `th{background:#${look.headerFill};print-color-adjust:exact;-webkit-print-color-adjust:exact}`
      : "");
  const picture = look.logo
    ? `data:${look.logo.mime};base64,${Buffer.from(look.logo.bytes).toString("base64")}`
    : "";
  return {
    faces: families + FACES[look.face],
    rules: own.join("") + colour + (look.logo ? logoRules(look) : "") + css,
    csp:
      (look.logo || css ? "; img-src data:" : "") + (own.length || css ? "; font-src data:" : ""),
    top: look.logo
      ? `<header class="logo"><img alt="${esc(look.logo.alt)}" src="${picture}"></header>\n`
      : "",
    ...(look.logo?.every
      ? {
          head: {
            picture,
            points: look.logo.points,
            wide: (look.logo.points * look.logo.width) / look.logo.height,
          },
        }
      : {}),
    ...(look.colour ? { colour: look.colour } : {}),
  };
}
const logoRules = (look: ResolvedLook) =>
  `.logo{margin:0 0 12pt;padding:0 0 8pt${look.colour ? `;border-bottom:1pt solid #${look.colour}` : ""}}` +
  `.logo img{display:block;height:${look.logo!.points * (look.logo!.every ? 2 : 1)}pt;max-width:100%;object-fit:contain;object-position:left}`;

/** The logo in the head of every page: a picture behind the box at the left. */
interface HeadLogo {
  picture: string;
  points: number;
  wide: number;
}

/** A stretch of pages with the same running texts that lie the same way. */
interface PageKind {
  running: PdfRunning;
  orientation: PaperOrientation;
}

/** The `@page` rule of a named page. */
function pageRule(
  name: string,
  { running, orientation }: PageKind,
  look: { faces: string; head?: HeadLogo; colour?: string },
): string {
  const { head } = look;
  const boxes = MARGIN_BOXES.flatMap(([which, part, box]) => {
    const t = running[which]?.[part];
    const inHead = head && which === "header";
    if (!t && !inHead) return [];
    const picture =
      inHead && part === "left"
        ? `;background:url(${head.picture}) left center/auto ${head.points}pt no-repeat;` +
          `print-color-adjust:exact;padding-left:${Math.ceil(head.wide) + 12}pt`
        : "";
    const line =
      inHead && look.colour
        ? `;border-bottom:1pt solid #${look.colour};height:42pt;margin:18pt 0 12pt`
        : "";
    return [
      `@${box}{content:${t ? cssContent(t) : '""'};font-family:${look.faces};font-size:8.5pt${picture}${line}}`,
    ];
  });
  const size = orientation === "landscape" ? "size:A4 landscape;" : "";
  return `@page ${name}{${size}${boxes.join("")}}`;
}

/**
 * The blocks as one self-contained HTML page for DOCGEN's `renderHtml`: A4, 2.54 cm margins,
 * Noto Sans with the Indic Noto families first, the table header repeated on each page, no script
 * and no external resource (the CSP forbids any fetch). `lang` is the document's language (BCP 47,
 * e.g. `hi`, `pa`), which the renderer uses to choose fonts and shaping. `look`, `css` and `fonts`
 * give it the product's own look (PR-UDF-156): the CSP then allows `data:` pictures and typefaces,
 * which are part of the page, and still nothing from outside. Without them the page is as before.
 */
export function blocksToHtml(
  doc: PdfQrDocument,
  o: { lang: string; orientation?: PaperOrientation } & PdfRunning & PdfPageLook,
): string {
  if (!PDF_LANG_TAG.test(o.lang))
    throw new OfficeExportError("block_invalid", "lang is a BCP 47 tag");
  limitQrs(doc);
  const page = lookOf(o);
  const size = o.look?.textSize ?? PAPER_TEXT_SIZE;
  const html = (b: PdfBlock | PdfQrBlock) => {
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
      case "qr":
        return qrHtml(b);
      case "status":
        return statusHtml(b);
      case "cover":
        return coverHtml(b, page.top);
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
  const covered = coverFirst(doc.blocks);
  const lies = orientationOf(o.orientation) ?? "portrait";
  const sections: Array<PageKind & { parts: string[] }> = [
    { running, orientation: lies, parts: [] },
  ];
  let any =
    running.header !== undefined ||
    running.footer !== undefined ||
    covered ||
    lies === "landscape" ||
    page.head !== undefined;
  const cover = covered ? html(doc.blocks[0]!) : "";
  for (const b of covered ? doc.blocks.slice(1) : doc.blocks) {
    const turned = b.type === "pageBreak" ? orientationOf(b.orientation) : undefined;
    if (
      b.type === "pageBreak" &&
      (b.header !== undefined || b.footer !== undefined || turned !== undefined)
    ) {
      const prev = sections.at(-1)!;
      const header = runningOf(b.header, "a page break's header") ?? prev.running.header;
      const footer = runningOf(b.footer, "a page break's footer") ?? prev.running.footer;
      const next = { ...(header ? { header } : {}), ...(footer ? { footer } : {}) };
      const orientation = turned ?? prev.orientation;
      any = true;
      if (prev.parts.length) sections.push({ running: next, orientation, parts: [] });
      else Object.assign(prev, { running: next, orientation });
      continue;
    }
    sections.at(-1)!.parts.push(html(b));
  }
  const texts = any
    ? sections
        .filter((s, i) => i === 0 || s.parts.length)
        .map((s, i) => `<div style="page:r${i}">\n${s.parts.join("\n")}\n</div>`)
        .join("\n")
    : sections[0]!.parts.join("\n");
  const pages = any
    ? sections
        .filter((s, i) => i === 0 || s.parts.length)
        .map((s, i) => pageRule(`r${i}`, s, page))
        .join("") + (covered ? coverRules(lies, page.colour, size) : "")
    : "";
  const body = covered ? `${cover}\n${texts}` : texts;
  const top = covered || page.head ? "" : page.top;
  const small = Math.round((size / PAPER_TEXT_SIZE) * 900) / 100;
  const title = doc.title !== undefined ? `<title>${esc(doc.title)}</title>` : "";
  return (
    `<!doctype html><html lang="${o.lang}"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'${page.csp}">` +
    title +
    "<style>@page{size:A4;margin:2.54cm}" +
    `body{font-family:${page.faces};font-size:${size}pt;line-height:${o.look?.lineSpacing ?? PAPER_LINE_SPACING}}` +
    `table{border-collapse:collapse;width:100%;font-size:${small}pt}th,td{border:0.5pt solid #000;padding:4pt;text-align:left;vertical-align:top}` +
    "thead{display:table-header-group}tr{break-inside:avoid}.page-break{break-after:page}" +
    pages +
    page.rules +
    "</style>" +
    `</head><body>\n${top}${body}\n</body></html>`
  );
}

export type PdfRoute =
  { via: "inline"; pdf: Buffer } | { via: "docgen"; document: RenderedDocument };

/**
 * A PDF of `doc` on the right path: `toPdf` in process when its fonts can show every character;
 * DOCGEN (`renderHtml`, format `pdf` or `pdfa`) when any text is in an Indic script. The DOCGEN
 * path needs the port, the document's `lang` and the STORAGE `outputPrefix` it writes to. In
 * process, `pdfa: "2b"` gives PDF/A-2b with `lang` as its language (PR-FBX-52); `format` applies
 * to the DOCGEN path only. A page with `css` or `fonts` always takes the DOCGEN path, because `toPdf`
 * knows only `look`. With `keep: false` the DOCGEN path writes nothing and gives the bytes back as the
 * other one does (PR-OH-45): the port needs `renderHtmlBytes`, and no `outputPrefix` is needed.
 */
export async function renderPdf(
  doc: PdfQrDocument,
  o: PdfOptions & {
    docgen?: DocgenPort;
    lang?: string;
    outputPrefix?: string;
    format?: "pdf" | "pdfa";
    keep?: boolean;
    call?: PortCall;
  } & Omit<PdfPageLook, "look"> = {},
): Promise<PdfRoute> {
  const running: PdfRunning = {
    ...(o.header !== undefined ? { header: o.header } : {}),
    ...(o.footer !== undefined ? { footer: o.footer } : {}),
  };
  const dressed = o.css !== undefined || o.fonts !== undefined;
  if (!dressed && !pdfNeedsShaping(doc, running)) {
    const { docgen: _d, outputPrefix: _p, format: _f, call: _c, keep: _k, ...pdf } = o;
    return { via: "inline", pdf: toPdf(doc, pdf) };
  }
  const keep = o.keep !== false;
  if (!o.docgen || !o.lang || (keep && !o.outputPrefix))
    throw new OfficeExportError(
      dressed ? "docgen_required" : "shaping_required",
      `the document has ${dressed ? "a style sheet or typefaces of its own" : "Indic text"}: ` +
        "pass docgen, lang and outputPrefix to render it through DOCGEN",
    );
  const html = blocksToHtml(doc, {
    lang: o.lang,
    ...running,
    ...(o.orientation === undefined ? {} : { orientation: o.orientation }),
    ...(o.look === undefined ? {} : { look: o.look }),
    ...(o.css === undefined ? {} : { css: o.css }),
    ...(o.fonts === undefined ? {} : { fonts: o.fonts }),
  });
  const format = o.format ?? "pdf";
  if (!keep) {
    if (!o.docgen.renderHtmlBytes)
      throw new OfficeExportError(
        "docgen_required",
        "keep: false needs a DOCGEN port with renderHtmlBytes",
      );
    const { bytes } = await o.docgen.renderHtmlBytes({ html, format }, o.call);
    return { via: "inline", pdf: Buffer.from(bytes) };
  }
  const document = await o.docgen.renderHtml(
    { html, format, outputPrefix: o.outputPrefix! },
    o.call,
  );
  return { via: "docgen", document };
}
