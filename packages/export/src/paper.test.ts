// The rest of the look of a paper (LawDocsComply PR-LDC-90, R1-D-691): the fill of a header row, the
// logo on every page, a cover page, the block of a status, pages that lie across, and the running
// texts of a DOCX.
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { toDocx, type DocxBlock, type DocxOptions } from "./docx.js";
import { resolveLook, type PaperLook } from "./look.js";
import { toOdt } from "./odt.js";
import { STATUS_LOOKS, type StatusTone } from "./paper.js";
import { blocksToHtml, pdfNeedsShaping } from "./pdf-route.js";
import { toPdf, type PdfOptions } from "./pdf.js";
import { readZip } from "./zip.js";

const created = new Date("2026-12-28T00:00:00Z");
const chunk = (kind: string, body: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, Buffer.from(kind, "latin1"), body, Buffer.alloc(4)]);
};
const PNG = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  chunk("IHDR", Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0])),
  chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 0, 0]))),
  chunk("IEND", Buffer.alloc(0)),
]);
const every: PaperLook = {
  colour: "#0F4C81",
  logo: { bytes: PNG, alt: "Example Limited", on: "every" },
};
const p = (text: string): DocxBlock => ({ type: "paragraph", runs: [text] });
const table: DocxBlock = { type: "table", header: ["Item"], rows: [["Rent"]] };
const cover: DocxBlock = {
  type: "cover",
  title: "Compliance report",
  subtitle: "Board of Directors",
  lines: ["Example Limited"],
};
const status = (tone: StatusTone): DocxBlock => ({
  type: "status",
  tone,
  word: "Overdue",
  note: "since 01-12-2026",
});

const pdf = (blocks: DocxBlock[], o: PdfOptions = {}) => {
  const bytes = toPdf({ title: "T", blocks }, { created, ...o });
  const raw = bytes.toString("latin1");
  const boxes = [...raw.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) =>
    Number(m[1]) > Number(m[2]) ? "across" : "up",
  );
  const pages: string[] = [];
  for (let i = raw.indexOf("stream\n"); i >= 0; i = raw.indexOf("stream\n", i + 7)) {
    if (raw.slice(i - 3, i) === "end") continue;
    try {
      const s = inflateSync(bytes.subarray(i + 7)).toString("latin1");
      if (/\b(Tj|TJ|re|Do|l S)\b/.test(s) && !s.startsWith("\0")) pages.push(s);
    } catch {
      /* not a compressed stream */
    }
  }
  return { raw, boxes, pages };
};
const word = (blocks: DocxBlock[], o: DocxOptions = {}) => {
  const files = readZip(toDocx({ title: "T", blocks }, { created, ...o }));
  return Object.fromEntries([...files].map(([k, v]) => [k, Buffer.from(v).toString("utf8")]));
};
const html = (blocks: DocxBlock[], o: PdfOptions = {}) =>
  blocksToHtml({ title: "T", blocks }, { lang: "en", ...o });
const reason = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { reason: string }).reason;
  }
  return "none";
};

describe("the fill of a header row", () => {
  const look = { headerFill: "#DCE8F2" };
  it("lies behind the header cells alone, in each format", () => {
    expect(pdf([table], { look }).pages[0]!.match(/rg [\d. ]+ re f/g)).toHaveLength(1);
    expect(pdf([table]).pages[0]).not.toMatch(/re f/);
    const doc = word([table], { look })["word/document.xml"]!;
    expect(doc.match(/<w:shd [^>]*w:fill="DCE8F2"\/>/g)).toHaveLength(1);
    expect(html([table], { look })).toContain("th{background:#dce8f2;");
  });
  it("is refused where black text on it cannot be read", () => {
    expect(reason(() => resolveLook({ headerFill: "#0F4C81" }))).toBe("look_invalid");
    expect(reason(() => resolveLook({ headerFill: "blue" }))).toBe("look_invalid");
  });
});

