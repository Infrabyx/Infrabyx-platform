// Appends a line of text to every page of a PDF (Udofin PR-UDF-139; R1-D-611): the core of the
// `pdf-mark` adapter, run inside the worker of `parse.ts`, which hands it its reader. It writes an
// incremental update: the file's own bytes stay as they are, and new page objects, one content
// stream for each page, the font and a cross-reference section of the file's own kind follow them.
// So a PDF/A stays one: the text is an artifact in an embedded font, in a colour space that needs no
// output intent, with nothing transparent.
//
// Type imports only: the worker loads this file alone. Erasable TypeScript syntax only.
import type * as Reader from "./parse.js";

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
}

/** Text size, line height, the distance from the page's edges, and the most lines, in points. */
const SIZE = 8;
const LEAD = 10;
const EDGE = 10;
const MAX_LINES = 3;

const latin1 = (s: string) => Buffer.from(s, "latin1");
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
const fixed = (x: number) => (Number.isInteger(x) ? x.toFixed(0) : x.toFixed(5).replace(/0+$/, ""));

export function appendMark(
  r: typeof Reader,
  bytes: Uint8Array,
  limits: Reader.PdfParseLimits,
  plan: MarkJob,
): Uint8Array {
  const doc = new r.Doc(bytes, limits);
  doc.open();
  const refuse = (reason: string, detail: string) =>
    new r.PdfRefusal("IPB-SEC-010", reason, detail);
  // An update must point at cross-reference data that readers can follow.
  const prev = doc.startAt;
  if (doc.rebuilt || prev === null) throw refuse("malformed", "the cross-reference data is broken");
  const pages = r.pageList(doc);
  if (!pages.length) throw refuse("malformed", "the document has no page");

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
  const stream = (dict: string, data: Uint8Array) => {
    const z = r.deflate(data);
    return Buffer.concat([
      latin1(`<< ${dict} /Length ${z.length} /Filter /FlateDecode >>\nstream\n`),
      z,
      latin1("\nendstream"),
    ]);
  };
  const ref = (n: number, g = 0): PdfValue => ({ k: "ref", n, g });
  const name = (s: string) =>
    `/${s.replace(/[^A-Za-z0-9_.+*-]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, "0")}`)}`;
  const write = (v: PdfValue, depth = 0): string => {
    if (depth > limits.maxDepth)
      throw refuse("malformed", "a page dictionary is nested too deeply");
    if (v === null) return "null";
    if (typeof v === "boolean") return String(v);
    if (typeof v === "number") return fixed(v);
    if (Array.isArray(v)) return `[${v.map((x) => write(x, depth + 1)).join(" ")}]`;
    if (v instanceof Map)
      return `<< ${[...v].map(([k, x]) => `${name(k)} ${write(x, depth + 1)}`).join(" ")} >>`;
    if (v.k === "name") return name(v.v);
    if (v.k === "ref") return `${v.n} ${v.g} R`;
    if (v.k === "str") return `<${Buffer.from(v.v).toString("hex")}>`;
    throw refuse("malformed", "a stream stands where a value belongs");
  };

  // ---- the fonts, once for the document
  const used = plan.fonts.map(() => new Map<number, [number, number]>());
  for (const [f, g, w, cp] of plan.glyphs) used[f]!.set(g, [w, cp]);
  const fonts = plan.fonts.map((f, i) => {
    const glyphs = [...used[i]!].sort((a, b) => a[0] - b[0]);
    if (!glyphs.length) return 0;
    const file = put(stream(`/Length1 ${f.file.length}`, f.file));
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
      stream(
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
    const { before, after } = balance(r, doc, own, refuse);

    const box = visibleBox(r, doc, page.inherited);
    const turn = ((r.num(doc.resolve(page.inherited.get("Rotate"))) % 360) + 360) % 360;
    if (!box || turn % 90 !== 0) throw refuse("malformed", "a page without a usable size");
    const [x0, y0, x1, y1] = box;
    // The page as it is seen: its lower left corner and the direction of its lower edge.
    const m =
      turn === 90
        ? [0, 1, -1, 0, x1, y0]
        : turn === 180
          ? [-1, 0, 0, -1, x1, y1]
          : turn === 270
            ? [0, -1, 1, 0, x0, y1]
            : [1, 0, 0, 1, x0, y0];
    const width = turn % 180 === 0 ? x1 - x0 : y1 - y0;
    const lines = linesFor(width - 2 * EDGE);

    const resources: PdfDict = new Map(page.resources ?? []);
    const put1 = (kind: string, prefix: string, values: PdfValue[]): string[] => {
      const d: PdfDict = new Map(doc.dict(resources.get(kind)) ?? []);
      const names = values.map((v) => {
        let i = 0;
        while (d.has(`${prefix}${i}`)) i += 1;
        d.set(`${prefix}${i}`, v);
        return `${prefix}${i}`;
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
      const height = turn % 180 === 0 ? y1 - y0 : x1 - x0;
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
    const open = put(stream("", latin1("q\n".repeat(before + 1))));
    const mark = put(
      stream(
        "",
        latin1(
          `\n${"Q\n".repeat(after + 1)}` +
            "/Artifact << /Type /Pagination /Subtype /Watermark >> BDC\nq\n" +
            `${m.map(fixed).join(" ")} cm\n/${colour} cs 0.25 sc\nBT\n${ops.join("\n")}\nET\nQ\nEMC\n`,
        ),
      ),
    );
    const dict: PdfDict = new Map(page.dict);
    dict.set("Contents", [ref(open), ...own, ref(mark)]);
    dict.set("Resources", resources);
    put(write(dict), { n: page.n, g: page.g });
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
    push(latin1(`${size - 1} 0 obj\n${write(tail)}\nstream\n`));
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
    push(latin1(`xref\n0 1\n0000000000 65535 f \n${table.join("")}trailer\n${write(tail)}\n`));
  }
  push(latin1(`startxref\n${start}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * How many `q` to put before and `Q` after a page's own content so that the mark is drawn in the
 * page's first state, whatever that content leaves behind (a moved origin, a clip that hides it).
 */
