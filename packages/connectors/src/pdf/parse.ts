// The bounded PDF text parser behind the `pdf-text` adapter (IPB-01 PDF; PR-LDC-39, R1-D-160;
// threat model §3.129). It runs inside a `worker_thread` that `text.ts` starts with resource limits
// and terminates on its deadline; this file is also that worker's entry point (the block at the end).
//
// No dependency, and nothing but `node:` imports, so the worker loads it alone. Read in this order:
//   * Structure: `startxref`, classic cross-reference tables and cross-reference streams (with the
//     PNG predictors they use), `/Prev` chains, object streams and the page tree. A file whose
//     cross-reference data cannot be read is indexed by scanning for `n g obj` instead.
//   * Streams: FlateDecode, ASCII85Decode and ASCIIHexDecode, in any order. Inflated with
//     `node:zlib` and capped per stream (the smaller of the stream limit and the ratio limit) and in
//     total. A content stream with another filter leaves its page `needsOcr`; a structural stream
//     with another filter is refused.
//   * Text: Tj, TJ, ' and " inside BT/ET, in content-stream order, or sorted by place on request.
//     Each text's place on the page comes from Tm and the `cm`, `q` and `Q` around it (PR-LD-26):
//     off the line of the last text by over half the font size, or in another direction, it is on
//     a new line; ahead of or behind where the last text ended (from the font's widths) it is a new
//     word. Marked content with /ActualText replaces its glyphs. Form XObjects are followed, images
//     and inline images skipped. Glyphs map through the font's ToUnicode CMap (bfchar, bfrange),
//     else its encoding (WinAnsi by default, Standard, Differences with glyph names). Where the map
//     and a name in Differences say different things, the name is taken and the page is `needsOcr`.
//   * Refused: an `/Encrypt` dictionary (`IPB-SEC-010`, encrypted), anything malformed beyond repair
//     (`IPB-SEC-010`), and every limit (`IPB-SEC-013`). Actions (JavaScript, Launch), embedded files,
//     annotations and the name tree are never read: only the catalog's `/Pages` is followed, so
//     nothing in the file is executed, fetched or opened. Error details never quote the file.
//
// TypeScript here is erasable syntax only (no enums, namespaces or parameter properties), so Node
// can run the source as a worker in tests; the build emits plain JavaScript beside it.
import { deflateSync, inflateSync, constants as zlibConstants } from "node:zlib";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import type { BundleJob } from "./bundle-core.js";
import type { MarkJob } from "./mark-core.js";

export interface PdfParseLimits {
  maxFileBytes: number;
  maxPages: number;
  maxObjects: number;
  maxDepth: number;
  maxStreamBytes: number;
  maxTotalInflateBytes: number;
  maxRatio: number;
  maxTextChars: number;
  /** The order of a page's text: as it is drawn (the default), or by its place on the page. */
  order?: "drawn" | "position";
}

export interface ParsedPdfPage {
  index: number;
  text: string;
  needsOcr: boolean;
}

export interface ParsedPdf {
  pages: ParsedPdfPage[];
  pageCount: number;
  truncated: boolean;
}

export type PdfRefusalCode = "IPB-SEC-010" | "IPB-SEC-013";

/** A refusal: the code and reason the adapter turns into a `PortError`. Never quotes the file. */
export class PdfRefusal extends Error {
  readonly code: PdfRefusalCode;
  readonly reason: string;
  /** Which of several files, counted from 0. */
  file?: number;
  constructor(code: PdfRefusalCode, reason: string, detail: string) {
    super(detail);
    this.code = code;
    this.reason = reason;
  }
}

const limit = (detail: string): PdfRefusal => new PdfRefusal("IPB-SEC-013", "limit", detail);
const malformed = (detail: string): PdfRefusal =>
  new PdfRefusal("IPB-SEC-010", "malformed", detail);

/** Inflated streams this small are not held to the ratio limit (tiny streams compress well). */
const RATIO_FLOOR = 64 * 1024;
/** Operands kept before an operator; a longer run is not a valid content stream. */
const MAX_OPERANDS = 64;
/** `/Prev` sections followed. */
const MAX_XREF_SECTIONS = 64;
/** Filters followed on one stream. */
const MAX_FILTERS = 8;
/** Graphics states kept for `q`; deeper ones are counted, so each `Q` still meets its own `q`. */
const MAX_SAVED_STATES = 1024;

// ---- values ------------------------------------------------------------------------------------

interface PdfName {
  k: "name";
  v: string;
}
interface PdfRef {
  k: "ref";
  n: number;
  g: number;
}
interface PdfStr {
  k: "str";
  v: Uint8Array;
}
interface PdfOp {
  k: "op";
  v: string;
}
export interface PdfStream {
  k: "stream";
  dict: PdfDict;
  raw: Uint8Array;
}
export type PdfDict = Map<string, PdfValue>;
export type PdfValue =
  null | boolean | number | PdfName | PdfRef | PdfStr | PdfStream | PdfDict | PdfArr;
type PdfArr = PdfValue[];

const isName = (v: unknown): v is PdfName => (v as PdfName | null)?.k === "name";
const isRef = (v: unknown): v is PdfRef => (v as PdfRef | null)?.k === "ref";
export const isStr = (v: unknown): v is PdfStr => (v as PdfStr | null)?.k === "str";
export const isStream = (v: unknown): v is PdfStream => (v as PdfStream | null)?.k === "stream";
const isDict = (v: unknown): v is PdfDict => v instanceof Map;
const nameOf = (v: unknown): string | null => (isName(v) ? v.v : null);
export const num = (v: unknown, d = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : d;

// ---- lexer -------------------------------------------------------------------------------------

const WS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of "()<>[]{}/%") DELIM[c.charCodeAt(0)] = 1;

type Tok =
  | { t: "num"; v: number }
  | { t: "name"; v: string }
  | { t: "str"; v: Uint8Array }
  | { t: "kw"; v: string }
  | { t: "punct"; v: "[" | "]" | "<<" | ">>" | "{" | "}" }
  | { t: "eof" };

const EOF: Tok = { t: "eof" };

export class Lexer {
  readonly b: Uint8Array;
  p: number;
  /** Set once a string, or a picture among the text, has no end. */
  cut = false;
  /** Set once something was read that programs take in more ways than one. */
  odd = false;
  readonly maxDepth: number;
  constructor(b: Uint8Array, p: number, maxDepth: number) {
    this.b = b;
    this.p = p;
    this.maxDepth = maxDepth;
  }

  private c(i: number): number {
    return i < this.b.length ? this.b[i]! : -1;
  }

  skipWs(): void {
    const b = this.b;
    while (this.p < b.length) {
      const c = b[this.p]!;
      if (WS[c]) this.p += 1;
      else if (c === 0x25) {
        while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p += 1;
      } else break;
    }
  }

  token(): Tok {
    const b = this.b;
    this.skipWs();
    // A stray `)` is skipped, as readers do.
    while (this.p < b.length && b[this.p] === 0x29) {
      this.p += 1;
      this.skipWs();
    }
    if (this.p >= b.length) return EOF;
    const c = b[this.p]!;
    switch (c) {
      case 0x5b:
        this.p += 1;
        return { t: "punct", v: "[" };
      case 0x5d:
        this.p += 1;
        return { t: "punct", v: "]" };
      case 0x7b:
        this.p += 1;
        return { t: "punct", v: "{" };
      case 0x7d:
        this.p += 1;
        return { t: "punct", v: "}" };
      case 0x28:
        return { t: "str", v: this.literal() };
      case 0x2f:
        return { t: "name", v: this.name() };
      case 0x3c:
        if (this.c(this.p + 1) === 0x3c) {
          this.p += 2;
          return { t: "punct", v: "<<" };
        }
        return { t: "str", v: this.hex() };
      case 0x3e:
        if (this.c(this.p + 1) === 0x3e) this.p += 1;
        else this.odd = true;
        this.p += 1;
        return { t: "punct", v: ">>" };
      default:
        break;
    }
    const start = this.p;
    while (this.p < b.length && !WS[b[this.p]!] && !DELIM[b[this.p]!]) this.p += 1;
    const word = latin1(b, start, this.p);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: "num", v: Number(word) };
    if (/^[+-]*\d*\.?\d*$/.test(word) && /\d/.test(word))
      return { t: "num", v: Number(word.replace(/^[+-]+/, (s) => s[s.length - 1]!)) || 0 };
    return { t: "kw", v: word };
  }

  private name(): string {
    const b = this.b;
    this.p += 1;
    let out = "";
    while (this.p < b.length && !WS[b[this.p]!] && !DELIM[b[this.p]!]) {
      const c = b[this.p]!;
      if (c === 0x23) {
        const [h, l] = [hexVal(this.c(this.p + 1)), hexVal(this.c(this.p + 2))];
        // A name with a zero byte ends there for some programs.
        if (h < 0 || l < 0 || h + l === 0) this.odd = true;
        if (h >= 0 && l >= 0) {
          out += String.fromCharCode(h * 16 + l);
          this.p += 3;
          continue;
        }
      }
      out += String.fromCharCode(c);
      this.p += 1;
    }
    return out;
  }

  private literal(): Uint8Array {
    const b = this.b;
    this.p += 1;
    const out: number[] = [];
    let depth = 1;
    while (this.p < b.length) {
      const c = b[this.p++]!;
      if (c === 0x28) depth += 1;
      else if (c === 0x29) {
        depth -= 1;
        if (depth === 0) break;
      } else if (c === 0x5c) {
        const e = this.c(this.p++);
        switch (e) {
          case 0x6e:
            out.push(10);
            continue;
          case 0x72:
            out.push(13);
            continue;
          case 0x74:
            out.push(9);
            continue;
          case 0x62:
            out.push(8);
            continue;
          case 0x66:
            out.push(12);
            continue;
          case 0x0d:
            if (this.c(this.p) === 0x0a) this.p += 1;
            continue;
          case 0x0a:
            continue;
          case -1:
            continue;
          default:
            if (e >= 0x30 && e <= 0x37) {
              let v = e - 0x30;
              for (let k = 0; k < 2; k++) {
                const d = this.c(this.p);
                if (d < 0x30 || d > 0x37) break;
                v = v * 8 + (d - 0x30);
                this.p += 1;
              }
              out.push(v & 0xff);
            } else out.push(e);
            continue;
        }
      }
      out.push(c);
    }
    if (depth > 0) this.cut = true;
    return Uint8Array.from(out);
  }

  private hex(): Uint8Array {
    const b = this.b;
    this.p += 1;
    const out: number[] = [];
    let hi = -1;
    this.cut ||= indexOf(b, ">", this.p) < 0;
    while (this.p < b.length) {
      const c = b[this.p++]!;
      if (c === 0x3e) break;
      const v = hexVal(c);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else {
        out.push(hi * 16 + v);
        hi = -1;
      }
    }
    if (hi >= 0) out.push(hi * 16);
    return Uint8Array.from(out);
  }

  /**
   * One value. `refs` reads `n g R` as a reference (object syntax; never in content streams);
   * a keyword comes back as an operator, and `]`, `>>` and the end as `undefined`.
   */
  value(refs: boolean, depth = 0): PdfValue | PdfOp | undefined {
    const t = this.token();
    switch (t.t) {
      case "eof":
        return undefined;
      case "num": {
        if (refs && Number.isInteger(t.v) && t.v >= 0) {
          const save = this.p;
          const g = this.token();
          if (g.t === "num" && Number.isInteger(g.v) && g.v >= 0) {
            const r = this.token();
            if (r.t === "kw" && r.v === "R") return { k: "ref", n: t.v, g: g.v };
          }
          this.p = save;
        }
        return t.v;
      }
      case "name":
        return { k: "name", v: t.v };
      case "str":
        return { k: "str", v: t.v };
      case "kw":
        if (t.v === "true") return true;
        if (t.v === "false") return false;
        if (t.v === "null") return null;
        return { k: "op", v: t.v };
      case "punct":
        if (t.v === "[" || t.v === "{") {
          if (depth + 1 > this.maxDepth) throw limit(`nesting deeper than ${this.maxDepth}`);
          const out: PdfArr = [];
          for (;;) {
            const save = this.p;
            const n = this.token();
            if (n.t === "eof") break;
            if (n.t === "punct" && (n.v === "]" || n.v === "}")) break;
            if (n.t === "punct" && n.v === ">>") continue;
            this.p = save;
            const v = this.value(refs, depth + 1);
            if (v === undefined) break;
            if ((v as PdfOp | null)?.k === "op") continue;
            out.push(v as PdfValue);
          }
          return out;
        }
        if (t.v === "<<") {
          if (depth + 1 > this.maxDepth) throw limit(`nesting deeper than ${this.maxDepth}`);
          const out: PdfDict = new Map();
          for (;;) {
            const k = this.token();
            if (k.t === "eof" || (k.t === "punct" && k.v === ">>")) break;
            if (k.t !== "name") continue;
            const save = this.p;
            const n = this.token();
            if (n.t === "punct" && n.v === ">>") break;
            this.p = save;
            const v = this.value(refs, depth + 1);
            if (v === undefined) break;
            if ((v as PdfOp | null)?.k === "op") continue;
            if (out.has(k.v)) this.odd = true;
            out.set(k.v, v as PdfValue);
          }
          return out;
        }
        return undefined;
    }
  }
}

