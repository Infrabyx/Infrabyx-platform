// Running headers and footers (ComplyCl PR-LDC-72, R1-D-391): drawn on every page with the page
// number and count filled in, changed at a page break that names new ones, pagination artifacts
// when tagged, refused when they do not fit or are not one line of text; in the DOCGEN route,
// CSS page-margin boxes with every character escaped. Without them nothing changes.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { OfficeExportError } from "./ooxml.js";
import { PDF_RUNNING_MAX } from "./paper.js";
import { toPdf, type PdfDocument, type PdfOptions } from "./pdf.js";
import { blocksToHtml, pdfNeedsShaping, renderPdf } from "./pdf-route.js";
import { bundledFont } from "./ttf.js";

const T = new Date("2026-11-04T00:00:00Z");
const BASE: PdfOptions = { created: T, creator: "Infrabyx" };
const reason = (f: () => unknown) => {
  try {
    f();
    return null;
  } catch (e) {
    return e instanceof OfficeExportError ? e.reason : String(e);
  }
};
const latin = (b: Buffer) => b.toString("latin1");
/** The decompressed page content streams, in page order. */
function contents(pdf: Buffer): string[] {
  const out: string[] = [];
  const s = latin(pdf);
  const re = /<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const start = m.index + m[0].length;
    out.push(latin(inflateSync(pdf.subarray(start, start + Number(m[1])))));
  }
  return out;
}
const STYLES = ["Regular", "Bold", "Italic", "BoldItalic"] as const;
const reverse = STYLES.map((st) => {
  const m = new Map<number, number>();
  for (const [cp, g] of bundledFont(st).cmap) if (!m.has(g)) m.set(g, cp);
  return m;
});
/** The text shown at a baseline `y` (to two decimals) of a content stream. */
const shownAt = (c: string, y: string) =>
  [...c.matchAll(/\/F(\d) [\d.]+ Tf [\d.]+ ([\d.]+) Td <([0-9A-F]*)> Tj/g)]
    .filter(([, , base]) => base === y)
    .map(([, f, , hex]) =>
      String.fromCodePoint(
        ...(hex!.match(/.{4}/g) ?? []).map((g) => reverse[Number(f) - 1]!.get(parseInt(g, 16))!),
      ),
    )
    .join("");
const HEADER_Y = "805.89";
const FOOTER_Y = "33.45";

/** Three cards, one to a page, the second longer than a page; each with its own footer. */
const CARDS: PdfDocument = {
  title: "Question cards",
  blocks: [
    { type: "heading", level: 1, text: "Card Q-001" },
    { type: "paragraph", runs: ["The first question."] },
    {
      type: "pageBreak",
      footer: { left: "Q-002 v3", center: "Printed 2 Dec 2026 14:05 IST", right: "{page}/{pages}" },
    },
    { type: "heading", level: 1, text: "Card Q-002" },
    ...Array.from({ length: 70 }, (_, i) => ({
      type: "paragraph" as const,
      runs: [`Line ${i + 1} of a long answer that runs over a page.`],
    })),
    { type: "pageBreak", footer: {} },
    { type: "heading", level: 1, text: "Card Q-003" },
  ],
};
const FIRST: PdfOptions = {
  header: { right: "Reader: A. Reviewer" },
  footer: { left: "Q-001 v1", center: "Printed 2 Dec 2026 14:05 IST", right: "{page}/{pages}" },
};

