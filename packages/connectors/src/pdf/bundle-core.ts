// Joins PDF, JPEG and PNG files into one new PDF (Equator PR-EQ-063; R1-D-663): the core of the
// `pdf-bundle` adapter, run inside the worker of `parse.ts`, which hands it its reader.
//
// Nothing of a file is taken over but what draws its pages, and that by name: the page's content and
// what the content uses, its size and turn, and those marks on it that are part of how it looks (a
// highlight, a stamp, a filled field), each without what it would do. So a script, a link, an attached
// file, a hidden earlier version or the name of an author has no way in. Layers keep being shown or
// hidden as the file says.
//
// A page's content becomes a drawing of its own, cut to what is seen of the page, and the strip is
// drawn before it: whatever that content says or leaves open ends with it. So it cannot reach the
// strip, and what was cut off a page stays cut off. A mark that goes past that edge is drawn in the
// same way. What would be missing without a word (a field that has a value and no drawing of it) is
// refused.
//
// Type imports only: the worker loads this file alone. Erasable TypeScript syntax only.
import type * as Reader from "./parse.js";
import type * as Marks from "./mark-core.js";
import type * as Pictures from "./picture-core.js";

type Doc = Reader.Doc;
type PdfDict = Reader.PdfDict;
type PdfValue = Reader.PdfValue;

export interface BundlePart {
  /** Its bookmark; without one it has none. */
  title?: string;
  /** An index: its links that begin with `links` and end in n lead to file n, counted from 0. */
  index?: boolean;
}
export interface BundleJob {
  parts: BundlePart[];
  links?: string;
  /** Lines in a strip below each page, `{page}` and `{pages}` filled in. */
  strip?: string[];
  /** Every character that the strip can need, as glyphs. */
  plan?: Marks.MarkPlan;
  title?: string;
  /** `D:YYYYMMDDHHmmSSZ` */
  at: string;
  id: Uint8Array;
  maxPages: number;
  maxOutputBytes: number;
}
export interface Bundled {
  pdf: Uint8Array;
  pageCount: number;
  /** The first page of each file, counted from 1. */
  starts: number[];
}

const A4 = [595.28, 841.89] as const;
const PICTURE_MARGIN = 36;
/** The strip: room for one line or two of at most 9 points. */
const LINE = 11;
const STRIP_EDGE = 5;
const STRIP_SIZE = 9;

/** Marks that are part of how a page looks. */
const MARKS = new Set(
  (
    "FreeText Line Square Circle Polygon PolyLine Highlight Underline Squiggly StrikeOut Stamp " +
    "Caret Ink Widget"
  ).split(" "),
);
/**
 * What a mark needs, and what one without a drawing of its own is drawn from. Its comment, author,
 * action and value are not among it.
 */
const MARK_KEYS = "Subtype Rect F OC".split(" ");
const SHAPE_KEYS = "BS Border BE C IC CA ca BM QuadPoints L LE LL LLE Vertices InkList RD".split(
  " ",
);
/** What resources may hold, each by names that somebody chose. */
const RESOURCES = new Set(
  "Font XObject ExtGState ColorSpace Pattern Shading Properties".split(" "),
);
/** Two more dictionaries of chosen names, inside a font and a colour space. */
const NAMED = new Set(["CharProcs", "Colorants"]);
/** Every other entry that says how something is drawn; one that is not here is left out. */
const TAKEN = new Set(
  // any object, a stream, a picture, a drawing
  (
    "Type Subtype Name Filter DecodeParms Predictor Colors BitsPerComponent Columns Rows " +
    "EarlyChange K EndOfLine EncodedByteAlign EndOfBlock BlackIs1 DamagedRowsBeforeError " +
    "ColorTransform JBIG2Globals Width Height ColorSpace Intent ImageMask Mask Decode Interpolate " +
    "SMask SMaskInData Matte OC FormType BBox Matrix Resources Group S CS I " +
    // fonts
    "BaseFont FirstChar LastChar Widths FontDescriptor Encoding ToUnicode DescendantFonts " +
    "CIDSystemInfo Registry Ordering Supplement W W2 DW DW2 CIDToGIDMap FontBBox FontMatrix " +
    "CharProcs FontName FontFamily FontStretch FontWeight Flags ItalicAngle Ascent Descent Leading " +
    "CapHeight XHeight StemV StemH AvgWidth MaxWidth MissingWidth FontFile FontFile2 FontFile3 " +
    "Length1 Length2 Length3 CharSet CIDSet FD Style Panose BaseEncoding Differences CMapName WMode " +
    "UseCMap " +
    // states, patterns, shadings, functions, colours
    "LW LC LJ ML D RI OP op OPM Font BG BG2 UCR UCR2 TR TR2 FL SM SA BM CA ca AIS TK G BC " +
    "PatternType PaintType TilingType XStep YStep Shading ExtGState ShadingType Background AntiAlias " +
    "Coords Domain Function Extend BitsPerCoordinate BitsPerFlag VerticesPerRow FunctionType Range " +
    "Size BitsPerSample Order Encode C0 C1 N Functions Bounds Alternate WhitePoint BlackPoint Gamma " +
    "Colorants Process Components MixingHints Solidities PrintingOrder DotGain " +
    // layers
    "OCGs P VE"
  ).split(" "),
);
/** The names that `Type` and `S` may give; `S` is also the name of what an action does. */
const TYPES = new Set(
  "Font FontDescriptor Encoding CMap XObject ExtGState Pattern Shading Group Mask OCG OCMD Border".split(
    " ",
  ),
);
const STYLES = new Set("Alpha Luminosity Transparency S D B I U C".split(" "));
/** Things that are never part of a page's look, wherever they are named. */
const NEVER = new Set(
  (
    "Action Filespec EmbeddedFile Page Pages Catalog Annot Sig SigRef StructElem StructTreeRoot " +
    "ObjStm XRef Metadata Outlines Collection"
  ).split(" "),
);

