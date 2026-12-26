// Appends a line of text to every page of a PDF (Udofin PR-UDF-139; R1-D-611): the core of the
// `pdf-mark` adapter, run inside the worker of `parse.ts`, which hands it its reader. It writes an
// incremental update: the file's own bytes stay as they are, and new page objects, one content
// stream for each page, the font and a cross-reference section of the file's own kind follow them.
// So a PDF/A stays one: the text is an artifact in an embedded font, in a colour space that needs no
// output intent, with nothing transparent.
//
// Type imports only: the worker loads this file alone. Erasable TypeScript syntax only.
import type * as Reader from "./parse.js";
import type * as Pictures from "./picture-core.js";

type Doc = Reader.Doc;
type PdfDict = Reader.PdfDict;
type PdfValue = Reader.PdfValue;

/** A font and its fixed entries, prepared by the adapter; widths in thousandths of the size. */
export interface MarkFontPlan {
  name: string;
  file: Uint8Array;
  bbox: number[];
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
}
/** One character: font, glyph, width in thousandths of the size, code point. */
export type MarkGlyph = readonly [font: number, gid: number, width: number, cp: number];
export interface MarkPlan {
  fonts: MarkFontPlan[];
  glyphs: MarkGlyph[];
}
/** The plan with the 16 bytes that identify the new file. */
export interface MarkJob extends MarkPlan {
  id: Uint8Array;
  /** Also in large pale letters across the page, for a mark that is drawn into a picture. */
  across?: boolean;
  /** One place on one page instead of the foot of every page (`stamp`). */
  at?: {
    page: number;
    /** The upper left corner, in parts of the page's sides, and the size of the text in points. */
    x: number;
    y: number;
    size: number;
    picture?: { bytes: Uint8Array; width: number };
  };
}

/** Text size, line height, the distance from the page's edges, and the most lines, in points. */
const SIZE = 8;
const LEAD = 10;
const EDGE = 10;
const MAX_LINES = 3;

export const latin1 = (s: string) => Buffer.from(s, "latin1");
export const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
/** A number as a PDF writes it: never with an exponent, and a small one with its digits. */
export function fixed(x: number): string {
  if (!Number.isFinite(x)) return "0";
  if (Number.isInteger(x)) return BigInt(x).toString();
  const small = Math.max(0, -Math.floor(Math.log10(Math.abs(x)) + 1));
  return x.toFixed(Math.min(5 + small, 20)).replace(/\.?0+$/, "");
}

/** A stream object of `data`, packed. */
export const packed = (r: typeof Reader, dict: string, data: Uint8Array): Uint8Array =>
  streamOf(`${dict} /Filter /FlateDecode`, r.deflate(data));
/** A stream object of bytes that are packed already, or as they are. */
export const streamOf = (dict: string, data: Uint8Array): Uint8Array =>
  Buffer.concat([
    latin1(`<< ${dict} /Length ${data.length} >>\nstream\n`),
    data,
    latin1("\nendstream"),
  ]);
