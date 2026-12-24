// The `tesseract` adapter with the real programs (PR-OH-39; R1-D-620): `scan.pdf` has an English page, a
// Hindi page, an empty page and a scribble; its text is invented.
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import type { OcrPage } from "@infrabyx/contracts/ports";
import { ocrUnreadPages } from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { defineContractSuite, MemoryStorage, ocrContractCases } from "@infrabyx/testing";
import { TesseractOcr, type TesseractOcrLimits, type TesseractOcrOptions } from "../index.js";

// Reading takes seconds here and ten times as long on a busy machine. The contract suite takes the
// time from the configuration.
const SLOW = 240_000;
vi.setConfig({ testTimeout: SLOW });
const pdf = new Uint8Array(readFileSync(new URL("./scan.pdf", import.meta.url)));
const storage = new MemoryStorage();
const put = async (body: Uint8Array) => {
  const storageKey = `tenant/tnt_contract/uploads/${ulid()}.pdf`;
  await storage.put(storageKey, body, { bucketClass: "REGULATED" });
  return { storageKey, sha256: sha256Hex(body) };
};
const adapter = (limits: Partial<TesseractOcrLimits> = {}, o: Partial<TesseractOcrOptions> = {}) =>
  new TesseractOcr({ storage, enabled: () => true, limits: { pageMs: 120_000, ...limits }, ...o });
const file = await put(pdf);
defineContractSuite(
  "OCR",
  () => adapter(),
  ocrContractCases({ file, languages: ["en", "hi"], words: ["Lease", "किराया"], unreadable: 4 }),
);

const req = (f = file) => ({
  file: f,
  scan: { verdict: "CLEAN" as const, file: f },
  languages: ["hi", "en-IN"],
});
const why = async (p: Promise<unknown>) =>
  p.then(
    () => "answered",
    (e: { code: string; meta?: { reason?: string } }) => `${e.code} ${e.meta?.reason}`,
  );
const words = (p: OcrPage | undefined) =>
  p?.outcome === "TEXT" ? p.lines.map((l) => l.text).join("\n") : `${p?.outcome}`;

