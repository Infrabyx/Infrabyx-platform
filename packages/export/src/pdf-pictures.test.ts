// The visitor's mark in a drawn page (PR-LD-29, R1-D-643), with the fonts that a product gives.
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import { PdfPictures, type PagePicture } from "@infrabyx/connectors/pdf";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/testing";
import { pdfMarkPlan } from "./pdf-mark.js";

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
vi.setConfig({ testTimeout: 90_000 });
const storage = new MemoryStorage();
const OUT = "tenant/tnt_a/shares";
const adapter = new PdfPictures({ storage, font: pdfMarkPlan, dpi: 72 });
const TEXT = "vXXXXXX@example.in · 25 Dec 2026, 17:40 IST · share 42";

/** A page of A4 in one shade, upright or turned. */
async function page(shade: number, turn = 0, second = "") {
  const paint = `${shade} g 0 0 595 842 re f`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${second ? 2 : 1} /Kids [3 0 R ${second && "5 0 R"}] >>`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate ${turn} /Contents 4 0 R >>`,
    `<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`,
    ...(second ? [`<< /Type /Page /Parent 2 0 R /MediaBox [${second}] >>`] : []),
  ];
  let body = "%PDF-1.7\n";
  const at = objects.map((o, i) => {
    const from = body.length;
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(from).padStart(10, "0")} 00000 n \n`;
  });
  const start = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  const bytes = Buffer.from(body, "latin1");
  const storageKey = `tenant/tnt_a/files/${ulid()}.pdf`;
  await storage.put(storageKey, bytes, {
    bucketClass: "CONFIDENTIAL",
    contentType: "application/pdf",
  });
  return { storageKey, sha256: sha256Hex(bytes) };
}
/** How many dots of each ninth of the picture differ from the page's own shade. */
async function touched(shade: number, turn = 0, mark = TEXT) {
  const [p] = await adapter.drawPages(await page(shade, turn), OUT, { format: "png", mark });
  return parts(p!, shade);
}
async function parts(p: PagePicture, shade: number) {
  const { data, info } = await sharp(Buffer.from((await storage.get(p.picture.storageKey)).body))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const own = Math.round(shade * 255);
  const cells = Array.from({ length: 9 }, () => 0);
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++)
      if (Math.abs(data[(y * info.width + x) * info.channels]! - own) > 12)
        cells[Math.floor((y * 3) / info.height) * 3 + Math.floor((x * 3) / info.width)]!++;
  return cells;
}

it("draws the mark over every part of a light, a dark, a grey and a turned page", async () => {
  for (const [shade, turn] of [
    [1, 0],
    [0, 0],
    [0.5, 0],
    [1, 90],
  ] as const) {
    const cells = await touched(shade, turn);
    for (const [i, n] of cells.entries())
      expect(n, `${shade} ${turn}: part ${i}`).toBeGreaterThan(40);
  }
});

it("fits the mark to each page of a file with pages of several sizes", async () => {
  const f = await page(1, 0, "0 0 300 200");
  const [first, second] = await adapter.drawPages(f, OUT, { format: "png", mark: TEXT });
  expect([second!.width, second!.height]).toEqual([300, 200]);
  // The mark of its own size, not the first page's: the same as when it is drawn alone.
  const [alone] = await adapter.drawPages(f, OUT, { format: "png", mark: TEXT, pages: [2] });
  expect(second!.picture.sha256).toBe(alone!.picture.sha256);
  for (const p of [first!, second!])
    for (const n of await parts(p, 1)) expect(n).toBeGreaterThan(40);
});

it("draws a short and a long text, and refuses one that no font has or that does not fit", async () => {
  expect((await touched(1, 0, "A")).some((n) => n > 40)).toBe(true);
  expect((await touched(1, 0, "x".repeat(300))).some((n) => n > 40)).toBe(true);
  const f = await page(1);
  const reason = (text: string) =>
    adapter.watermark(f, text, OUT).then(
      () => "none",
      (e: { meta?: { reason?: string }; reason?: string }) => e.meta?.reason ?? e.reason ?? "error",
    );
  expect(await reason("आगंतुक")).not.toBe("none");
  expect(await reason("two\nlines")).toBe("text_invalid");
  expect(await reason("W".repeat(300))).toBe("mark_too_long");
});

it("marks every page of a copy, and the copy holds no text that could be taken off", async () => {
  const out = await adapter.watermark(await page(1), TEXT, OUT);
  const body = Buffer.from((await storage.get(out.storageKey)).body).toString("latin1");
  expect(body).toContain("/DCTDecode");
  for (const n of ["/Font", "/Artifact", "/Watermark"]) expect(body).not.toContain(n);
});
