// Joins PDF, JPEG and PNG files into one new PDF (Equator PR-EQ-063; R1-D-663): the core of the
// `pdf-bundle` adapter, run inside the worker of `parse.ts`, which hands it its reader.
//
// Nothing of a file is taken over but what draws its pages, and that by name: the page's content and
// what the content uses, its size and turn, and those marks on it that are part of how it looks (a
// highlight, a stamp, a filled field), each without what it would do. So a script, a link, an attached
// file, a hidden earlier version or the name of an author has no way in. Layers keep being shown or
// hidden as the file says. What was cut off a page stays cut off when a strip is added under it.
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
/** What such a mark needs to be drawn; its comment, author, action and value are not among it. */
const MARK_KEYS = (
  "Subtype Rect F OC BS Border BE C IC CA ca BM QuadPoints L LE LL LLE Vertices InkList RD " +
  "Matrix"
).split(" ");
/** Dictionaries whose entries are names somebody chose: every entry is looked at, none by its name. */
const NAMED = new Set(
  "Font XObject ExtGState ColorSpace Pattern Shading Properties CharProcs Colorants".split(" "),
);
/** Entries that draw nothing and may lead out of the page or hide something. */
const LEFT_OUT = new Set(
  (
    "A AA AF EF JS OpenAction Metadata PieceInfo StructParent StructParents OPI Ref Thumb Parent " +
    "Annots LastModified F FFilter FDecodeParms Measure PtData"
  ).split(" "),
);
/** Things that are never part of a page's look, wherever they are named. */
const NEVER = new Set(
  (
    "Action Filespec EmbeddedFile Page Pages Catalog Annot Sig SigRef StructElem StructTreeRoot " +
    "ObjStm XRef Metadata Outlines Collection"
  ).split(" "),
);