/** The kind of thing that the look of a mark is, where a page comes to draw it. */
const LOOK = "Look";
/** What a mark's flags say: never shown, printed too, not turned with its page, not on a screen. */
const HIDDEN = 2;
const PRINT = 4;
const NO_TURN = 16;
const NO_VIEW = 32;
/** The most entries that the lists of a mark may have, and how deep they may lie in each other. */
const MAX_LISTED = 200_000;
const MAX_LISTS = 8;
/** The largest unit a page may have (PDF 1.7, Annex C). */
const MAX_UNIT = 75_000;

export function bundle(
  r: typeof Reader,
  m: typeof Marks,
  pics: typeof Pictures,
  files: readonly Uint8Array[],
  limits: Reader.PdfParseLimits,
  job: BundleJob,
  /** Told before each file, so that a call that is stopped can name it. */
  onFile?: (i: number) => void,
): Bundled {
  const { latin1, fixed, hex4 } = m;
  const refuse = (reason: string, detail: string) =>
    new r.PdfRefusal(reason === "limit" ? "IPB-SEC-013" : "IPB-SEC-010", reason, detail);
  const nameOf = (v: PdfValue): string | null =>
    (v as { k?: string } | null)?.k === "name" ? (v as { v: string }).v : null;
  const isRef = (v: PdfValue | undefined): v is { k: "ref"; n: number; g: number } =>
    (v as { k?: string } | null | undefined)?.k === "ref";

  // ---- writing
  const chunks: Uint8Array[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let at = chunks[0]!.length;
  /** Where each object is; object n is at n - 1. */
  const offsets: number[] = [];
  const reserve = () => offsets.push(-1);
  const putAt = (n: number, body: string | Uint8Array) => {
    offsets[n - 1] = at;
    for (const b of [
      latin1(`${n} 0 obj\n`),
      typeof body === "string" ? latin1(body) : body,
      latin1("\nendobj\n"),
    ]) {
      chunks.push(b);
      at += b.length;
    }
    if (at > job.maxOutputBytes)
      throw refuse("limit", `the joined file is over ${job.maxOutputBytes} bytes`);
  };
  const put = (body: string | Uint8Array): number => {
    const n = reserve();
    putAt(n, body);
    return n;
  };
  const text = (s: string) => `<feff${Buffer.from(s, "utf16le").swap16().toString("hex")}>`;
  const catalog = reserve();
  const tree = reserve();
  const pages: number[] = [];
  const starts: number[] = [];
  const layers: { all: number[]; off: number[] } = { all: [], off: [] };
  /** The page's resources are open to what it draws, so no paper may know a name in them. */
  const [STRIP_NAME, PAGE_NAME, MARK_NAME, GREY] = ["S", "P", "M", "G"].map((k) =>
    m.secretName(k, job.id),
  ) as [string, string, string, string];
  /** What is written once every page has its number and every file its place. */
  const strips: Array<{ at: number; wide: number; unit: number; page: number }> = [];
  const leads: Array<{ at: number; rect: number[]; to: number; from: number }> = [];

  // ---- the strip
  const fonts = job.plan ? m.embedFonts(r, put, job.plan) : [];
  const glyphOf = new Map((job.plan?.glyphs ?? []).map((g) => [g[3], g]));
  const lines = job.strip ?? [];
  const strip = lines.length ? lines.length * LINE + 2 * STRIP_EDGE : 0;
  /** A drawing of its own, so that its names cannot meet those of the page. */
  const writeStrip = ({ at: n, wide, unit, page }: (typeof strips)[number]) => {
    const ops = lines.map((template, i) => {
      const glyphs = [
        ...template.replace(/\{page\}/g, `${page}`).replace(/\{pages\}/g, `${pages.length}`),
      ].map((c) => {
        const g = glyphOf.get(c.codePointAt(0)!);
        if (!g) throw refuse("text_invalid", "a character of the strip has no glyph");
        return g;
      });
      const width = glyphs.reduce((sum, g) => sum + g[2], 0) / 1000;
      const size = Math.min(STRIP_SIZE / unit, (wide * 0.96) / Math.max(width, 0.001));
      let shown = "";
      let font = -1;
      for (const [f, g] of glyphs) {
        if (f !== font) shown += `${font < 0 ? "" : "> Tj "}/F${f} ${fixed(size)} Tf <`;
        font = f;
        shown += hex4(g);
      }
      const y = (STRIP_EDGE + 2 + (lines.length - 1 - i) * LINE) / unit;
      return glyphs.length
        ? `1 0 0 1 ${fixed((wide - width * size) / 2)} ${fixed(y)} Tm ${shown}> Tj`
        : "";
    });
    const named = fonts.map((f, i) => (f ? `/F${i} ${f} 0 R` : "")).join(" ");
    putAt(
      n,
      m.packed(
        r,
        `/Type /XObject /Subtype /Form /BBox [0 0 ${fixed(wide)} ${fixed(strip / unit)}] ` +
          `/Resources << /Font << ${named} >> /ColorSpace << /${GREY} [/CalGray << /WhitePoint [0.9505 1 1.089] >>] >> >>`,
        // A grey of its own: what "grey" means on a page, that page's paper may have changed.
        latin1(`BT /${GREY} cs 0 sc ${ops.join(" ")} ET`),
      ),
    );
  };
  const startPage = (): { n: number; page: number } => {
    if (pages.length >= job.maxPages) throw refuse("limit", `more than ${job.maxPages} pages`);
    const n = reserve();
    pages.push(n);
    return { n, page: pages.length };
  };
  const STRIP_TAG = "/Artifact << /Type /Pagination /Subtype /Footer >> BDC\n";

  // ---- one picture: on a sheet of A4, upright or on its side as the picture is
  const addPicture = (bytes: Uint8Array) => {
    const p = pics.readPicture(r, bytes);
    const picture = pics.putPicture(put, m.streamOf, p);
    const [w, h] = p.width > p.height ? [A4[1], A4[0]] : [A4[0], A4[1]];
    const k = Math.min((w - 2 * PICTURE_MARGIN) / p.width, (h - 2 * PICTURE_MARGIN) / p.height);
    const { n, page } = startPage();
    const place = [k * p.width, 0, 0, k * p.height, (w - k * p.width) / 2, (h - k * p.height) / 2];
    let ops = `q ${place.map(fixed).join(" ")} cm ${p.turn.map(fixed).join(" ")} cm /${PAGE_NAME} Do Q\n`;
    let drawings = `/${PAGE_NAME} ${picture} 0 R`;
    if (strip) {
      const form = reserve();
      strips.push({ at: form, wide: w, unit: 1, page });
      ops += `${STRIP_TAG}q 1 0 0 1 0 ${-strip} cm /${STRIP_NAME} Do Q\nEMC\n`;
      drawings += ` /${STRIP_NAME} ${form} 0 R`;
    }
    const contents = put(m.packed(r, "", latin1(ops)));
    putAt(
      n,
      `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 ${-strip} ${fixed(w)} ${fixed(h)}] ` +
        `/Resources << /XObject << ${drawings} >> >> /Contents ${contents} 0 R >>`,
    );
  };

  // ---- one PDF
  const addPdf = (bytes: Uint8Array, part: BundlePart, file: number) => {
    const doc = new r.Doc(bytes, limits);
    doc.open();
    const list = r.pageList(doc);
    if (!list.length) throw refuse("malformed", "the document has no page");
    const kindOf = (d: PdfDict | null, k: string) => nameOf(doc.resolve(d?.get(k)));
    const layersHere = layersOf(doc, isRef, nameOf);

    /** Objects of the file and what they are in the new one, and those not written yet. */
    const known = new Map<string, number>();
    const queue: Array<{ from: number; to: number; as: string }> = [];
    /** `as`: "" for a value, "Resources" for resources, else the kind of thing that names stand for. */
    const copy = (v: PdfValue, as = "", depth = 0): PdfValue => {
      if (depth > limits.maxDepth) throw refuse("malformed", "a value is nested too deeply");
      if (isRef(v)) {
        const key = `${v.n} ${as}`;
        let to = known.get(key);
        if (!to) {
          known.set(key, (to = reserve()));
          queue.push({ from: v.n, to, as });
        }
        return { k: "ref", n: to, g: 0 };
      }
      if (Array.isArray(v)) return v.map((x) => copy(x, "", depth + 1));
      if (v instanceof Map) return copyDict(v, as, depth);
      return v;
    };
    const copyDict = (d: PdfDict, as: string, depth: number): PdfDict | null => {
      if (!as && (NEVER.has(kindOf(d, "Type") ?? "") || d.has("JS") || d.has("EF"))) return null;
      const out: PdfDict = new Map();
      for (const [k, x] of d) {
        const next = as === "Resources" ? k : k === "Resources" || NAMED.has(k) ? k : "";
        if (as === "Properties" && !isLayer(x) && doc.resolve(x) instanceof Map) {
          // What it says is left out, but not the name: without it some programs do not see that a
          // marked part begins, and take its end for that of the hidden layer around it.
          out.set(k, new Map());
          continue;
        }
        if (as === "Resources" ? !RESOURCES.has(k) : as ? !fits(as, x) : !TAKEN.has(k)) continue;
        if (!as && k === "Type" && !TYPES.has(kindOf(d, k) ?? "")) continue;
        if (!as && k === "S" && !STYLES.has(kindOf(d, k) ?? "")) continue;
        out.set(k, copy(x, as && as !== "Resources" ? "" : next, depth + 1));
      }
      return out;
    };
    const isLayer = (x: PdfValue) =>
      (isRef(x) && layersHere.all.has(x.n)) || /^OC(G|MD)$/.test(kindOf(doc.dict(x), "Type") ?? "");
    /** Whether a thing is of the kind that its place in the resources asks for. */
    const fits = (as: string, x: PdfValue): boolean => {
      const v = doc.resolve(x);
      const drawing = r.isStream(v) ? (kindOf(v.dict, "Subtype") ?? "") : "";
      if (as === "XObject") return drawing === "Form" || drawing === "Image";
      if (as === "CharProcs") return r.isStream(v);
      if (as === "Properties") return isLayer(x);
      if (as === "ColorSpace" || as === "Colorants") return Array.isArray(v) || nameOf(v) !== null;
      return v instanceof Map || (r.isStream(v) && (as === "Pattern" || as === "Shading"));
    };
    const drain = () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        const { from, to, as } = next;
        const v = doc.object(from);
        if (r.isStream(v)) {
          const d = copyDict(v.dict, "", 0);
          // Programs do not heed the group of a mark's own look, but would once a page draws it.
          if (as === LOOK) d?.delete("Group");
          putAt(
            to,
            d ? m.streamOf(m.write(r, d, limits.maxDepth).slice(2, -2).trim(), v.raw) : "null",
          );
          continue;
        }
        const out = copy(v, as);
        if (out instanceof Map && (layersHere.all.has(from) || kindOf(out, "Type") === "OCG")) {
          out.set("Type", { k: "name", v: "OCG" });
          layers.all.push(to);
          if (layersHere.hidden(from)) layers.off.push(to);
        }
        putAt(to, m.write(r, out, limits.maxDepth));
      }
    };

    /** The page's content as one drawing, cut to what is seen of the page; 0 for an empty page. */
    const drawPage = (
      source: Reader.PageRef,
      resources: PdfDict,
      box: readonly number[],
    ): number => {
      const given = source.dict.get("Contents") ?? null;
      const contents = doc.resolve(given);
      const own = (Array.isArray(contents) ? contents : given === null ? [] : [given]).map((v) =>
        doc.resolve(v),
      );
      const plain = own.map((s) => (r.isStream(s) ? doc.decode(s, true) : null));
      if (plain.includes(null)) throw refuse("unreadable", "a page's content is not there");
      if (!plain.length) return 0;
      const form: PdfDict = new Map<string, PdfValue>([
        ["Type", { k: "name", v: "XObject" }],
        ["Subtype", { k: "name", v: "Form" }],
        ["BBox", [...box]],
        ["Resources", resources],
      ]);
      const whole = Buffer.concat(plain.flatMap((d) => [d!, Uint8Array.of(10)]));
      // A hidden layer left open stays open past a drawing in some programs.
      const { close } = m.balance(r, doc, whole);
      const only = own.length === 1 && !close ? (own[0] as Reader.PdfStream) : undefined;
      if (only)
        for (const k of ["Filter", "DecodeParms"])
          if (only.dict.has(k)) form.set(k, copy(only.dict.get(k)!));
      const dict = m.write(r, form, limits.maxDepth).slice(2, -2).trim();
      return put(
        only
          ? m.streamOf(dict, only.raw)
          : m.packed(r, dict, close ? Buffer.concat([whole, latin1(close)]) : whole),
      );
    };

    /** A mark drawn at its place, by the look it brings (PDF 1.7 §12.5.5), with its layer. */
    const drawMark = (a: PdfDict, look: PdfValue, p: MarkPlace): number => {
      const [x, y] = [p.box[2] - p.box[0], p.box[3] - p.box[1]];
      const form: PdfDict = new Map<string, PdfValue>([
        ["Type", { k: "name", v: "XObject" }],
        ["Subtype", { k: "name", v: "Form" }],
        ["BBox", [0, 0, x, y]],
        ["Matrix", [1, 0, 0, 1, p.box[0], p.box[1]]],
        ["Resources", new Map([["XObject", new Map([[MARK_NAME, copy(look, LOOK)]])]])],
      ]);
      if (a.has("OC")) form.set("OC", copy(a.get("OC")!));
      const at = [...p.matrix.slice(0, 4), p.matrix[4]! - p.box[0], p.matrix[5]! - p.box[1]];
      return put(
        m.packed(
          r,
          m.write(r, form, limits.maxDepth).slice(2, -2).trim(),
          latin1(`q ${at.map(fixed).join(" ")} cm /${MARK_NAME} Do Q`),
        ),
      );
    };

    for (const source of list) {
      const box = m.visibleBox(r, doc, source.inherited, 0, 0);
      const turn = ((r.num(doc.resolve(source.inherited.get("Rotate"))) % 360) + 360) % 360;
      const unit = Math.max(r.num(doc.resolve(source.dict.get("UserUnit")), 1), 0.01);
      if (!box || turn % 90 !== 0 || unit > MAX_UNIT)
        throw refuse("malformed", "a page without a usable size");
      const [x0, y0, x1, y1] = box;

      const { n, page } = startPage();
      const room = strip / unit;
      const frame: [number, number, number, number] = [
        x0 - (turn === 270 ? room : 0),
        y0 - (turn === 0 ? room : 0),
        x1 + (turn === 90 ? room : 0),
        y1 + (turn === 180 ? room : 0),
      ];
      // What a drawing's own resources lack, some programs look for in those of the page: a layer that
      // is hidden, the shape of a letter. So the page keeps its own beside the names of this file.
      const resources =
        (source.resources && copyDict(source.resources, "Resources", 0)) ?? new Map();
      const drawings: PdfDict =
        copyDict(doc.dict(source.resources?.get("XObject")) ?? new Map(), "XObject", 0) ??
        new Map();
      const draw = (name: string, form: number) => {
        drawings.set(name, { k: "ref", n: form, g: 0 });
        return `/${name} Do `;
      };
      let ops = "";
      if (strip) {
        const form = reserve();
        strips.push({ at: form, wide: turn % 180 === 0 ? x1 - x0 : y1 - y0, unit, page });
        const at = m.upright(turn, frame).map(fixed).join(" ");
        ops += `${STRIP_TAG}q ${at} cm ${draw(STRIP_NAME, form)}Q\nEMC\n`;
      }
      ops += `q ${[x0, y0, x1 - x0, y1 - y0].map(fixed).join(" ")} re W n\n`;
      const body = drawPage(source, resources, box);
      if (body) ops += draw(PAGE_NAME, body);

      const marks: PdfValue[] = [];
      for (const v of listOf(doc, source.dict.get("Annots"))) {
        const a = doc.dict(v);
        const rect = a && m.boxOf(r, doc, a.get("Rect"));
        if (!rect) continue;
        const kind = kindOf(a, "Subtype") ?? "";
        const flags = r.num(doc.resolve(a.get("F")));
        if (kind !== "Link" && kind !== "Popup") {
          if (flags & HIDDEN) continue;
          const look = lookOf(doc, a);
          const place = placeOf(r, m, doc, look, rect, flags & NO_TURN ? turn : 0);
          // Of a note, a file or a film without a drawing of it a page shows a sign at the most.
          if (!place && (!MARKS.has(kind) || isOff(doc, a, kind))) continue;
          // Nor is a field or a stamp seen that has no size.
          if (
            !place &&
            /^(Widget|Stamp|FreeText)$/.test(kind) &&
            (rect[0] === rect[2] || rect[1] === rect[3])
          )
            continue;
          const [l, b, t, u] = place?.box ?? reachOf(r, doc, a, rect, flags & NO_TURN ? turn : 0);
          if (t <= x0 || l >= x1 || u <= y0 || b >= y1) continue;
          const inside = l >= x0 - 0.01 && b >= y0 - 0.01 && t <= x1 + 0.01 && u <= y1 + 0.01;
          if (!place && (!inside || showsText(r, doc, a, kind)))
            throw refuse("mark_undrawn", "a page has a mark or a field without a drawing of it");
          const paper = (flags & (PRINT | NO_VIEW)) === PRINT;
          if (place && (paper || !inside || !MARKS.has(kind) || kind === "Widget")) {
            // Not as a mark, which would come to stand in the strip or bring back what was cut off,
            // or do more than show itself; some programs show no field without its form; and those
            // that lie on each other keep their order. A mark that is only seen, or only printed,
            // stays one.
            if (!(flags & NO_VIEW))
              ops += draw(`${MARK_NAME}x${drawings.size}`, drawMark(a, look, place));
            continue;
          }
          const mark: PdfDict = new Map([["Type", { k: "name", v: "Annot" } as PdfValue]]);
          for (const k of place ? MARK_KEYS : [...MARK_KEYS, ...SHAPE_KEYS])
            if (a.has(k)) mark.set(k, copy(a.get(k)!));
          if (place) mark.set("AP", new Map([["N", copy(look)]]));
          marks.push(mark);
        } else if (kind === "Link" && !(flags & HIDDEN) && part.index && job.links) {
          if (rect[2] <= x0 || rect[0] >= x1 || rect[3] <= y0 || rect[1] >= y1) continue;
          const uri = doc.resolve(doc.dict(a.get("A"))?.get("URI"));
          const text = r.isStr(uri) ? Buffer.from(uri.v).toString("latin1") : "";
          const to = text.startsWith(job.links) ? text.slice(job.links.length) : "";
          if (!/^\d{1,6}$/.test(to)) continue;
          const at = reserve();
          leads.push({ at, rect, to: Number(to), from: file });
          marks.push({ k: "ref", n: at, g: 0 });
        }
      }
      const group = doc.dict(source.dict.get("Group"));
      ops += "Q\n";
      const contents = put(m.packed(r, "", latin1(ops)));
      const out: PdfDict = new Map<string, PdfValue>([
        ["Type", { k: "name", v: "Page" }],
        ["Parent", { k: "ref", n: tree, g: 0 }],
        ["MediaBox", frame],
        ...(turn ? ([["Rotate", turn]] as const) : []),
        ...(unit !== 1 ? ([["UserUnit", unit]] as const) : []),
        ...(group ? ([["Group", copy(group)]] as const) : []),
        ["Resources", new Map([...resources, ["XObject", drawings]])],
        ["Contents", { k: "ref", n: contents, g: 0 }],
        ...(marks.length ? ([["Annots", marks]] as const) : []),
      ]);
      putAt(n, m.write(r, out, limits.maxDepth));
      drain();
    }
  };

  // ---- all of them
  files.forEach((bytes, i) => {
    onFile?.(i);
    starts.push(pages.length + 1);
    try {
      if (pics.isJpeg(bytes) || pics.isPng(bytes)) addPicture(bytes);
      else addPdf(bytes, job.parts[i] ?? {}, i);
    } catch (e) {
      throw r.refusalOf(e, i);
    }
  });
  strips.forEach(writeStrip);
  const dest = (file: number, from?: number): string => {
    const page = pages[(starts[file] ?? 0) - 1];
    if (!page)
      throw r.refusalOf(
        refuse("link_invalid", "a link of the index leads to a file that is not there"),
        from,
      );
    return `[${page} 0 R /XYZ null null null]`;
  };
  for (const l of leads)
    putAt(
      l.at,
      `<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(fixed).join(" ")}] /Border [0 0 0] ` +
        `/F 4 /Dest ${dest(l.to, l.from)} >>`,
    );
  const marked = job.parts.flatMap((p, i) => (p.title ? [{ title: p.title, file: i }] : []));
  let outlines = "";
  if (marked.length) {
    const root = reserve();
    const items = marked.map(() => reserve());
    marked.forEach((b, i) =>
      putAt(
        items[i]!,
        `<< /Title ${text(b.title)} /Parent ${root} 0 R /Dest ${dest(b.file)}` +
          (i ? ` /Prev ${items[i - 1]} 0 R` : "") +
          (items[i + 1] ? ` /Next ${items[i + 1]} 0 R` : "") +
          " >>",
      ),
    );
    putAt(
      root,
      `<< /Type /Outlines /Count ${items.length} /First ${items[0]} 0 R /Last ${items.at(-1)} 0 R >>`,
    );
    outlines = ` /Outlines ${root} 0 R /PageMode /UseOutlines`;
  }
  const refs = (list: readonly number[]) => `[${list.map((n) => `${n} 0 R`).join(" ")}]`;
  if (layers.all.length)
    outlines += ` /OCProperties << /OCGs ${refs(layers.all)} /D << /OFF ${refs(layers.off)} >> >>`;
  putAt(tree, `<< /Type /Pages /Kids ${refs(pages)} /Count ${pages.length} >>`);
  putAt(
    catalog,
    `<< /Type /Catalog /Pages ${tree} 0 R${outlines}` +
      (job.title ? " /ViewerPreferences << /DisplayDocTitle true >>" : "") +
      " >>",
  );
  const info = put(
    `<< /Producer (Infrabyx) /CreationDate (${job.at}) /ModDate (${job.at})` +
      `${job.title ? ` /Title ${text(job.title)}` : ""} >>`,
  );
  const id = `<${Buffer.from(job.id).toString("hex")}>`;
  chunks.push(
    latin1(
      `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n` +
        offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
        `trailer\n<< /Size ${offsets.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R ` +
        `/ID [${id} ${id}] >>\nstartxref\n${at}\n%%EOF\n`,
    ),
  );
  return { pdf: new Uint8Array(Buffer.concat(chunks)), pageCount: pages.length, starts };
}