export const pdfName = (s: string): string =>
  `/${s.replace(/[^A-Za-z0-9_.+*-]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, "0")}`)}`;
/** A value as it is written in a file. */
export function write(r: typeof Reader, v: PdfValue, maxDepth: number, depth = 0): string {
  const refuse = (detail: string) => new r.PdfRefusal("IPB-SEC-010", "malformed", detail);
  if (depth > maxDepth) throw refuse("a dictionary is nested too deeply");
  const next = (x: PdfValue) => write(r, x, maxDepth, depth + 1);
  if (v === null) return "null";
  if (typeof v === "boolean") return String(v);
  if (typeof v === "number") return fixed(v);
  if (Array.isArray(v)) return `[${v.map(next).join(" ")}]`;
  if (v instanceof Map)
    return `<< ${[...v].map(([k, x]) => `${pdfName(k)} ${next(x)}`).join(" ")} >>`;
  if (v.k === "name") return pdfName(v.v);
  if (v.k === "ref") return `${v.n} ${v.g} R`;
  if (v.k === "str") return `<${Buffer.from(v.v).toString("hex")}>`;
  throw refuse("a stream stands where a value belongs");
}

/** Writes the fonts once for the document: the object of each, 0 for one that is not used. */
export function embedFonts(
  r: typeof Reader,
  put: (body: string | Uint8Array) => number,
  plan: MarkPlan,
): number[] {
  const used = plan.fonts.map(() => new Map<number, [number, number]>());
  for (const [f, g, w, cp] of plan.glyphs) used[f]!.set(g, [w, cp]);
  return plan.fonts.map((f, i) => {
    const glyphs = [...used[i]!].sort((a, b) => a[0] - b[0]);
    if (!glyphs.length) return 0;
    const file = put(packed(r, `/Length1 ${f.file.length}`, f.file));
    const descriptor = put(
      `<< /Type /FontDescriptor /FontName /${f.name} /Flags 32 /FontBBox [${f.bbox.join(" ")}] ` +
        `/ItalicAngle ${fixed(f.italicAngle)} /Ascent ${f.ascent} /Descent ${f.descent} ` +
        `/CapHeight ${f.capHeight} /StemV 80 /FontFile2 ${file} 0 R >>`,
    );
    const cid = put(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${f.name} ` +
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> " +
        `/FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /DW 1000 ` +
        `/W [${glyphs.map(([g, [w]]) => `${g} [${w}]`).join(" ")}] >>`,
    );
    const map = glyphs.map(
      ([g, [, cp]]) =>
        `<${hex4(g)}> <${Buffer.from(String.fromCodePoint(cp), "utf16le").swap16().toString("hex")}>`,
    );
    const parts: string[] = [];
    for (let k = 0; k < map.length; k += 100) {
      const p = map.slice(k, k + 100);
      parts.push(`${p.length} beginbfchar\n${p.join("\n")}\nendbfchar`);
    }
    const unicode = put(
      packed(
        r,
        "",
        latin1(
          "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
            "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
            "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" +
            `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${parts.join("\n")}\n` +
            "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend",
        ),
      ),
    );
    return put(
      `<< /Type /Font /Subtype /Type0 /BaseFont /${f.name} /Encoding /Identity-H ` +
        `/DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`,
    );
  });
}