function hexVal(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

function latin1(b: Uint8Array, s: number, e: number): string {
  return Buffer.from(b.buffer, b.byteOffset + s, Math.max(0, e - s)).toString("latin1");
}

function indexOf(b: Uint8Array, needle: string, from: number, to = b.length): number {
  const n = Buffer.from(needle, "latin1");
  const i = Buffer.from(b.buffer, b.byteOffset, Math.min(to, b.length)).indexOf(n, from);
  return i;
}

function lastIndexOf(b: Uint8Array, needle: string, from: number): number {
  return Buffer.from(b.buffer, b.byteOffset, b.length).lastIndexOf(
    Buffer.from(needle, "latin1"),
    from,
  );
}

// ---- the document ------------------------------------------------------------------------------

/** The highest object number (PDF 1.7, Annex C). */
const MAX_NUMBER = 8_388_607;

type XrefEntry = { t: 1; off: number; g: number } | { t: 2; stm: number; idx: number };

export class Doc {
  readonly b: Uint8Array;
  readonly l: PdfParseLimits;
  readonly xref = new Map<number, XrefEntry>();
  trailer: PdfDict = new Map();
  /** The cross-reference data was unreadable and the objects were found by scanning. */
  rebuilt = false;
  /** Where the newest cross-reference section is, and whether it is a stream (`mark-core.ts`). */
  startAt: number | null = null;
  xrefStream = false;
  /** Other programs may find other objects or values in the file than were read here. */
  odd = false;
  /** The objects whose place every program finds: from the newest sections, up to the first odd one. */
  readonly sure = new Set<number>();
  private readonly cache = new Map<number, PdfValue>();
  private readonly resolving = new Set<number>();
  private readonly objstms = new Map<number, { data: Uint8Array; offsets: number[] }>();
  private read = 0;
  private inflated = 0;

  constructor(b: Uint8Array, l: PdfParseLimits) {
    this.b = b;
    this.l = l;
  }

  open(): void {
    if (this.b.length > this.l.maxFileBytes)
      throw limit(`the file is over ${this.l.maxFileBytes} bytes`);
    if (indexOf(this.b, "%PDF-", 0, 1024) < 0) throw malformed("no PDF header");
    let ok: boolean;
    try {
      ok = this.readXrefChain();
    } catch (e) {
      if (e instanceof PdfRefusal && e.code === "IPB-SEC-013") throw e;
      ok = false;
    }
    if (!ok) {
      this.rebuilt = true;
      this.reconstruct();
    }
    if (this.trailer.has("Encrypt")) throw new PdfRefusal("IPB-SEC-010", "encrypted", "encrypted");
  }

  /** Objects that the section being read says are free, and all that it names. */
  private readonly free = new Set<number>();
  private readonly named = new Set<number>();

  private addEntry(n: number, e: XrefEntry): void {
    // Named twice in one section: programs differ about which one counts.
    if (this.named.has(n)) this.odd = true;
    this.named.add(n);
    if (this.xref.has(n)) return;
    if (n > MAX_NUMBER) throw malformed("an object number that programs do not take");
    if (e.t === 1 && e.off < 0) this.free.add(n);
    if (this.xref.size >= this.l.maxObjects) throw limit(`more than ${this.l.maxObjects} objects`);
    this.xref.set(n, e);
  }

  /** The cross-reference chain from `startxref`; false when it cannot be read. */
  private readXrefChain(): boolean {
    const at = lastIndexOf(this.b, "startxref", this.b.length);
    if (at < 0) return false;
    const lx = new Lexer(this.b, at + 9, this.l.maxDepth);
    const t = lx.token();
    if (t.t !== "num") return false;
    let off: number | null = t.v;
    this.startAt = t.v;
    const seen = new Set<number>();
    while (off !== null) {
      if (seen.has(off) || seen.size >= MAX_XREF_SECTIONS) break;
      seen.add(off);
      if (!(off >= 0 && off < this.b.length)) return false;
      this.free.clear();
      const trailer = this.readXrefSection(off);
      if (!trailer) return false;
      for (const [k, v] of trailer) if (!this.trailer.has(k)) this.trailer.set(k, v);
      const stm = trailer.get("XRefStm");
      if (typeof stm === "number" && !seen.has(stm)) {
        seen.add(stm);
        // A table calls the objects free that only its stream can point to; old programs miss them.
        this.odd = true;
        const free = [...this.free];
        for (const n of free) this.xref.delete(n);
        this.readXrefSection(stm);
        for (const n of free) this.addEntry(n, { t: 1, off: -1, g: 0 });
      }
      const prev = trailer.get("Prev") ?? null;
      off = typeof prev === "number" ? prev : null;
      if (prev !== off || (trailer.has("XRefStm") && typeof stm !== "number")) this.odd = true;
      if (!this.odd) for (const n of this.named) this.sure.add(n);
    }
    return this.trailer.has("Root") && this.xref.size > 0;
  }

  private readXrefSection(off: number): PdfDict | null {
    this.named.clear();
    const lx = new Lexer(this.b, off, this.l.maxDepth);
    const first = lx.token();
    if (first.t === "kw" && first.v === "xref") {
      for (;;) {
        const s = lx.token();
        if (s.t === "kw" && s.v === "trailer") break;
        const c = lx.token();
        if (s.t !== "num" || c.t !== "num") return null;
        if (c.v > this.l.maxObjects) throw limit(`more than ${this.l.maxObjects} objects`);
        for (let i = 0; i < c.v; i++) {
          const o = lx.token();
          const g = lx.token();
          const f = lx.token();
          if (o.t !== "num" || g.t !== "num" || f.t !== "kw") return null;
          if (f.v === "n" && o.v > 0) this.addEntry(s.v + i, { t: 1, off: o.v, g: g.v });
          else if (f.v === "f") this.addEntry(s.v + i, { t: 1, off: -1, g: 0 });
        }
      }
      const tr = lx.value(true);
      return isDict(tr) ? tr : null;
    }
    // A cross-reference stream: `n g obj << /Type /XRef … >> stream`.
    const s = this.objectAt(off);
    if (!isStream(s) || nameOf(s.dict.get("Type")) !== "XRef") return null;
    if (off === this.startAt) this.xrefStream = true;
    this.readXrefStream(s);
    return s.dict;
  }

  private readXrefStream(s: PdfStream): void {
    const w = s.dict.get("W");
    if (!Array.isArray(w) || w.length < 3) throw malformed("a cross-reference stream without /W");
    const [w1, w2, w3] = w.map((x) => num(x)) as [number, number, number];
    if ([w1, w2, w3].some((x) => !Number.isInteger(x) || x < 0 || x > 8))
      throw malformed("a cross-reference stream's /W");
    const size = num(s.dict.get("Size"));
    const index = s.dict.get("Index");
    const ranges = Array.isArray(index) ? index.map((x) => num(x)) : [0, size];
    const data = this.decode(s);
    if (!data) throw malformed("a cross-reference stream's filter");
    const row = w1 + w2 + w3;
    if (row === 0) throw malformed("a cross-reference stream's /W");
    let p = 0;
    const field = (width: number, d: number): number => {
      if (width === 0) return d;
      let v = 0;
      for (let i = 0; i < width; i++) v = v * 256 + (data[p++] ?? 0);
      return v;
    };
    for (let r = 0; r + 1 < ranges.length; r += 2) {
      const start = ranges[r]!;
      const count = ranges[r + 1]!;
      if (count > this.l.maxObjects) throw limit(`more than ${this.l.maxObjects} objects`);
      for (let i = 0; i < count && p + row <= data.length; i++) {
        const type = field(w1, 1);
        const a = field(w2, 0);
        const c = field(w3, 0);
        if (type === 1) this.addEntry(start + i, { t: 1, off: a, g: c });
        else if (type === 2) this.addEntry(start + i, { t: 2, stm: a, idx: c });
        else this.addEntry(start + i, { t: 1, off: -1, g: 0 });
      }
    }
  }

  /** Index by scanning for `n g obj` when the cross-reference data is unreadable. */
  private reconstruct(): void {
    this.xref.clear();
    this.cache.clear();
    this.objstms.clear();
    this.trailer = new Map();
    const text = latin1(this.b, 0, this.b.length);
    const re = /(?:^|[\s>])(\d{1,10})\s+(\d{1,5})\s+obj\b/g;
    const found = new Map<number, number>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const at = m.index + (m[0].length - m[0].trimStart().length);
      found.set(Number(m[1]), at);
      if (found.size > this.l.maxObjects) throw limit(`more than ${this.l.maxObjects} objects`);
    }
    // Later definitions win, as an incremental update would.
    for (const [n, off] of found) this.xref.set(n, { t: 1, off, g: 0 });
    for (const tm of text.matchAll(/trailer\s*<</g)) {
      const lx = new Lexer(this.b, tm.index + 7, this.l.maxDepth);
      const d = lx.value(true);
      if (isDict(d)) for (const [k, v] of d) this.trailer.set(k, v);
    }
    for (const n of [...found.keys()]) {
      const o = this.object(n);
      if (!isStream(o)) continue;
      const type = nameOf(o.dict.get("Type"));
      if (type === "XRef")
        for (const [k, v] of o.dict) if (!this.trailer.has(k)) this.trailer.set(k, v);
      if (type === "ObjStm") {
        const st = this.objstm(n);
        for (let i = 0; i < st.offsets.length / 2; i++) {
          const inner = st.offsets[i * 2]!;
          if (!this.xref.has(inner)) this.addEntry(inner, { t: 2, stm: n, idx: i });
        }
      }
    }
    if (!this.trailer.has("Root")) {
      for (const n of found.keys()) {
        const o = this.object(n);
        if (isDict(o) && nameOf(o.get("Type")) === "Catalog") {
          this.trailer.set("Root", { k: "ref", n, g: 0 });
          break;
        }
      }
    }
    if (!this.trailer.has("Root")) throw malformed("no document catalog");
  }

  resolve(v: PdfValue | undefined): PdfValue {
    if (v === undefined) return null;
    return isRef(v) ? this.object(v.n) : v;
  }

  dict(v: PdfValue | undefined): PdfDict | null {
    const r = this.resolve(v);
    if (isDict(r)) return r;
    if (isStream(r)) return r.dict;
    return null;
  }

  /** Whether the file says where object `n` is, and its generation. */
  listed(n: number): { g: number } | null {
    const e = this.xref.get(n);
    return !e || (e.t === 1 && e.off < 0) ? null : { g: e.t === 1 ? e.g : 0 };
  }

  /** Whether exactly `bytes` stand in the file as object `n`, at the place that every program finds. */
  standsAs(n: number, bytes: Uint8Array): boolean {
    const e = this.xref.get(n);
    if (e?.t !== 1 || !this.sure.has(n)) return false;
    return Buffer.from(bytes).equals(this.b.subarray(e.off, e.off + bytes.length));
  }

  /**
   * Programs that cannot use the table search the file, and take the last copy of each object. Of
   * `numbers`, those that such a program would find elsewhere are not sure, and the file is odd.
   */
  search(numbers: ReadonlySet<number>): void {
    /** Where a program finds each object: by the table here, and by a search, the last one. */
    const place = (e: XrefEntry | undefined): number => {
      const at = e?.t === 2 ? this.xref.get(e.stm) : e;
      if (at?.t !== 1 || at.off < 0) return -1;
      const lx = new Lexer(this.b, at.off, this.l.maxDepth);
      lx.skipWs();
      return lx.p;
    };
    const last = new Map<number, number>();
    const found: Array<[n: number, at: number]> = [];
    const gap = "(?:[\\0\\t\\n\\f\\r ]|%[^\\r\\n]*[\\r\\n])+";
    const re = new RegExp(`(?<![\\d.])([+-]?[\\d.]+)${gap}[+-]?[\\d.]+${gap}obj\\b`, "g");
    for (const m of latin1(this.b, 0, this.b.length).matchAll(re)) {
      const n = Number(m[1]);
      last.set(n, m.index);
      found.push([n, m.index]);
      if (found.length > this.l.maxObjects) throw limit(`more than ${this.l.maxObjects} objects`);
    }
    // An object stream holds copies too.
    for (const [n, at] of found) {
      const e = this.xref.get(n);
      if (e?.t !== 1 || place(e) !== at) continue;
      const s = this.object(n);
      if (!isStream(s) || nameOf(this.resolve(s.dict.get("Type"))) !== "ObjStm") continue;
      const { offsets } = this.objstm(n);
      for (let i = 0; i < offsets.length; i += 2)
        if (at > (last.get(offsets[i]!) ?? -1)) last.set(offsets[i]!, at);
    }
    for (const n of numbers) {
      const e = this.xref.get(n);
      if (!e || (last.has(n) && place(e) === last.get(n))) continue;
      this.odd = true;
      this.sure.delete(n);
    }
  }

  object(n: number): PdfValue {
    if (this.cache.has(n)) return this.cache.get(n)!;
    if (this.resolving.has(n)) return null;
    const e = this.xref.get(n);
    if (!e || (e.t === 1 && e.off < 0)) return null;
    this.read += 1;
    if (this.read > this.l.maxObjects) throw limit(`more than ${this.l.maxObjects} objects read`);
    this.resolving.add(n);
    try {
      let v: PdfValue;
      if (e.t === 1) {
        v = this.objectAt(e.off, n, e.g);
        this.odd ||= v === null;
      } else {
        const st = this.objstm(e.stm);
        const off = st.offsets[e.idx * 2 + 1];
        if (off === undefined || st.offsets[e.idx * 2] !== n) {
          this.odd = true;
          v = null;
        } else {
          const lx = new Lexer(st.data, off, this.l.maxDepth);
          const r = lx.value(true);
          this.odd ||= lx.odd || lx.cut;
          v = r === undefined || (r as PdfOp | null)?.k === "op" ? null : (r as PdfValue);
        }
      }
      this.cache.set(n, v);
      return v;
    } finally {
      this.resolving.delete(n);
    }
  }

  /** `n g obj <value> [stream … endstream]` at a file offset. */
  private objectAt(off: number, expect?: number, gen?: number): PdfValue {
    if (!(off >= 0 && off < this.b.length)) return null;
    const lx = new Lexer(this.b, off, this.l.maxDepth);
    const n = lx.token();
    const g = lx.token();
    const o = lx.token();
    if (n.t !== "num" || g.t !== "num" || o.t !== "kw" || o.v !== "obj") return null;
    if (expect !== undefined && n.v !== expect) return null;
    if (gen !== undefined && g.v !== gen) this.odd = true;
    const v = lx.value(true);
    this.odd ||= lx.odd || lx.cut;
    if (v === undefined || (v as PdfOp | null)?.k === "op") return null;
    if (!isDict(v)) return v as PdfValue;
    const save = lx.p;
    const s = lx.token();
    if (s.t !== "kw" || s.v !== "stream") {
      lx.p = save;
      return v;
    }
    let start = lx.p;
    if (this.b[start] === 0x0d) start += 1;
    if (this.b[start] === 0x0a) start += 1;
    const declared = this.resolve(v.get("Length"));
    let end = -1;
    if (typeof declared === "number" && Number.isInteger(declared) && declared >= 0) {
      const e = start + declared;
      const after = new Lexer(this.b, e, this.l.maxDepth);
      after.skipWs();
      if (e <= this.b.length && indexOf(this.b, "endstream", after.p, after.p + 9) === after.p)
        end = e;
    }
    const sure = end >= 0;
    if (!sure) {
      const es = indexOf(this.b, "endstream", start);
      if (es < 0) throw malformed("a stream without endstream");
      end = es;
      if (this.b[end - 1] === 0x0a) end -= 1;
      if (this.b[end - 1] === 0x0d) end -= 1;
    }
    this.odd ||= !sure || v.has("F") || v.has("DP");
    const raw = this.b.subarray(start, Math.max(start, end));
    return { k: "stream", dict: v, raw };
  }

  private objstm(n: number): { data: Uint8Array; offsets: number[] } {
    const hit = this.objstms.get(n);
    if (hit) return hit;
    const s = this.object(n);
    if (!isStream(s)) throw malformed("an object stream is missing");
    const data = this.decode(s);
    if (!data) throw malformed("an object stream's filter");
    const count = num(s.dict.get("N"));
    const first = num(s.dict.get("First"));
    if (!Number.isInteger(count) || count < 0 || count > this.l.maxObjects)
      throw limit(`more than ${this.l.maxObjects} objects`);
    const lx = new Lexer(data, 0, this.l.maxDepth);
    const offsets: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = lx.token();
      const b = lx.token();
      if (a.t !== "num" || b.t !== "num") break;
      offsets.push(a.v, first + b.v);
    }
    const st = { data, offsets };
    this.objstms.set(n, st);
    return st;
  }

  /**
   * A stream's data through its filters, or null for a filter this parser does not read or data
   * that does not inflate (the caller decides: a page goes to OCR, a structural stream is refused).
   */
  /** The bytes of a stream unpacked; `old` knows the packings of old files too. */
  decode(s: PdfStream, old = false): Uint8Array | null {
    const f = this.resolve(s.dict.get("Filter"));
    const filters = (Array.isArray(f) ? f : f === null ? [] : [f]).map((x) =>
      nameOf(this.resolve(x)),
    );
    const p = this.resolve(s.dict.get("DecodeParms"));
    const parms = (Array.isArray(p) ? p : [p]).map((x) => this.dict(x));
    let data = s.raw;
    if (filters.length > MAX_FILTERS) return null;
    for (let i = 0; i < filters.length; i++) {
      const name = filters[i];
      if (
        name === "ASCII85Decode" ||
        name === "A85" ||
        name === "ASCIIHexDecode" ||
        name === "AHx"
      ) {
        const plain = name.startsWith("ASCIIH") || name === "AHx" ? asciiHex(data) : ascii85(data);
        if (!plain) return null;
        this.inflated += plain.length;
        if (plain.length > this.l.maxStreamBytes)
          throw limit(`a stream decodes past ${this.l.maxStreamBytes} bytes`);
        if (this.inflated > this.l.maxTotalInflateBytes)
          throw limit(`over ${this.l.maxTotalInflateBytes} bytes inflated in all`);
        data = plain;
        continue;
      }
      const kind = name?.replace(/^Fl$/, "FlateDecode") ?? "";
      const out =
        kind === "FlateDecode"
          ? this.inflate(data)
          : old && DRAWN_FILTERS.has(kind)
            ? this.unpackOld(data, kind, parms[i] ?? null)
            : null;
      if (!out) return null;
      const predicted = predict(out, parms[i] ?? null);
      if (!predicted) return null;
      data = predicted;
    }
    return data;
  }

  private unpackOld(raw: Uint8Array, name: string, parms: PdfDict | null): Uint8Array | null {
    const { cap } = this.room(raw);
    const early = num(this.resolve(parms?.get("EarlyChange")), 1) === 0 ? 0 : 1;
    const out = name.startsWith("L") ? lzw(raw, early, cap) : runLengths(raw, cap);
    this.inflated += out?.length ?? 0;
    return out;
  }

  /** The most that a stream may unpack to, and what is left of the file's own allowance. */
  private room(raw: Uint8Array): { cap: number; left: number } {
    const l = this.l;
    const left = l.maxTotalInflateBytes - this.inflated;
    const byRatio = Math.max(RATIO_FLOOR, raw.length * l.maxRatio);
    const cap = Math.min(l.maxStreamBytes, byRatio, left);
    if (cap <= 0) throw limit(`over ${l.maxTotalInflateBytes} bytes inflated in all`);
    return { cap, left };
  }

  private inflate(raw: Uint8Array): Uint8Array | null {
    const l = this.l;
    const { cap, left } = this.room(raw);
    let out: Buffer;
    try {
      out = inflateSync(raw, {
        maxOutputLength: cap,
        finishFlush: zlibConstants.Z_SYNC_FLUSH,
      });
    } catch (e) {
      if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || e instanceof RangeError) {
        if (cap === left) throw limit(`over ${l.maxTotalInflateBytes} bytes inflated in all`);
        if (cap === l.maxStreamBytes)
          throw limit(`a stream inflates past ${l.maxStreamBytes} bytes`);
        throw limit(`a stream's compression ratio is over ${l.maxRatio}`);
      }
      return null;
    }
    this.inflated += out.length;
    return out;
  }
}