function balance(
  r: typeof Reader,
  doc: Doc,
  own: readonly PdfValue[],
  refuse: (reason: string, detail: string) => Error,
): { before: number; after: number } {
  const parts: Uint8Array[] = [];
  for (const v of own) {
    const s = doc.resolve(v);
    if (!r.isStream(s)) continue;
    const d = doc.decode(s);
    if (!d) throw refuse("unreadable", "a page's content cannot be read");
    parts.push(d, Uint8Array.of(10));
  }
  const lx = new r.Lexer(Buffer.concat(parts), 0, doc.l.maxDepth);
  let depth = 0;
  let least = 0;
  for (;;) {
    const t = lx.token();
    if (t.t === "eof") break;
    if (t.t !== "kw") continue;
    if (t.v === "q") depth += 1;
    else if (t.v === "Q") least = Math.min(least, (depth -= 1));
    else if (t.v === "BI") r.skipInlineImage(lx);
  }
  return { before: -least, after: depth - least };
}

/** The page's crop box within its media box, lower left and upper right. */
function visibleBox(
  r: typeof Reader,
  doc: Doc,
  inherited: PdfDict,
): [number, number, number, number] | null {
  const box = (key: string): [number, number, number, number] | null => {
    const v = doc.resolve(inherited.get(key));
    if (!Array.isArray(v) || v.length < 4) return null;
    const [a, b, c, d] = v.map((x) => r.num(doc.resolve(x), Number.NaN)) as number[];
    if (![a, b, c, d].every((x) => Math.abs(x!) < 1e6)) return null;
    return [Math.min(a!, c!), Math.min(b!, d!), Math.max(a!, c!), Math.max(b!, d!)];
  };
  const media = box("MediaBox");
  if (!media) return null;
  const crop = box("CropBox") ?? media;
  const out: [number, number, number, number] = [
    Math.max(media[0], crop[0]),
    Math.max(media[1], crop[1]),
    Math.min(media[2], crop[2]),
    Math.min(media[3], crop[3]),
  ];
  return out[2] - out[0] > 2 * EDGE && out[3] - out[1] > MAX_LINES * LEAD + 2 * EDGE ? out : null;
}
