// The look of a paper (PR-UDF-156, PR-LD-43, R1-D-665): face, size, spacing, one colour and a logo in
// `toPdf`, `toDocx` and `blocksToHtml`, and what each refuses.
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { FakeDocgen, MemoryStorage } from "@infrabyx/testing";
import { toDocx } from "./docx.js";
import { resolveLook, type PaperLook } from "./look.js";
import { blocksToHtml, renderPdf } from "./pdf-route.js";
import { toPdf, type PdfDocument } from "./pdf.js";
import { bundledFont } from "./ttf.js";
import { readZip } from "./zip.js";

const DOC: PdfDocument = {
  title: "Agreement",
  blocks: [
    { type: "heading", level: 1, text: "Agreement" },
    { type: "paragraph", runs: ["Rent ₹ 25,000 ", { text: "a month", bold: true }] },
    { type: "table", header: ["Item"], rows: [["Rent"]] },
  ],
};
const created = new Date("2026-12-26T00:00:00Z");
const chunk = (kind: string, body: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, Buffer.from(kind, "latin1"), body, Buffer.alloc(4)]);
};
/** A PNG of 2 by 2 dots; `rows` are filtered rows, each with its filter first. */
function png(type: number, rows: number[], more: Buffer[] = [], depth = 8, woven = 0): Buffer {
  const head = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, depth, type, 0, 0, woven]);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", head),
    ...more,
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const RED = png(2, [0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 0, 0]);
const logo = (bytes: Uint8Array, alt = "Example Limited") => ({ logo: { bytes, alt } });
const streams = (pdf: Buffer) => {
  const found: string[] = [];
  for (let i = pdf.indexOf("stream\n"); i >= 0; i = pdf.indexOf("stream\n", i + 7)) {
    try {
      if (pdf.toString("latin1", i - 3, i) !== "end")
        found.push(inflateSync(pdf.subarray(i + 7)).toString("latin1"));
    } catch {
      /* not a compressed stream */
    }
  }
  return found.join("\n");
};
const refused = (look: PaperLook) => {
  try {
    resolveLook(look);
  } catch (e) {
    return (e as { reason: string }).reason;
  }
  return "none";
};