const unpackedPast = (most: number) => limit(`a stream unpacks past ${most} bytes`);

/** LZWDecode (PDF 1.7 §7.4.4); `null` for anything else. */
function lzw(b: Uint8Array, early: 0 | 1, most: number): Uint8Array | null {
  const [CLEAR, END, FULL] = [256, 257, 4096];
  // Each code is an earlier one and a byte.
  const before = new Int16Array(FULL).fill(-1);
  const last = Uint8Array.from({ length: FULL }, (_, i) => i);
  const long = new Uint16Array(FULL).fill(1);
  const first = (code: number): number => {
    let c = code;
    while (before[c]! >= 0) c = before[c]!;
    return last[c]!;
  };
  let out = new Uint8Array(Math.min(most, Math.max(1024, b.length * 4)));
  let size = 0;
  let next = END + 1;
  let width = 9;
  let prev = -1;
  let held = 0;
  let have = 0;
  for (const byte of b) {
    held = ((held << 8) | byte) & 0xffffff;
    have += 8;
    if (have < width) continue;
    have -= width;
    const code = (held >> have) & (2 ** width - 1);
    if (code === END) break;
    if (code === CLEAR) {
      next = END + 1;
      width = 9;
      prev = -1;
      continue;
    }
    const known = code < CLEAR || (code > END && code < next);
    if (prev < 0 ? code > 255 : !known && !(code === next && next < FULL)) return null;
    if (prev >= 0 && next < FULL) {
      before[next] = prev;
      last[next] = first(known ? code : prev);
      long[next] = long[prev]! + 1;
      next += 1;
    }
    const to = size + long[code]!;
    if (to > most) throw unpackedPast(most);
    if (to > out.length) {
      const more = new Uint8Array(Math.min(most, Math.max(to, out.length * 2)));
      more.set(out);
      out = more;
    }
    for (let at = to - 1, c = code; at >= size; c = before[c]!) out[at--] = last[c]!;
    size = to;
    prev = code;
    if (next + early >= 2 ** width && width < 12) width += 1;
  }
  return out.slice(0, size);
}

