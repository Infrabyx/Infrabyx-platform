// PDF renderer (PR-LDC-28; dependency review R1-D-95; OWNER-QUESTIONS #117, R1-D-96): a PDF 1.7
// document (ISO 32000-1) from the same block model as `toDocx`, written here with no dependency.
// Text is set in Noto Sans (Regular, Bold, Italic, Bold Italic; SIL OFL 1.1), subset once and
// shipped with the package (`fonts/FONTS.md`), embedded whole as CIDFontType2 fonts with
// Identity-H encoding and a ToUnicode map, so text stays searchable and copyable. The fonts cover
// Latin (Basic, Latin-1, Extended-A), the usual punctuation, the euro and the rupee sign (U+20B9).
// A character the style's font lacks falls back, glyph by glyph, to Noto Sans Math's Arrows block
// (U+2190 to U+21FF; PR-LDC-36, R1-D-129), embedded only when a document uses it, so a document
// without arrows keeps its bytes.
// They carry no shaping tables: text in an Indic script is refused with `shaping_required` (send
// that document through DOCGEN, `renderPdf`, guide §7ay), and any other character the fonts lack
// with `char_unsupported`; nothing is ever replaced. The output has no JavaScript, no forms, no
// attachments, no external content and no actions other than the https link annotations the
// caller names. A4 portrait, 72 pt margins, streams Flate compressed. The same blocks and
// `created` time always give the same bytes.
// PDF/A-2b (PR-FBX-52, R1-D-248), opt-in with `pdfa: "2b"`: an XMP metadata stream on the
// catalog (pdfaid part 2, conformance B; dates from `created`, never the clock; document and
// instance ids from the content digest that also gives /ID), an sRGB output intent with an
// embedded ICC profile (`icc/ICC.md`, CC0), /ModDate equal to /CreationDate, printable link
// annotations, and a tagged structure (IPB-06-26): /Lang, /MarkInfo, a structure tree of headings,
// paragraphs, lists, tables and links in reading order, marked content with MCIDs, rules and the
// repeated table headers as artifacts. `pdfua: true` adds the PDF/UA-1 identification for
// documents whose title and heading order allow it. Without `pdfa` the output is unchanged.
// Running headers and footers (PR-LDC-72, R1-D-391), opt-in with `header` and `footer`, changed
// for the pages after a `pageBreak` that names new ones: one line of up to three parts in the top
// and bottom margins, `{page}` and `{pages}` filled in once the pages are known, drawn as
// pagination artifacts (Header, Footer) when tagged. Without them the output is unchanged.
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { holdsAadhaarLike } from "@infrabyx/contracts/aadhaar";
import { sha256Hex } from "@infrabyx/crypto";
import {
  DOCX_MAX_BLOCKS,
  DOCX_MAX_LINKS,
  DOCX_MAX_TABLE_COLUMNS,
  assertHttpsUrl,
  type DocxBlock,
  type DocxListItem,
  type DocxRun,
} from "./docx.js";
import {
  OfficeExportError,
  createdOf,
  dropInvalidXml,
  maxBytesOf,
  xmlText,
  type OfficeProperties,
} from "./ooxml.js";
import {
  PAPER_LINE_SPACING,
  PAPER_TEXT_SIZE,
  channels,
  resolveLook,
  type PaperLook,
  type ResolvedLook,
} from "./look.js";
import {
  STATUS_LOOKS,
  coverFirst,
  coverOf,
  orientationOf,
  runningOf,
  statusOf,
  type PaperOrientation,
  type PdfRunningText,
  type StatusBlock,
} from "./paper.js";
import { QR_QUIET, qrModules, qrRuns } from "./qr.js";
import { bundledFont, type TrueTypeFont } from "./ttf.js";

/**
 * A QR code (PR-UDF-162). `text`: 1 to 2,331 printable ASCII characters, drawn at error correction
 * level M. `points`: the edge of the square with its empty border; without it each module is
 * `QR_MODULE` points, so that a printed code of about 1,000 characters is 59 mm wide. An edge that is
 * wider than the text, or that makes a module smaller than `QR_MODULE_MIN`, is refused (`qr_invalid`).
 */
export interface PdfQrBlock {
  type: "qr";
  text: string;
  /** A line under the code. */
  caption?: string;
  /** What a screen reader says (default: the caption). The text itself is never in the file as text. */
  alt?: string;
  points?: number;
}

/**
 * The block model of `toDocx`. A `pageBreak` may change the running header or footer: the one it
 * names applies from the page it starts (`{}` removes it; omitted keeps the current one). `toOdt`
 * takes the same document and does not write running texts.
 */
export type PdfBlock = DocxBlock;
export interface PdfDocument {
  title?: string;
  blocks: readonly PdfBlock[];
}
/** A document that may hold QR codes: for the PDF functions only, `toDocx` and `toOdt` draw none. */
export interface PdfQrDocument {
  title?: string;
  blocks: ReadonlyArray<PdfBlock | PdfQrBlock>;
}
/** Options: `creator`, a fixed `created` time, the `maxBytes` cap (default 64 MiB), PDF/A. */
export interface PdfOptions extends Omit<OfficeProperties, "title"> {
  /**
   * `"2b"`: write PDF/A-2b (ISO 19005-2, level B) with a tagged structure (PR-FBX-52). The same
   * blocks, options and `created` time still give the same bytes. Omitted: plain PDF 1.7, byte for
   * byte as before. Any other value is refused (`pdfa_invalid`).
   */
  pdfa?: "2b";
  /**
   * The document's language (BCP 47, e.g. `en-IN`) for /Lang and `dc:language`; read only with
   * `pdfa` (default `en`; not a tag: `pdfa_invalid`).
   */
  lang?: string;
  /**
   * Also claim PDF/UA-1 (ISO 14289-1) in the XMP. Needs `pdfa` (`pdfa_invalid` otherwise), a
   * title, and headings that start at level 1 and never skip a level (`block_invalid` otherwise).
   */
  pdfua?: boolean;
  /** The running header from the first page (PR-LDC-72); a `pageBreak` may change it. */
  header?: PdfRunningText;
  /** The running footer from the first page (PR-LDC-72); a `pageBreak` may change it. */
  footer?: PdfRunningText;
  /** How the first page lies (default portrait); a `pageBreak` may change it (PR-LDC-90). */
  orientation?: PaperOrientation;
  /** Face, size, spacing, colours and a logo (PR-UDF-156, PR-LD-43, PR-LDC-90). Without it the bytes are as before. */
  look?: PaperLook;
  /**
   * Your own check of the file's number, for a product that reads numbers more strictly than
   * `findAadhaarLike` (PR-LD-71). It is asked for the number as it stands in the file, once in each
   * form: `/ID [<…> <…>]` and `uuid:…`. Answer `true` to have it passed over for the next one.
   */
  refuseNumber?: (text: string) => boolean;
}

/** A BCP 47 language tag, as /Lang and `lang` take it. */
export const PDF_LANG_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

export const PDF_MAX_PAGES = 10_000;

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 72;
const TEXT_W = PAGE_W - 2 * MARGIN;
const BODY = PAPER_TEXT_SIZE;
const LEAD = PAPER_LINE_SPACING;
const TABLE_TEXT = 9;
const HEADING_SIZES = [20, 16, 14, 12, 12, 12] as const;
const INDENT = 18;
/** A QR code's module in points: as drawn by itself (0.44 mm), and the smallest that prints well. */
export const QR_MODULE = 1.25;
export const QR_MODULE_MIN = 0.9;
const CELL_PAD = 4;
const STYLES = ["Regular", "Bold", "Italic", "BoldItalic"] as const;
/** Running texts: their size, the gap kept between two parts, and their baselines. */
const RUNNING_SIZE = 8.5;
const RUNNING_GAP = 12;
/** The space between a page's upper edge and the baseline of its running header. */
const HEADER_DOWN = MARGIN / 2;
const FOOTER_BASE = MARGIN / 2 - RUNNING_SIZE * 0.3;

