// What `toPdf`, `toDocx`, `toOdt` and `blocksToHtml` share beside the plain blocks: running texts
// (PR-LDC-72), a cover page and the block of a status (PR-LDC-90; R1-D-691).
import { OfficeExportError } from "./ooxml.js";

const bad = (why: string) => new OfficeExportError("block_invalid", why);

/**
 * A running header or footer (PR-LDC-72): one line of up to three parts, at the left edge, the
 * centre and the right edge of the text area. `{page}` and `{pages}` stand for the page's number
 * and the document's page count. Each part is text of at most `PDF_RUNNING_MAX` characters with no
 * line break or other control character; an empty part is left out. Parts that would overlap on a
 * page are refused (`block_invalid`).
 */
export interface PdfRunningText {
  left?: string;
  center?: string;
  right?: string;
}
export const PDF_RUNNING_MAX = 200;

export type PaperOrientation = "portrait" | "landscape";
export function orientationOf(v: unknown): PaperOrientation | undefined {
  if (v === undefined || v === "portrait" || v === "landscape") return v;
  throw bad('the orientation is "portrait" or "landscape"');
}

/**
 * The first page by itself: the logo of the look, a title and lines of text, with no running texts.
 * Only the first block of a document may be one. The text after it starts on a new page.
 */
export interface CoverBlock {
  type: "cover";
  /** At most 200 characters. It is no heading: give the text its own. */
  title: string;
  /** At most 300 characters. */
  subtitle?: string;
  /** Up to 12 lines of at most 200 characters, for example the organisation, the period, the day. */
  lines?: readonly string[];
}

/** What a status means. The word is the caller's. */
export type StatusTone = "good" | "attention" | "problem" | "open";
/**
 * One status, never told by colour alone: the caller's word, a sign, and a bar whose pattern differs
 * for each tone (whole, dashed, double, dotted), so that it can be read on a grey print too.
 */
export interface StatusBlock {
  type: "status";
  tone: StatusTone;
  /** For example "Compliant" or "Overdue": at most 60 characters. */
  word: string;
  /** What it is about: at most 500 characters. */
  note?: string;
}

/** Dark enough to be read on white (6.5 to 1 and more). */
export const STATUS_LOOKS: Readonly<
  Record<
    StatusTone,
    {
      colour: string;
      /** The bar, in the words of CSS and ODF, and of Word. */
      bar: "solid" | "dashed" | "double" | "dotted";
      word: "single" | "dashed" | "double" | "dotted";
      /** The sign as a character, and as lines in a square of 10 by 10 with its first row at the top. */
      sign: string;
      lines: ReadonlyArray<readonly [number, number, number, number]>;
    }
  >
> = {
  good: {
    colour: "14532d",
    bar: "solid",
    word: "single",
    sign: "\u2713",
    lines: [
      [1, 5.5, 4, 8.5],
      [4, 8.5, 9, 1.5],
    ],
  },
  attention: {
    colour: "713f12",
    bar: "dashed",
    word: "dashed",
    sign: "!",
    lines: [
      [5, 1, 5, 6.5],
      [5, 8.6, 5, 9],
    ],
  },
  problem: {
    colour: "7f1d1d",
    bar: "double",
    word: "double",
    sign: "\u2715",
    lines: [
      [1.5, 1.5, 8.5, 8.5],
      [1.5, 8.5, 8.5, 1.5],
    ],
  },
  open: {
    colour: "334155",
    bar: "dotted",
    word: "dotted",
    sign: "\u25a1",
    lines: [
      [1.5, 1.5, 8.5, 1.5],
      [8.5, 1.5, 8.5, 8.5],
      [8.5, 8.5, 1.5, 8.5],
      [1.5, 8.5, 1.5, 1.5],
    ],
  },
};

function line(v: unknown, max: number, what: string): string {
  // eslint-disable-next-line no-control-regex
  if (typeof v !== "string" || !v.trim() || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v))
    throw bad(`${what} is one line of text`);
  if ([...v].length > max) throw bad(`${what} is at most ${max} characters`);
  return v.trim();
}

/** A status, checked. */
export function statusOf(b: StatusBlock): StatusBlock {
  if (!Object.hasOwn(STATUS_LOOKS, b.tone))
    throw bad(`the tone of a status is ${Object.keys(STATUS_LOOKS).join(", ")}`);
  return {
    type: "status",
    tone: b.tone,
    word: line(b.word, 60, "the word of a status"),
    ...(b.note === undefined ? {} : { note: line(b.note, 500, "the note of a status") }),
  };
}

/** A cover page, checked. */
export function coverOf(b: CoverBlock): CoverBlock & { lines: readonly string[] } {
  if (b.lines !== undefined && (!Array.isArray(b.lines) || b.lines.length > 12))
    throw bad("a cover page has at most 12 lines");
  return {
    type: "cover",
    title: line(b.title, 200, "the title of a cover page"),
    ...(b.subtitle === undefined
      ? {}
      : { subtitle: line(b.subtitle, 300, "the subtitle of a cover page") }),
    lines: (b.lines ?? []).map((l) => line(l, 200, "a line of a cover page")),
  };
}
/** Refuse a cover page that is not the first block. */
export function coverFirst(blocks: ReadonlyArray<{ type: string }>): boolean {
  blocks.forEach((b, i) => {
    if (i && b?.type === "cover") throw bad("a cover page is the first block");
  });
  return blocks[0]?.type === "cover";
}

/**
 * A running text, checked: an object of `left`, `center` and `right` texts, each at most
 * `PDF_RUNNING_MAX` characters with no control character; empty parts are dropped.
 */
export function runningOf(r: unknown, what: string): PdfRunningText | undefined {
  if (r === undefined) return undefined;
  if (typeof r !== "object" || r === null || Array.isArray(r))
    throw bad(`${what} is an object of left, center and right texts`);
  const out: PdfRunningText = {};
  for (const [k, v] of Object.entries(r)) {
    if (k !== "left" && k !== "center" && k !== "right")
      throw bad(`${what} has only left, center and right`);
    if (typeof v !== "string") throw bad(`${what}'s ${k} is text`);
    if ([...v].length > PDF_RUNNING_MAX)
      throw bad(`${what}'s ${k} is at most ${PDF_RUNNING_MAX} characters`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v))
      throw bad(`${what}'s ${k} is one line with no control character`);
    if (v.trim()) out[k] = v.trim();
  }
  return out;
}