/** RunLengthDecode (PDF 1.7 §7.4.5). */
function runLengths(b: Uint8Array, most: number): Uint8Array {
  const each = (take: (n: number, from: number) => void) => {
    for (let i = 0; i < b.length && b[i] !== 128;) {
      const n = b[i++]!;
      take(n, i);
      i += n < 128 ? n + 1 : 1;
    }
  };
  // Measured first: a part for each run would take many times what the runs unpack to.
  let size = 0;
  each((n, i) => {
    size += n < 128 ? Math.min(n + 1, b.length - i) : 257 - n;
    if (size > most) throw unpackedPast(most);
  });
  const out = new Uint8Array(size);
  let at = 0;
  each((n, i) => {
    if (n < 128) {
      const part = b.subarray(i, i + n + 1);
      out.set(part, at);
      at += part.length;
    } else out.fill(b[i] ?? 0, at, (at += 257 - n));
  });
  return out;
}

/** ASCIIHexDecode (PDF 1.7 §7.4.2); `null` for anything else. */
function asciiHex(b: Uint8Array): Uint8Array | null {
  const out = new Uint8Array((b.length + 1) >> 1);
  let k = 0;
  for (const c of b) {
    if (c === 0x3e) break;
    if (WS[c]) continue;
    const v = hexVal(c);
    if (v < 0) return null;
    out[k >> 1]! |= k % 2 ? v : v << 4;
    k++;
  }
  return out.slice(0, (k + 1) >> 1);
}

/** ASCII85Decode (PDF 1.7 §7.4.3), with or without the `<~` some writers add; `null` when it is not. */
function ascii85(b: Uint8Array): Uint8Array | null {
  let i = 0;
  while (i < b.length && WS[b[i]!]) i++;
  if (b[i] === 0x3c && b[i + 1] === 0x7e) i += 2;
  let size = 0;
  for (let j = i; j < b.length; j++) size += b[j] === 0x7a ? 4 : 1;
  const out = new Uint8Array(size + 4);
  let o = 0;
  let v = 0;
  let g = 0;
  const flush = (n: number) => {
    // A group past 2^32 - 1 is malformed; its low 32 bits are taken, as viewers do.
    const w = v % 2 ** 32;
    for (let k = 0; k < n; k++) out[o++] = Math.floor(w / 2 ** (24 - 8 * k)) & 0xff;
    v = 0;
    g = 0;
  };
  for (; i < b.length; i++) {
    const c = b[i]!;
    if (WS[c]) continue;
    if (c === 0x7e) break;
    if (c === 0x7a && g === 0) {
      o += 4;
      continue;
    }
    if (c < 0x21 || c > 0x75) return null;
    v = v * 85 + (c - 0x21);
    if (++g === 5) flush(4);
  }
  if (g > 1) {
    const n = g - 1;
    for (; g < 5; g++) v = v * 85 + 84;
    flush(n);
  }
  return out.subarray(0, o);
}

/** PNG (10 to 15) and TIFF (2) predictors, as cross-reference and object streams use them. */
export function predict(data: Uint8Array, parms: PdfDict | null): Uint8Array | null {
  const pred = num(parms?.get("Predictor"), 1);
  if (pred <= 1) return data;
  const colors = num(parms?.get("Colors"), 1);
  const bpc = num(parms?.get("BitsPerComponent"), 8);
  const cols = num(parms?.get("Columns"), 1);
  if (![1, 2, 4, 8, 16].includes(bpc) || colors < 1 || colors > 32 || cols < 1 || cols > 1 << 20)
    return null;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * cols) / 8);
  if (pred === 2) {
    if (bpc !== 8) return null;
    const out = Uint8Array.from(data);
    for (let r = 0; r < out.length; r += rowLen)
      for (let i = bpp; i < rowLen && r + i < out.length; i++)
        out[r + i] = (out[r + i]! + out[r + i - bpp]!) & 0xff;
    return out;
  }
  if (pred < 10) return null;
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  let prev = new Uint8Array(rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)]!;
    const src = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1));
    const cur = out.subarray(r * rowLen, (r + 1) * rowLen);
    for (let i = 0; i < rowLen; i++) {
      const a = i >= bpp ? cur[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      const x = src[i]!;
      let v: number;
      switch (type) {
        case 0:
          v = x;
          break;
        case 1:
          v = x + a;
          break;
        case 2:
          v = x + b;
          break;
        case 3:
          v = x + ((a + b) >> 1);
          break;
        case 4: {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          return null;
      }
      cur[i] = v & 0xff;
    }
    prev = cur;
  }
  return out;
}

// ---- fonts and encodings -----------------------------------------------------------------------

const WIN_ANSI_HIGH: Record<number, string> = {
  0x80: "€",
  0x82: "‚",
  0x83: "ƒ",
  0x84: "„",
  0x85: "…",
  0x86: "†",
  0x87: "‡",
  0x88: "ˆ",
  0x89: "‰",
  0x8a: "Š",
  0x8b: "‹",
  0x8c: "Œ",
  0x8e: "Ž",
  0x91: "‘",
  0x92: "’",
  0x93: "“",
  0x94: "”",
  0x95: "•",
  0x96: "–",
  0x97: "—",
  0x98: "˜",
  0x99: "™",
  0x9a: "š",
  0x9b: "›",
  0x9c: "œ",
  0x9e: "ž",
  0x9f: "Ÿ",
  0xa0: " ",
  0xad: "-",
};