export function bundle(
  r: typeof Reader,
  m: typeof Marks,
  pics: typeof Pictures,
  files: readonly Uint8Array[],
  limits: Reader.PdfParseLimits,
  job: BundleJob,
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
  /** What is written once every page has its number and every file its place. */
  const strips: Array<{ at: number; wide: number; unit: number; page: number }> = [];
  const leads: Array<{ at: number; rect: number[]; to: number }> = [];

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
          `/Resources << /Font << ${named} >> >>`,
        latin1(`BT 0 g ${ops.join(" ")} ET`),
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
    let ops = `q ${place.map(fixed).join(" ")} cm ${p.turn.map(fixed).join(" ")} cm /P Do Q\n`;
    let drawings = `/P ${picture} 0 R`;
    if (strip) {
      const form = reserve();
      strips.push({ at: form, wide: w, unit: 1, page });
      ops += `${STRIP_TAG}q 1 0 0 1 0 ${-strip} cm /S Do Q\nEMC\n`;
      drawings += ` /S ${form} 0 R`;
    }
    const contents = put(m.packed(r, "", latin1(ops)));
    putAt(
      n,
      `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 ${-strip} ${fixed(w)} ${fixed(h)}] ` +
        `/Resources << /XObject << ${drawings} >> >> /Contents ${contents} 0 R >>`,
    );
  };

  // ---- one PDF
  const addPdf = (bytes: Uint8Array, part: BundlePart) => {
    const doc = new r.Doc(bytes, limits);
    doc.open();
    const list = r.pageList(doc);
    if (!list.length) throw refuse("malformed", "the document has no page");
    const kindOf = (d: PdfDict | null, k: string) => nameOf(doc.resolve(d?.get(k)));
    const hidden = hiddenLayers(doc, isRef, nameOf);

    /** Objects of the file and what they are in the new one, and those not written yet. */
    const known = new Map<string, number>();
    const queue: Array<{ from: number; to: number; named: boolean }> = [];
    const copy = (v: PdfValue, named = false, depth = 0): PdfValue => {
      if (depth > limits.maxDepth) throw refuse("malformed", "a value is nested too deeply");
      if (isRef(v)) {
        const key = `${v.n} ${named}`;
        let to = known.get(key);
        if (!to) {
          known.set(key, (to = reserve()));
          queue.push({ from: v.n, to, named });
        }
        return { k: "ref", n: to, g: 0 };
      }
      if (Array.isArray(v)) return v.map((x) => copy(x, false, depth + 1));
      if (v instanceof Map) return copyDict(v, named, depth);
      return v;
    };
    const copyDict = (d: PdfDict, named: boolean, depth: number): PdfDict | null => {
      if (!named && (NEVER.has(kindOf(d, "Type") ?? "") || d.has("JS") || d.has("EF"))) return null;
      const out: PdfDict = new Map();
      for (const [k, x] of d)
        if (named || !LEFT_OUT.has(k)) out.set(k, copy(x, !named && NAMED.has(k), depth + 1));
      return out;
    };
    const drain = () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        const { from, to, named } = next;
        const v = doc.object(from);
        if (r.isStream(v)) {
          const d = kindOf(v.dict, "Subtype") === "PS" ? null : copyDict(v.dict, false, 0);
          d?.delete("Length");
          putAt(
            to,
            d ? m.streamOf(m.write(r, d, limits.maxDepth).slice(2, -2).trim(), v.raw) : "null",
          );
          continue;
        }
        if (v instanceof Map && kindOf(v, "Type") === "OCG") {
          layers.all.push(to);
          if (hidden(from)) layers.off.push(to);
        }
        putAt(to, m.write(r, copy(v, named), limits.maxDepth));
      }
    };

    for (const source of list) {
      const box = m.visibleBox(r, doc, source.inherited, 0, 0);
      const turn = ((r.num(doc.resolve(source.inherited.get("Rotate"))) % 360) + 360) % 360;
      if (!box || turn % 90 !== 0) throw refuse("malformed", "a page without a usable size");
      const [x0, y0, x1, y1] = box;
      const unit = Math.max(r.num(doc.resolve(source.dict.get("UserUnit")), 1), 0.01);
      const given = source.dict.get("Contents") ?? null;
      const contents = doc.resolve(given);
      const own = Array.isArray(contents) ? contents : given === null ? [] : [given];
      if (!own.every((v) => isRef(v) && r.isStream(doc.resolve(v))))
        throw refuse("unreadable", "a page's content is not there");
      const { before, after } = m.balance(r, doc, own, refuse, true);

      const { n, page } = startPage();
      const room = strip / unit;
      const frame: [number, number, number, number] = [
        x0 - (turn === 270 ? room : 0),
        y0 - (turn === 0 ? room : 0),
        x1 + (turn === 90 ? room : 0),
        y1 + (turn === 180 ? room : 0),
      ];
      const resources: PdfDict = new Map();
      for (const [k, v] of source.resources ?? [])
        if (k !== "XObject" && !LEFT_OUT.has(k)) resources.set(k, copy(v, NAMED.has(k)));
      const drawings: PdfDict = new Map();
      for (const [k, v] of doc.dict(source.resources?.get("XObject")) ?? [])
        drawings.set(k, copy(v));

      let close = `\n${"Q\n".repeat(after + 1)}`;
      if (strip) {
        let label = "IbxStrip";
        while (drawings.has(label)) label += "0";
        const form = reserve();
        drawings.set(label, { k: "ref", n: form, g: 0 });
        strips.push({ at: form, wide: turn % 180 === 0 ? x1 - x0 : y1 - y0, unit, page });
        close += `${STRIP_TAG}q ${m.upright(turn, frame).map(fixed).join(" ")} cm /${label} Do Q\nEMC\n`;
      }
      resources.set("XObject", drawings);
      const seen = [x0, y0, x1 - x0, y1 - y0].map(fixed).join(" ");
      const open = put(m.packed(r, "", latin1(`q ${seen} re W n\n${"q\n".repeat(before)}`)));
      const end = put(m.packed(r, "", latin1(close)));

      const marks: PdfValue[] = [];
      for (const v of listOf(doc, source.dict.get("Annots"))) {
        const a = doc.dict(v);
        const rect = a && m.boxOf(r, doc, a.get("Rect"));
        // A mark outside what is seen of the page would come to stand in the strip.
        if (!rect || rect[2] <= x0 || rect[0] >= x1 || rect[3] <= y0 || rect[1] >= y1) continue;
        const kind = kindOf(a, "Subtype") ?? "";
        const HIDDEN = 2;
        if (MARKS.has(kind) && !(r.num(doc.resolve(a.get("F"))) & HIDDEN)) {
          const mark: PdfDict = new Map([["Type", { k: "name", v: "Annot" } as PdfValue]]);
          for (const k of MARK_KEYS) if (a.has(k)) mark.set(k, copy(a.get(k)!));
          const look = lookOf(doc, a);
          if (look) mark.set("AP", new Map([["N", copy(look)]]));
          marks.push(mark);
        } else if (kind === "Link" && part.index && job.links) {
          const uri = doc.resolve(doc.dict(a.get("A"))?.get("URI"));
          const text = r.isStr(uri) ? Buffer.from(uri.v).toString("latin1") : "";
          const to = text.startsWith(job.links) ? text.slice(job.links.length) : "";
          if (!/^\d{1,6}$/.test(to)) continue;
          const at = reserve();
          leads.push({ at, rect, to: Number(to) });
          marks.push({ k: "ref", n: at, g: 0 });
        }
      }
      const group = doc.dict(source.dict.get("Group"));
      const out: PdfDict = new Map<string, PdfValue>([
        ["Type", { k: "name", v: "Page" }],
        ["Parent", { k: "ref", n: tree, g: 0 }],
        ["MediaBox", frame],
        ...(turn ? ([["Rotate", turn]] as const) : []),
        ...(unit !== 1 ? ([["UserUnit", unit]] as const) : []),
        ...(group ? ([["Group", copy(group)]] as const) : []),
        ["Resources", resources],
        [
          "Contents",
          [{ k: "ref", n: open, g: 0 }, ...own.map((v) => copy(v)), { k: "ref", n: end, g: 0 }],
        ],
        ...(marks.length ? ([["Annots", marks]] as const) : []),
      ]);
      putAt(n, m.write(r, out, limits.maxDepth));
      drain();
    }
  };

  // ---- all of them
  files.forEach((bytes, i) => {
    starts.push(pages.length + 1);
    try {
      if (pics.isJpeg(bytes) || pics.isPng(bytes)) addPicture(bytes);
      else addPdf(bytes, job.parts[i] ?? {});
    } catch (e) {
      throw r.refusalOf(e, i);
    }
  });
  strips.forEach(writeStrip);
  const dest = (file: number): string => {
    const page = pages[(starts[file] ?? 0) - 1];
    if (!page)
      throw refuse("link_invalid", "a link of the index leads to a file that is not there");
    return `[${page} 0 R /XYZ null null null]`;
  };
  for (const l of leads)
    putAt(
      l.at,
      `<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(fixed).join(" ")}] /Border [0 0 0] ` +
        `/F 4 /Dest ${dest(l.to)} >>`,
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

/** Whether a layer, by its object, is hidden when the file is opened. */
function hiddenLayers(
  doc: Doc,
  isRef: IsRef,
  nameOf: (v: PdfValue) => string | null,
): (n: number) => boolean {
  const usual = doc.dict(
    doc.dict(doc.dict(doc.trailer.get("Root"))?.get("OCProperties"))?.get("D"),
  );
  const of = (k: string) =>
    new Set(listOf(doc, usual?.get(k)).flatMap((v) => (isRef(v) ? [v.n] : [])));
  const [on, off] = [of("ON"), of("OFF")];
  const none = nameOf(doc.resolve(usual?.get("BaseState"))) === "OFF";
  return (n) => (none ? !on.has(n) : off.has(n));
}