type IsRef = (v: PdfValue | undefined) => v is { k: "ref"; n: number; g: number };

const listOf = (doc: Doc, v: PdfValue | undefined): PdfValue[] => {
  const list = doc.resolve(v);
  return Array.isArray(list) ? list : [];
};

/** The one appearance of a mark that shows: of several states, the state it is in. */
function lookOf(doc: Doc, a: PdfDict): PdfValue {
  const normal = doc.dict(a.get("AP"))?.get("N");
  const v = doc.resolve(normal);
  if (!(v instanceof Map)) return normal ?? null;
  const state = doc.resolve(a.get("AS")) as { v?: unknown } | null;
  return typeof state?.v === "string" ? (v.get(state.v) ?? null) : null;
}

/** Where a mark is drawn: the box that it takes, and its look's own space brought there. */
interface MarkPlace {
  box: [number, number, number, number];
  matrix: Reader.Matrix;
}
/** `turn`: how far the page is turned when the mark is not turned with it. */
function placeOf(
  r: typeof Reader,
  m: typeof Marks,
  doc: Doc,
  look: PdfValue,
  rect: readonly [number, number, number, number],
  turn: number,
): MarkPlace | null {
  const s = doc.resolve(look);
  if (!r.isStream(s)) return null;
  const inner = m.boxOf(r, doc, s.dict.get("BBox"));
  if (!inner) return null;
  const given = listOf(doc, s.dict.get("Matrix")).map((x) => r.num(doc.resolve(x)));
  const own = given.length === 6 ? given : [1, 0, 0, 1, 0, 0];
  const [left, low, right, high] = around(own, inner);
  const [x, y] = [right - left, high - low];
  if (!(x > 0 && y > 0)) return null;
  const [w, h] = [(rect[2] - rect[0]) / x, (rect[3] - rect[1]) / y];
  const flat: Reader.Matrix = [w, 0, 0, h, rect[0] - left * w, rect[1] - low * h];
  if (!turn) return { box: [...rect], matrix: flat };
  const spin = spinOf(rect, turn);
  return { box: around(spin, rect), matrix: r.times(flat, spin) };
}