describe("the look of a paper", () => {
  it("reads a logo in every way a PNG of 8 bits can hold it", () => {
    const of = (b: Buffer) => {
      const l = resolveLook(logo(b)).logo!;
      return [l.grey, l.dots && [...l.dots], l.mask && [...l.mask]];
    };
    // Each of the five filters of a row gives the same dots back.
    const plain = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
    const rows = [
      [0, 10, 20, 30, 40, 50, 60, 0, 70, 80, 90, 100, 110, 120],
      [1, 10, 20, 30, 30, 30, 30, 1, 70, 80, 90, 30, 30, 30],
      [2, 10, 20, 30, 40, 50, 60, 2, 60, 60, 60, 60, 60, 60],
      [3, 10, 20, 30, 35, 40, 45, 3, 65, 70, 75, 45, 45, 45],
      [4, 10, 20, 30, 30, 30, 30, 4, 60, 60, 60, 30, 30, 30],
    ];
    for (const r of rows)
      expect(of(png(2, r)), `filter ${r[0]}`).toEqual([false, plain, undefined]);
    expect(of(png(0, [0, 1, 2, 0, 3, 4]))).toEqual([true, [1, 2, 3, 4], undefined]);
    expect(of(png(4, [0, 1, 9, 2, 8, 0, 3, 7, 4, 6]))).toEqual([true, [1, 2, 3, 4], [9, 8, 7, 6]]);
    const palette = chunk("PLTE", Buffer.from([1, 2, 3, 4, 5, 6]));
    const clear = chunk("tRNS", Buffer.from([0]));
    expect(of(png(3, [0, 0, 1, 0, 1, 0], [palette, clear]))).toEqual([
      false,
      [1, 2, 3, 4, 5, 6, 4, 5, 6, 1, 2, 3],
      [0, 255, 255, 0],
    ]);
  });

  it("refuses what cannot be read, by a person or by a program", () => {
    for (const look of [
      { colour: "#ffe08a" },
      { colour: "red" },
      { colour: "#7a1f2b;}" },
      { textSize: 6 },
      { textSize: Number.NaN },
      { lineSpacing: 3 },
      { face: "comic" as never },
      logo(RED, " "),
      { logo: { ...logo(RED).logo, height: 500 } },
      logo(Buffer.from("<svg/>")),
      logo(RED.subarray(0, 50)),
      logo(png(2, [0, 1, 2])),
      logo(png(2, [9, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0])),
      logo(png(3, [0, 0, 0, 0, 0, 0])),
      logo(png(0, [0, 0, 0, 0, 0, 0], [], 16)),
      logo(png(2, [], [], 8, 1)),
      logo(Buffer.alloc(1024 * 1024 + 1)),
    ])
      expect(refused(look), JSON.stringify(look).slice(0, 60)).toBe("look_invalid");
    expect(refused({})).toBe("none");
  });

  it("toPdf: the face with serifs, the sizes, the colour and a logo with its words", () => {
    const pdf = toPdf(DOC, {
      created,
      pdfa: "2b",
      pdfua: true,
      lang: "en",
      look: { face: "serif", textSize: 12, lineSpacing: 1.5, colour: "#7a1f2b", ...logo(RED) },
    });
    const raw = pdf.toString("latin1");
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSerif-Regular|\/BaseFont \/NotoSerif-Regular/);
    expect(raw).not.toContain("NotoSans-Regular");
    expect(raw).toMatch(/\/S \/Figure[^]*?\/Alt/);
    const drawn = streams(pdf);
    expect(drawn).toContain("/Logo Do");
    expect(drawn).toMatch(/q 0\.478 0\.122 0\.169 rg BT \/F\d 22\.86 Tf/);
    expect(drawn).toMatch(/BT \/F\d 12 Tf/);
    expect(drawn).toMatch(/BT \/F\d 10\.29 Tf/);
    // One logo, on the first page only.
    const two = toPdf(
      { blocks: [...DOC.blocks, { type: "pageBreak" }, ...DOC.blocks] },
      { created, look: logo(RED) },
    );
    expect(streams(two).split("/Logo Do")).toHaveLength(2);
    expect(two.toString("latin1").split("/XObject <<")).toHaveLength(2);
  });

  it("the drawing of IBM Plex Sans: every letter of the other faces, the rupee sign, a name of its own (#383)", () => {
    for (const style of ["Regular", "Bold", "Italic", "BoldItalic"] as const) {
      const plex = bundledFont(style, "plex");
      const noto = bundledFont(style);
      expect([...plex.cmap.keys()].sort()).toEqual([...noto.cmap.keys()].sort());
      expect(plex.cmap.get(0x20b9), "the rupee sign").toBeGreaterThan(0);
      expect(plex.advance(plex.cmap.get(0x20b9)!)).toBeGreaterThan(300);
      // IBM's licence reserves the name for the unchanged font.
      expect(plex.postScriptName).toBe(`InfrabyxPaperSans-${style}`);
      expect(plex.bytes.length).toBeLessThan(30_000);
    }
    const raw = toPdf(
      {
        blocks: [
          { type: "paragraph", runs: ["Fee ₹ 1,180 → paid", { text: "Total", bold: true }] },
        ],
      },
      { created, look: { face: "plex" } },
    ).toString("latin1");
    for (const name of ["InfrabyxPaperSans-Regular", "InfrabyxPaperSans-Bold", "NotoSansMath"])
      expect(raw).toContain(name);
    expect(raw).not.toContain("NotoSans-Regular");
    const html = blocksToHtml(DOC, { lang: "hi", look: { face: "plex" } });
    expect(html.match(/@font-face\{font-family:'Infrabyx Paper Sans'/g)).toHaveLength(4);
    expect(html).toContain("font-src data:");
    expect(html).toContain(
      "font-family:'Infrabyx Paper Sans','Noto Sans Devanagari','Noto Sans Gurmukhi'",
    );
    // Nobody else's paper gets longer.
    expect(blocksToHtml(DOC, { lang: "en" })).not.toContain("@font-face");
    const styles = readZip(toDocx(DOC, { created, look: { face: "plex" } })).get(
      "word/styles.xml",
    )!;
    expect(Buffer.from(styles).toString()).toContain('w:ascii="IBM Plex Sans"');
  });

  it("toDocx: names the face, and refuses a logo", () => {
    const styles = (look?: PaperLook) =>
      Buffer.from(
        readZip(toDocx(DOC, { created, ...(look ? { look } : {}) })).get("word/styles.xml")!,
      ).toString("utf8");
    const s = styles({ face: "serif", textSize: 12, lineSpacing: 1.17, colour: "#7a1f2b" });
    expect(s).toContain('w:ascii="Cambria"');
    expect(s).not.toContain("Calibri");
    expect(s).toContain('<w:sz w:val="24"/><w:szCs w:val="24"/>');
    expect(s).toContain('w:line="240"');
    expect(s).toContain('<w:color w:val="7A1F2B"/>');
    expect(styles()).toContain('w:ascii="Calibri"');
    expect(styles()).toBe(styles({}));
    expect(() => toDocx(DOC, { look: logo(RED) })).toThrow(/look_invalid|no logo/);
  });

  it("blocksToHtml: the look, a style sheet and a typeface, and nothing from outside", () => {
    const woff = Buffer.from("774f463200010000", "hex");
    const html = blocksToHtml(DOC, {
      lang: "hi",
      look: { face: "serif", colour: "#7a1f2b", textSize: 12, ...logo(RED, 'Example "&" Limited') },
      css: "table{background:url(data:image/png;base64,AAAA)}",
      fonts: [{ family: "House", bytes: woff, weight: 700, style: "italic" }],
      footer: { left: "Page {page}" },
    });
    const csp = /Content-Security-Policy" content="([^"]*)"/.exec(html)![1];
    expect(csp).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
    );
    expect(html).toContain("body{font-family:'House','Noto Serif Devanagari'");
    expect(html).toContain("font-size:12pt;line-height:1.35");
    expect(html).toContain("h1,h2,h3,h4,h5,h6{color:#7a1f2b}");
    expect(html).toContain('alt="Example &quot;&amp;&quot; Limited"');
    expect(html).toContain("src:url(data:font/woff2;base64,d09GMgABAAA=)");
    expect(blocksToHtml(DOC, { lang: "hi" })).not.toContain("img-src");
    expect(blocksToHtml(DOC, { lang: "hi", look: {} })).toBe(blocksToHtml(DOC, { lang: "hi" }));
    const bad = { lang: "hi" };
    for (const css of [
      "</style><script>",
      "@import 'https://example.com/a.css'",
      "@im\\port 'x'",
      "a{background:url(https://example.com/x)}",
      "a{background:url( '//example.com/x')}",
      "a{background:u\\72l(//example.com)}",
      "x".repeat(200_001),
    ])
      expect(() => blocksToHtml(DOC, { ...bad, css }), css.slice(0, 40)).toThrow();
    for (const f of [
      { family: "a';}", bytes: woff },
      { family: "House", bytes: Buffer.from("text") },
      { family: "House", bytes: woff, weight: 1.5 },
    ])
      expect(() => blocksToHtml(DOC, { ...bad, fonts: [f] }), f.family).toThrow();
  });
});

describe("renderPdf", () => {
  const storage = new MemoryStorage();
  const docgen = new FakeDocgen(undefined, { storage, renderers: { pdf: toPdf } });

  it("PR-OH-45: gives an Indic paper back as bytes and keeps nothing", async () => {
    let written = 0;
    const put = storage.put;
    storage.put = async (...a) => {
      written++;
      return put.apply(storage, a);
    };
    const hindi: PdfDocument = { blocks: [{ type: "paragraph", runs: ["वेतन पर्ची"] }] };
    // The fake cannot shape Indic text; what is under test is that nothing is written.
    const seen: string[] = [];
    const port = Object.assign(Object.create(docgen) as FakeDocgen, {
      renderHtmlBytes: async (r: { html: string; format: "pdf" }) => {
        seen.push(r.html);
        return docgen.renderHtmlBytes({ ...r, html: "<!doctype html><p>slip</p>" });
      },
    });
    const r = await renderPdf(hindi, {
      docgen: port,
      lang: "hi",
      keep: false,
      look: { face: "serif" },
    });
    expect(r.via).toBe("inline");
    expect(r.via === "inline" && r.pdf.toString("latin1", 0, 5)).toBe("%PDF-");
    expect(seen[0]).toContain("वेतन पर्ची");
    expect(seen[0]).toContain("Noto Serif Devanagari");
    expect(written).toBe(0);
    storage.put = put;
    const { renderHtmlBytes: _, ...without } = { ...port, renderHtmlBytes: undefined };
    await expect(
      renderPdf(hindi, { docgen: without as never, lang: "hi", keep: false }),
    ).rejects.toMatchObject({ reason: "docgen_required" });
  });

  it("sends a paper with a style sheet of its own to DOCGEN, and one with a look not", async () => {
    await expect(renderPdf(DOC, { css: "p{margin:0}" })).rejects.toMatchObject({
      reason: "docgen_required",
    });
    const kept = await renderPdf(DOC, {
      css: "p{margin:0}",
      docgen,
      lang: "en",
      outputPrefix: "tenant/tnt_a/papers",
    });
    expect(kept.via).toBe("docgen");
    expect((await renderPdf(DOC, { look: { face: "serif" } })).via).toBe("inline");
  });
});