export function appendMark(
  r: typeof Reader,
  bytes: Uint8Array,
  limits: Reader.PdfParseLimits,
  plan: MarkJob,
  pictures: typeof Pictures,
): Uint8Array {
  const doc = new r.Doc(bytes, limits);
  doc.open();
  const refuse = (reason: string, detail: string) =>
    new r.PdfRefusal("IPB-SEC-010", reason, detail);
  // An update must point at cross-reference data that readers can follow.
  const prev = doc.startAt;
  if (doc.rebuilt || prev === null) throw refuse("malformed", "the cross-reference data is broken");
  const all = r.pageList(doc);
  const pages = plan.at ? all.slice(plan.at.page - 1, plan.at.page) : all;
  if (!pages.length)
    throw plan.at && all.length
      ? refuse("page_missing", "the file has no such page")
      : refuse("malformed", "the document has no page");

  // ---- writing
  let size = Math.max(r.num(doc.trailer.get("Size")), ...[...doc.xref.keys()].map((n) => n + 1));
  const chunks: Uint8Array[] = [bytes, latin1("\n")];
  let at = bytes.length + 1;
  const entries: Array<{ n: number; g: number; at: number }> = [];
  const push = (b: Uint8Array) => {
    chunks.push(b);
    at += b.length;
  };
  const put = (body: string | Uint8Array, id?: { n: number; g: number }): number => {
    const { n, g } = id ?? { n: size++, g: 0 };
    entries.push({ n, g, at });
    push(latin1(`${n} ${g} obj\n`));
    push(typeof body === "string" ? latin1(body) : body);
    push(latin1("\nendobj\n"));
    return n;
  };
  const ref = (n: number, g = 0): PdfValue => ({ k: "ref", n, g });
  const fonts = embedFonts(r, put, plan);
  const picture = plan.at?.picture && pictures.readPicture(r, plan.at.picture.bytes);
  const drawn = picture ? pictures.putPicture(put, streamOf, picture) : 0;

  // ---- the pages
  /** The lines that fit `width`, broken at spaces, else inside a word. */
  const linesFor = (width: number): MarkGlyph[][] => {
    const max = (width * 1000) / SIZE;
    const lines: MarkGlyph[][] = [];
    let line: MarkGlyph[] = [];
    let taken = 0;
    for (const g of plan.glyphs) {
      if (taken + g[2] > max && line.length) {
        const space = line.map((x) => x[3]).lastIndexOf(32);
        const rest = space > 0 ? line.splice(space).slice(1) : [];
        lines.push(line);
        line = rest;
        taken = rest.reduce((s, x) => s + x[2], 0);
      }
      line.push(g);
      taken += g[2];
    }
    lines.push(line);
    if (lines.length > MAX_LINES || width < 72)
      throw refuse("mark_too_long", "the text does not fit a page's width");
    return lines;
  };
  const seen = new Set<number>();
  /** Drawings that were looked at, when the file has layers. */
  const layered = doc.dict(doc.dict(doc.trailer.get("Root"))?.get("OCProperties"))
    ? new Set<PdfValue>()
    : null;
  for (const page of pages) {
    if (page.n === undefined || seen.has(page.n))
      throw refuse("malformed", "a page is not an object of its own");
    seen.add(page.n);
    const contents = doc.resolve(page.dict.get("Contents"));
    const own: PdfValue[] = Array.isArray(contents)
      ? contents
      : contents === null
        ? []
        : [page.dict.get("Contents")!];
    const content = contentOf(r, doc, own, refuse);
    const { before, after, close, doubt } = balance(r, doc, content);
    // A layer that a drawing leaves open can hide the mark: as many ends as could be missing.
    const missing = layered
      ? leftOpen(r, doc, page.resources, content, layered) + (doubt ? opened(content) : 0)
      : 0;
    if (missing > MAX_ENDS) throw refuse("malformed", "a drawing of a page leaves a layer open");
    const ends = "EMC\n".repeat(missing);

    const box = visibleBox(r, doc, page.inherited);
    const turn = ((r.num(doc.resolve(page.inherited.get("Rotate"))) % 360) + 360) % 360;
    if (!box || turn % 90 !== 0) throw refuse("malformed", "a page without a usable size");
    const [x0, y0, x1, y1] = box;
    const m = upright(turn, box);
    const width = turn % 180 === 0 ? x1 - x0 : y1 - y0;
    const height = turn % 180 === 0 ? y1 - y0 : x1 - x0;
    const lines = plan.at ? [] : linesFor(width - 2 * EDGE);

    const resources: PdfDict = new Map(page.resources ?? []);
    const put1 = (kind: string, prefix: string, values: PdfValue[]): string[] => {
      const d: PdfDict = new Map(doc.dict(resources.get(kind)) ?? []);
      // No name that the page could draw by itself, at a place of its own choice.
      const names = values.map((v, i) => {
        const name = secretName(`${prefix}${i}x`, plan.id);
        d.set(name, v);
        return name;
      });
      resources.set(kind, d);
      return names;
    };
    const fontNames = put1(
      "Font",
      "IbxMark",
      fonts.map((n) => (n ? ref(n) : null)),
    );
    const [colour] = put1("ColorSpace", "IbxGray", [
      [
        { k: "name", v: "CalGray" },
        new Map<string, PdfValue>([["WhitePoint", [0.9505, 1, 1.089]]]),
      ],
    ]);
    const show = (line: readonly MarkGlyph[], size: number) => {
      let font = -1;
      let run = "";
      let out = "";
      const flush = () => {
        if (run) out += `/${fontNames[font]} ${fixed(size)} Tf <${run}> Tj `;
        run = "";
      };
      for (const [f, g] of line) {
        if (f !== font) {
          flush();
          font = f;
        }
        run += hex4(g);
      }
      flush();
      return out;
    };
    const ops = lines.map(
      (line, i) => `1 0 0 1 ${EDGE} ${EDGE + (lines.length - 1 - i) * LEAD} Tm ${show(line, SIZE)}`,
    );
    if (plan.across) {
      // Rising lines from edge to edge, so that no useful part of the page is without one.
      const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
      const wide = plan.glyphs.reduce((sum, g) => sum + g[2], 0) / 1000;
      const size = Math.min(width / c / wide, Math.min(width, height) / 12);
      const half = (wide * size) / 2;
      const rows = Math.max(Math.min(Math.round(height / (width * 0.35)), 12), 1);
      const pale = Array.from({ length: rows + 2 }, (_, i) => {
        const [x, y] = [width / 2 - half * c, ((i - 0.5) * height) / rows - half * s];
        return `${[c, s, -s, c, x, y].map(fixed).join(" ")} Tm ${show(plan.glyphs, size)}`;
      });
      ops.unshift("0.85 sc", ...pale, "0.25 sc");
    }
    let picturePlace = "";
    if (plan.at) {
      const { x, y, size: tall, picture: asked } = plan.at;
      const [left, top] = [x * width, (1 - y) * height];
      const wide = plan.glyphs.reduce((sum, g) => sum + g[2], 0) / 1000;
      if (picture && asked) {
        const w = asked.width * width;
        const h = (w * picture.height) / picture.width;
        if (left + w > width || top - h < 0) throw refuse("no_room", "the picture leaves the page");
        const [label] = put1("XObject", "IbxStamp", [ref(drawn)]);
        picturePlace =
          `q ${[w, 0, 0, h, left, top - h].map(fixed).join(" ")} cm ` +
          `${picture.turn.map(fixed).join(" ")} cm /${label} Do Q\n`;
      }
      if (plan.glyphs.length) {
        if (left + wide * tall > width || top - tall * 1.1 < 0)
          throw refuse("no_room", "the text leaves the page");
        ops.push(
          `0 sc 1 0 0 1 ${fixed(left)} ${fixed(top - tall * 0.8)} Tm ${show(plan.glyphs, tall)}`,
        );
      }
    }
    const kind = plan.at
      ? "/Artifact BMC"
      : "/Artifact << /Type /Pagination /Subtype /Watermark >> BDC";
    const text = ops.length ? `/${colour} cs 0.25 sc\nBT\n${ops.join("\n")}\nET\n` : "";
    const drawnMark = `${kind}\nq\n${m.map(fixed).join(" ")} cm\n${picturePlace}${text}Q\nEMC\n`;
    const dict: PdfDict = new Map(page.dict);
    if (doubt) {
      // Programs may read this content in more ways than one: it becomes a drawing, which ends with
      // all that it leaves behind, but for a layer in some programs.
      const name = secretName("Ibx", plan.id);
      const form: PdfDict = new Map<string, PdfValue>([
        ["Type", { k: "name", v: "XObject" }],
        ["Subtype", { k: "name", v: "Form" }],
        ["BBox", boxOf(r, doc, page.inherited.get("MediaBox"))!],
        ["Resources", page.resources ?? new Map()],
      ]);
      const inner = write(r, form, limits.maxDepth).slice(2, -2).trim();
      const drawings: PdfDict = new Map(doc.dict(resources.get("XObject")) ?? []);
      drawings.set(name, ref(put(packed(r, inner, content))));
      resources.set("XObject", drawings);
      const whole = `q /${name} Do Q\n${ends}${drawnMark}`;
      dict.set("Contents", ref(put(packed(r, "", latin1(whole)))));
    } else {
      // As it was read here, and not the page's own streams, which another program may read
      // differently (a wrong length, a filter under another name).
      const whole = [
        latin1("q\n".repeat(before + 1)),
        content,
        latin1(`\n${close}${"Q\n".repeat(after + 1)}${ends}${drawnMark}`),
      ];
      dict.set("Contents", ref(put(packed(r, "", Buffer.concat(whole)))));
    }
    dict.set("Resources", resources);
    put(write(r, dict, limits.maxDepth), { n: page.n, g: page.g });
  }

  // ---- the cross-reference section, of the file's own kind
  const id = doc.resolve(doc.trailer.get("ID"));
  const fresh: PdfValue = { k: "str", v: plan.id };
  const first = Array.isArray(id) && r.isStr(id[0]) ? id[0] : fresh;
  const tail: PdfDict = new Map<string, PdfValue>([["Prev", prev]]);
  for (const k of ["Root", "Info"]) if (doc.trailer.has(k)) tail.set(k, doc.trailer.get(k)!);
  tail.set("ID", [first, fresh]);
  const start = at;
  if (doc.xrefStream) entries.push({ n: size++, g: 0, at });
  tail.set("Size", size);
  entries.sort((a, b) => a.n - b.n);
  const runs: Array<typeof entries> = [];
  for (const e of entries) {
    const last = runs.at(-1);
    if (last && last.at(-1)!.n + 1 === e.n) last.push(e);
    else runs.push([e]);
  }
  if (doc.xrefStream) {
    const rows = Buffer.alloc(entries.length * 7);
    entries.forEach((e, i) => {
      rows.writeUInt8(1, i * 7);
      rows.writeUInt32BE(e.at, i * 7 + 1);
      rows.writeUInt16BE(e.g, i * 7 + 5);
    });
    tail.set("Type", { k: "name", v: "XRef" });
    tail.set("W", [1, 4, 2]);
    tail.set(
      "Index",
      runs.flatMap((x) => [x[0]!.n, x.length]),
    );
    tail.set("Length", rows.length);
    push(latin1(`${size - 1} 0 obj\n${write(r, tail, limits.maxDepth)}\nstream\n`));
    push(rows);
    push(latin1("\nendstream\nendobj\n"));
  } else {
    const table = runs.map(
      (x) =>
        `${x[0]!.n} ${x.length}\n` +
        x
          .map((e) => `${String(e.at).padStart(10, "0")} ${String(e.g).padStart(5, "0")} n \n`)
          .join(""),
    );
    push(
      latin1(
        `xref\n0 1\n0000000000 65535 f \n${table.join("")}trailer\n${write(r, tail, limits.maxDepth)}\n`,
      ),
    );
  }
  push(latin1(`startxref\n${start}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(chunks));
}

/** The page as it is seen: its lower left corner and the direction of its lower edge, as a matrix. */
export function upright(turn: number, box: readonly [number, number, number, number]): number[] {
  const [x0, y0, x1, y1] = box;
  return turn === 90
    ? [0, 1, -1, 0, x1, y0]
    : turn === 180
      ? [-1, 0, 0, -1, x1, y1]
      : turn === 270
        ? [0, -1, 1, 0, x0, y1]
        : [1, 0, 0, 1, x0, y0];
}

/** A page's own content, unpacked and in one piece. */
function contentOf(
  r: typeof Reader,
  doc: Doc,
  own: readonly PdfValue[],
  refuse: (reason: string, detail: string) => Error,
): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const v of own) {
    const s = doc.resolve(v);
    if (!r.isStream(s)) continue;
    const d = doc.decode(s, true);
    if (!d) throw refuse("unreadable", "a page's content cannot be read");
    parts.push(d, Uint8Array.of(10));
  }
  return Buffer.concat(parts);
}

/** Every operator of a content stream (PDF 1.7, Annex A), and the words that are values. */
const VALUES = new Set(["true", "false", "null"]);
const OPERATORS = new Set(
  (
    "b B b* B* BDC BMC BT BX c cm CS cs d d0 d1 Do DP EMC ET EX f F f* G g gs h i j J K k l m M MP " +
    "n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y ' \""
  ).split(" "),
);
const MAX_NESTED = 20;
/** The most ends of marked parts that are written before a mark, and drawings followed to count them. */
const MAX_ENDS = 50_000;
const MAX_STEPS = 2000;

/**
 * How many `q` to put before and `Q` after a page's own content so that the mark is drawn in the
 * page's first state, whatever that content leaves behind (a moved origin, a clip that hides it),
 * and `close` for text and marked parts left open (one may be a hidden layer). `doubt`: programs may
 * read the content in more ways than one, so that none of this can be relied upon. A picture among
 * the content always is such a doubt, since each program finds its end in a way of its own.
 */
export function balance(
  r: typeof Reader,
  doc: Doc,
  content: Uint8Array,
): { before: number; after: number; close: string; doubt: boolean } {
  const lx = new r.Lexer(content, 0, doc.l.maxDepth);
  let depth = 0;
  let least = 0;
  let marked = 0;
  let text = false;
  let doubt = false;
  /** The lists and dictionaries that are open. */
  const open: string[] = [];
  for (;;) {
    const t = lx.token();
    if (t.t === "eof") break;
    if (t.t === "punct") {
      if (t.v === "[" || t.v === "<<") {
        if (open.push(t.v) > MAX_NESTED) doubt = true;
      } else if (open.pop() !== (t.v === "]" ? "[" : t.v === ">>" ? "<<" : "")) doubt = true;
      else if (t.v === ">>" && content[lx.p - 2] !== 0x3e) doubt = true;
      continue;
    }
    // Two bytes that are space to some programs.
    if (t.t === "name" && /[\x80\xff]/.test(t.v)) doubt = true;
    if (t.t !== "kw" || VALUES.has(t.v)) continue;
    if (t.v === "BI") r.skipInlineImage(lx);
    if (!OPERATORS.has(t.v) || open.length) {
      doubt = true;
      continue;
    }
    if (t.v === "q") depth += 1;
    else if (t.v === "Q") least = Math.min(least, (depth -= 1));
    else if (t.v === "BT" || t.v === "ET") text = t.v === "BT";
    else if (t.v === "BDC" || t.v === "BMC") marked += 1;
    else if (t.v === "EMC") marked = Math.max(0, marked - 1);
  }
  return {
    before: -least,
    after: depth - least,
    close: (text ? "ET\n" : "") + "EMC\n".repeat(marked),
    doubt: doubt || lx.cut || open.length > 0,
  };
}

/** The most marked parts that a program could see begin in some content, and drawings called. */
const opened = (content: Uint8Array): number => times(content, /B[DM]C/g);
const drawsIn = (content: Uint8Array): number => times(content, /Do/g);
const times = (content: Uint8Array, what: RegExp): number =>
  Buffer.from(content).toString("latin1").match(what)?.length ?? 0;

/** A name that a file cannot hold: it is made of `id`, which is a hash over the file. */
export const secretName = (kind: string, id: Uint8Array): string =>
  `${kind}${Buffer.from(id).toString("hex")}`;

/**
 * How many marked parts the drawings of a page could leave open, in any reading of them; Infinity
 * when that cannot be said. If one is a hidden layer, some programs also hide what the page draws
 * afterwards. Of a drawing that programs may read in more ways than one (a picture among its
 * content), every part that begins counts, for each time that it could be drawn.
 */
function leftOpen(
  r: typeof Reader,
  doc: Doc,
  resources: PdfDict | null,
  content: Uint8Array,
  sound: Set<PdfValue>,
): number {
  /** Drawings that leave something open. */
  const open = new Map<PdfValue, number>();
  const seen = new Set<PdfValue>();
  /** Whether a glyph or a pattern draws something by its name. */
  let loose = false;
  /** `form`: drawn by its name; anything else (a glyph, a pattern) as often as a program likes. */
  const look = (v: PdfValue | undefined, form: boolean): boolean => {
    const s = doc.resolve(v);
    if (!r.isStream(s) || sound.has(s)) return true;
    if ((doc.resolve(s.dict.get("Subtype")) as { v?: unknown } | null)?.v === "Image") return true;
    const text = s.unsure ? null : doc.decode(s, true);
    if (!text) return false;
    const { close, doubt } = opened(text) ? balance(r, doc, text) : { close: "", doubt: false };
    const most = doubt ? opened(text) : close.split("EMC").length - 1;
    if (most && !form) return false;
    if (!form && drawsIn(text)) loose = true;
    if (most) open.set(s, most);
    if (seen.has(s)) return true;
    seen.add(s);
    return inside(doc.dict(s.dict.get("Resources")));
  };
  const inside = (from: PdfDict | null): boolean => {
    const all = (kind: string) => [...(doc.dict(from?.get(kind))?.values() ?? [])];
    const fonts = all("Font");
    for (const v of all("ExtGState")) {
      const state = doc.dict(v);
      if (!look(doc.dict(state?.get("SMask"))?.get("G"), false)) return false;
      const font = doc.resolve(state?.get("Font"));
      if (Array.isArray(font)) fonts.push(font[0] ?? null);
    }
    for (const v of fonts) {
      const font = doc.dict(v);
      if (!font?.has("CharProcs") || seen.has(font)) continue;
      seen.add(font);
      for (const glyph of doc.dict(font.get("CharProcs"))?.values() ?? [])
        if (!look(glyph, false)) return false;
      if (!inside(doc.dict(font.get("Resources")))) return false;
    }
    return (
      all("Pattern").every((v) => look(v, false)) && all("XObject").every((v) => look(v, true))
    );
  };
  if (!inside(resources)) return Infinity;
  if (!open.size) {
    seen.forEach((s) => sound.add(s));
    return 0;
  }
  if (loose) return Infinity;

  // Each `Do` could draw any drawing whose name can be seen from there.
  let steps = 0;
  const most = (text: Uint8Array, scope: ReadonlySet<PdfValue>, path: PdfValue[]): number => {
    const calls = drawsIn(text);
    let worst = 0;
    for (const s of calls ? scope : []) {
      if (!r.isStream(s)) continue;
      if (path.includes(s) || (steps += 1) > MAX_STEPS) return Infinity;
      const own = doc.dict(s.dict.get("Resources"));
      const names = new Set([...scope, ...drawings(own)]);
      names.delete(s);
      worst = Math.max(worst, (open.get(s) ?? 0) + most(doc.decode(s, true)!, names, [...path, s]));
    }
    return worst && calls * worst;
  };
  const drawings = (from: PdfDict | null) =>
    [...(doc.dict(from?.get("XObject"))?.values() ?? [])]
      .map((v) => doc.resolve(v))
      .filter(
        (s) =>
          r.isStream(s) &&
          (doc.resolve(s.dict.get("Subtype")) as { v?: unknown } | null)?.v !== "Image",
      );
  return most(content, new Set(drawings(resources)), []);
}

/** A box as its lower left and upper right corner; null when it is none. */
export function boxOf(
  r: typeof Reader,
  doc: Doc,
  value: PdfValue | undefined,
): [number, number, number, number] | null {
  const v = doc.resolve(value);
  if (!Array.isArray(v) || v.length < 4) return null;
  const [a, b, c, d] = v.map((x) => r.num(doc.resolve(x), Number.NaN)) as number[];
  if (![a, b, c, d].every((x) => Math.abs(x!) < 1e6)) return null;
  return [Math.min(a!, c!), Math.min(b!, d!), Math.max(a!, c!), Math.max(b!, d!)];
}

/** The page's crop box within its media box, over a size that has room for a mark. */
export function visibleBox(
  r: typeof Reader,
  doc: Doc,
  inherited: PdfDict,
  wide = 2 * EDGE,
  high = MAX_LINES * LEAD + 2 * EDGE,
): [number, number, number, number] | null {
  const media = boxOf(r, doc, inherited.get("MediaBox"));
  if (!media) return null;
  // An empty crop box is none, as programs take it.
  const asked = boxOf(r, doc, inherited.get("CropBox"));
  const crop = asked && asked[2] > asked[0] && asked[3] > asked[1] ? asked : media;
  const out: [number, number, number, number] = [
    Math.max(media[0], crop[0]),
    Math.max(media[1], crop[1]),
    Math.min(media[2], crop[2]),
    Math.min(media[3], crop[3]),
  ];
  return out[2] - out[0] > wide && out[3] - out[1] > high ? out : null;
}