const STANDARD_HIGH: Record<number, string> = {
  0x27: "’",
  0x60: "‘",
  0xa1: "¡",
  0xa2: "¢",
  0xa3: "£",
  0xa4: "⁄",
  0xa5: "¥",
  0xa6: "ƒ",
  0xa7: "§",
  0xa8: "¤",
  0xa9: "'",
  0xaa: "“",
  0xab: "«",
  0xac: "‹",
  0xad: "›",
  0xae: "ﬁ",
  0xaf: "ﬂ",
  0xb1: "–",
  0xb2: "†",
  0xb3: "‡",
  0xb4: "·",
  0xb6: "¶",
  0xb7: "•",
  0xb8: "‚",
  0xb9: "„",
  0xba: "”",
  0xbb: "»",
  0xbc: "…",
  0xbd: "‰",
  0xbf: "¿",
  0xd0: "—",
  0xe1: "Æ",
  0xe3: "ª",
  0xe8: "Ł",
  0xe9: "Ø",
  0xea: "Œ",
  0xeb: "º",
  0xf1: "æ",
  0xf5: "ı",
  0xf8: "ł",
  0xf9: "ø",
  0xfa: "œ",
  0xfb: "ß",
};

function baseTable(name: string | null): string[] {
  const t: string[] = [];
  for (let c = 0; c < 256; c++) {
    if (name === "StandardEncoding") {
      t.push(STANDARD_HIGH[c] ?? (c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : ""));
    } else {
      t.push(
        WIN_ANSI_HIGH[c] ??
          (c >= 0x20 && c !== 0x7f && !(c >= 0x80 && c < 0xa0) ? String.fromCharCode(c) : ""),
      );
    }
  }
  return t;
}

const GLYPHS: Record<string, string> = {
  space: " ",
  exclam: "!",
  quotedbl: '"',
  numbersign: "#",
  dollar: "$",
  percent: "%",
  ampersand: "&",
  quotesingle: "'",
  parenleft: "(",
  parenright: ")",
  asterisk: "*",
  plus: "+",
  comma: ",",
  hyphen: "-",
  period: ".",
  slash: "/",
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  colon: ":",
  semicolon: ";",
  less: "<",
  equal: "=",
  greater: ">",
  question: "?",
  at: "@",
  bracketleft: "[",
  backslash: "\\",
  bracketright: "]",
  asciicircum: "^",
  underscore: "_",
  grave: "`",
  braceleft: "{",
  bar: "|",
  braceright: "}",
  asciitilde: "~",
  quoteleft: "‘",
  quoteright: "’",
  quotedblleft: "“",
  quotedblright: "”",
  quotesinglbase: "‚",
  quotedblbase: "„",
  bullet: "•",
  endash: "–",
  emdash: "—",
  ellipsis: "…",
  minus: "−",
  nbspace: " ",
  fi: "fi",
  fl: "fl",
  ff: "ff",
  ffi: "ffi",
  ffl: "ffl",
  Euro: "€",
  rupee: "₹",
  rupeeindian: "₹",
  sterling: "£",
  yen: "¥",
  cent: "¢",
  section: "§",
  paragraph: "¶",
  copyright: "©",
  registered: "®",
  trademark: "™",
  degree: "°",
  dagger: "†",
  daggerdbl: "‡",
  periodcentered: "·",
  multiply: "×",
  divide: "÷",
  plusminus: "±",
};

/** A glyph name to text: the table above, `uniXXXX…`, `uXXXX[XX]`, single letters, ligature parts. */
export function glyphText(name: string): string {
  const base = name.split(".")[0] ?? "";
  if (base.includes("_")) return base.split("_").map(glyphText).join("");
  if (GLYPHS[base] !== undefined) return GLYPHS[base]!;
  if (/^[A-Za-z]$/.test(base)) return base;
  const uni = /^uni((?:[0-9A-F]{4})+)$/.exec(base);
  if (uni) {
    let s = "";
    for (let i = 0; i < uni[1]!.length; i += 4)
      s += String.fromCharCode(parseInt(uni[1]!.slice(i, i + 4), 16));
    return safeText(s);
  }
  const u = /^u([0-9A-F]{4,6})$/.exec(base);
  if (u) {
    const cp = parseInt(u[1]!, 16);
    return cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "";
  }
  return "";
}

/** A text string: UTF-16BE after a byte-order mark, else PDFDocEncoding (taken as Latin-1). */
function textString(b: Uint8Array): string {
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return utf16be(b.subarray(2));
  return Buffer.from(b).toString("latin1");
}

/** UTF-16BE (a ToUnicode destination) to a string; lone surrogates dropped. */
function utf16be(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i]! << 8) | b[i + 1]!);
  return safeText(s);
}

function safeText(s: string): string {
  return s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "");
}

function codeOf(b: Uint8Array): number {
  let v = 0;
  for (const x of b) v = v * 256 + x;
  return v;
}

interface CMap {
  /** Codespace ranges by byte length. */
  spaces: Array<{ len: number; lo: number; hi: number }>;
  chars: Map<string, string>;
  ranges: Array<{ len: number; lo: number; hi: number; dst: Uint8Array | string[] }>;
}

/** A ToUnicode CMap: codespace ranges, bfchar and bfrange (ranges stay unexpanded). */
function parseCMap(data: Uint8Array, maxDepth: number): CMap {
  const cm: CMap = { spaces: [], chars: new Map(), ranges: [] };
  const lx = new Lexer(data, 0, maxDepth);
  let mode: "" | "space" | "char" | "range" = "";
  const buf: PdfValue[] = [];
  for (;;) {
    const v = lx.value(false);
    if (v === undefined) {
      if (lx.p >= data.length) break;
      continue;
    }
    if ((v as PdfOp | null)?.k === "op") {
      const op = (v as PdfOp).v;
      if (op === "begincodespacerange") mode = "space";
      else if (op === "beginbfchar") mode = "char";
      else if (op === "beginbfrange") mode = "range";
      else if (op.startsWith("end")) mode = "";
      buf.length = 0;
      continue;
    }
    if (!mode) continue;
    buf.push(v as PdfValue);
    if (mode === "space" && buf.length === 2) {
      const [lo, hi] = buf as [PdfValue, PdfValue];
      if (isStr(lo) && isStr(hi) && lo.v.length >= 1 && lo.v.length <= 4)
        cm.spaces.push({ len: lo.v.length, lo: codeOf(lo.v), hi: codeOf(hi.v) });
      buf.length = 0;
    } else if (mode === "char" && buf.length === 2) {
      const [src, dst] = buf as [PdfValue, PdfValue];
      if (isStr(src) && src.v.length >= 1 && src.v.length <= 4) {
        const text = isStr(dst) ? utf16be(dst.v) : isName(dst) ? glyphText(dst.v) : "";
        cm.chars.set(`${src.v.length}:${codeOf(src.v)}`, text);
      }
      buf.length = 0;
    } else if (mode === "range" && buf.length === 3) {
      const [lo, hi, dst] = buf as [PdfValue, PdfValue, PdfValue];
      if (isStr(lo) && isStr(hi) && lo.v.length >= 1 && lo.v.length <= 4) {
        if (isStr(dst))
          cm.ranges.push({ len: lo.v.length, lo: codeOf(lo.v), hi: codeOf(hi.v), dst: dst.v });
        else if (Array.isArray(dst))
          cm.ranges.push({
            len: lo.v.length,
            lo: codeOf(lo.v),
            hi: codeOf(hi.v),
            dst: dst.map((d) => (isStr(d) ? utf16be(d.v) : "")),
          });
      }
      buf.length = 0;
    }
  }
  return cm;
}

function cmapLookup(cm: CMap, len: number, code: number): string | undefined {
  const c = cm.chars.get(`${len}:${code}`);
  if (c !== undefined) return c;
  for (const r of cm.ranges) {
    if (r.len !== len || code < r.lo || code > r.hi) continue;
    const k = code - r.lo;
    if (Array.isArray(r.dst)) return r.dst[k] ?? "";
    // The destination's last byte is incremented by the offset into the range.
    const d = Uint8Array.from(r.dst);
    let carry = k;
    for (let i = d.length - 1; i >= 0 && carry > 0; i--) {
      const v = d[i]! + carry;
      d[i] = v & 0xff;
      carry = v >> 8;
    }
    return utf16be(d);
  }
  return undefined;
}

/** A shown string: its text, its advance in glyph units (1/1000 em), and its code counts. */
interface Shown {
  text: string;
  width: number;
  codes: number;
  /** Single-byte code 32, which word spacing (Tw) applies to. */
  spaces: number;
  /** The font's ToUnicode map and its glyph names say different things about a code. */
  doubt?: boolean;
}

interface Font {
  show(b: Uint8Array): Shown;
  /** The widths are the font's own, not an average assumed for it. */
  measured: boolean;
}

/** Glyph widths: an explicit table, ranges of one width, and a default. */
interface Widths {
  table: Map<number, number>;
  ranges: Array<[number, number, number]>;
  dflt: number;
}

function widthOf(w: Widths, code: number): number {
  const v = w.table.get(code);
  if (v !== undefined) return v;
  for (const [lo, hi, x] of w.ranges) if (code >= lo && code <= hi) return x;
  return w.dflt;
}

/** `/W` of a CIDFont: `c [w1 w2 …]` and `c_first c_last w` entries. */
function cidWidths(doc: Doc, desc: PdfDict | null): Widths {
  const w: Widths = { table: new Map(), ranges: [], dflt: num(doc.resolve(desc?.get("DW")), 1000) };
  const arr = doc.resolve(desc?.get("W"));
  if (!Array.isArray(arr)) return w;
  let i = 0;
  while (i + 1 < arr.length) {
    const first = num(doc.resolve(arr[i]), -1);
    const next = doc.resolve(arr[i + 1]);
    if (Array.isArray(next)) {
      next.forEach((x, k) => w.table.set(first + k, num(doc.resolve(x), w.dflt)));
      i += 2;
    } else {
      w.ranges.push([first, num(next, -1), num(doc.resolve(arr[i + 2]), w.dflt)]);
      i += 3;
    }
  }
  return w;
}

