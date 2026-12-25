// The `pdf-pictures` adapter (PR-LD-29, R1-D-643): what is not to be seen on a page is in no copy, and a
// file that cannot be drawn is refused. The mark is tested with its real fonts in `export`'s
// `pdf-pictures.test.ts`.
import { readFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { constants, deflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { MemoryStorage } from "@infrabyx/testing";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import type { DocFileRef } from "@infrabyx/contracts/ports";
import { Turns } from "../../turns.js";
import { PdfPictures, type PagePicture } from "../pictures.js";

// Threads and large pictures: a busy machine needs several times the seconds they take alone.
vi.setConfig({ testTimeout: 90_000 });

const storage = new MemoryStorage();
const OUT = "tenant/tnt_a/copies";
const make = (o: Partial<ConstructorParameters<typeof PdfPictures>[0]> = {}) =>
  new PdfPictures({ storage, dpi: 72, ...o });
const adapter = make();

const latin1 = (s: string) => Buffer.from(s, "latin1");
const stream = (dict: string, data: string) => {
  const z = deflateSync(latin1(data));
  return Buffer.concat([
    latin1(`<< ${dict} /Length ${z.length} /Filter /FlateDecode >>\nstream\n`),
    z,
    latin1("\nendstream"),
  ]);
};
/** Objects from 1 (the catalog). */
function file(objects: Array<string | Buffer>, trailer = ""): Buffer {
  const parts: Buffer[] = [latin1("%PDF-1.7\n")];
  let at = parts[0]!.length;
  const offsets = objects.map((o, i) => {
    const b = Buffer.concat([
      latin1(`${i + 1} 0 obj\n`),
      Buffer.from(o as string),
      latin1("\nendobj\n"),
    ]);
    const from = at;
    parts.push(b);
    at += b.length;
    return from;
  });
  const rows = offsets.map((v) => `${String(v).padStart(10, "0")} 00000 n \n`).join("");
  const n = objects.length + 1;
  parts.push(
    latin1(
      `xref\n0 ${n}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${n} /Root 1 0 R ${trailer} >>\nstartxref\n${at}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}
/** One page for each content: 200 by 100 points. */
function doc(contents: string[], page = "", more: Array<string | Buffer> = []): Buffer {
  const kids = contents.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  return file([
    `<< /Type /Catalog /Pages 2 0 R ${more.length ? `/AcroForm << /Fields [${4 + contents.length * 2} 0 R] >>` : ""} >>`,
    `<< /Type /Pages /Count ${contents.length} /Kids [${kids}] /MediaBox [0 0 200 100] /Resources << /Font << /F1 3 0 R >> >> >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...contents.flatMap((c, i) => [
      `<< /Type /Page /Parent 2 0 R /Contents ${5 + i * 2} 0 R ${page} >>`,
      stream("", c),
    ]),
    ...more,
  ]);
}
/** A rectangle in one colour, from the lower left corner. */
const box = (rgb: string, x: number, y: number, w: number, h: number) =>
  `${rgb} rg ${x} ${y} ${w} ${h} re f\n`;
const [RED, GREEN, BLUE] = ["1 0 0", "0 1 0", "0 0 1"];

async function put(bytes: Uint8Array): Promise<DocFileRef> {
  const storageKey = `tenant/tnt_a/files/${ulid()}.pdf`;
  await storage.put(storageKey, bytes, {
    bucketClass: "CONFIDENTIAL",
    contentType: "application/pdf",
  });
  return { storageKey, sha256: sha256Hex(bytes) };
}
const read = async (f: DocFileRef) => {
  const b = Buffer.from((await storage.get(f.storageKey)).body);
  expect(sha256Hex(b)).toBe(f.sha256);
  return b;
};
/** The colour at a point given in parts of the picture, from its upper left corner. */
async function at(p: PagePicture, x: number, y: number): Promise<string> {
  const { data, info } = await sharp(await read(p.picture))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const i = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels;
  const [r, g, b] = [...data.subarray(i, i + 3)].map((v) => (v > 200 ? 1 : v < 55 ? 0 : 0.5));
  return `${r} ${g} ${b}`;
}
const png = (f: DocFileRef, o = {}) => adapter.drawPages(f, OUT, { format: "png", ...o });
const reason = (p: Promise<unknown>) =>
  p.then(
    () => "none",
    (e: { code: string; meta?: { reason?: string } }) => `${e.code} ${e.meta?.reason}`,
  );

describe("pages as pictures (PR-LD-29)", () => {
  it("draws each page as it is seen, turned pages and typed-in form fields too", async () => {
    const f = await put(doc([box(RED, 0, 50, 100, 50), box(BLUE, 0, 0, 200, 100)], "/Rotate 90"));
    const [a, b] = await png(f);
    expect([a!.width, a!.height, a!.mime]).toEqual([100, 200, "image/png"]);
    // Turned a quarter to the right, the upper left corner is at the upper right.
    expect(await at(a!, 0.75, 0.25)).toBe(RED);
    expect(await at(a!, 0.25, 0.75)).toBe("1 1 1");
    expect(await at(b!, 0.5, 0.5)).toBe(BLUE);

    const field =
      "<< /Type /Annot /Subtype /Widget /FT /Tx /T (a) /V (x) /Rect [0 0 200 100] /F 4 /P 4 0 R /AP << /N 7 0 R >> >>";
    const look = stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 200 100]",
      box(GREEN, 0, 0, 200, 100),
    );
    const form = await put(doc([" "], "/Annots [6 0 R]", [field, look as never]));
    expect(await at((await png(form))[0]!, 0.5, 0.5)).toBe(GREEN);
  });

  it("takes only the pages asked for, in their order, and nothing of another page", async () => {
    const secret = "BT /F1 12 Tf 10 50 Td (Secret of page two) Tj ET";
    const f = await put(doc([box(RED, 0, 0, 200, 100), secret, box(BLUE, 0, 0, 200, 100)]));
    const out = await adapter.extractPages(f, [3, 1], OUT);
    const copy = await put(await read(out));
    expect(await adapter.pageCount(copy)).toBe(2);
    const [first, second] = await png(copy);
    expect([await at(first!, 0.5, 0.5), await at(second!, 0.5, 0.5)]).toEqual([BLUE, RED]);
    expect([first!.width, first!.height]).toEqual([200, 100]);
  });

  it("holds pictures only: no text, annotation, attachment, metadata or script", async () => {
    const f = await put(
      doc(
        ["BT /F1 12 Tf 10 50 Td (Visible) Tj ET"],
        "/Annots [<< /Type /Annot /Subtype /Text /Rect [0 0 9 9] /Contents (A note) >>] /AA << /O << /S /JavaScript /JS (app.alert\\(1\\)) >> >>",
      ),
    );
    for (const o of [
      await adapter.extractPages(f, [1], OUT),
      await adapter.redact(f, [{ page: 1, x: 0, y: 0, width: 0.1, height: 0.1 }], OUT),
    ]) {
      const names = new Set((await read(o)).toString("latin1").match(/\/[A-Z][A-Za-z]+/g));
      for (const n of [
        "/Font",
        "/Annots",
        "/AA",
        "/JS",
        "/Info",
        "/Metadata",
        "/AcroForm",
        "/Names",
      ])
        expect(names.has(n), n).toBe(false);
    }
  });

  it("blacks out a place in the picture itself, to its edges, and nothing else", async () => {
    const f = await put(doc([box(RED, 0, 0, 200, 100), box(RED, 0, 0, 200, 100)]));
    const places = [
      { page: 2, x: 0.25, y: 0.5, width: 0.5, height: 0.25 },
      { page: 2, x: 0, y: 0, width: 0.1, height: 0.1 },
    ];
    const copy = await put(await read(await adapter.redact(f, places, OUT)));
    const [one, two] = await png(copy);
    expect(await at(one!, 0.5, 0.6)).toBe(RED);
    for (const [x, y] of [
      [0.5, 0.6],
      [0.251, 0.505],
      [0.745, 0.745],
      [0.05, 0.05],
    ] as const)
      expect(await at(two!, x, y), `${x} ${y}`).toBe("0 0 0");
    for (const [x, y] of [
      [0.5, 0.4],
      [0.2, 0.6],
      [0.8, 0.6],
      [0.5, 0.85],
    ] as const)
      expect(await at(two!, x, y), `${x} ${y}`).toBe(RED);
    // Nothing of the red is left under the black: the page's own picture has no red dot there.
    const { data, info } = await sharp(await read((await png(f, { regions: places }))[1]!.picture))
      .raw()
      .toBuffer({ resolveWithObject: true });
    let red = 0;
    for (let y = 50; y < 75; y++)
      for (let x = 50; x < 150; x++) red += data[(y * info.width + x) * info.channels]!;
    expect(red).toBe(0);
    // One dot more on each side, for the soft edge of a letter.
    const dot = (x: number, y: number) => data[(y * info.width + x) * info.channels];
    expect([dot(49, 60), dot(150, 60), dot(100, 49), dot(100, 75)]).toEqual([0, 0, 0, 0]);
    expect([dot(48, 60), dot(151, 60), dot(100, 48), dot(100, 76)]).toEqual([255, 255, 255, 255]);
  });

  it("refuses a place in points, on no page, or of no size, and pages that are not there", async () => {
    const f = await put(doc([" ", " "]));
    const r = { page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
    for (const bad of [
      { ...r, x: 72 },
      { ...r, x: -0.1 },
      { ...r, width: 0 },
      { ...r, width: 0.95 },
      { ...r, height: Number.NaN },
      { ...r, page: 0 },
      // As a request that nobody checked can bring it: "0.1" + "0.2" is no place at all.
      { page: 1, x: "0.1", y: "0.1", width: "0.2", height: "0.2" } as never,
      { ...r, x: [0.1] } as never,
    ])
      expect(await reason(adapter.redact(f, [r, bad], OUT))).toBe("IPB-PORT-001 region_invalid");
    expect(await reason(adapter.redact(f, [], OUT))).toBe("IPB-PORT-001 region_invalid");
    expect(await reason(adapter.redact(f, [{ ...r, page: 3 }], OUT))).toBe(
      "IPB-PORT-001 no_such_page",
    );
    // A list without a place, or none, does not become a copy that shows everything.
    for (const regions of [[], null as never])
      expect(await reason(adapter.pdf(f, OUT, { regions }))).toBe("IPB-PORT-001 region_invalid");
    expect(await reason(adapter.pdf(f, OUT, { pages: null as never }))).toBe(
      "IPB-PORT-001 pages_invalid",
    );
    // A place on a page that is left out of the copy is a mistake too.
    expect(await reason(adapter.pdf(f, OUT, { pages: [2], regions: [r] }))).toBe(
      "IPB-PORT-001 no_such_page",
    );
    expect(await reason(adapter.extractPages(f, [1, 3], OUT))).toBe("IPB-PORT-001 no_such_page");
    for (const pages of [[], [0], [1.5], [1, 1]])
      expect(await reason(adapter.extractPages(f, pages, OUT))).toBe("IPB-PORT-001 pages_invalid");
    expect(await reason(adapter.extractPages(f, [1], "elsewhere"))).toBe(
      "IPB-PORT-001 output_prefix_invalid",
    );
    expect(await reason(adapter.watermark(f, "x", OUT))).toBe("IPB-PORT-001 unsupported");
  });

  it("refuses what it cannot open or draw in its limits, and stores nothing then", async () => {
    const f = await put(doc([" ", " ", " "]));
    const before = JSON.stringify(await storage.list("tenant/tnt_a/copies/"));
    expect(await reason(adapter.extractPages({ ...f, sha256: "0".repeat(64) }, [1], OUT))).toBe(
      "IPB-SEC-015 hash_mismatch",
    );
    expect(await reason(png(await put(latin1("%PDF-1.7\nnothing"))))).toBe("IPB-SEC-010 damaged");
    expect(await reason(make({ limits: { maxPages: 2 } }).extractPages(f, [1, 2, 3], OUT))).toBe(
      "IPB-SEC-013 too_many_pages",
    );
    expect(await reason(make({ limits: { maxBytes: 10 } }).drawPages(f, OUT))).toBe(
      "IPB-SEC-013 limit",
    );
    const heavy = "0 0 200 100 re f\n".repeat(400_000);
    expect(
      await reason(make({ limits: { pageMs: 60 } }).drawPages(await put(doc([heavy])), OUT)),
    ).toBe("IPB-SEC-013 timeout");
    expect(
      await reason(make({ limits: { fileMs: 60 } }).drawPages(await put(doc([heavy])), OUT)),
    ).toBe("IPB-SEC-013 timeout");
    expect(JSON.stringify(await storage.list("tenant/tnt_a/copies/"))).toBe(before);
  });

  it("refuses a file that needs more memory than it may have, and draws no page with a hole", async () => {
    // A page's drawing of 90 MB in some hundred kilobytes: without the check it is just missing.
    const bomb = doc([box(RED, 0, 0, 200, 100) + " ".repeat(90_000_000)]);
    const f = await put(bomb);
    expect(await reason(make({ limits: { memoryMb: 64 } }).drawPages(f, OUT))).toBe(
      "IPB-SEC-013 memory",
    );
    expect(await at((await png(f))[0]!, 0.5, 0.5)).toBe(RED);
    // Over 2 GiB the program says no by itself and goes on: this picture lies under a mask that hides
    // it, and would be drawn without the mask.
    // The same packed block again and again, so that 2 GiB of nothing need not be packed here.
    const zeros = (bytes: number) => {
      const part = Math.min(bytes, 2 ** 24);
      const times = Math.ceil(bytes / part);
      const z = deflateSync(Buffer.alloc(part), { finishFlush: constants.Z_FULL_FLUSH });
      const end = Buffer.from([1, 0, 0, 255, 255, 0, 0, 0, 1]);
      end.writeUInt16BE((part * times) % 65_521, 5);
      return Buffer.concat([z, ...Array.from({ length: times - 1 }, () => z.subarray(2)), end]);
    };
    const picture = (side: number, more = "") => {
      const z = zeros(side * side);
      return Buffer.concat([
        latin1(
          `<< /Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceGray /BitsPerComponent 8 ` +
            `${more} /Filter /FlateDecode /Length ${z.length} >>\nstream\n`,
        ),
        z,
        latin1("\nendstream"),
      ]);
    };
    const masked = (side: number) =>
      doc(["200 0 0 100 0 0 cm /I Do"], "/Resources << /XObject << /I 6 0 R >> >>", [
        picture(10, "/SMask 7 0 R"),
        picture(side),
      ]);
    expect(await at((await png(await put(masked(200))))[0]!, 0.5, 0.5)).toBe("1 1 1");
    for (const side of [46_300, 47_000])
      expect(await reason(png(await put(masked(side)))), String(side)).toBe("IPB-SEC-013 memory");
    // The same picture in a pattern, where only the program itself meets it.
    const pattern = stream(
      "/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 200 100] /XStep 200 /YStep 100 /Resources << /XObject << /I 6 0 R >> >>",
      "200 0 0 100 0 0 cm /I Do",
    );
    const tiled = doc(
      ["/Pattern cs /T scn 0 0 200 100 re f"],
      "/Resources << /Pattern << /T 8 0 R >> >>",
      [picture(10, "/SMask 7 0 R"), picture(46_300), pattern],
    );
    expect(await reason(png(await put(tiled)))).toBe("IPB-SEC-013 memory");
  });

  it("refuses a page that the program would draw without a part of it", async () => {
    const f = await put(doc([box(RED, 0, 0, 200, 100), box(GREEN, 0, 0, 200, 100)]));
    const bytes = (await storage.get(f.storageKey)).body;
    const changed = (from: string, to: string) => {
      const s = Buffer.from(bytes).toString("latin1");
      expect(s).toContain(from);
      return put(latin1(s.replace(from, to.padEnd(from.length))));
    };
    // The tree counts fewer pages than it has.
    expect(await reason(adapter.drawPages(await changed("/Count 2", "/Count 1"), OUT))).toBe(
      "IPB-SEC-010 damaged",
    );
    // The second page's drawing is not there, or cannot be read. The first page alone is whole.
    for (const g of [
      await changed("/Contents 7 0 R", "/Contents 9 0 R"),
      await put(
        latin1(
          Buffer.from(bytes)
            .toString("latin1")
            .replace(/(7 0 obj\n<<.*?stream\n)..../s, "$1abcd"),
        ),
      ),
    ]) {
      expect(await reason(adapter.drawPages(g, OUT))).toBe("IPB-SEC-010 damaged");
      expect(await reason(adapter.extractPages(g, [1], OUT))).toBe("none");
    }
    // Letters of a font that is only named, on the page or in a form on it.
    const font =
      "/Font << /F2 << /Type /Font /Subtype /Type0 /BaseFont /Song /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Song /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> >>] >> >>";
    const words = "BT /F2 20 Tf 20 40 Td <4e2d6587> Tj ET";
    for (const g of [
      doc([words], `/Resources << ${font} >>`),
      doc(["/X Do"], "/Resources << /XObject << /X 6 0 R >> >>", [
        stream(`/Type /XObject /Subtype /Form /BBox [0 0 200 100] /Resources << ${font} >>`, words),
      ]),
    ])
      expect(await reason(adapter.drawPages(await put(g), OUT))).toBe("IPB-SEC-010 font_missing");
  });

  it("lets one that waits have the turn that another may not take yet", async () => {
    const t = new Turns();
    await t.take(3, 0);
    await t.take(3, 0);
    const alone = t.take(1, 200);
    const third = t.take(2, 200);
    t.done();
    expect(await third).toBe(true);
    expect(await alone).toBe(false);
  });

  it("draws a file with a password that opens without one", async () => {
    const f = await put(readFileSync(new URL("./opens-without-password.pdf", import.meta.url)));
    expect(await at((await png(f))[0]!, 0.5, 0.5)).toBe("1 1 1");
  });

  it("draws a file whose filter only the program knows", async () => {
    const raw = "1 0 0 rg 0 0 200 100 re f";
    const run = `${String.fromCharCode(raw.length - 1)}${raw}\x80`;
    const g = file([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >>",
      latin1(`<< /Length ${run.length} /Filter /RunLengthDecode >>\nstream\n${run}\nendstream`),
    ]);
    expect(await at((await png(await put(g)))[0]!, 0.5, 0.5)).toBe(RED);
  });

  it("limits all pictures of a call together", async () => {
    const f = await put(doc([" ", " ", " "]));
    const [one] = await png(f, { pages: [1] });
    const size = (await read(one!.picture)).length;
    const o = { format: "png" } as const;
    const three = make({ limits: { maxOutputBytes: size * 3 } });
    expect(await reason(three.drawPages(f, OUT, o))).toBe("none");
    const two = make({ limits: { maxOutputBytes: size * 3 - 1 } });
    expect(await reason(two.drawPages(f, OUT, o))).toBe("IPB-SEC-013 output_too_large");
  });

  it("does not count the wait for its turn as its own time", async () => {
    const f = await put(doc([" "]));
    // The turn comes an hour later: far more than the file may take.
    let later = 0;
    const real = Date.now.bind(Date);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + later);
    const take = Object.getOwnPropertyDescriptor(Turns.prototype, "take")!.value as Turns["take"];
    const turn = vi.spyOn(Turns.prototype, "take").mockImplementation(function (this: Turns, ...a) {
      later += 3_600_000;
      return take.apply(this, a);
    });
    try {
      expect(await reason(adapter.drawPages(f, OUT))).toBe("none");
      expect(turn).toHaveBeenCalledTimes(1);
    } finally {
      turn.mockRestore();
      clock.mockRestore();
    }
  });

  it("ends the thread after every call, also a refused one", async () => {
    const ended = vi.spyOn(Worker.prototype, "terminate");
    try {
      const f = await put(doc([" "]));
      expect(await reason(adapter.drawPages(f, OUT))).toBe("none");
      expect(await reason(adapter.extractPages(f, [2], OUT))).toBe("IPB-PORT-001 no_such_page");
      // One thread that looks for gaps and one that draws, each time.
      expect(ended).toHaveBeenCalledTimes(4);
    } finally {
      ended.mockRestore();
    }
  });

  it("draws a page of any size within the same number of dots", async () => {
    const huge = file([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 14400 7200] >>",
    ]);
    const [p] = await make({ dpi: 300 }).drawPages(await put(huge), OUT);
    expect([p!.width, p!.height, p!.mime]).toEqual([3600, 1800, "image/jpeg"]);
    for (const [dpi, mediaBox, dots] of [
      [72, "0 0 0.4 200", [1, 200]],
      [300, "0 0 0.9 0.9", [4, 4]],
      [150, "0 0 595.28 841.89", [1240, 1754]],
    ] as const) {
      const f = await put(doc([" "], `/MediaBox [${mediaBox}]`));
      const [q] = await make({ dpi }).drawPages(f, OUT);
      expect([q!.width, q!.height], mediaBox).toEqual(dots);
    }
  });

  it("does a few files at once, and the rest wait for their turn or are told", async () => {
    const f = await put(doc([" "]));
    const one = make({ limits: { atOnce: 1 } });
    const all = await Promise.all([1, 2, 3].map(() => reason(one.pageCount(f))));
    expect(all).toEqual(["none", "none", "none"]);
    const hasty = make({ limits: { atOnce: 1, waitMs: 1 } });
    const some = await Promise.all([1, 2].map(() => reason(hasty.pageCount(f))));
    expect(some).toEqual(["none", "IPB-PORT-002 busy"]);
  });

  it("checks its options and says what it lacks", async () => {
    expect(() => make({ dpi: 10 })).toThrow(RangeError);
    expect(() => make({ limits: { maxPages: 0 } })).toThrow(RangeError);
    expect(() => make({ limits: { memoryMb: 4096 } })).toThrow(RangeError);
    expect(adapter.descriptor.capabilities?.["watermark"]).toBe("unsupported");
    expect((await adapter.health()).status).toBe("up");
  });
});