/** A mark that stands upright on a turned page is turned around its upper left corner. */
function spinOf(rect: readonly number[], turn: number): Reader.Matrix {
  const [c, d] = [
    Math.round(Math.cos((turn * Math.PI) / 180)),
    turn === 90 ? 1 : turn === 270 ? -1 : 0,
  ];
  const [px, py] = [rect[0]!, rect[3]!];
  return [c, d, -d, c, px - c * px + d * py, py - d * px - c * py];
}

/** The box around another one that a matrix has moved. */
function around(m: readonly number[], b: readonly number[]): [number, number, number, number] {
  const [xs, ys] = [0, 1].map((k) =>
    [0, 2].flatMap((i) => [1, 3].map((j) => m[k]! * b[i]! + m[k + 2]! * b[j]! + m[k + 4]!)),
  ) as [number[], number[]];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Whether a mark without a drawing has something to say, which would be missing. */
function showsText(r: typeof Reader, doc: Doc, a: PdfDict, kind: string): boolean {
  const said = (v: PdfValue | undefined): boolean =>
    allOf(r, doc, v).some(
      (x) =>
        (r.isStr(x) && x.v.length > 0) ||
        r.isStream(x) ||
        ((x as { k?: string } | null)?.k === "name" && !/^Off$/.test((x as { v: string }).v)),
    );
  if (kind === "Stamp") return true;
  if (kind === "FreeText") return said(a.get("Contents")) || said(a.get("RC"));
  if (kind !== "Widget") return false;
  const { type, value } = fieldOf(doc, a);
  return type !== "Sig" && said(value);
}

/** A field's kind and value, which may stand on what it belongs to. */
function fieldOf(doc: Doc, a: PdfDict): { type?: string; value?: PdfValue } {
  let at: PdfDict | null = a;
  let type: PdfValue = null;
  let value: PdfValue | undefined;
  for (let i = 0; at && i < doc.l.maxDepth; i++) {
    type ??= doc.resolve(at.get("FT"));
    value ??= at.get("V");
    at = doc.dict(at.get("Parent"));
  }
  const name = (type as { v?: string } | null)?.v;
  return { ...(name ? { type: name } : {}), ...(value === undefined ? {} : { value }) };
}

/**
 * A button that is not chosen: its value is that of its group, and it needs no drawing. One that does
 * not say its state is not chosen when the value is none that it has a drawing for.
 */
const isOff = (doc: Doc, a: PdfDict, kind: string): boolean => {
  const { type, value } = kind === "Widget" ? fieldOf(doc, a) : {};
  if (type !== "Btn") return false;
  const said = (x: PdfValue | undefined) => (doc.resolve(x) as { v?: unknown } | null)?.v;
  if (a.has("AS")) return said(a.get("AS")) === "Off";
  const looks = doc.resolve(doc.dict(a.get("AP"))?.get("N"));
  const chosen = said(value);
  return looks instanceof Map && !(typeof chosen === "string" && looks.has(chosen));
};

/** Everything in a list and in the lists inside it; a file can make a few of them without end. */
function allOf(r: typeof Reader, doc: Doc, v: PdfValue | undefined): PdfValue[] {
  const out: PdfValue[] = [];
  let seen = 0;
  const take = (x: PdfValue, depth: number) => {
    if ((seen += 1) > MAX_LISTED || depth > MAX_LISTS)
      throw new r.PdfRefusal("IPB-SEC-013", "limit", "a mark has too long a list");
    if (Array.isArray(x)) for (const y of x) take(doc.resolve(y), depth + 1);
    else out.push(x);
  };
  take(doc.resolve(v), 0);
  return out;
}

/**
 * How far a mark without a drawing may reach. Programs draw it from its points, wherever its box
 * says that it is, with ends and corners that grow with the width of its line.
 */
function reachOf(
  r: typeof Reader,
  doc: Doc,
  a: PdfDict,
  rect: readonly [number, number, number, number],
  /** How far the page is turned when the mark is not turned with it. */
  turn: number,
): [number, number, number, number] {
  const out: [number, number, number, number] = [...rect];
  const flat = (v: PdfValue | undefined): number[] =>
    v === undefined ? [] : allOf(r, doc, v).map((x) => r.num(x));
  const take = (points: readonly number[], more: number) =>
    points.forEach((p, i) => {
      out[i % 2] = Math.min(out[i % 2]!, p - more);
      out[(i % 2) + 2] = Math.max(out[(i % 2) + 2]!, p + more);
    });
  const width = r.num(
    doc.resolve(doc.dict(a.get("BS"))?.get("W") ?? listOf(doc, a.get("Border"))[2]),
    1,
  );
  const ends = ["LL", "LLE"].reduce((sum, k) => sum + Math.abs(r.num(doc.resolve(a.get(k)))), 0);
  for (const k of ["L", "Vertices", "InkList"])
    take(flat(a.get(k)), 6 * Math.max(Math.abs(width), 1) + ends);
  const quads = flat(a.get("QuadPoints"));
  for (let i = 0; i < quads.length; i += 8) {
    const one = quads.slice(i, i + 8);
    const ys = one.filter((_, k) => k % 2);
    take(one, (Math.max(...ys) - Math.min(...ys)) / 4 + 1);
  }
  if (!turn) return out;
  // Whether a program turns it or not.
  const spun = around(spinOf(rect, turn), out);
  return [
    Math.min(out[0], spun[0]),
    Math.min(out[1], spun[1]),
    Math.max(out[2], spun[2]),
    Math.max(out[3], spun[3]),
  ];
}

/** The layers of a file, by their objects, and whether one is hidden when the file is opened. */
function layersOf(
  doc: Doc,
  isRef: IsRef,
  nameOf: (v: PdfValue) => string | null,
): { all: Set<number>; hidden: (n: number) => boolean } {
  const about = doc.dict(doc.dict(doc.trailer.get("Root"))?.get("OCProperties"));
  const usual = doc.dict(about?.get("D"));
  const objects = (v: PdfValue | undefined) =>
    listOf(doc, v).flatMap((x) => (isRef(x) ? [x.n] : []));
  const [on, off] = [new Set(objects(usual?.get("ON"))), new Set(objects(usual?.get("OFF")))];
  const none = nameOf(doc.resolve(usual?.get("BaseState"))) === "OFF";
  /** Layers that programs show or hide by what they are for. */
  const byUse = new Set(
    listOf(doc, usual?.get("AS")).flatMap((x) => {
      const use = doc.dict(x);
      return nameOf(doc.resolve(use?.get("Event"))) === "View" ? objects(use?.get("OCGs")) : [];
    }),
  );
  return {
    all: new Set([...objects(about?.get("OCGs")), ...on, ...off]),
    hidden: (n) => {
      const use = byUse.has(n) ? doc.dict(doc.dict(doc.object(n))?.get("Usage")) : null;
      const state = nameOf(doc.resolve(doc.dict(use?.get("View"))?.get("ViewState")));
      if (state) return state === "OFF";
      return none ? !on.has(n) : off.has(n);
    },
  };
}