function makeFont(doc: Doc, fd: PdfDict): Font {
  const subtype = nameOf(doc.resolve(fd.get("Subtype")));
  const tu = doc.resolve(fd.get("ToUnicode"));
  let cmap: CMap | null = null;
  if (isStream(tu)) {
    const data = doc.decode(tu);
    if (data) cmap = parseCMap(data, doc.l.maxDepth);
  }
  if (subtype === "Type0") {
    const spaces = cmap?.spaces.length ? cmap.spaces : [{ len: 2, lo: 0, hi: 0xffff }];
    const desc = doc.resolve(fd.get("DescendantFonts"));
    // The code is taken as the CID (Identity-H and -V, what embedded subsets use).
    const widths = cidWidths(doc, doc.dict(Array.isArray(desc) ? desc[0] : desc));
    return {
      measured: true,
      show(b: Uint8Array): Shown {
        const r: Shown = { text: "", width: 0, codes: 0, spaces: 0 };
        let i = 0;
        while (i < b.length) {
          let len = 0;
          for (let n = 1; n <= 4 && i + n <= b.length && !len; n++) {
            const code = codeOf(b.subarray(i, i + n));
            if (spaces.some((s) => s.len === n && code >= s.lo && code <= s.hi)) len = n;
          }
          if (!len) len = Math.min(spaces[0]!.len, b.length - i);
          const code = codeOf(b.subarray(i, i + len));
          if (cmap) r.text += cmapLookup(cmap, len, code) ?? "";
          r.width += widthOf(widths, code);
          r.codes += 1;
          if (len === 1 && code === 32) r.spaces += 1;
          i += len;
        }
        return r;
      },
    };
  }
  // A simple font: one byte per code, through the ToUnicode map, else the encoding.
  const enc = doc.resolve(fd.get("Encoding"));
  const encDict = isDict(enc) ? enc : null;
  const table = baseTable(nameOf(encDict ? doc.resolve(encDict.get("BaseEncoding")) : enc));
  const diffs = encDict ? doc.resolve(encDict.get("Differences")) : null;
  // Codes where the ToUnicode map contradicts the glyph's own name (PR-LD-26).
  const named = new Map<number, string>();
  if (Array.isArray(diffs)) {
    let code = 0;
    for (const d of diffs) {
      const v = doc.resolve(d);
      if (typeof v === "number") code = v;
      else if (isName(v) && code >= 0 && code < 256) {
        table[code] = glyphText(v.v);
        const mapped = cmap ? cmapLookup(cmap, 1, code) : undefined;
        if (mapped !== undefined && contradicts(table[code]!, mapped))
          named.set(code, table[code]!);
        else named.delete(code);
        code += 1;
      }
    }
  }
  const descriptor = doc.dict(fd.get("FontDescriptor"));
  const widths: Widths = {
    table: new Map(),
    ranges: [],
    dflt: num(doc.resolve(descriptor?.get("MissingWidth")), 0) || SIMPLE_WIDTH,
  };
  const first = num(doc.resolve(fd.get("FirstChar")), 0);
  const ws = doc.resolve(fd.get("Widths"));
  if (Array.isArray(ws))
    ws.slice(0, 256).forEach((x, k) => widths.table.set(first + k, num(doc.resolve(x), 0)));
  return simpleFont(table, widths, cmap, Array.isArray(ws) && ws.length > 0, named);
}

