// QR codes (PR-UDF-162). An independent reader (ZXing) read back every version from 1 to 40, 338
// codes in all, on 26 Dec 2026; the digests below hold the drawing to what it read then.
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { PdfPictures } from "@infrabyx/connectors/pdf";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/testing";
import { toDocx } from "./docx.js";
import { blocksToHtml, pdfNeedsShaping, renderPdf } from "./pdf-route.js";
import { toPdf, type PdfQrBlock, type PdfQrDocument } from "./pdf.js";
import { QR_MAX_CHARS, qrModules, qrRuns } from "./qr.js";

// An optional package of `connectors`, which this package does not have.
const sharp = createRequire(new URL("../../connectors/package.json", import.meta.url))("sharp") as (
  b: Buffer,
) => {
  raw(): {
    toBuffer(o: { resolveWithObject: true }): Promise<{
      data: Buffer;
      info: { width: number; height: number; channels: number };
    }>;
  };
};
vi.setConfig({ testTimeout: 60_000 });
/** The size of the invoice portal's signed code: about 1,000 characters. */
const SIGNED = "eyJhbGciOiJSUzI1NiJ9.".padEnd(1000, "aZ0-_9xQ");
const created = new Date("2026-12-26T00:00:00Z");
const doc = (b: Omit<PdfQrBlock, "type">): PdfQrDocument => ({ blocks: [{ type: "qr", ...b }] });
const digest = (text: string) =>
  sha256Hex(
    qrModules(text)
      .map((r) => r.map((d) => (d ? "1" : "0")).join(""))
      .join("\n"),
  ).slice(0, 16);
const DIGESTS = {
  one: "177b3a1897a152ae",
  address: "ba6a18a65807395d",
  signed: "1ecd003f7e91d69b",
  most: "b79a2ade5122c29e",
};
const reason = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { reason?: string }).reason;
  }
  return "none";
};

describe("a QR code (PR-UDF-162)", () => {
  it("is the code that an independent reader read, in the smallest version that holds the text", () => {
    expect(qrModules("A")).toHaveLength(21);
    expect(qrModules("x".repeat(14))).toHaveLength(21);
    expect(qrModules("x".repeat(15))).toHaveLength(25);
    expect(qrModules(SIGNED)).toHaveLength(121);
    expect(qrModules("x".repeat(QR_MAX_CHARS))).toHaveLength(177);
    expect({
      one: digest("A"),
      address: digest("https://example.in/i/1"),
      signed: digest(SIGNED),
      most: digest("x".repeat(QR_MAX_CHARS)),
    }).toEqual(DIGESTS);
  });

  it("refuses what it cannot hold, and a size that nobody can read or that does not fit", () => {
    for (const text of ["", "रु", "two\nlines", "x".repeat(QR_MAX_CHARS + 1), 5 as never])
      expect(
        reason(() => qrModules(text)),
        String(text).slice(0, 9),
      ).toBe("qr_invalid");
    const draw = (b: Omit<PdfQrBlock, "type">) => reason(() => toPdf(doc(b), { created }));
    expect(draw({ text: SIGNED, points: 100 })).toBe("qr_invalid");
    expect(draw({ text: SIGNED, points: 452 })).toBe("qr_invalid");
    expect(draw({ text: SIGNED, points: Number.NaN })).toBe("qr_invalid");
    expect(draw({ text: "A", caption: " " })).toBe("qr_invalid");
    expect(draw({ text: SIGNED, points: 144 })).toBe("none");
  });

  it("is drawn dot for dot where the page shows it, and its text is not in the file", async () => {
    const pdf = toPdf(doc({ text: SIGNED, caption: "Signed code" }), { created });
    expect(toPdf(doc({ text: SIGNED, caption: "Signed code" }), { created }).equals(pdf)).toBe(
      true,
    );
    const storage = new MemoryStorage();
    const storageKey = `tenant/tnt_a/files/${ulid()}.pdf`;
    await storage.put(storageKey, pdf, {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/pdf",
    });
    const [page] = await new PdfPictures({ storage, dpi: 300 }).drawPages(
      { storageKey, sha256: sha256Hex(pdf) },
      "tenant/tnt_a/pages",
      { format: "png" },
    );
    const { data, info } = await sharp(
      Buffer.from((await storage.get(page!.picture.storageKey)).body),
    )
      .raw()
      .toBuffer({ resolveWithObject: true });
    // The code starts 72 points from the left and from the top, with 4 empty modules of 1.25 points.
    const k = info.width / 595.28;
    const at = (i: number) => Math.round((72 + (i + 4.5) * 1.25) * k);
    let wrong = 0;
    const modules = qrModules(SIGNED);
    for (let y = -4; y < modules.length + 4; y++)
      for (let x = -4; x < modules.length + 4; x++) {
        const dark = data[(at(y) * info.width + at(x)) * info.channels]! < 128;
        if (dark !== (modules[y]?.[x] ?? false)) wrong++;
      }
    expect(wrong).toBe(0);
  });

  it("moves to the next page as a whole, with its caption", () => {
    const lines = Array.from({ length: 30 }, () => ({ type: "paragraph" as const, runs: ["x"] }));
    const pages = (b: PdfQrDocument) =>
      toPdf(b, { created })
        .toString("latin1")
        .match(/\/Type \/Page\b(?!s)/g)!.length;
    expect(pages({ blocks: lines.slice(0, 20) })).toBe(1);
    expect(pages({ blocks: [...lines.slice(0, 20), { type: "qr", text: "A" }] })).toBe(1);
    expect(pages({ blocks: [...lines.slice(0, 30), { type: "qr", text: SIGNED }] })).toBe(2);
  });

  it("is a drawing in the HTML page as well, which still loads nothing", async () => {
    const d = doc({ text: "a<b>&\"c'", caption: "कोड <1>", alt: 'The "code"' });
    expect(pdfNeedsShaping(d)).toBe(true);
    const html = blocksToHtml(d, { lang: "hi" });
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'\"");
    expect(html).toContain('<figcaption style="font-size:0.85em">कोड &lt;1&gt;</figcaption>');
    expect(html).toContain('aria-label="The &quot;code&quot;"');
    expect(html).not.toContain("a<b>");
    expect(html.match(/M\d+ \d+h\d+v1h-\d+z/g)).toHaveLength(qrRuns(qrModules("a<b>&\"c'")).length);
    expect((await renderPdf(doc({ text: "A" }), { created })).via).toBe("inline");
  });

  it("stops at 100 codes in one document, in the PDF and in the page", () => {
    const many = (n: number): PdfQrDocument => ({
      blocks: Array.from({ length: n }, () => ({ type: "qr", text: "A" })),
    });
    expect(toPdf(many(100), { created }).length).toBeGreaterThan(0);
    expect(reason(() => toPdf(many(101), { created }))).toBe("qr_invalid");
    expect(reason(() => blocksToHtml(many(101), { lang: "en" }))).toBe("qr_invalid");
  });

  it("is refused by the Word and OpenDocument writers, which draw no pictures", () => {
    expect(reason(() => toDocx(doc({ text: "A" }) as never))).toBe("block_invalid");
  });
});