/** Unicode blocks of the Indic scripts, which need shaping (DOCGEN). */
const INDIC: ReadonlyArray<readonly [number, number]> = [
  [0x0900, 0x0dff],
  [0x1cd0, 0x1cff],
  [0xa830, 0xa83f],
  [0xa8e0, 0xa8ff],
  [0x11000, 0x1107f],
];
export function needsShaping(cp: number): boolean {
  return INDIC.some(([a, b]) => cp >= a && cp <= b);
}

export interface Style {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  href?: string;
  /** Absent for the default face. */
  face?: "serif" | "plex";
  /** Set in the look's colour. */
  coloured?: boolean;
}
interface Piece {
  /** Glyph ids, the font each is in (an index of `fontAt`) and the code point each one shows. */
  gids: number[];
  fonts: number[];
  cps: number[];
  style: Style;
  width: number;
}

function bad(why: string): OfficeExportError {
  return new OfficeExportError("block_invalid", why);
}

function fontOf(s: Style): number {
  return (s.bold ? 1 : 0) + (s.italic ? 2 : 0) + (s.face ? FONT_OTHER[s.face] : 0);
}
/** The fallback font's index: Noto Sans Math, the Arrows block only (PR-LDC-36). */
const FONT_MATH = STYLES.length;
/** The first of the four styles of the other faces (PR-LD-43; R1-D-698). */
const FONT_OTHER = { serif: FONT_MATH + 1, plex: FONT_MATH + 1 + STYLES.length } as const;
const FALLBACK_FIRST = 0x2190;
const FALLBACK_LAST = 0x21ff;
/** Font `i`: the four styles, the fallback, then the four styles of each other face. */
export const fontAt = (i: number): TrueTypeFont =>
  i === FONT_MATH
    ? bundledFont("Math")
    : i >= FONT_OTHER.plex
      ? bundledFont(STYLES[i - FONT_OTHER.plex]!, "plex")
      : i >= FONT_OTHER.serif
        ? bundledFont(STYLES[i - FONT_OTHER.serif]!, "serif")
        : bundledFont(STYLES[i]!);

/** Glyph ids for `text` in the style's font, arrows from the fallback; refuses the rest. */
export function glyphs(
  text: string,
  style: Style,
): { gids: number[]; fonts: number[]; cps: number[] } {
  const own = fontOf(style);
  const f = fontAt(own);
  const gids: number[] = [];
  const fonts: number[] = [];
  const cps: number[] = [];
  for (const ch of text) {
    let cp = ch.codePointAt(0)!;
    if (cp === 9) cp = 32;
    let font = own;
    let gid = f.cmap.get(cp);
    if (gid === undefined && cp >= FALLBACK_FIRST && cp <= FALLBACK_LAST) {
      font = FONT_MATH;
      gid = fontAt(FONT_MATH).cmap.get(cp);
    }
    if (gid === undefined) {
      const hex = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
      if (needsShaping(cp))
        throw new OfficeExportError(
          "shaping_required",
          `${hex} is in an Indic script, which needs shaping: render this document through DOCGEN (renderPdf)`,
        );
      throw new OfficeExportError("char_unsupported", `${hex} is not in the PDF's fonts`);
    }
    gids.push(gid);
    fonts.push(font);
    cps.push(cp);
  }
  return { gids, fonts, cps };
}

/** The width of glyphs, each in its own font. */
function widthOf(gids: readonly number[], fonts: readonly number[], size: number): number {
  let w = 0;
  gids.forEach((g, i) => {
    const f = fontAt(fonts[i]!);
    w += (f.advance(g) * size) / f.unitsPerEm;
  });
  return w;
}