/** The value of a single digit of any script, else -1. */
function digitValue(s: string): number {
  if (!/^\p{Nd}$/u.test(s)) return -1;
  // Every script's ten digits stand together, 0 first.
  const cp = s.codePointAt(0)!;
  let zero = cp;
  while (cp - zero < 9 && /^\p{Nd}$/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return cp - zero;
}

/**
 * Whether a glyph's name and its ToUnicode text cannot both be right: two different ASCII texts, or
 * a digit named where the map shows no such digit. A Latin name for a glyph of another script is
 * common in older fonts and is no contradiction; the map is then the better reading.
 */
function contradicts(name: string, mapped: string): boolean {
  const n = name.normalize("NFKC").trim();
  const m = mapped.normalize("NFKC").trim();
  if (!n || n === m) return false;
  const digit = digitValue(n);
  if (digit >= 0) return digitValue(m) !== digit;
  return /^[!-~]+$/.test(n) && /^[!-~]*$/.test(m);
}

/** The average advance assumed for a simple font that declares no widths (the standard 14). */
const SIMPLE_WIDTH = 500;

function simpleFont(
  table: string[],
  widths: Widths,
  cmap: CMap | null,
  measured: boolean,
  named: ReadonlyMap<number, string> = new Map(),
): Font {
  return {
    measured,
    show(b: Uint8Array): Shown {
      const r: Shown = { text: "", width: 0, codes: b.length, spaces: 0 };
      for (const c of b) {
        const name = named.get(c);
        if (name !== undefined) r.doubt = true;
        r.text += name ?? (cmap && cmapLookup(cmap, 1, c)) ?? table[c] ?? "";
        r.width += widthOf(widths, c);
        if (c === 32) r.spaces += 1;
      }
      return r;
    },
  };
}

// ---- content streams ---------------------------------------------------------------------------

/** Used when a page shows text with no font, or a font the resources do not define. */
const DEFAULT_FONT: Font = simpleFont(
  baseTable(null),
  { table: new Map(), ranges: [], dflt: SIMPLE_WIDTH },
  null,
  false,
);

class TruncatedText extends Error {}

/** A matrix [a b c d e f] of PDF 1.7 §8.3.3, and `m` applied before `n`. */
export type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
export const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

/** A place on the page: a point, the direction the text runs in (a unit vector), the font size. */
interface Place {
  x: number;
  y: number;
  dx: number;
  dy: number;
  size: number;
}

/** Text drawn in one go, from `from` to (`ex`, `ey`). */
interface Run {
  text: string;
  from: Place;
  ex: number;
  ey: number;
  measured: boolean;
}

/** The part of the font size that is a gap between words, and off the line. */
const WORD_GAP = 1 / 6;
const LINE_GAP = 1 / 2;

/**
 * What stands between a run and the text that starts at `to`. Only a place that is clearly the
 * next one on the same line joins them: a move backwards separates too, as the two texts are not
 * read as one (PR-LD-26), and so does a place that is no number.
 */
function between(a: Run, to: Place): "" | " " | "\n" {
  const { dx, dy } = a.from;
  const x = to.x - a.ex;
  const y = to.y - a.ey;
  const along = x * dx + y * dy;
  const off = Math.abs(y * dx - x * dy);
  const size = to.size || a.from.size || 1;
  if (!(dx * to.dx + dy * to.dy > 0.9) || !(off <= size * LINE_GAP)) return "\n";
  if (!(along <= size * WORD_GAP)) return " ";
  if (along >= -size * WORD_GAP) return "";
  if (a.measured) return " ";
  // An assumed width may be too large: back from it, but not back into the text itself. The
  // narrowest letters are a little under half the average.
  const width = (a.ex - a.from.x) * dx + (a.ey - a.from.y) * dy;
  return width + along < width * 0.4 ? " " : "";
}

class TextSink {
  private readonly parts: string[] = [];
  /** Kept only for the order by place. */
  private readonly runs: Run[] | null;
  private prev: Run | null = null;
  private gap = false;
  private newline = false;
  readonly budget: { left: number };
  constructor(budget: { left: number }, byPlace: boolean) {
    this.budget = budget;
    this.runs = byPlace ? [] : null;
  }

  private last(): string {
    const p = this.parts[this.parts.length - 1];
    return p ? p[p.length - 1]! : "\n";
  }

  /** A new line whatever the places say (T*, ' and "). */
  line(): void {
    this.newline = true;
  }

  space(): void {
    this.gap = true;
  }

  /** Text drawn from `from` to (`ex`, `ey`). */
  show(text: string, from: Place, ex: number, ey: number, measured: boolean): void {
    if (!text) return;
    const run: Run = { text, from, ex, ey, measured };
    const prev = this.prev;
    // A sign that combines with the letter before it is drawn wherever it belongs on that letter.
    const mark = prev !== null && !this.newline && /^\p{M}/u.test(text);
    const sep =
      !prev || mark ? "" : this.newline ? "\n" : between(prev, from) || (this.gap ? " " : "");
    this.newline = false;
    this.gap = false;
    if (sep === "\n") this.push(sep);
    else if (sep && !/\s/.test(this.last())) this.push(sep);
    this.push(text);
    if (mark) {
      prev.text += text;
      return;
    }
    if (this.runs && prev && !sep) {
      prev.text += text;
      prev.ex = ex;
      prev.ey = ey;
      prev.measured &&= measured;
      return;
    }
    this.prev = run;
    this.runs?.push(run);
  }

  /** A small shift inside one text (kerning): the text now ends there. */
  shifted(ex: number, ey: number): void {
    if (!this.prev) return;
    this.prev.ex = ex;
    this.prev.ey = ey;
  }

  private push(s: string): void {
    if (s.length > this.budget.left) {
      const cut = s.slice(0, this.budget.left);
      this.parts.push(cut);
      this.budget.left = 0;
      if (this.runs && this.prev && cut && cut !== "\n") this.prev.text += ` ${cut}`;
      throw new TruncatedText();
    }
    this.budget.left -= s.length;
    this.parts.push(s);
  }

  text(): string {
    return tidy(this.runs ? byPlace(this.runs) : this.parts.join(""));
  }
}

/**
 * The runs sorted by their place: lines from the top down, each from its start to its end. Text in
 * another direction comes after, sorted in the same way. Columns side by side read as one line.
 */
function byPlace(runs: Run[]): string {
  interface Placed {
    run: Run;
    u: number;
    v: number;
  }
  const directions = new Map<number, Placed[]>();
  for (const run of runs) {
    const { x, y, dx, dy } = run.from;
    const turn = (Math.round((Math.atan2(dy, dx) * 180) / Math.PI) + 360) % 360;
    const list = directions.get(turn) ?? [];
    list.push({ run, u: x * dx + y * dy, v: y * dx - x * dy });
    directions.set(turn, list);
  }
  const lines: string[] = [];
  for (const list of directions.values()) {
    list.sort((a, b) => b.v - a.v);
    for (let i = 0; i < list.length;) {
      const top = list[i]!;
      const line: Placed[] = [];
      const reach = (top.run.from.size || 1) * LINE_GAP;
      while (i < list.length && !(top.v - list[i]!.v > reach)) line.push(list[i++]!);
      line.sort((a, b) => a.u - b.u);
      let text = "";
      line.forEach((p, k) => {
        text += k ? between(line[k - 1]!.run, p.run.from) && " " : "";
        text += p.run.text;
      });
      lines.push(text);
    }
  }
  return lines.join("\n");
}

function tidy(s: string): string {
  return (
    s
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ufffd]/g, "")
      .split("\n")
      .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

interface PageState {
  unreadable: boolean;
}

/** What `q` keeps of the graphics state: the matrix, and the text state (PDF 1.7 §8.4.1, §9.3). */
interface GraphicsState {
  ctm: Matrix;
  font: Font;
  size: number;
  leading: number;
  charSpace: number;
  wordSpace: number;
  hScale: number;
}
const START: GraphicsState = {
  ctm: IDENTITY,
  font: DEFAULT_FONT,
  size: 0,
  leading: 0,
  charSpace: 0,
  wordSpace: 0,
  hScale: 1,
};

class Interpreter {
  private readonly doc: Doc;
  private readonly sink: TextSink;
  private readonly fonts = new Map<PdfDict, Font>();
  private readonly forms = new Set<PdfStream>();
  /** Marked-content depth, and the open /ActualText span (its text, not yet shown). */
  private marked = 0;
  private actual: { text: string; depth: number } | null = null;
  readonly state: PageState = { unreadable: false };

  constructor(doc: Doc, sink: TextSink) {
    this.doc = doc;
    this.sink = sink;
  }

  run(
    data: Uint8Array,
    resources: PdfDict | null,
    depth: number,
    outer: GraphicsState = START,
  ): void {
    const doc = this.doc;
    if (depth > doc.l.maxDepth) throw limit(`form XObjects nested deeper than ${doc.l.maxDepth}`);
    const lx = new Lexer(data, 0, doc.l.maxDepth);
    const ops: PdfValue[] = [];
    // The graphics state that places text (PDF 1.7 §8.4.1): `q` keeps a copy, `Q` takes it back.
    let g: GraphicsState = { ...outer };
    const saved: GraphicsState[] = [];
    let unsaved = 0;
    let tm: Matrix = IDENTITY;
    let tlm: Matrix = IDENTITY;
    const lineMove = (tx: number, ty: number) => {
      tm = tlm = times([1, 0, 0, 1, tx, ty], tlm);
    };
    /** Moves the text position along the baseline by `tx` text-space units. */
    const advance = (tx: number) => {
      tm = times([1, 0, 0, 1, tx, 0], tm);
    };
    const place = (): Place => {
      const t = times(tm, g.ctm);
      const length = Math.hypot(t[0], t[1]);
      const size = Math.abs(g.size) * Math.hypot(t[2], t[3]);
      return length > 0
        ? { x: t[4], y: t[5], dx: t[0] / length, dy: t[1] / length, size }
        : { x: t[4], y: t[5], dx: 1, dy: 0, size };
    };
    /** Kerning since the last text shown, in thousandths of an em. */
    let kern = 0;
    const show = (s: PdfValue | undefined) => {
      if (!isStr(s)) return;
      const r = g.font.show(s.v);
      if (r.doubt) this.state.unreadable = true;
      const from = place();
      advance(
        ((r.width / 1000) * g.size + r.codes * g.charSpace + r.spaces * g.wordSpace) * g.hScale,
      );
      const end = place();
      kern = 0;
      // Inside a span with /ActualText, that text replaces the glyphs (shown once, at the first).
      if (this.actual) {
        r.text = this.actual.text;
        this.actual.text = "";
        if (!r.text) this.sink.shifted(end.x, end.y);
      }
      this.sink.show(r.text, from, end.x, end.y, g.font.measured);
    };
    for (;;) {
      const v = lx.value(false);
      if (v === undefined) {
        if (lx.p >= data.length) break;
        continue;
      }
      if ((v as PdfOp | null)?.k !== "op") {
        if (ops.length >= MAX_OPERANDS) ops.shift();
        ops.push(v as PdfValue);
        continue;
      }
      const op = (v as PdfOp).v;
      const n = (i: number) => num(ops[ops.length - 1 - i]);
      switch (op) {
        case "BT":
          tm = tlm = IDENTITY;
          break;
        case "q":
          if (saved.length < MAX_SAVED_STATES) saved.push({ ...g });
          else unsaved += 1;
          break;
        case "Q":
          if (unsaved > 0) unsaved -= 1;
          else g = saved.pop() ?? g;
          break;
        case "cm":
          g.ctm = times([n(5), n(4), n(3), n(2), n(1), n(0)], g.ctm);
          break;
        case "Tf": {
          const fname = nameOf(ops[ops.length - 2]);
          g.size = n(0);
          g.font = (fname ? this.font(resources, fname) : null) ?? DEFAULT_FONT;
          break;
        }
        case "TL":
          g.leading = n(0);
          break;
        case "Tc":
          g.charSpace = n(0);
          break;
        case "Tw":
          g.wordSpace = n(0);
          break;
        case "Tz":
          g.hScale = n(0) / 100;
          break;
        case "Td":
          lineMove(n(1), n(0));
          break;
        case "TD":
          g.leading = -n(0);
          lineMove(n(1), n(0));
          break;
        case "Tm":
          tm = tlm = [n(5), n(4), n(3), n(2), n(1), n(0)];
          break;
        case "T*":
          this.sink.line();
          lineMove(0, -g.leading);
          break;
        case "Tj":
          show(ops[ops.length - 1]);
          break;
        case "'":
          this.sink.line();
          lineMove(0, -g.leading);
          show(ops[ops.length - 1]);
          break;
        case '"':
          g.wordSpace = n(2);
          g.charSpace = n(1);
          this.sink.line();
          lineMove(0, -g.leading);
          show(ops[ops.length - 1]);
          break;
        case "TJ": {
          const arr = ops[ops.length - 1];
          if (Array.isArray(arr))
            for (const el of arr) {
              if (typeof el === "number") {
                // A gap wider than a fifth of an em is a word space.
                if (el < -200) this.sink.space();
                advance((-el / 1000) * g.size * g.hScale);
                kern += el;
                if (Math.abs(kern) <= 200) {
                  const at = place();
                  this.sink.shifted(at.x, at.y);
                }
              } else show(el);
            }
          break;
        }
        case "Do": {
          const xname = nameOf(ops[ops.length - 1]);
          if (xname) this.xobject(resources, xname, depth, g);
          break;
        }
        case "BI":
          skipInlineImage(lx);
          break;
        case "BMC":
          this.marked += 1;
          break;
        case "BDC": {
          this.marked += 1;
          const props = ops[ops.length - 1];
          const pd = isDict(props)
            ? props
            : isName(props)
              ? doc.dict(doc.dict(resources?.get("Properties"))?.get(props.v))
              : null;
          const at = pd ? doc.resolve(pd.get("ActualText")) : null;
          if (!this.actual && isStr(at))
            this.actual = { text: textString(at.v), depth: this.marked };
          break;
        }
        case "EMC":
          if (this.actual?.depth === this.marked) this.actual = null;
          this.marked = Math.max(0, this.marked - 1);
          break;
        default:
          break;
      }
      ops.length = 0;
    }
  }

  private font(resources: PdfDict | null, name: string): Font | null {
    const fonts = this.doc.dict(resources?.get("Font"));
    const fd = this.doc.dict(fonts?.get(name));
    if (!fd) return null;
    let f = this.fonts.get(fd);
    if (!f) {
      f = makeFont(this.doc, fd);
      this.fonts.set(fd, f);
    }
    return f;
  }

  private xobject(resources: PdfDict | null, name: string, depth: number, g: GraphicsState): void {
    const xs = this.doc.dict(resources?.get("XObject"));
    const x = this.doc.resolve(xs?.get(name));
    if (!isStream(x) || nameOf(this.doc.resolve(x.dict.get("Subtype"))) !== "Form") return;
    if (this.forms.has(x)) return;
    this.forms.add(x);
    try {
      const data = this.doc.decode(x);
      if (!data) {
        this.state.unreadable = true;
        return;
      }
      const m = this.doc.resolve(x.dict.get("Matrix"));
      const own = (Array.isArray(m) ? m : []).map((v) => num(this.doc.resolve(v)));
      const ctm = own.length === 6 ? times(own as unknown as Matrix, g.ctm) : g.ctm;
      this.run(data, this.doc.dict(x.dict.get("Resources")) ?? resources, depth + 1, { ...g, ctm });
    } finally {
      this.forms.delete(x);
    }
  }
}

/**
 * Past `BI … ID <bytes> EI`: the image data ends at whitespace, `EI` and whitespace or the end, or,
 * when it is written in letters, at the sign that ends those.
 */
export function skipInlineImage(lx: Lexer): void {
  const b = lx.b;
  let letters = false;
  for (;;) {
    const t = lx.token();
    if (t.t === "eof") {
      lx.cut = true;
      return;
    }
    if (t.t === "name") letters ||= /^(A85|ASCII85Decode|AHx|ASCIIHexDecode)$/.test(t.v);
    if (t.t === "kw" && t.v === "ID") break;
  }
  for (let i = lx.p + 1; i + 1 < b.length; i++) {
    if (b[i] !== 0x45 || b[i + 1] !== 0x49) continue;
    if (i + 2 < b.length && !WS[b[i + 2]!] && !DELIM[b[i + 2]!]) continue;
    if (!WS[b[i - 1]!] && !(letters && b[i - 1] === 0x3e)) continue;
    lx.p = i + 2;
    return;
  }
  lx.p = b.length;
  lx.cut = true;
}

// ---- pages -------------------------------------------------------------------------------------

export interface PageRef {
  dict: PdfDict;
  resources: PdfDict | null;
  /** The page's object, when it is one of its own. */
  n?: number;
  g: number;
  /** `MediaBox`, `CropBox` and `Rotate`, its own or from the page tree above it. */
  inherited: PdfDict;
}

const INHERITED = ["MediaBox", "CropBox", "Rotate"];

export function pageList(doc: Doc): PageRef[] {
  const root = doc.dict(doc.trailer.get("Root"));
  if (!root) throw malformed("no document catalog");
  const top = doc.dict(root.get("Pages"));
  if (!top) throw malformed("no page tree");
  const declared = num(doc.resolve(top.get("Count")), 0);
  if (declared > doc.l.maxPages) throw limit(`more than ${doc.l.maxPages} pages`);
  const out: PageRef[] = [];
  const seen = new Set<PdfDict>();
  const walk = (
    node: PdfDict,
    inherited: PdfDict | null,
    depth: number,
    boxes: PdfDict,
    at?: PdfRef,
  ): void => {
    if (depth > doc.l.maxDepth) throw limit(`a page tree deeper than ${doc.l.maxDepth}`);
    if (seen.has(node)) throw malformed("a cycle in the page tree");
    seen.add(node);
    const resources = doc.dict(node.get("Resources")) ?? inherited;
    const own: PdfDict = new Map(boxes);
    for (const k of INHERITED) if (node.has(k)) own.set(k, node.get(k)!);
    const kids = doc.resolve(node.get("Kids"));
    const type = nameOf(doc.resolve(node.get("Type")));
    if (Array.isArray(kids) && type !== "Page") {
      for (const k of kids) {
        const kd = doc.dict(k);
        if (kd) walk(kd, resources, depth + 1, own, isRef(k) ? k : undefined);
      }
      return;
    }
    out.push({ dict: node, resources, g: at?.g ?? 0, inherited: own, ...(at ? { n: at.n } : {}) });
    if (out.length > doc.l.maxPages) throw limit(`more than ${doc.l.maxPages} pages`);
  };
  walk(top, null, 0, new Map());
  return out;
}

function pageText(
  doc: Doc,
  page: PageRef,
  budget: { left: number },
): ParsedPdfPage & { cut: boolean } {
  const sink = new TextSink(budget, doc.l.order === "position");
  const it = new Interpreter(doc, sink);
  const c = doc.resolve(page.dict.get("Contents"));
  const streams = (Array.isArray(c) ? c.map((x) => doc.resolve(x)) : [c]).filter(isStream);
  const parts: Uint8Array[] = [];
  for (const s of streams) {
    const d = doc.decode(s);
    if (d) parts.push(d, Uint8Array.of(10));
    else it.state.unreadable = true;
  }
  let cut = false;
  try {
    if (parts.length) it.run(Buffer.concat(parts), page.resources, 0);
  } catch (e) {
    if (!(e instanceof TruncatedText)) throw e;
    cut = true;
  }
  const text = sink.text();
  const visible = /[\p{L}\p{N}\p{S}\p{P}]/u.test(text);
  return { index: 0, text, needsOcr: it.state.unreadable || !visible, cut };
}

/** Text per page, within the limits. Throws `PdfRefusal`. Run it in the worker (`text.ts`). */
export function extractPdfText(bytes: Uint8Array, limits: PdfParseLimits): ParsedPdf {
  const doc = new Doc(bytes, limits);
  doc.open();
  const list = pageList(doc);
  const budget = { left: limits.maxTextChars };
  const pages: ParsedPdfPage[] = [];
  let truncated = false;
  for (let i = 0; i < list.length; i++) {
    const p = pageText(doc, list[i]!, budget);
    pages.push({ index: i + 1, text: p.text, needsOcr: p.needsOcr });
    if (p.cut || budget.left <= 0) {
      truncated = i + 1 < list.length || p.cut;
      break;
    }
  }
  return { pages, pageCount: list.length, truncated };
}

/** What a program that draws a file would leave out without a word (`pdf-pictures`, R1-D-643). */
export interface PdfGaps {
  pageCount: number;
  /** Pages whose drawing is not there or cannot be read. */
  unreadable: number[];
  /** Pages with a font of many scripts (`Type0`) that is named but not in the file. */
  fontMissing: number[];
  /** Pages with a picture, or the mask of one, of more dots than any drawing program can hold. */
  tooLarge: number[];
}
/** Filters that a drawing program knows and this parser does not: such a stream is not judged. */
const DRAWN_FILTERS = new Set(["LZWDecode", "LZW", "RunLengthDecode", "RL"]);
const DECODED = new Set(["FlateDecode", "Fl", "ASCII85Decode", "A85", "ASCIIHexDecode", "AHx"]);
const MAX_RESOURCES = 10_000;
/** Four bytes for each dot of it are 2 GiB. */
const MAX_PICTURE_DOTS = 2 ** 29;

/** Whether a stream is packed in a way that drawing programs know and this parser does not. */
function packedOtherwise(doc: Doc, s: PdfStream): boolean {
  const f = doc.resolve(s.dict.get("Filter"));
  const names = (Array.isArray(f) ? f : f === null ? [] : [f]).map((x) => nameOf(doc.resolve(x)));
  const other = names.filter((n) => !DECODED.has(n ?? ""));
  return other.length > 0 && other.every((n) => DRAWN_FILTERS.has(n ?? ""));
}

/** Looks through the pages named, or all of them. Run it in the worker. */
export function pdfGaps(bytes: Uint8Array, limits: PdfParseLimits, only: number[] | null): PdfGaps {
  const doc = new Doc(bytes, limits);
  doc.open();
  const list = pageList(doc);
  const readable = (v: PdfValue): boolean => {
    const s = doc.resolve(v);
    if (!isStream(s)) return false;
    try {
      if (doc.decode(s)) return true;
    } catch (e) {
      // Too large to look through; the drawing program has limits of its own.
      if (e instanceof PdfRefusal && e.code === "IPB-SEC-013") return true;
      throw e;
    }
    return packedOtherwise(doc, s);
  };
  const out: PdfGaps = {
    pageCount: list.length,
    unreadable: [],
    fontMissing: [],
    tooLarge: [],
  };
  const dots = (x: PdfDict) =>
    num(doc.resolve(x.get("Width"))) * num(doc.resolve(x.get("Height"))) > MAX_PICTURE_DOTS;
  /** What the page's resources, and those of the forms on it, name and cannot give. */
  const look = (n: number, r: PdfDict | null, seen: Set<PdfDict>): void => {
    if (!r || seen.has(r)) return;
    seen.add(r);
    if (seen.size > MAX_RESOURCES) throw limit(`more than ${MAX_RESOURCES} resources on a page`);
    for (const v of doc.dict(r.get("Font"))?.values() ?? []) {
      const font = doc.dict(v);
      if (nameOf(doc.resolve(font?.get("Subtype"))) !== "Type0") continue;
      const below = doc.resolve(font!.get("DescendantFonts"));
      const own = doc.dict(Array.isArray(below) ? below[0] : undefined);
      const about = doc.dict(own?.get("FontDescriptor"));
      if (!["FontFile", "FontFile2", "FontFile3"].some((k) => isStream(doc.resolve(about?.get(k)))))
        out.fontMissing.push(n);
    }
    for (const v of doc.dict(r.get("XObject"))?.values() ?? []) {
      const x = doc.dict(v);
      if (!x) continue;
      const masks = [doc.dict(x.get("SMask")), doc.dict(x.get("Mask"))];
      if ([x, ...masks].some((p) => p && dots(p))) out.tooLarge.push(n);
      if (nameOf(doc.resolve(x.get("Subtype"))) === "Form")
        look(n, doc.dict(x.get("Resources")), seen);
    }
  };
  for (const n of only ?? list.map((_, i) => i + 1)) {
    const page = list[n - 1];
    if (!page) continue;
    const c = page.dict.get("Contents");
    const parts = doc.resolve(c);
    if (c !== undefined && c !== null)
      if (!(Array.isArray(parts) ? parts : [c]).every(readable)) out.unreadable.push(n);
    look(n, page.resources, new Set());
  }
  return out;
}

/** For the files beside this one, which import nothing by themselves. */
export const deflate = (b: Uint8Array): Uint8Array => deflateSync(b);
/** At most `most` bytes unpacked, and how many of the packed ones that took. */
export function unpack(b: Uint8Array, most: number): { data: Uint8Array; used: number } {
  const { buffer, engine } = inflateSync(b, {
    maxOutputLength: most,
    finishFlush: zlibConstants.Z_SYNC_FLUSH,
    info: true,
  }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
  return { data: buffer, used: engine.bytesWritten };
}

// ---- worker entry ------------------------------------------------------------------------------

export const PDF_TEXT_WORKER_TASK = "infrabyx-pdf-text";
export const PDF_MARK_WORKER_TASK = "infrabyx-pdf-mark";
export const PDF_GAPS_WORKER_TASK = "infrabyx-pdf-gaps";
export const PDF_BUNDLE_WORKER_TASK = "infrabyx-pdf-bundle";

export type WorkerReply<T = ParsedPdf> =
  | { ok: true; result: T }
  | { ok: false; code: PdfRefusalCode; reason: string; detail: string; file?: number };

const job = workerData as {
  task?: unknown;
  bytes?: ArrayBuffer;
  limits?: PdfParseLimits;
  plan?: MarkJob;
  pages?: number[];
  files?: Uint8Array[];
  bundle?: BundleJob;
} | null;

/** Whatever went wrong while a file was read, as a refusal that says nothing about its content. */
export function refusalOf(e: unknown, file?: number): PdfRefusal {
  const out =
    e instanceof PdfRefusal
      ? e
      : e instanceof RangeError
        ? limit("a parser limit was reached")
        : malformed("the file could not be parsed");
  if (file !== undefined) out.file = file;
  return out;
}
function failed(e: unknown): WorkerReply {
  const r = refusalOf(e);
  return {
    ok: false,
    code: r.code,
    reason: r.reason,
    detail: r.message,
    ...(r.file === undefined ? {} : { file: r.file }),
  };
}

if (!isMainThread && parentPort && job?.bytes && job.limits) {
  const port = parentPort;
  const bytes = new Uint8Array(job.bytes);
  const limits = job.limits;
  if (job.task === PDF_TEXT_WORKER_TASK) {
    let reply: WorkerReply;
    try {
      reply = { ok: true, result: extractPdfText(bytes, limits) };
    } catch (e) {
      reply = failed(e);
    }
    port.postMessage(reply);
  } else if (job.task === PDF_GAPS_WORKER_TASK) {
    let reply: WorkerReply<PdfGaps>;
    try {
      reply = { ok: true, result: pdfGaps(bytes, limits, job.pages ?? null) };
    } catch (e) {
      reply = failed(e) as WorkerReply<PdfGaps>;
    }
    port.postMessage(reply);
  } else {
    // The files beside this one, loaded when they are needed: `.ts` when the source runs under the
    // tests, `.js` once built, as the worker itself.
    const ext = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
    const beside = <T>(name: string) =>
      import(new URL(`./${name}${ext}`, import.meta.url).href) as Promise<T>;
    const work = async (): Promise<unknown> => {
      const self = await beside<typeof import("./parse.js")>("parse");
      const marks = await beside<typeof import("./mark-core.js")>("mark-core");
      const pictures = await beside<typeof import("./picture-core.js")>("picture-core");
      if (job.task === PDF_MARK_WORKER_TASK && job.plan)
        return marks.appendMark(self, bytes, limits, job.plan, pictures);
      if (job.task !== PDF_BUNDLE_WORKER_TASK || !job.files || !job.bundle)
        throw new Error("no such task");
      const { bundle } = await beside<typeof import("./bundle-core.js")>("bundle-core");
      return bundle(self, marks, pictures, job.files, limits, job.bundle, (file) =>
        port.postMessage({ file }),
      );
    };
    work()
      .then((result) => port.postMessage({ ok: true, result }))
      .catch((e: unknown) => port.postMessage(failed(e)));
  }
}
