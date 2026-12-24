// The PDF check of the upload pipeline (IPB-02-44: PDFs checked for JavaScript and launch actions;
// PR-FBX-56, R1-D-292). It parses nothing it could be fooled about: every PDF name anywhere in the
// file is read (strings, comments and stream data included, `#xx` escapes decoded), and so is every
// name in what each stream decodes to (Flate, ASCII85, ASCIIHex and RunLength, in any order, and a
// PNG predictor found from the data's own row structure, whatever the dictionary claims). A name in
// a string can therefore refuse an ordinary file, never pass an active one. Fail closed: an
// encrypted file, an LZW, Crypt or TIFF-predictor stream, too many streams, or decoding past the
// limits is refused.
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { inflateRawSync, inflateSync } from "node:zlib";
import type * as Contract from "@infrabyx/contracts/ports";

// The contract's own values, stated again: this file is also the worker's whole program, and loading
// the contracts there cost more than checking an ordinary file (about 0.2 s each time). The types
// refuse any other name or order; `pdf-worker.test.ts` holds all three against the contract.
const PDF_ACTIVE_NAMES: typeof Contract.PDF_ACTIVE_NAMES = [
  "JavaScript",
  "JS",
  "Launch",
  "RichMedia",
  "XFA",
  "SubmitForm",
  "ImportData",
];
const PDF_REPORTED_NAMES: typeof Contract.PDF_REPORTED_NAMES = [
  "OpenAction",
  "AA",
  "EmbeddedFile",
  "EmbeddedFiles",
  "URI",
  "GoToR",
  "GoToE",
];
export const PDF_MAX_INFLATED_BYTES = 256 * 1024 * 1024;

export type PdfCheck =
  | { ok: true; active: string[]; reported: string[] }
  | { ok: false; reason: "pdf_unreadable" | "pdf_encrypted" | "inflation_limit" };

/** The most streams one PDF may hold before it is refused as unreadable. */
export const PDF_MAX_STREAMS = 20_000;
/** Decoded streams up to this size are also searched for a PNG predictor's row structure. */
const PREDICTOR_SEARCH_BYTES = 16 * 1024 * 1024;
/** The most bytes undoing predictors may produce for one PDF (bounds the work, never the file). */
const PREDICTOR_MAX_OUTPUT = 512 * 1024 * 1024;
const CHUNK = 64 * 1024 * 1024;

function latin1(b: Uint8Array): string {
  // Chunked: one decode of a very large file can exceed the engine's string limit.
  const parts: string[] = [];
  const d = new TextDecoder("latin1");
  for (let i = 0; i < b.length; i += CHUNK) parts.push(d.decode(b.subarray(i, i + CHUNK)));
  return parts.join("");
}