describe("toPdf running headers and footers (PR-LDC-72)", () => {
  it("draws each page's header and footer with {page} and {pages}, changed at page breaks", () => {
    const pages = contents(toPdf(CARDS, { ...BASE, ...FIRST }));
    expect(pages.length).toBe(4);
    expect(pages.map((c) => shownAt(c, HEADER_Y))).toEqual(Array(4).fill("Reader: A. Reviewer"));
    expect(pages.map((c) => shownAt(c, FOOTER_Y))).toEqual([
      "Q-001 v1Printed 2 Dec 2026 14:05 IST1/4",
      "Q-002 v3Printed 2 Dec 2026 14:05 IST2/4",
      "Q-002 v3Printed 2 Dec 2026 14:05 IST3/4",
      "",
    ]);
  });

  it("applies a page break's running text to the page it starts, even at the top of a page", () => {
    const doc: PdfDocument = {
      blocks: [
        { type: "pageBreak", header: { center: "From the first page" } },
        { type: "paragraph", runs: ["Body"] },
      ],
    };
    const pages = contents(toPdf(doc, BASE));
    expect(pages.length).toBe(1);
    expect(shownAt(pages[0]!, HEADER_Y)).toBe("From the first page");
  });

  it("changes nothing without running texts, and gives the same bytes twice with them", () => {
    const plain: PdfDocument = {
      blocks: CARDS.blocks.map((b) => (b.type === "pageBreak" ? { type: "pageBreak" } : b)),
    };
    const before = toPdf(plain, BASE);
    expect(toPdf(plain, { ...BASE, header: {}, footer: { left: "  " } }).equals(before)).toBe(true);
    expect(contents(before).every((c) => shownAt(c, FOOTER_Y) === "")).toBe(true);
    const a = toPdf(CARDS, { ...BASE, ...FIRST });
    expect(a.equals(toPdf(CARDS, { ...BASE, ...FIRST }))).toBe(true);
  });

  it("marks them as Header and Footer pagination artifacts when tagged", () => {
    const pages = contents(toPdf(CARDS, { ...BASE, ...FIRST, pdfa: "2b", lang: "en-IN" }));
    expect(pages[0]).toContain("/Artifact << /Type /Pagination /Subtype /Header >> BDC");
    expect(pages[0]).toContain("/Artifact << /Type /Pagination /Subtype /Footer >> BDC");
    expect(pages[3]).not.toContain("/Subtype /Footer");
    // Every marked-content sequence is closed.
    for (const c of pages)
      expect((c.match(/\bBDC\b|\bBMC\b/g) ?? []).length).toBe((c.match(/\bEMC\b/g) ?? []).length);
  });

  it("refuses running texts that do not fit, are not one line, or are not text", () => {
    const wide = "W".repeat(60);
    expect(reason(() => toPdf(CARDS, { ...BASE, footer: { left: wide, right: wide } }))).toBe(
      "block_invalid",
    );
    expect(
      reason(() => toPdf(CARDS, { ...BASE, header: { center: "x", left: "W".repeat(40) } })),
    ).toBe("block_invalid");
    expect(reason(() => toPdf(CARDS, { ...BASE, footer: { left: "a\nb" } }))).toBe("block_invalid");
    expect(
      reason(() => toPdf(CARDS, { ...BASE, footer: { left: "x".repeat(PDF_RUNNING_MAX + 1) } })),
    ).toBe("block_invalid");
    expect(reason(() => toPdf(CARDS, { ...BASE, footer: { middle: "x" } as never }))).toBe(
      "block_invalid",
    );
    expect(reason(() => toPdf(CARDS, { ...BASE, footer: { left: 1 } as never }))).toBe(
      "block_invalid",
    );
    expect(
      reason(() => toPdf({ blocks: [{ type: "pageBreak", header: "x" as never }] }, BASE)),
    ).toBe("block_invalid");
    expect(reason(() => toPdf(CARDS, { ...BASE, footer: { left: "पृष्ठ {page}" } }))).toBe(
      "shaping_required",
    );
  });
});

describe("blocksToHtml and renderPdf running headers and footers (PR-LDC-72)", () => {
  it("writes named pages with margin boxes, counters and escaped text", () => {
    const html = blocksToHtml(CARDS, { lang: "en", ...FIRST });
    expect(html).toContain('<div style="page:r0">');
    expect(html).toContain('<div style="page:r1">');
    expect(html).toContain('<div style="page:r2">');
    expect(html).toMatch(/@page r0\{@top-right\{content:"Reader\\3a {2}A\\2e {2}Reviewer";/);
    expect(html).toMatch(/@bottom-right\{content:counter\(page\) "\\2f " counter\(pages\);/);
    const r2 = /@page r2\{.*?\}\}/.exec(html)![0];
    expect(r2).toContain("@top-right{");
    expect(r2).not.toContain("@bottom");
    // The page breaks that start a new stretch are the named pages' own breaks.
    expect(html.match(/class="page-break"/g)).toBeNull();
  });

  it("escapes every character a running text could use to leave its CSS string", () => {
    const html = blocksToHtml(
      { blocks: [{ type: "paragraph", runs: ["x"] }] },
      { lang: "en", footer: { left: '"}</style><script>alert(1)</script>\\' } },
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain('"}');
    expect(html.match(/<\/style>/g)).toHaveLength(1);
  });

  it("leaves the page as before without running texts", () => {
    const doc: PdfDocument = {
      blocks: [{ type: "paragraph", runs: ["x"] }, { type: "pageBreak" }],
    };
    const html = blocksToHtml(doc, { lang: "en" });
    expect(html).not.toMatch(/@page r|page:r/);
    expect(html).toContain('<div class="page-break"></div>');
  });

  it("routes Indic running text through DOCGEN, with its running texts", async () => {
    const calls: Array<{ html: string }> = [];
    const docgen = {
      async renderHtml(req: { html: string }) {
        calls.push(req);
        return {
          file: { key: "k", sha256: "0".repeat(64), bytes: 1, contentType: "application/pdf" },
          format: "pdf",
          pageCount: 1,
          templateVersion: null,
          adapter: "fake",
        };
      },
    } as never;
    const doc: PdfDocument = { blocks: [{ type: "paragraph", runs: ["Statement"] }] };
    const footer = { right: "पृष्ठ {page}" };
    expect(pdfNeedsShaping(doc)).toBe(false);
    expect(pdfNeedsShaping(doc, { footer })).toBe(true);
    const r = await renderPdf(doc, { docgen, lang: "hi", outputPrefix: "tnt_a/x/", footer });
    expect(r.via).toBe("docgen");
    expect(calls[0]!.html).toContain("@bottom-right{content:");
    const inline = await renderPdf(doc, { ...BASE, footer: { right: "{page}" } });
    expect(inline.via).toBe("inline");
  });
});