/** A PDF of one object for each entry, numbered from 1. */
function pdfOf(objects: (string | Uint8Array)[]): Uint8Array {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  objects.forEach((o, i) =>
    parts.push(Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from("\nendobj\n")),
  );
  parts.push(Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n"));
  return new Uint8Array(Buffer.concat(parts));
}
/** Pages of 200 by 200 points; each entry is what the page's dictionary has beside its size. */
const pagesOf = (pages: string[], more: (string | Uint8Array)[] = []) =>
  pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${i + 3} 0 R`).join(" ")}] >>`,
    ...pages.map((p) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] ${p} >>`),
    ...more,
  ]);

describe("OCR tesseract (PR-OH-39)", () => {
  it(
    "reads both languages and tells an empty page from one it could not read",
    async () => {
      const r = await adapter().extractText(req());
      expect(r.pages.map((p) => p.outcome)).toEqual(["TEXT", "TEXT", "BLANK", "UNREADABLE"]);
      expect(words(r.pages[0])).toContain("Lease deed\nThis sample was made for a test.");
      expect(words(r.pages[1])).toContain("यह नमूना केवल परीक्षण के लिए है।");
      expect(ocrUnreadPages(r)).toEqual([4]);
    },
    SLOW,
  );

  it(
    "reads a picture whichever way it was laid on the scanner, and gives the place on it",
    async () => {
      const text = (size: number) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#fff"/><text x="90" y="150" font-family="DejaVu Sans" font-size="${size}">Lease deed for a test</text></svg>`;
      const upright = sharp(Buffer.from(text(60))).removeAlpha();
      const at = async (turn: number, type: "png" | "jpeg") => {
        const body = await upright.clone().rotate(turn).toFormat(type).toBuffer();
        const r = await adapter().extractText(req(await put(new Uint8Array(body))));
        const p = r.pages[0]!;
        expect(words(p)).toContain("Lease deed");
        return p.outcome === "TEXT" ? p.lines[0]!.box : null;
      };
      const [up, side, down, left] = [
        await at(0, "png"),
        await at(90, "jpeg"),
        await at(180, "png"),
        await at(270, "png"),
      ];
      // Top left when upright, then clockwise with each quarter turn.
      expect(up!.x).toBeLessThan(0.15);
      expect(up!.y).toBeLessThan(0.25);
      expect(side!.x).toBeGreaterThan(0.7);
      expect(side!.y).toBeLessThan(0.15);
      expect(down!.x + down!.width).toBeGreaterThan(0.85);
      expect(down!.y).toBeGreaterThan(0.7);
      expect(left!.x).toBeLessThan(0.25);
      expect(left!.y + left!.height).toBeGreaterThan(0.85);
    },
    SLOW,
  );

  it(
    "never calls a page empty when something on it could not be drawn, or is too faint to read",
    async () => {
      const f = await put(
        pagesOf(
          [
            "",
            // A picture whose data is broken: the page stays white.
            "/Resources << /XObject << /I 7 0 R >> >> /Contents 8 0 R",
            // A stamp (annotation) without a drawing.
            "/Annots [<< /Type /Annot /Subtype /Stamp /Rect [10 10 90 90] >>]",
            // A box a little darker than the paper.
            "/Contents 9 0 R",
          ],
          [
            "<< /Type /XObject /Subtype /Image /Width 90 /Height 90 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /DCTDecode /Length 4 >>\nstream\nnope\nendstream",
            "<< /Length 28 >>\nstream\nq 90 0 0 90 9 9 cm /I Do Q  \nendstream",
            "<< /Length 26 >>\nstream\n0.98 g 20 20 100 100 re f \nendstream",
          ],
        ),
      );
      const r = await adapter().extractText(req(f));
      expect(r.pages.map((p) => p.outcome)).toEqual([
        "BLANK",
        "UNREADABLE",
        "UNREADABLE",
        "UNREADABLE",
      ]);
    },
    SLOW,
  );

  it("opens nothing while it is off, for a language it lacks, other bytes or another kind of file", async () => {
    expect(await why(adapter({}, { enabled: () => false }).extractText(req()))).toBe(
      "IPB-PORT-001 disabled",
    );
    expect(await why(adapter().extractText({ ...req(), languages: ["ta"] }))).toBe(
      "IPB-PORT-001 language",
    );
    expect(await why(adapter({ maxBytes: 100 }).extractText(req()))).toBe("IPB-SEC-013 too_large");
    const text = await put(new TextEncoder().encode("not a scan"));
    expect(await why(adapter().extractText(req(text)))).toBe("IPB-SEC-010 type");
    const swapped = { ...file, storageKey: text.storageKey };
    expect(await why(adapter().extractText(req(swapped)))).toBe("IPB-SEC-015 hash_mismatch");
    // A clean scan of the same bytes at another place is not a scan of this file.
    expect(
      await why(adapter().extractText({ ...req(), scan: { verdict: "CLEAN", file: swapped } })),
    ).toBe("IPB-SEC-015 scan");
  });

  it(
    "refuses a file that cannot be opened, a page it does not have and too many pages",
    async () => {
      const broken = await put(new TextEncoder().encode("%PDF-1.7\nnothing"));
      expect(await why(adapter().extractText(req(broken)))).toBe("IPB-SEC-010 damaged");
      expect(await why(adapter().extractText({ ...req(), pages: [1, 9] }))).toBe(
        "IPB-PORT-001 no_such_page",
      );
      expect(await why(adapter({ maxPages: 3 }).extractText(req()))).toBe(
        "IPB-SEC-013 too_many_pages",
      );
      const png = await put(new Uint8Array(Buffer.from("\x89PNG\r\n\x1a\nnothing", "latin1")));
      expect((await adapter().extractText(req(png))).pages).toEqual([
        { page: 1, outcome: "UNREADABLE", reason: "damaged" },
      ]);
    },
    SLOW,
  );

  it(
    "a page over the memory limit is unreadable, and the pages after it are read",
    async () => {
      // 12,000 by 12,000 points in a few kilobytes: 144 MB once open.
      const bomb = await sharp({
        create: { width: 12_000, height: 12_000, channels: 3, background: "#fff" },
        limitInputPixels: false,
      })
        .greyscale()
        .png({ compressionLevel: 9 })
        .toBuffer();
      const r = await adapter({ memoryMb: 120 }).extractText(req(await put(new Uint8Array(bomb))));
      expect(r.pages).toEqual([{ page: 1, outcome: "UNREADABLE", reason: "memory" }]);
      // A drawing of 100 MB in 100 KB, then an empty page.
      const drawing = deflateSync(Buffer.alloc(100 * 1024 * 1024, " "));
      const f = await put(
        pagesOf(
          ["/Contents 5 0 R", ""],
          [
            Buffer.concat([
              Buffer.from(`<< /Filter /FlateDecode /Length ${drawing.length} >>\nstream\n`),
              drawing,
              Buffer.from("\nendstream"),
            ]),
          ],
        ),
      );
      expect((await adapter({ memoryMb: 64 }).extractText(req(f))).pages).toEqual([
        { page: 1, outcome: "UNREADABLE", reason: "memory" },
        { page: 2, outcome: "BLANK" },
      ]);
    },
    SLOW,
  );

  it(
    "a page or a file over its time is unreadable, never empty",
    async () => {
      expect(await why(adapter({ pageMs: 1 }).extractText(req()))).toBe("IPB-SEC-013 timeout");
      // Three times what this machine needs to open the file and see an empty page; the scribble
      // takes about nine times as long.
      const start = performance.now();
      await adapter().extractText({ ...req(), pages: [3] });
      const fileMs = Math.ceil(3 * (performance.now() - start));
      const r = await adapter({ fileMs }).extractText({ ...req(), pages: [3, 4] });
      expect(r.pages.at(-1)).toEqual({ page: 4, outcome: "UNREADABLE", reason: "timeout" });
    },
    SLOW,
  );

  it(
    "reads a few files at once; the next waits for its turn, and is told when it does not come",
    async () => {
      const one = adapter({ atOnce: 1 });
      const [a, b, c] = await Promise.all([
        why(one.extractText({ ...req(), pages: [3] })),
        why(one.extractText({ ...req(), pages: [3] })),
        why(adapter({ atOnce: 1, waitMs: 1 }).extractText({ ...req(), pages: [3] })),
      ]);
      expect([a, b, c]).toEqual(["answered", "answered", "IPB-PORT-002 busy"]);
      expect(await why(one.extractText({ ...req(), pages: [3] }))).toBe("answered");
    },
    SLOW,
  );

  it("refuses a limit that would switch the limit off", () => {
    for (const l of [{ memoryMb: 8 }, { atOnce: 0 }, { pageMs: Number.NaN }, { maxPages: 1.5 }])
      expect(() => adapter(l)).toThrow(RangeError);
  });
});