const hex4 = (g: number) => g.toString(16).toUpperCase().padStart(4, "0");
/** A PDF literal string of ASCII text (URIs). */
function asciiLit(s: string): string {
  if (!/^[\x20-\x7e]*$/.test(s)) throw bad("a link must be ASCII after URL encoding");
  return `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;
}
/**
 * A PDF text string in UTF-16BE (document information). The code of `File 1234` ends in sixteen
 * digits, which may read as a number of a person (PR-LD-62). Then it is written in short pieces: a
 * reader ignores the spaces (ISO 32000-1, 7.3.4.3).
 */
function textString(s: string): string {
  const hex = `FEFF${Buffer.from(s, "utf16le").swap16().toString("hex").toUpperCase()}`;
  return `<${holdsAadhaarLike(hex) ? hex.match(/.{1,8}/g)!.join("  ") : hex}>`;
}

/** A check that refuses more numbers than this in a row refuses everything. */
const NUMBER_TRIES = 1000;
const trailerId = (id: string) => `/ID [<${id}> <${id}>]`;
const xmpId = (id: string) =>
  `uuid:${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}`;
/**
 * The number of a file, from its content: 32 hexadecimal digits. About one in 200 holds twelve or
 * sixteen digits that read as an Aadhaar number, and then our own check refuses our own file. Such a
 * number is passed over for the digest of itself (PR-LD-62), so the same content keeps the same number.
 * `refuse` is a product's own check, asked for both forms as they stand in the file (PR-LD-71).
 */
export function pdfFileNumber(digest: string, refuse?: (text: string) => boolean): string {
  let id = digest.slice(0, 32);
  for (let i = 0; i < NUMBER_TRIES; i++) {
    if (
      !holdsAadhaarLike(`${id} ${xmpId(id)}`) &&
      !(refuse && [trailerId(id), xmpId(id)].some((form) => refuse(form)))
    )
      return id;
    id = sha256Hex(id).slice(0, 32);
  }
  throw new OfficeExportError(
    "number_refused",
    `refuseNumber refused ${NUMBER_TRIES} numbers in a row`,
  );
}

const n = (x: number) => (Math.round(x * 100) / 100).toString();
/** A colour as the operands of `rg` and `RG`. */
const rgb = (hex: string) =>
  channels(hex)
    .map((c) => (Math.round(c * 1000) / 1000).toString())
    .join(" ");

/**
 * A structure element of the tagged PDF/A (IPB-06-26). Its kids are elements, marked content (a
 * page index and an MCID) and link annotations (a page index and the link's index on that page).
 */
interface Elem {
  type: string;
  /** Extra entries of the element's dictionary (e.g. the TH scope attribute). */
  attrs?: string;
  kids: Array<Elem | { page: number; mcid: number } | { page: number; link: number }>;
}
/** Where drawn content belongs: a structure element, or an artifact (a table header repeated on a
 * later page, a running header or footer, or a rule: an underline or a cell border). */
type Mark = Elem | "pagination" | "layout" | "header" | "footer";
const isElem = (k: Elem["kids"][number]): k is Elem => "type" in k;

interface Page {
  /** In points; the sides change places on a page that lies across. */
  w: number;
  h: number;
  /** A cover page has no running texts. */
  bare?: boolean;
  ops: string[];
  links: Array<{ rect: [number, number, number, number]; href: string }>;
  /** The structure element of each MCID on the page (tagged only). */
  mcids: Elem[];
  /** The marked-content sequence open on the page (tagged only). */
  open?: Mark | undefined;
  /** The running texts in force on the page (PR-LDC-72). */
  header?: PdfRunningText | undefined;
  footer?: PdfRunningText | undefined;
}

class Layout {
  readonly pages: Page[] = [];
  private y = 0;
  private links = 0;
  private bytes = 0;
  /** Glyphs drawn per font (`fontAt` index), with the code point each one shows (ToUnicode). */
  readonly used = new Map<number, Map<number, number>>();
  /** The structure tree (written only when `tagged`), the open elements, and an override of
   * where text goes (a list label, a repeated table header). */
  readonly root: Elem = { type: "Document", kids: [] };
  private readonly stack: Elem[] = [this.root];
  private override: Mark | undefined;
  private lastLink: { style: Style; elem: Elem; parent: Elem } | undefined;
  /** The running texts that a new page takes, and the page drawn on instead of the last one. */
  private running: { header?: PdfRunningText | undefined; footer?: PdfRunningText | undefined };
  private onPage: number | undefined;
  private across = false;
  /** The size of the running text and of a table's, the space between lines, and the headings' scale. */
  readonly body: number;
  readonly small: number;
  readonly lead: number;
  readonly scale: number;
  constructor(
    private readonly max: number,
    private readonly tagged = false,
    running: { header?: PdfRunningText | undefined; footer?: PdfRunningText | undefined } = {},
    readonly look: ResolvedLook = { face: "sans" },
    orientation: PaperOrientation = "portrait",
  ) {
    this.across = orientation === "landscape";
    this.running = running;
    this.body = look.textSize ?? BODY;
    this.lead = look.lineSpacing ?? LEAD;
    this.scale = this.body / BODY;
    this.small = TABLE_TEXT * this.scale;
    this.newPage();
  }
  private get page(): Page {
    return this.onPage === undefined ? this.pages.at(-1)! : this.pages[this.onPage]!;
  }
  /** The width between the margins of the page that is drawn on. */
  get textWidth(): number {
    return this.page.w - 2 * MARGIN;
  }
  private op(s: string): void {
    this.bytes += s.length + 1;
    if (this.bytes > this.max)
      throw new OfficeExportError("too_large", `the PDF would exceed ${this.max} bytes`);
    this.page.ops.push(s);
  }
  /** An operation inside the marked content of `m` when tagged; as it is otherwise. */
  private mark(m: Mark, s: string): void {
    if (this.tagged && this.page.open !== m) {
      this.close();
      if (m === "layout") this.op("/Artifact BMC");
      else if (m === "pagination") this.op("/Artifact << /Type /Pagination >> BDC");
      else if (m === "header") this.op("/Artifact << /Type /Pagination /Subtype /Header >> BDC");
      else if (m === "footer") this.op("/Artifact << /Type /Pagination /Subtype /Footer >> BDC");
      else {
        const mcid = this.page.mcids.length;
        this.page.mcids.push(m);
        m.kids.push({ page: this.onPage ?? this.pages.length - 1, mcid });
        this.op(`/${m.type} << /MCID ${mcid} >> BDC`);
      }
      this.page.open = m;
    }
    this.op(s);
  }
  /** End the page's open marked-content sequence (tagged only). */
  close(): void {
    if (this.page.open === undefined) return;
    this.op("EMC");
    this.page.open = undefined;
  }
  private get cur(): Elem {
    return this.stack.at(-1)!;
  }
  /** Open a structure element inside the current one. */
  begin(type: string, attrs = ""): Elem {
    const e: Elem = { type, kids: [], ...(attrs ? { attrs } : {}) };
    this.cur.kids.push(e);
    this.stack.push(e);
    return e;
  }
  end(): void {
    this.stack.pop();
  }
  /** Run `f` with the text it draws going to `m` instead of the current element. */
  as(m: Mark | undefined, f: () => void): void {
    const saved = this.override;
    if (m !== undefined) this.override = m;
    f();
    this.override = saved;
  }
  /** The Link element of a run: one per run, inside the element its text goes to. */
  private linkFor(style: Style, parent: Elem): Elem {
    const l = this.lastLink;
    if (l && l.style === style && l.parent === parent && parent.kids.at(-1) === l.elem)
      return l.elem;
    const elem: Elem = { type: "Link", kids: [] };
    parent.kids.push(elem);
    this.lastLink = { style, elem, parent };
    return elem;
  }
  newPage(): void {
    if (this.pages.length >= PDF_MAX_PAGES)
      throw new OfficeExportError("too_many_pages", `at most ${PDF_MAX_PAGES} pages`);
    if (this.pages.length) this.close();
    this.pages.push({ ...this.size(), ops: [], links: [], mcids: [], ...this.running });
    this.y = this.page.h - MARGIN;
  }
  private size(): { w: number; h: number } {
    return this.across ? { w: PAGE_H, h: PAGE_W } : { w: PAGE_W, h: PAGE_H };
  }
  /** The next page lies so; or this one, if nothing is drawn on it yet. */
  lay(orientation: PaperOrientation): void {
    this.across = orientation === "landscape";
    if (!this.atTop) return;
    Object.assign(this.page, this.size());
    this.y = this.page.h - MARGIN;
  }
  /** This page takes no running texts. */
  bare(): void {
    this.page.bare = true;
  }
  /** New running texts from here on: for this page if nothing is drawn on it yet, else the next. */
  setRunning(header: PdfRunningText | undefined, footer: PdfRunningText | undefined): void {
    if (header !== undefined) this.running.header = header;
    if (footer !== undefined) this.running.footer = footer;
    if (this.atTop) Object.assign(this.page, this.running);
  }
  /** Draw each page's running header and footer, now that the page count is known. */
  drawRunning(): void {
    const total = this.pages.length;
    const logo = this.look.logo?.every ? this.look.logo : undefined;
    let named = false;
    this.pages.forEach((p, pi) => {
      if (p.bare) return;
      this.onPage = pi;
      const wide = p.w - 2 * MARGIN;
      let past = 0;
      if (logo) {
        past = this.headLogo(logo, !named) + RUNNING_GAP;
        named = true;
      }
      for (const [which, text, base] of [
        ["header", p.header, p.h - HEADER_DOWN],
        ["footer", p.footer, FOOTER_BASE],
      ] as const) {
        const from = which === "header" ? past : 0;
        if (!text || (!text.left && !text.center && !text.right)) continue;
        const fill = (s: string | undefined) =>
          s
            ? this.pieces(
                [
                  {
                    text: s
                      .replace(/\{page\}/g, String(pi + 1))
                      .replace(/\{pages\}/g, String(total)),
                  },
                ],
                RUNNING_SIZE,
              )
            : [];
        const parts = [fill(text.left), fill(text.center), fill(text.right)];
        const w = parts.map((ps) => ps.reduce((a, q) => a + q.width, 0));
        const [wl, wc, wr] = w as [number, number, number];
        const side = wc ? (wide - wc) / 2 - RUNNING_GAP : wide;
        const fits = wc
          ? wc <= wide && (!(from + wl) || from + wl <= side) && (!wr || wr <= side)
          : from + (wl && wr ? wl + wr + RUNNING_GAP : wl + wr) <= wide;
        if (!fits) throw bad(`the running ${which} on page ${pi + 1} does not fit on one line`);
        const xs = [MARGIN + from, MARGIN + (wide - wc) / 2, MARGIN + wide - wr];
        this.as(which, () =>
          parts.forEach((ps, i) => {
            let cx = xs[i]!;
            for (const q of ps) {
              this.draw(q, cx, base, RUNNING_SIZE);
              cx += q.width;
            }
          }),
        );
        this.close();
      }
    });
    this.onPage = undefined;
  }
  /**
   * The logo in the head of the page drawn on, and the line under it; answers its width. A screen
   * reader hears it once, before the text of the document.
   */
  private headLogo(l: NonNullable<ResolvedLook["logo"]>, first: boolean): number {
    const wide = this.textWidth;
    const k = Math.min(l.points / l.height, wide / 2 / l.width);
    const [w, h] = [l.width * k, l.height * k];
    // Its middle at the middle of the running text.
    const y = this.page.h - HEADER_DOWN + RUNNING_SIZE * 0.35 - h / 2;
    let to: Mark = "header";
    if (first) {
      const box = [MARGIN, y, MARGIN + w, y + h].map(n).join(" ");
      to = {
        type: "Figure",
        attrs: `/Alt ${textString(l.alt)} /A << /O /Layout /BBox [${box}] /Placement /Block >>`,
        kids: [],
      };
      this.root.kids.unshift(to);
    }
    this.mark(to, `q ${n(w)} 0 0 ${n(h)} ${n(MARGIN)} ${n(y)} cm /Logo Do Q`);
    if (this.look.colour) this.rule(this.page.h - MARGIN + 12);
    this.close();
    return w;
  }
  /** A line across the text in the look's colour. */
  private rule(y: number): void {
    this.mark(
      "layout",
      `q ${rgb(this.look.colour!)} RG 1 w ${n(MARGIN)} ${n(y)} m ${n(MARGIN + this.textWidth)} ${n(y)} l S Q`,
    );
  }
  get atTop(): boolean {
    return this.y === this.page.h - MARGIN;
  }
  /** Start a new page unless `h` points still fit. */
  ensure(h: number): void {
    if (this.y - h < MARGIN && !this.atTop) this.newPage();
  }
  gap(h: number): void {
    this.y -= h;
  }
  room(): number {
    return this.y - MARGIN;
  }

  /** Lay out runs from `x` within `width`; returns the height used. */
  runs(
    pieces: Piece[],
    x: number,
    width: number,
    size: number,
    prefix?: Piece,
    label?: Elem,
  ): void {
    const lines = wrap(pieces, width, size);
    const lead = size * this.lead;
    lines.forEach((line, i) => {
      this.ensure(lead);
      this.y -= lead;
      if (i === 0 && prefix)
        this.as(label, () =>
          this.draw(prefix, x - INDENT * 0.75, this.y + lead - size * 1.1, size),
        );
      let cx = x;
      for (const p of line) {
        this.draw(p, cx, this.y + lead - size * 1.1, size);
        cx += p.width;
      }
    });
  }

  /** One piece at a baseline, one text object per run of glyphs in the same font. */
  draw(p: Piece, x: number, base: number, size: number): void {
    if (!p.gids.length) return;
    let target = this.override ?? this.cur;
    const link =
      p.style.href !== undefined && typeof target === "object"
        ? this.linkFor(p.style, target)
        : undefined;
    if (link) target = link;
    let cx = x;
    for (let i = 0; i < p.gids.length;) {
      const f = p.fonts[i]!;
      let j = i;
      while (j < p.gids.length && p.fonts[j] === f) j++;
      const gids = p.gids.slice(i, j);
      const used = this.used.get(f) ?? new Map<number, number>();
      this.used.set(f, used);
      gids.forEach((g, k) => used.set(g, p.cps[i + k]!));
      const shown = `BT /F${f + 1} ${n(size)} Tf ${n(cx)} ${n(base)} Td <${gids.map(hex4).join("")}> Tj ET`;
      this.mark(target, p.style.coloured ? `q ${rgb(this.look.colour!)} rg ${shown} Q` : shown);
      cx += widthOf(gids, p.fonts.slice(i, j), size);
      i = j;
    }
    if (p.style.underline || p.style.href)
      this.mark(
        "layout",
        `${n(size / 18)} w ${n(x)} ${n(base - 1.5)} m ${n(x + p.width)} ${n(base - 1.5)} l S`,
      );
    if (p.style.href) {
      if (++this.links > DOCX_MAX_LINKS)
        throw new OfficeExportError("too_many_links", `at most ${DOCX_MAX_LINKS} hyperlinks`);
      this.page.links.push({ rect: [x, base - 3, x + p.width, base + size], href: p.style.href });
      link?.kids.push({ page: this.pages.length - 1, link: this.page.links.length - 1 });
    }
  }

  /** Runs as pieces in the look's face. */
  pieces(runs: readonly DocxRun[], size = this.body, coloured = false): Piece[] {
    return piecesOf(runs, size, {
      ...(this.look.face === "sans" ? {} : { face: this.look.face }),
      ...(coloured && this.look.colour ? { coloured: true } : {}),
    });
  }

  /** The logo at the top of the first page, and a line under it in the look's colour. */
  drawLogo(cover = false): void {
    const l = this.look.logo;
    if (!l || (l.every && !cover)) return;
    const points = l.every ? 2 * l.points : l.points;
    const k = Math.min(points / l.height, this.textWidth / l.width);
    const [w, h] = [l.width * k, l.height * k];
    this.y -= h;
    const box = [MARGIN, this.y, MARGIN + w, this.y + h].map(n).join(" ");
    const figure = this.begin(
      "Figure",
      `/Alt ${textString(l.alt)} /A << /O /Layout /BBox [${box}] /Placement /Block >>`,
    );
    this.mark(figure, `q ${n(w)} 0 0 ${n(h)} ${n(MARGIN)} ${n(this.y)} cm /Logo Do Q`);
    this.end();
    this.y -= 8;
    if (this.look.colour) this.rule(this.y);
    this.y -= 12;
  }

  /** The first page by itself. */
  cover(c: ReturnType<typeof coverOf>): void {
    this.bare();
    this.y = Math.min(this.y, this.page.h * 0.62);
    const part = (text: string, size: number, bold: boolean, coloured: boolean, after: number) => {
      this.begin("P");
      this.runs(this.pieces([{ text, bold }], size, coloured), MARGIN, this.textWidth, size);
      this.end();
      this.gap(after);
    };
    part(c.title, 28 * this.scale, true, true, 8);
    if (c.subtitle) part(c.subtitle, 14 * this.scale, false, false, 8);
    if (this.look.colour) this.rule(this.y);
    this.gap(16);
    for (const l of c.lines) part(l, 11 * this.scale, false, false, 2);
    // A long title on a page that lies across can need a second page: it has no running texts too.
    this.bare();
    this.newPage();
  }

  /** A status: a bar with a pattern, a sign, the word and what it is about. */
  status(s: StatusBlock): void {
    const { colour, bar, lines: sign } = STATUS_LOOKS[s.tone];
    const size = this.body;
    const lead = size * this.lead;
    const x = MARGIN + 8 + size * 1.5;
    const text = wrap(
      this.pieces([{ text: s.word, bold: true }, ...(s.note ? [` ${s.note}`] : [])], size),
      this.textWidth - (x - MARGIN),
      size,
    );
    const h = text.length * lead + 6;
    this.ensure(h);
    const [top, end] = [this.y, this.y - h];
    const stroke = (dash: string, at: number, wide: number) =>
      `${dash} 0 d ${n(wide)} w ${n(at)} ${n(end)} m ${n(at)} ${n(top)} l`;
    const bars = {
      solid: `${stroke("[]", MARGIN + 1.5, 3)} S`,
      dashed: `${stroke("[6 3]", MARGIN + 1.5, 3)} S`,
      double: `${stroke("[]", MARGIN + 0.5, 1)} S ${stroke("[]", MARGIN + 3, 1)} S`,
      dotted: `${stroke("[1.5 2.5]", MARGIN + 1.5, 3)} S`,
    }[bar];
    this.mark("layout", `q ${rgb(colour)} RG ${bars} Q`);
    const k = (size * 0.8) / 10;
    const drawn = sign.map(([x1, y1, x2, y2]) => `${x1} ${10 - y1} m ${x2} ${10 - y2} l`).join(" ");
    this.mark(
      "layout",
      `q ${rgb(colour)} RG 1 J 1.5 w ${k.toFixed(4)} 0 0 ${k.toFixed(4)} ${n(MARGIN + 8)} ${n(top - 3 - size * 1.05)} cm ${drawn} S Q`,
    );
    this.begin("P");
    text.forEach((l, i) => {
      let cx = x;
      for (const p of l) {
        this.draw(p, cx, top - 3 - i * lead - size * 1.05, size);
        cx += p.width;
      }
    });
    this.end();
    this.y = end;
  }

  /** A QR code at the left edge, whole on one page together with its caption. */
  qr(q: QrDrawing): void {
    const caption = q.caption ? this.pieces([q.caption], this.small) : [];
    const lines = caption.length ? wrap(caption, TEXT_W, this.small).length : 0;
    this.ensure(q.points + 4 + lines * this.small * this.lead);
    this.y -= q.points;
    const box = [MARGIN, this.y, MARGIN + q.points, this.y + q.points].map(n).join(" ");
    const figure = this.begin(
      "Figure",
      `/Alt ${textString(q.alt)} /A << /O /Layout /BBox [${box}] /Placement /Block >>`,
    );
    // One path in the code's own grid, its first row at the top.
    const k = (q.points / q.modules).toFixed(5);
    this.mark(
      figure,
      `q 0 g ${k} 0 0 -${k} ${n(MARGIN)} ${n(this.y + q.points)} cm ` +
        `${q.runs.map(([x, y, w]) => `${x} ${y} ${w} 1 re`).join(" ")} f Q`,
    );
    this.end();
    this.y -= 4;
    if (!caption.length) return;
    this.begin("P");
    this.runs(caption, MARGIN, TEXT_W, this.small);
    this.end();
  }

  /** A table cell grid: lines of each cell are laid out by the caller's measure. */
  table(header: readonly string[], rows: ReadonlyArray<readonly string[]>, size: number): void {
    const cols = header.length;
    const cw = this.textWidth / cols;
    const lead = size * this.lead;
    const cellLines = (row: readonly string[], bold: boolean) =>
      row.map((c) => wrap(this.pieces([{ text: c, bold }], size), cw - 2 * CELL_PAD, size));
    const head = cellLines(header, true);
    const heightOf = (cells: Piece[][][]) =>
      Math.max(1, ...cells.map((l) => l.length)) * lead + 2 * CELL_PAD;
    const usable = this.page.h - 2 * MARGIN;
    // `cell` is TH or TD; omitted for the header repeated on a later page (an artifact).
    const drawRow = (cells: Piece[][][], cell?: "TH" | "TD") => {
      const h = heightOf(cells);
      const top = this.y;
      if (cell) this.begin("TR");
      cells.forEach((lines, ci) => {
        const x0 = MARGIN + ci * cw;
        if (cell !== "TD" && this.look.headerFill)
          this.mark(
            "layout",
            `q ${rgb(this.look.headerFill)} rg ${n(x0)} ${n(top - h)} ${n(cw)} ${n(h)} re f Q`,
          );
        this.mark("layout", `0.5 w ${n(x0)} ${n(top - h)} ${n(cw)} ${n(h)} re S`);
        if (cell) this.begin(cell, cell === "TH" ? "/A << /O /Table /Scope /Column >>" : "");
        this.as(cell ? undefined : "pagination", () =>
          lines.forEach((line, li) => {
            let cx = x0 + CELL_PAD;
            const base = top - CELL_PAD - li * lead - size * 1.05;
            for (const p of line) {
              this.draw(p, cx, base, size);
              cx += p.width;
            }
          }),
        );
        if (cell) this.end();
      });
      if (cell) this.end();
      this.y -= h;
    };
    if (heightOf(head) * 2 > usable) throw bad("a table header is too tall for a page");
    this.ensure(heightOf(head) + (rows.length ? heightOf(cellLines(rows[0]!, false)) : 0));
    this.begin("THead");
    drawRow(head, "TH");
    this.end();
    this.begin("TBody");
    for (const r of rows) {
      const cells = cellLines(r, false);
      const h = heightOf(cells);
      if (h + heightOf(head) > usable) throw bad("a table row is too tall for a page");
      if (h > this.room()) {
        this.newPage();
        drawRow(head);
      }
      drawRow(cells, "TD");
    }
    this.end();
  }
}

/** Split runs into words (each keeps its trailing space) with their style and width. */
function piecesOf(
  runs: readonly DocxRun[],
  size: number,
  look: Pick<Style, "face" | "coloured">,
): Piece[] {
  const out: Piece[] = [];
  for (const r of runs) {
    const run = typeof r === "string" ? { text: r } : r;
    if (typeof run !== "object" || run === null || typeof run.text !== "string")
      throw bad("a run must be text or { text }");
    const style: Style = {
      bold: run.bold === true,
      italic: run.italic === true,
      underline: run.underline === true,
      ...(run.href !== undefined ? { href: assertHttpsUrl(run.href) } : {}),
      ...look,
    };
    // Line breaks in a run become spaces: a paragraph is one flow of text.
    for (const word of run.text.replace(/\r\n?|\n/g, " ").split(/(?<= )/)) {
      if (!word) continue;
      const g = glyphs(word, style);
      out.push({ ...g, style, width: widthOf(g.gids, g.fonts, size) });
    }
  }
  return out;
}

/** Greedy line breaking; a word wider than the line is broken by characters. */
function wrap(pieces: Piece[], width: number, size: number): Piece[][] {
  const lines: Piece[][] = [[]];
  let used = 0;
  const push = (p: Piece) => {
    const last = p.cps.length - (p.cps.at(-1) === 32 ? 1 : 0);
    const visible = widthOf(p.gids.slice(0, last), p.fonts, size);
    if (used > 0 && used + visible > width) {
      lines.push([]);
      used = 0;
    }
    if (visible > width) {
      // Break an over-long word into chunks that fit.
      let chunk: Piece = { gids: [], fonts: [], cps: [], style: p.style, width: 0 };
      p.gids.forEach((g, i) => {
        const next = widthOf([...chunk.gids, g], [...chunk.fonts, p.fonts[i]!], size);
        if (chunk.gids.length && next > width) {
          lines.at(-1)!.push(chunk);
          lines.push([]);
          used = 0;
          chunk = { gids: [], fonts: [], cps: [], style: p.style, width: 0 };
        }
        chunk.gids.push(g);
        chunk.fonts.push(p.fonts[i]!);
        chunk.cps.push(p.cps[i]!);
        chunk.width = widthOf(chunk.gids, chunk.fonts, size);
      });
      lines.at(-1)!.push(chunk);
      used = chunk.width;
      return;
    }
    const w = widthOf(p.gids, p.fonts, size);
    lines.at(-1)!.push({ ...p, width: w });
    used += w;
  };
  for (const p of pieces) push(p);
  return lines.filter((l, i) => l.length || i === 0);
}

function listItems(
  layout: Layout,
  items: readonly DocxListItem[],
  numbered: boolean,
  level: number,
): void {
  layout.begin("L", numbered ? "/A << /O /List /ListNumbering /Decimal >>" : "");
  items.forEach((item, i) => {
    const runs = Array.isArray(item) ? item : (item as { runs: readonly DocxRun[] }).runs;
    const nested = Array.isArray(item) ? undefined : (item as { items?: unknown }).items;
    if (!Array.isArray(runs)) throw bad("a list item needs runs");
    const marker = numbered ? `${i + 1}.` : level === 0 ? "•" : "-";
    const [prefix] = layout.pieces([marker]);
    const x = MARGIN + INDENT * (level + 1);
    layout.begin("LI");
    const label = layout.begin("Lbl");
    layout.end();
    layout.begin("LBody");
    layout.runs(
      layout.pieces(runs),
      x,
      layout.textWidth - INDENT * (level + 1),
      layout.body,
      prefix,
      label,
    );
    if (nested !== undefined) {
      if (level > 0) throw bad("lists nest one level only");
      if (!Array.isArray(nested)) throw bad("nested items must be an array");
      listItems(layout, nested as DocxListItem[], numbered, level + 1);
    }
    layout.end();
    layout.end();
  });
  layout.end();
}

export interface QrDrawing {
  /** The edge in modules, the empty border counted in. */
  modules: number;
  points: number;
  runs: ReturnType<typeof qrRuns>;
  caption?: string;
  alt: string;
}
/** The most QR codes of one document: each takes a moment to work out, and nothing else runs then. */
export const QR_MAX_CODES = 100;
export function limitQrs(doc: PdfQrDocument): void {
  if (doc.blocks.reduce((n, b) => n + (b?.type === "qr" ? 1 : 0), 0) > QR_MAX_CODES)
    throw new OfficeExportError("qr_invalid", `at most ${QR_MAX_CODES} QR codes in a document`);
}
/** A QR block, checked and worked out; both the PDF and the HTML page draw this. */
export function qrOf(b: PdfQrBlock): QrDrawing {
  const invalid = (why: string) => new OfficeExportError("qr_invalid", why);
  for (const [k, v] of [
    ["caption", b.caption],
    ["alt", b.alt],
  ] as const)
    if (v !== undefined && (typeof v !== "string" || !v.trim() || v.length > 500))
      throw invalid(`a QR code's ${k} is text of 1 to 500 characters`);
  const drawn = qrModules(b.text);
  const modules = drawn.length + 2 * QR_QUIET;
  const points = b.points ?? modules * QR_MODULE;
  if (typeof points !== "number" || !(points <= TEXT_W))
    throw invalid(`a QR code is at most ${Math.floor(TEXT_W)} points wide`);
  if (points < modules * QR_MODULE_MIN)
    throw invalid(
      `this QR code needs at least ${Math.ceil(modules * QR_MODULE_MIN)} points to be read from paper`,
    );
  return {
    modules,
    points,
    runs: qrRuns(drawn),
    ...(b.caption ? { caption: b.caption } : {}),
    alt: b.alt ?? b.caption ?? "QR code",
  };
}