/** Every PDF name in `b` (Latin-1), `#xx` escapes decoded (PDF 1.7 §7.3.5). */
export function pdfNames(b: Uint8Array | string): Set<string> {
  const text = typeof b === "string" ? b : latin1(b);
  const out = new Set<string>();
  for (const m of text.matchAll(/\/([^\s/<>[\]()%{}]*)/g)) {
    const raw = m[1]!;
    out.add(
      raw.includes("#")
        ? raw.replace(/#([0-9A-Fa-f]{2})/g, (_s, h: string) => String.fromCharCode(parseInt(h, 16)))
        : raw,
    );
  }
  return out;
}

/** The end of a name: white space and the delimiters (PDF 1.7 §7.2.2), as `pdfNames` reads them. */
const NAME_END = new Uint8Array(256);
for (const c of [9, 10, 11, 12, 13, 32, 160]) NAME_END[c] = 1;
for (const c of "/<>[]()%{}") NAME_END[c.charCodeAt(0)] = 1;
/** The names the check asks for, and the longest one can be written: every character as `#xx`. */
const WANTED: ReadonlySet<string> = new Set<string>([
  ...PDF_ACTIVE_NAMES,
  ...PDF_REPORTED_NAMES,
  ...["Encrypt", "LZWDecode", "LZW", "Crypt"],
]);
const WANTED_MAX = 3 * Math.max(...[...WANTED].map((n) => n.length));

/** What a wanted name can begin with: its first letter, or an escape. */
const WANTED_FIRST = new Uint8Array(256);
WANTED_FIRST[0x23] = 1;
for (const n of WANTED) WANTED_FIRST[n.charCodeAt(0)] = 1;

/**
 * Adds the wanted names of `b` to `out`: what `pdfNames` finds, read from the bytes. No copy as text
 * and no list of every name, so a small file that unpacks to a large one costs one pass (PR-LD-26).
 */
export function wantedNames(b: Uint8Array, out: Set<string>): void {
  for (let i = b.indexOf(0x2f); i >= 0;) {
    const start = ++i;
    while (i < b.length && !NAME_END[b[i]!]) i++;
    if (i > start && i - start <= WANTED_MAX && WANTED_FIRST[b[start]!]) {
      const [name] = pdfNames(`/${String.fromCharCode(...b.subarray(start, i))}`);
      if (name && WANTED.has(name)) out.add(name);
    }
    if (b[i] !== 0x2f) i = i < b.length ? b.indexOf(0x2f, i) : -1;
  }
}

class Limit extends Error {}

/** The decode budget of one PDF. */
class Budget {
  left = PDF_MAX_INFLATED_BYTES;
  predicted = PREDICTOR_MAX_OUTPUT;
  take(n: number) {
    this.left -= n;
    if (this.left < 0) throw new Limit();
  }
  predict(n: number) {
    this.predicted -= n;
    if (this.predicted < 0) throw new Limit();
  }
}

/** A zlib stream header (RFC 1950): deflate, and the check bits right. */
const zlibHeader = (d: Uint8Array) =>
  d.length > 2 && (d[0]! & 0x0f) === 8 && d[0]! >> 4 <= 7 && ((d[0]! << 8) | d[1]!) % 31 === 0;

/**
 * Flate data: zlib (the PDF form) behind a valid header, or raw deflate where the stream's own
 * dictionary names Flate (`raw`), as lenient viewers read it. Trying neither elsewhere keeps a file
 * of many small streams cheap to check.
 */
function inflate(data: Uint8Array, budget: Budget, raw: boolean): Uint8Array | null {
  const fns = [...(zlibHeader(data) ? [inflateSync] : []), ...(raw ? [inflateRawSync] : [])];
  for (const fn of fns) {
    try {
      // No per-stream ratio: a blank scanned page compresses far past any; the budget bounds it.
      const out = fn(data, {
        maxOutputLength: Math.max(1, budget.left),
        finishFlush: 2,
      }) as Uint8Array;
      budget.take(out.length);
      return out;
    } catch (e) {
      if (e instanceof Limit) throw e;
      if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw new Limit();
    }
  }
  return null;
}

/** What `\s` matches in Latin-1: white space between the characters of an ASCII filter. */
const BLANK = new Uint8Array(256);
for (const c of [9, 10, 11, 12, 13, 32, 160]) BLANK[c] = 1;
const HEX = new Uint8Array(256).fill(255);
for (let i = 0; i < 16; i++) {
  HEX["0123456789abcdef".charCodeAt(i)] = i;
  HEX["0123456789ABCDEF".charCodeAt(i)] = i;
}

/** ASCIIHexDecode; stops at the first byte that is none, so other data costs almost nothing. */
function asciiHex(data: Uint8Array): Uint8Array | null {
  let digits = 0;
  let end = data.length;
  for (let i = 0; i < data.length; i++) {
    const c = data[i]!;
    if (BLANK[c]) continue;
    if (c === 0x3e) {
      end = i;
      break;
    }
    if (HEX[c] === 255) return null;
    digits++;
  }
  if (digits < 2) return null;
  const out = new Uint8Array(Math.ceil(digits / 2));
  let k = 0;
  for (let i = 0; i < end; i++) {
    const v = HEX[data[i]!]!;
    if (v === 255) continue;
    out[k >> 1]! |= k % 2 ? v : v << 4;
    k++;
  }
  return out;
}

/** ASCII85Decode, in two passes: the first checks the characters and measures the output. */
function ascii85(data: Uint8Array): Uint8Array | null {
  const next = (i: number) => {
    while (i < data.length && BLANK[data[i]!]) i++;
    return i;
  };
  let from = next(0);
  if (data[from] === 0x3c) {
    const t = next(from + 1);
    if (data[t] === 0x7e) from = t + 1;
  }
  let end = data.length;
  let size = 0;
  let group = 0;
  let any = false;
  for (let i = from; i < data.length; i++) {
    const c = data[i]!;
    if (BLANK[c]) continue;
    if (c === 0x7e && data[next(i + 1)] === 0x3e) {
      end = i;
      break;
    }
    if ((c < 0x21 || c > 0x75) && c !== 0x7a) return null;
    any = true;
    if (c === 0x7a && group === 0) size += 4;
    else if (++group === 5) {
      size += 4;
      group = 0;
    }
  }
  if (!any) return null;
  const out = new Uint8Array(size + (group > 1 ? group - 1 : 0));
  let o = 0;
  let v = 0;
  let g = 0;
  const flush = (n: number) => {
    const bytes = [Math.floor(v / 2 ** 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    for (let k = 0; k < n; k++) out[o++] = bytes[k]!;
    v = 0;
    g = 0;
  };
  for (let i = from; i < end; i++) {
    const c = data[i]!;
    if (BLANK[c]) continue;
    if (c === 0x7a && g === 0) {
      o += 4;
      continue;
    }
    v = v * 85 + (c - 33);
    if (++g === 5) flush(4);
  }
  if (g > 1) {
    const n = g - 1;
    for (; g < 5; g++) v = v * 85 + 84;
    flush(n);
  }
  return out;
}

/** RunLengthDecode's output cap; past it the stream is not read. */
const RUN_LENGTH_MAX_OUTPUT = 64 * 1024 * 1024;

/**
 * RunLengthDecode (PDF 1.7 §7.4.5) in two passes: the first measures the output and checks the
 * data, the second fills one byte array (a run with `fill`, a literal with `set`). Every stream is
 * tried with it, so it must stay cheap on large input: a blank scanned page inflates to megabytes of
 * 0xFF, each a two-byte run.
 */
function runLength(data: Uint8Array): Uint8Array | null {
  let size = 0;
  let end = data.length;
  for (let i = 0; i < data.length;) {
    const n = data[i++]!;
    if (n === 128) {
      end = i - 1;
      break;
    }
    if (n < 128) {
      if (i + n + 1 > data.length) return null;
      size += n + 1;
      i += n + 1;
    } else {
      if (i >= data.length) return null;
      size += 257 - n;
      i++;
    }
    if (size > RUN_LENGTH_MAX_OUTPUT) return null;
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (let i = 0; i < end;) {
    const n = data[i++]!;
    // Short runs and literals byte by byte: a native call per two bytes costs more than it saves.
    const len = n < 128 ? n + 1 : 257 - n;
    if (n < 128) {
      if (len > 16) out.set(data.subarray(i, i + len), o);
      else for (let k = 0; k < len; k++) out[o + k] = data[i + k]!;
      i += len;
    } else {
      const v = data[i++]!;
      if (len > 16) out.fill(v, o, o + len);
      else for (let k = 0; k < len; k++) out[o + k] = v;
    }
    o += len;
  }
  return out;
}

/** Undoes one PNG predictor row at `o`; the row above is at `o - row` (nothing above the first). */
function unfilter(
  data: Uint8Array,
  i: number,
  res: Uint8Array,
  o: number,
  row: number,
  bpp: number,
  tag: number,
): void {
  const up = o - row;
  if (tag === 0 || (tag === 2 && up < 0)) {
    if (row > 32) res.set(data.subarray(i, i + row), o);
    else for (let c = 0; c < row; c++) res[o + c] = data[i + c]!;
  } else if (tag === 2) {
    for (let c = 0; c < row; c++) res[o + c] = data[i + c]! + res[up + c]!;
  } else if (tag === 1 || (tag === 4 && up < 0)) {
    // Paeth with nothing above is the byte to the left, as Sub.
    for (let c = 0; c < bpp; c++) res[o + c] = data[i + c]!;
    for (let c = bpp; c < row; c++) res[o + c] = data[i + c]! + res[o + c - bpp]!;
  } else if (tag === 3) {
    for (let c = 0; c < row; c++) {
      const a = c >= bpp ? res[o + c - bpp]! : 0;
      const b = up >= 0 ? res[up + c]! : 0;
      res[o + c] = data[i + c]! + ((a + b) >> 1);
    }
  } else {
    for (let c = 0; c < bpp; c++) res[o + c] = data[i + c]! + res[up + c]!;
    for (let c = bpp; c < row; c++) {
      const a = res[o + c - bpp]!;
      const b = res[up + c]!;
      const d = res[up + c - bpp]!;
      let pa = b - d;
      let pb = a - d;
      let pc = pa + pb;
      if (pa < 0) pa = -pa;
      if (pb < 0) pb = -pb;
      if (pc < 0) pc = -pc;
      res[o + c] = data[i + c]! + (pa <= pb && pa <= pc ? a : pb <= pc ? b : d);
    }
  }
}

/**
 * PNG predictor rows found from the data itself: a stride whose every row starts with a tag byte
 * 0 to 4. Each such stride is undone for every pixel width, so a predicted object stream is read
 * whatever `/Columns`, `/Colors` or `/BitsPerComponent` say. Each result is given to `each` and
 * then written over by the next one, so one result is in memory at a time (PR-LD-26).
 */
function unpredict(data: Uint8Array, budget: Budget, each: (d: Uint8Array) => void): void {
  if (data.length < 4 || data.length > PREDICTOR_SEARCH_BYTES) return;
  let found = 0;
  let buf: Uint8Array | undefined;
  for (let stride = 2; stride <= data.length; stride++) {
    if (data.length % stride !== 0) continue;
    let ok = true;
    let byWidth = false;
    for (let i = 0; i < data.length; i += stride) {
      const tag = data[i]!;
      if (tag > 4) {
        ok = false;
        break;
      }
      if (tag === 1 || tag >= 3) byWidth = true;
    }
    if (!ok) continue;
    const row = stride - 1;
    const rows = data.length / stride;
    for (const bpp of [1, 2, 3, 4, 6, 8]) {
      if (bpp >= stride) continue;
      budget.predict(rows * row);
      buf ??= new Uint8Array(data.length);
      const res = buf.subarray(0, rows * row);
      for (let r = 0; r < rows; r++)
        unfilter(data, r * stride + 1, res, r * row, row, bpp, data[r * stride]!);
      each(res);
      if (++found > 64) return;
      // Rows of None and Up only read the same at every pixel width.
      if (!byWidth) break;
    }
  }
}

/**
 * Gives `each` everything a stream's data can decode to, each stage applied to the last (filter
 * chains, at most three). Depth first, so only the chain being followed is in memory (PR-LD-26).
 */
function decodings(
  data: Uint8Array,
  budget: Budget,
  flateNamed: boolean,
  each: (d: Uint8Array) => void,
  depth = 0,
): void {
  if (depth >= 3) return;
  const follow = (d: Uint8Array) => {
    each(d);
    decodings(d, budget, flateNamed, each, depth + 1);
  };
  const flat = inflate(data, budget, flateNamed || depth > 0);
  if (flat) {
    follow(flat);
    unpredict(flat, budget, follow);
  }
  for (const fn of [ascii85, asciiHex, runLength]) {
    const o = fn(data);
    if (o && o.length) {
      budget.take(o.length);
      follow(o);
    }
  }
}

/**
 * Checks one PDF. `active` lists the always-active names found (`PDF_ACTIVE_NAMES`), `reported`
 * the names ordinary PDFs use (`PDF_REPORTED_NAMES`). Never throws.
 */
export function checkPdf(bytes: Uint8Array): PdfCheck {
  try {
    const text = latin1(bytes);
    const names = new Set<string>();
    wantedNames(bytes, names);
    if (names.has("Encrypt")) return { ok: false, reason: "pdf_encrypted" };
    // Filters this check cannot undo: a stream behind them could hide any name.
    for (const n of ["LZWDecode", "LZW", "Crypt"])
      if (names.has(n)) return { ok: false, reason: "pdf_unreadable" };
    if (/\/Predictor\s+2(?![0-9])/.test(text)) return { ok: false, reason: "pdf_unreadable" };
    const budget = new Budget();
    let streams = 0;
    let examined = 0;
    let prevEnd = 0;
    // Every `stream` keyword, even one inside a string or a comment, up to the next `endstream`.
    // Keywords inside another stream's data overlap it, so the bytes examined are bounded too.
    const re = /stream\r?\n/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (++streams > PDF_MAX_STREAMS) return { ok: false, reason: "pdf_unreadable" };
      const start = m.index + m[0].length;
      let end = text.indexOf("endstream", start);
      if (end < 0) end = text.length;
      examined += end - start;
      if (examined > 2 * bytes.length + 16 * 1024 * 1024)
        return { ok: false, reason: "pdf_unreadable" };
      // The dictionary before the keyword, back to the previous object or stream end (searched
      // only since the last stream, so the whole loop stays linear), for whether to try raw
      // deflate.
      const gap = text.slice(Math.min(prevEnd, m.index), m.index);
      const dictFrom = Math.max(gap.lastIndexOf("endobj"), gap.lastIndexOf("endstream"), 0);
      const flateNamed = /\/Fl(ateDecode)?\b/.test(gap.slice(dictFrom));
      prevEnd = Math.max(prevEnd, end);
      decodings(bytes.subarray(start, end), budget, flateNamed, (d) => {
        wantedNames(d, names);
      });
      if (end === text.length) break;
    }
    const active = PDF_ACTIVE_NAMES.filter((n) => names.has(n));
    const reported = PDF_REPORTED_NAMES.filter((n) => names.has(n));
    return { ok: true, active, reported };
  } catch (e) {
    return { ok: false, reason: e instanceof Limit ? "inflation_limit" : "pdf_unreadable" };
  }
}

// ---- worker entry (`pdf-worker.ts`) -------------------------------------------------------------

export const PDF_CHECK_WORKER_TASK = "infrabyx-pdf-check";
const job = workerData as { task?: unknown; bytes?: ArrayBuffer } | null;
if (!isMainThread && parentPort && job?.task === PDF_CHECK_WORKER_TASK && job.bytes)
  parentPort.postMessage(checkPdf(new Uint8Array(job.bytes)));