describe("the logo on every page", () => {
  const blocks = [p("one"), { type: "pageBreak" } as const, p("two")];
  it("stands in the head of each page, and is read out once", () => {
    const { pages, raw } = pdf(blocks, { look: every, pdfa: "2b", lang: "en" });
    expect(pages.filter((s) => s.includes("/Logo Do"))).toHaveLength(2);
    expect(raw.match(/\/S \/Figure/g)).toHaveLength(1);
    expect(raw.match(/\/Subtype \/Image/g)).toHaveLength(1);
    const first = pdf(blocks, { look: { logo: { bytes: PNG, alt: "Example Limited" } } });
    expect(first.pages.filter((s) => s.includes("/Logo Do"))).toHaveLength(1);
  });
  it("leaves its room in the running header, and refuses a text that would run into it", () => {
    const wide: PaperLook = { logo: { ...every.logo!, height: 30 } };
    const left = "W".repeat(45);
    expect(reason(() => pdf(blocks, { header: { left } }))).toBe("none");
    expect(reason(() => pdf(blocks, { header: { left: "W".repeat(53) } }))).toBe("none");
    expect(reason(() => pdf(blocks, { header: { left: "W".repeat(53) }, look: wide }))).not.toBe(
      "none",
    );
  });
  it("is a picture of the page's head in HTML", () => {
    const page = html(blocks, { look: every });
    expect(page).toMatch(/@top-left\{content:"";[^}]*background:url\(data:image\/png;base64,/);
    expect(page).not.toContain('<header class="logo">');
  });
  it("is at most 30 points high there", () => {
    expect(reason(() => resolveLook({ logo: { ...every.logo!, height: 31 } }))).toBe(
      "look_invalid",
    );
    expect(reason(() => resolveLook({ logo: { ...every.logo!, on: "last" as never } }))).toBe(
      "look_invalid",
    );
  });
});

describe("a cover page", () => {
  const o = { header: { left: "Head" }, footer: { right: "Page {page} of {pages}" } };
  it("is a page by itself, with no running texts", () => {
    const { pages, raw } = pdf([cover, p("text")], { ...o, pdfa: "2b", lang: "en" });
    expect(pages).toHaveLength(2);
    expect(pages[0]).not.toContain("/Subtype /Header");
    expect(pages[1]).toContain("/Subtype /Header");
    expect(raw).not.toContain("/S /H1");
    const page = html([cover, p("text")], o);
    expect(page).toContain("@page cover{size:A4}");
    expect(page).toContain('<p class="cover-title">Compliance report</p>');
    const doc = word([cover, p("text")], o)["word/document.xml"]!;
    const [first, second] = [...doc.matchAll(/<w:sectPr>.*?<\/w:sectPr>/g)].map((m) => m[0]);
    expect(first).not.toContain("Reference");
    expect(second).toContain("w:headerReference");
    expect(second).toContain("w:footerReference");
    const odt = Buffer.from(readZip(toOdt({ blocks: [cover] })).get("content.xml")!).toString();
    expect(odt).toContain("Compliance report");
  });
  it("carries a logo of every page above its title", () => {
    const { pages } = pdf([cover, p("text")], { look: every });
    expect(pages.filter((s) => s.includes("/Logo Do"))).toHaveLength(2);
  });
  it("is the first block or none", () => {
    for (const f of [
      () => pdf([p("x"), cover]),
      () => word([p("x"), cover]),
      () => html([p("x"), cover]),
      () => toOdt({ blocks: [p("x"), cover] }),
    ])
      expect(reason(f)).toBe("block_invalid");
  });
  it("refuses an empty title, a line break and too many lines", () => {
    for (const c of [
      { title: " " },
      { title: "a\nb" },
      { title: "a", lines: Array<string>(13).fill("x") },
    ])
      expect(reason(() => pdf([{ type: "cover", ...c }]))).toBe("block_invalid");
  });
});

describe("a status", () => {
  const tones = Object.keys(STATUS_LOOKS) as StatusTone[];
  it("differs without its colour: by its bar and its sign", () => {
    for (const key of ["bar", "word", "sign"] as const)
      expect(new Set(tones.map((t) => STATUS_LOOKS[t][key])).size).toBe(tones.length);
    const grey = tones.map((t) =>
      pdf([status(t)]).pages[0]!.replace(/[\d.]+ [\d.]+ [\d.]+ RG/g, ""),
    );
    expect(new Set(grey).size).toBe(tones.length);
  });
  it("has the caller's word in each format, and its drawing is not read out", () => {
    const page = html([status("problem")]);
    expect(page).toContain("border-left:3pt double #7f1d1d");
    expect(page).toContain("<b>Overdue</b> since 01-12-2026");
    expect(page).toContain('aria-hidden="true"');
    const doc = word([status("problem")])["word/document.xml"]!;
    expect(doc).toContain('<w:left w:val="double"');
    expect(doc).toContain("Overdue");
    const odt = Buffer.from(
      readZip(toOdt({ blocks: [status("problem")] })).get("content.xml")!,
    ).toString();
    expect(odt).toContain('fo:border-left="3pt double #7f1d1d"');
    expect(odt).toContain("Overdue");
  });
  it("escapes its texts and sends Hindi to the other path", () => {
    const b = { ...status("open"), word: "<b>", note: 'a & "b"' } as DocxBlock;
    expect(html([b])).toContain("<b>&lt;b&gt;</b> a &amp;");
    expect(word([b])["word/document.xml"]).toContain("&lt;b&gt;");
    const hindi = { ...status("open"), word: "बकाया" } as DocxBlock;
    expect(pdfNeedsShaping({ blocks: [hindi] })).toBe(true);
    expect(pdfNeedsShaping({ blocks: [{ type: "cover", title: "रिपोर्ट" }] })).toBe(true);
  });
  it("refuses an unknown tone and a status without a word", () => {
    for (const s of [
      { tone: "toString" },
      { word: "" },
      { word: "x".repeat(61) },
      { note: "a\nb" },
    ])
      expect(reason(() => pdf([{ ...status("good"), ...s } as DocxBlock]))).toBe("block_invalid");
  });
});

describe("a page that lies across", () => {
  const turn = (orientation: "portrait" | "landscape"): DocxBlock => ({
    type: "pageBreak",
    orientation,
  });
  const blocks = [p("a"), turn("landscape"), table, { type: "pageBreak" } as const, p("b")];
  it("starts at the break that says so and lasts until another one", () => {
    const back = [...blocks, turn("portrait"), p("c")];
    expect(pdf(back).boxes).toEqual(["up", "across", "across", "up"]);
    expect(pdf([p("a")], { orientation: "landscape" }).boxes).toEqual(["across"]);
    expect(pdf([turn("landscape"), p("a")]).boxes).toEqual(["across"]);
    const page = html(back);
    expect(page).toContain("@page r1{size:A4 landscape;}");
    expect(page).toContain("@page r2{}");
    const doc = word(back)["word/document.xml"]!;
    expect(
      [...doc.matchAll(/<w:pgSz ([^>]*)\/>/g)].map((m) => m[1]!.includes("landscape")),
    ).toEqual([false, true, false]);
  });
  it("gives a table its width", () => {
    const width = (o: PdfOptions) =>
      Number(/([\d.]+) [\d.]+ re S/.exec(pdf([table], o).pages[0]!)![1]);
    expect(width({ orientation: "landscape" })).toBeGreaterThan(width({}) * 1.4);
    const w = (o: DocxOptions) =>
      /<w:gridCol w:w="(\d+)"/.exec(word([table], o)["word/document.xml"]!)![1];
    expect(Number(w({ orientation: "landscape" }))).toBeGreaterThan(Number(w({})) * 1.4);
  });
  it("is refused under another word", () => {
    const bad = { type: "pageBreak", orientation: "sideways" } as unknown as DocxBlock;
    for (const f of [() => pdf([bad]), () => word([bad]), () => html([bad])])
      expect(reason(f)).toBe("block_invalid");
  });
});

describe("the running texts of a DOCX", () => {
  const o = {
    header: { left: "A & B", right: "Confidential" },
    footer: { center: "Page {page} of {pages}" },
  };
  it("are parts of the file, with fields for the numbers", () => {
    const f = word([p("a")], o);
    expect(f["word/header1.xml"]).toContain("A &amp; B");
    expect(f["word/footer2.xml"]).toContain('w:instr=" PAGE "');
    expect(f["word/footer2.xml"]).toContain('w:instr=" NUMPAGES "');
    expect(f["word/_rels/document.xml.rels"]).toContain('Target="header1.xml"');
    expect(f["[Content_Types].xml"]).toContain("/word/footer2.xml");
  });
  it("change at a break that names new ones, and end at one that names none", () => {
    const f = word(
      [
        p("a"),
        { type: "pageBreak", header: { left: "Annex" } },
        p("b"),
        { type: "pageBreak", header: {}, footer: {} },
        p("c"),
      ],
      o,
    );
    const heads = Object.keys(f).filter((k) => /word\/(header|footer)\d+\.xml/.test(k));
    // The last section names empty ones: without them Word would go on with the texts before it.
    expect(heads).toHaveLength(5);
    const doc = f["word/document.xml"]!;
    expect(doc.match(/w:headerReference/g)).toHaveLength(3);
    expect(doc).not.toContain('<w:br w:type="page"/>');
  });
  it("leave a document without them as it was", () => {
    const f = word([p("a"), { type: "pageBreak" }, p("b")]);
    expect(Object.keys(f).some((k) => /header|footer/.test(k))).toBe(false);
    expect(f["word/document.xml"]!.match(/<w:sectPr>/g)).toHaveLength(1);
    expect(f["word/document.xml"]).toContain('<w:br w:type="page"/>');
  });
});