function block(layout: Layout, b: PdfBlock | PdfQrBlock): void {
  if (typeof b !== "object" || b === null) throw bad("a block must be an object");
  switch (b.type) {
    case "heading": {
      if (![1, 2, 3, 4, 5, 6].includes(b.level)) throw bad("a heading level is 1 to 6");
      if (typeof b.text !== "string") throw bad("a heading needs text");
      const size = HEADING_SIZES[b.level - 1]! * layout.scale;
      layout.ensure(size * layout.lead * 2);
      if (!layout.atTop) layout.gap(size * 0.5);
      layout.begin(`H${b.level}`);
      layout.runs(
        layout.pieces([{ text: b.text, bold: true }], size, true),
        MARGIN,
        layout.textWidth,
        size,
      );
      layout.end();
      layout.gap(size * 0.25);
      return;
    }
    case "paragraph":
      if (!Array.isArray(b.runs)) throw bad("a paragraph needs runs");
      layout.begin("P");
      layout.runs(layout.pieces(b.runs), MARGIN, layout.textWidth, layout.body);
      layout.end();
      layout.gap(layout.body * 0.5);
      return;
    case "bulletList":
    case "numberedList":
      if (!Array.isArray(b.items)) throw bad("a list needs items");
      listItems(layout, b.items, b.type === "numberedList", 0);
      layout.gap(layout.body * 0.5);
      return;
    case "table": {
      if (!Array.isArray(b.header) || !b.header.length) throw bad("a table needs a header row");
      if (b.header.length > DOCX_MAX_TABLE_COLUMNS)
        throw bad(`a table has at most ${DOCX_MAX_TABLE_COLUMNS} columns`);
      if (!Array.isArray(b.rows)) throw bad("a table needs rows");
      for (const r of b.rows)
        if (!Array.isArray(r) || r.length !== b.header.length)
          throw bad("every table row has as many cells as the header");
      for (const c of [...b.header, ...b.rows.flat()])
        if (typeof c !== "string") throw bad("table cells are text");
      layout.begin("Table");
      layout.table(b.header, b.rows, layout.small);
      layout.end();
      layout.gap(layout.body * 0.5);
      return;
    }
    case "qr":
      layout.qr(qrOf(b));
      layout.gap(layout.body * 0.5);
      return;
    case "status":
      layout.status(statusOf(b));
      layout.gap(layout.body * 0.5);
      return;
    case "cover":
      layout.cover(coverOf(b));
      return;
    case "pageBreak": {
      const header = runningOf(b.header, "a page break's header");
      const footer = runningOf(b.footer, "a page break's footer");
      const lies = orientationOf(b.orientation);
      if (!layout.atTop) layout.newPage();
      if (lies) layout.lay(lies);
      layout.setRunning(header, footer);
      return;
    }
    default:
      throw bad(`unknown block type ${JSON.stringify((b as { type?: unknown }).type)}`);
  }
}

/** A Flate-compressed stream object. */
function stream(dict: string, data: Buffer): Buffer {
  const z = deflateSync(data, { level: 9 });
  return Buffer.concat([
    Buffer.from(`<< ${dict} /Length ${z.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
    z,
    Buffer.from("\nendstream", "latin1"),
  ]);
}

/**
 * Embed a bundled font whole as a Type0 font over a CIDFontType2 (Identity-H, CID = glyph id),
 * with the widths and a ToUnicode map of the glyphs used; returns the Type0 font's object number.
 */
function embedFont(
  add: (body: Buffer | string) => number,
  f: TrueTypeFont,
  used: ReadonlyMap<number, number>,
): number {
  const k = 1000 / f.unitsPerEm;
  const gids = [...used.keys()].sort((a, b) => a - b);
  const file = add(stream(`/Length1 ${f.bytes.length}`, f.bytes));
  const flags = 32 + (f.italicAngle !== 0 ? 64 : 0);
  const descriptor = add(
    `<< /Type /FontDescriptor /FontName /${f.postScriptName} /Flags ${flags} ` +
      `/FontBBox [${f.bbox.map((v) => Math.round(v * k)).join(" ")}] /ItalicAngle ${f.italicAngle} ` +
      `/Ascent ${Math.round(f.ascent * k)} /Descent ${Math.round(f.descent * k)} ` +
      `/CapHeight ${Math.round(f.capHeight * k)} /StemV 80 /FontFile2 ${file} 0 R >>`,
  );
  const widths = gids.map((g) => `${g} [${Math.round(f.advance(g) * k)}]`).join(" ");
  const cid = add(
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${f.postScriptName} ` +
      `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
      `/FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /DW 1000 /W [${widths}] >>`,
  );
  const map = gids.map((g) => {
    const u = Buffer.from(String.fromCodePoint(used.get(g)!), "utf16le").swap16();
    return `<${hex4(g)}> <${u.toString("hex").toUpperCase()}>`;
  });
  const chunks: string[] = [];
  for (let i = 0; i < map.length; i += 100) {
    const part = map.slice(i, i + 100);
    chunks.push(`${part.length} beginbfchar\n${part.join("\n")}\nendbfchar`);
  }
  const cmap =
    "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
    "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" +
    "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n" +
    chunks.join("\n") +
    "\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend";
  const toUnicode = add(stream("", Buffer.from(cmap, "latin1")));
  return add(
    `<< /Type /Font /Subtype /Type0 /BaseFont /${f.postScriptName} /Encoding /Identity-H ` +
      `/DescendantFonts [${cid} 0 R] /ToUnicode ${toUnicode} 0 R >>`,
  );
}

/** A PDF date, D:YYYYMMDDHHmmSSZ. */
function pdfDate(d: Date): string {
  return `D:${d.toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`;
}
/** The same instant as `pdfDate`, in the XMP form (whole seconds, UTC). */
function xmpDate(d: Date): string {
  return `${d.toISOString().slice(0, 19)}Z`;
}

/** The bundled sRGB profile of the PDF/A output intent (`icc/ICC.md`), read once. */
let srgb: Buffer | undefined;
function srgbProfile(): Buffer {
  srgb ??= readFileSync(new URL("../icc/sRGB-v2-magic.icc", import.meta.url));
  return srgb;
}

/** What the PDF/A options resolve to; `undefined` for plain PDF. */
interface PdfA {
  lang: string;
  ua: boolean;
}
function pdfaOf(doc: PdfQrDocument, o: PdfOptions): PdfA | undefined {
  if (o.pdfa === undefined) {
    if (o.pdfua) throw new OfficeExportError("pdfa_invalid", "pdfua needs pdfa");
    return undefined;
  }
  if (o.pdfa !== "2b") throw new OfficeExportError("pdfa_invalid", 'pdfa is "2b"');
  const lang = o.lang ?? "en";
  if (typeof lang !== "string" || !PDF_LANG_TAG.test(lang))
    throw new OfficeExportError("pdfa_invalid", "lang is a BCP 47 tag");
  for (const [k, v] of [
    ["title", doc.title],
    ["creator", o.creator],
  ] as const)
    if (v !== undefined && dropInvalidXml(v) !== v)
      throw bad(`the ${k} has characters XMP metadata cannot carry`);
  const ua = o.pdfua === true;
  if (ua) {
    if (!doc.title?.trim()) throw bad("PDF/UA needs a title");
    let last = 0;
    for (const b of doc.blocks)
      if (typeof b === "object" && b !== null && b.type === "heading") {
        if (b.level > last + 1)
          throw bad(
            `PDF/UA headings start at level 1 and skip no level (H${b.level} after H${last})`,
          );
        last = b.level;
      }
  }
  return { lang, ua };
}

/** The XMP metadata packet of a PDF/A file: every entry from the document and `created`. */
function xmp(doc: PdfQrDocument, o: PdfOptions, a: PdfA, created: Date, id: string): Buffer {
  const date = xmpDate(created);
  const uuid = xmpId(id);
  const props = [
    "<pdfaid:part>2</pdfaid:part>",
    "<pdfaid:conformance>B</pdfaid:conformance>",
    ...(a.ua ? ["<pdfuaid:part>1</pdfuaid:part>"] : []),
    "<dc:format>application/pdf</dc:format>",
    ...(doc.title !== undefined
      ? [
          `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlText(doc.title)}</rdf:li></rdf:Alt></dc:title>`,
        ]
      : []),
    `<dc:language><rdf:Bag><rdf:li>${a.lang}</rdf:li></rdf:Bag></dc:language>`,
    `<xmp:CreateDate>${date}</xmp:CreateDate>`,
    `<xmp:ModifyDate>${date}</xmp:ModifyDate>`,
    `<xmp:MetadataDate>${date}</xmp:MetadataDate>`,
    ...(o.creator !== undefined
      ? [`<xmp:CreatorTool>${xmlText(o.creator)}</xmp:CreatorTool>`]
      : []),
    "<pdf:Producer>Infrabyx export</pdf:Producer>",
    `<xmpMM:DocumentID>${uuid}</xmpMM:DocumentID>`,
    `<xmpMM:InstanceID>${uuid}</xmpMM:InstanceID>`,
  ];
  // pdfuaid is not one of PDF/A-2's predefined schemas, so it is described in an extension schema.
  const extension = a.ua
    ? '<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" ' +
      'xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">\n' +
      '<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource">' +
      "<pdfaSchema:schema>PDF/UA Universal Accessibility Schema</pdfaSchema:schema>" +
      "<pdfaSchema:namespaceURI>http://www.aiim.org/pdfua/ns/id/</pdfaSchema:namespaceURI>" +
      "<pdfaSchema:prefix>pdfuaid</pdfaSchema:prefix>" +
      '<pdfaSchema:property><rdf:Seq><rdf:li rdf:parseType="Resource">' +
      "<pdfaProperty:name>part</pdfaProperty:name><pdfaProperty:valueType>Integer</pdfaProperty:valueType>" +
      "<pdfaProperty:category>internal</pdfaProperty:category>" +
      "<pdfaProperty:description>Part of ISO 14289 the file conforms to</pdfaProperty:description>" +
      "</rdf:li></rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas>\n</rdf:Description>\n"
    : "";
  const packet =
    '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n' +
    '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" ' +
    (a.ua ? 'xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/" ' : "") +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ' +
    'xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/">\n' +
    props.join("\n") +
    "\n</rdf:Description>\n" +
    extension +
    "</rdf:RDF>\n</x:xmpmeta>\n" +
    '<?xpacket end="r"?>';
  return Buffer.from(packet, "utf8");
}

/** Render `doc` as a PDF file. */
export function toPdf(doc: PdfQrDocument, o: PdfOptions = {}): Buffer {
  if (typeof doc !== "object" || doc === null || !Array.isArray(doc.blocks))
    throw bad("a document needs a blocks array");
  if (doc.blocks.length > DOCX_MAX_BLOCKS)
    throw new OfficeExportError("too_many_blocks", `at most ${DOCX_MAX_BLOCKS} blocks`);
  limitQrs(doc);
  if (doc.title !== undefined && typeof doc.title !== "string") throw bad("the title must be text");
  if (o.creator !== undefined && typeof o.creator !== "string")
    throw bad("the creator must be text");
  if (o.refuseNumber !== undefined && typeof o.refuseNumber !== "function")
    throw bad("refuseNumber is a function");
  const created = createdOf(o);
  const max = maxBytesOf(o);
  const pdfa = pdfaOf(doc, o);
  const header = runningOf(o.header, "the header");
  const footer = runningOf(o.footer, "the footer");
  const layout = new Layout(
    max,
    pdfa !== undefined,
    {
      ...(header ? { header } : {}),
      ...(footer ? { footer } : {}),
    },
    resolveLook(o.look),
    orientationOf(o.orientation),
  );
  layout.drawLogo(coverFirst(doc.blocks));
  for (const b of doc.blocks) block(layout, b);
  layout.close();
  layout.drawRunning();

  // Objects: 1 catalog, 2 pages, then the info, the fonts used, and per page its page, contents
  // and links. PDF/A then adds the structure tree, the output intent and, last, the metadata.
  const objs: Buffer[] = [];
  const add = (body: Buffer | string) => {
    objs.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
    return objs.length;
  };
  add(""); // catalog, filled below
  add(""); // pages, filled below
  const info: string[] = [`/Producer (Infrabyx export)`, `/CreationDate (${pdfDate(created)})`];
  if (pdfa) info.push(`/ModDate (${pdfDate(created)})`);
  if (doc.title !== undefined) info.push(`/Title ${textString(doc.title)}`);
  if (o.creator !== undefined) info.push(`/Creator ${textString(o.creator)}`);
  const infoId = add(`<< ${info.join(" ")} >>`);
  const fontRefs: string[] = [];
  for (const [idx, used] of [...layout.used].sort((a, b) => a[0] - b[0]))
    fontRefs.push(`/F${idx + 1} ${embedFont(add, fontAt(idx), used)} 0 R`);
  const fonts = fontRefs.join(" ");
  const logo = layout.look.logo;
  let logoId = 0;
  if (logo) {
    const picture = `/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /BitsPerComponent 8`;
    const mask = logo.mask ? add(stream(`${picture} /ColorSpace /DeviceGray`, logo.mask)) : 0;
    const dict =
      `${picture} /ColorSpace /${logo.grey ? "DeviceGray" : "DeviceRGB"}` +
      (mask ? ` /SMask ${mask} 0 R` : "");
    logoId = add(
      logo.dots
        ? stream(dict, logo.dots)
        : Buffer.concat([
            Buffer.from(
              `<< ${dict} /Filter /DCTDecode /Length ${logo.bytes.length} >>\nstream\n`,
              "latin1",
            ),
            logo.bytes,
            Buffer.from("\nendstream", "latin1"),
          ]),
    );
  }
  const kids: number[] = [];
  // Per page, the object numbers of its link annotations (PDF/A: their OBJR and StructParent).
  const annots: number[][] = [];
  let parentKey = layout.pages.length;
  layout.pages.forEach((p, pi) => {
    const stream = deflateSync(Buffer.from(p.ops.join("\n"), "latin1"), { level: 9 });
    const pageId = objs.length + 1;
    const contentsId = pageId + 1;
    const linkIds = p.links.map((_, i) => contentsId + 1 + i);
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.w)} ${n(p.h)}] ` +
        `/Resources << /Font << ${fonts} >>${logoId && (pi === 0 || logo?.every) ? ` /XObject << /Logo ${logoId} 0 R >>` : ""} >> /Contents ${contentsId} 0 R` +
        (linkIds.length ? ` /Annots [${linkIds.map((id) => `${id} 0 R`).join(" ")}]` : "") +
        (pdfa ? ` /StructParents ${pi} /Tabs /S` : "") +
        " >>",
    );
    add(
      Buffer.concat([
        Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
        stream,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
    for (const l of p.links)
      add(
        `<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(n).join(" ")}] /Border [0 0 0] ` +
          (pdfa ? `/F 4 /StructParent ${parentKey++} /Contents ${textString(l.href)} ` : "") +
          `/A << /S /URI /URI ${asciiLit(l.href)} >> >>`,
      );
    kids.push(pageId);
    annots.push(linkIds);
  });
  let catalog = "<< /Type /Catalog /Pages 2 0 R >>";
  if (pdfa) {
    // The structure tree: elements in reading order, numbered before they are written so that
    // parents and kids can refer to each other.
    const elems: Elem[] = [];
    const parentOf = new Map<Elem, Elem>();
    const walk = (e: Elem) => {
      elems.push(e);
      for (const k of e.kids)
        if (isElem(k)) {
          parentOf.set(k, e);
          walk(k);
        }
    };
    walk(layout.root);
    const rootId = add(""); // StructTreeRoot, filled below
    const idOf = new Map(elems.map((e, i) => [e, rootId + 1 + i]));
    const ref = (e: Elem) => `${idOf.get(e)} 0 R`;
    const linkOf: Elem[] = [];
    for (const e of elems) {
      const k = e.kids.map((kid) => {
        if (isElem(kid)) return ref(kid);
        if ("mcid" in kid) return `<< /Type /MCR /Pg ${kids[kid.page]} 0 R /MCID ${kid.mcid} >>`;
        const obj = annots[kid.page]![kid.link]!;
        linkOf[obj] = e;
        return `<< /Type /OBJR /Pg ${kids[kid.page]} 0 R /Obj ${obj} 0 R >>`;
      });
      const parent = parentOf.get(e);
      add(
        `<< /Type /StructElem /S /${e.type} /P ${parent ? ref(parent) : `${rootId} 0 R`}` +
          `${e.attrs ? ` ${e.attrs}` : ""} /K [${k.join(" ")}] >>`,
      );
    }
    // The parent tree: per page, the element of each MCID; per link annotation, its Link element.
    const nums: string[] = layout.pages.map(
      (p, pi) => `${pi} ${add(`[${p.mcids.map(ref).join(" ")}]`)} 0 R`,
    );
    annots.flat().forEach((obj, i) => nums.push(`${layout.pages.length + i} ${ref(linkOf[obj]!)}`));
    const parentTree = add(`<< /Nums [${nums.join(" ")}] >>`);
    objs[rootId - 1] = Buffer.from(
      `<< /Type /StructTreeRoot /K ${ref(layout.root)} /ParentTree ${parentTree} 0 R ` +
        `/ParentTreeNextKey ${parentKey} >>`,
      "latin1",
    );
    const profile = add(stream("/N 3", srgbProfile()));
    const intent = add(
      "<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB IEC61966-2.1) " +
        `/RegistryName (http://www.color.org) /Info (sRGB IEC61966-2.1) /DestOutputProfile ${profile} 0 R >>`,
    );
    // The metadata is the last object, written once the content digest is known.
    const metadataId = objs.length + 1;
    catalog =
      `<< /Type /Catalog /Pages 2 0 R /Metadata ${metadataId} 0 R /OutputIntents [${intent} 0 R] ` +
      `/StructTreeRoot ${rootId} 0 R /MarkInfo << /Marked true >> /Lang ${asciiLit(pdfa.lang)}` +
      (doc.title !== undefined ? " /ViewerPreferences << /DisplayDocTitle true >>" : "") +
      " >>";
  }
  objs[0] = Buffer.from(catalog, "latin1");
  objs[1] = Buffer.from(
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`,
    "latin1",
  );

  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = parts[0]!.length;
  const offsets: number[] = [];
  const write = (body: Buffer, i: number) => {
    offsets.push(offset);
    const chunk = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`, "latin1"),
      body,
      Buffer.from("\nendobj\n", "latin1"),
    ]);
    parts.push(chunk);
    offset += chunk.length;
  };
  objs.forEach(write);
  // The content digest: every byte before the metadata, which is itself derived from the digest.
  const bodyHash = pdfFileNumber(sha256Hex(Buffer.concat(parts)), o.refuseNumber);
  if (pdfa) {
    // Uncompressed, so that any reader finds the packet.
    const meta = xmp(doc, o, pdfa, created, bodyHash);
    const body = Buffer.concat([
      Buffer.from(`<< /Type /Metadata /Subtype /XML /Length ${meta.length} >>\nstream\n`, "latin1"),
      meta,
      Buffer.from("\nendstream", "latin1"),
    ]);
    write(body, add(body) - 1);
  }
  const xref =
    `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
    offsets.map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoId} 0 R ` +
    `${trailerId(bodyHash)} >>\nstartxref\n${offset}\n%%EOF\n`;
  parts.push(Buffer.from(xref, "latin1"));
  const out = Buffer.concat(parts);
  if (out.length > max)
    throw new OfficeExportError("too_large", `the PDF would exceed ${max} bytes`);
  return out;
}
