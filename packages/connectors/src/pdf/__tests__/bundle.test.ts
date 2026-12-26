// The `pdf-bundle` adapter (PR-EQ-063, R1-D-663): files joined into one PDF, and a stamp at one place.
// What it writes is read back with the platform's own reader and drawn with pdfium, so that a page is
// judged by how it looks. Files are built by hand here; the real fonts are in `export`'s tests.
import { deflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/testing";
import { resolvePdfTextLimits, type DocFileRef } from "@infrabyx/contracts/ports";
import { PdfBundler } from "../bundle.js";
import type { MarkPlan } from "../mark.js";
import { Doc, extractPdfText, pageList, type PdfDict, type PdfValue } from "../parse.js";
import { PdfPictures } from "../pictures.js";

const storage = new MemoryStorage();
const OUT = "tenant/tnt_a/bundles";
/** Every character half as wide as the size; glyph = code point. The font file is not read. */
const font = (text: string): MarkPlan => ({
  fonts: [
    {
      name: "Test",
      file: new Uint8Array(8),
      bbox: [0, 0, 1000, 1000],
      ascent: 800,
      descent: -200,
      capHeight: 700,
      italicAngle: 0,
    },
  ],
  glyphs: [...text].map((c) => [0, c.codePointAt(0)!, 500, c.codePointAt(0)!] as const),
});
const now = () => new Date("2026-12-26T06:00:00Z");
const adapter = new PdfBundler({ storage, font, now });
const { timeoutMs: _t, ...limits } = resolvePdfTextLimits();
const enc = (s: string) => Buffer.from(s, "latin1");

async function put(body: Uint8Array): Promise<DocFileRef> {
  const ref = { storageKey: `tenant/tnt_a/in/${ulid()}.pdf`, sha256: sha256Hex(body) };
  await storage.put(ref.storageKey, body, {
    contentType: "application/octet-stream",
    bucketClass: "CONFIDENTIAL",
    sha256: ref.sha256,
  });
  return ref;
}
const get = async (f: DocFileRef) => Buffer.from((await storage.get(f.storageKey)).body);
function stream(dict: string, data: string): Buffer {
  const z = deflateSync(enc(data));
  return Buffer.concat([
    enc(`<< ${dict} /Length ${z.length} /Filter /FlateDecode >>\nstream\n`),
    z,
    enc("\nendstream"),
  ]);
}
/** Objects from 1, the catalog, with a classic table. */
function file(objects: Array<string | Buffer>, trailer = ""): Buffer {
  const parts: Buffer[] = [enc("%PDF-1.7\n")];
  let at = parts[0]!.length;
  const offsets = objects.map((x, i) => {
    const b = Buffer.concat([enc(`${i + 1} 0 obj\n`), Buffer.from(x as string), enc("\nendobj\n")]);
    parts.push(b);
    at += b.length;
    return at - b.length;
  });
  const rows = offsets.map((v) => `${String(v).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(
    enc(
      `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${rows}trailer\n` +
        `<< /Size ${offsets.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${at}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}
const F1 = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
/** One page for each text, 300 by 400 points; `page` adds entries to every page. */
function paper(
  texts: string[],
  page = "",
  more: Array<string | Buffer> = [],
  catalog = "",
): Buffer {
  const first = 4 + more.length;
  return file([
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    `<< /Type /Pages /Count ${texts.length} /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> ` +
      `/Kids [${texts.map((_, i) => `${first + i * 2} 0 R`).join(" ")}] >>`,
    F1,
    ...more,
    ...texts.flatMap((t, i) => [
      `<< /Type /Page /Parent 2 0 R /Contents ${first + i * 2 + 1} 0 R ${page} >>`,
      stream("", t.includes("(") ? t : `BT /F1 12 Tf 20 200 Td (${t}) Tj ET`),
    ]),
  ]);
}
function open(pdf: Uint8Array) {
  const doc = new Doc(pdf, limits);
  doc.open();
  expect(doc.rebuilt).toBe(false);
  return { doc, pages: pageList(doc), root: doc.dict(doc.trailer.get("Root"))! };
}
const texts = (pdf: Uint8Array) => extractPdfText(pdf, limits).pages.map((p) => p.text.trim());
const numbers = (d: PdfDict, k: string) => (d.get(k) as number[]).map((x) => Math.round(x));
const refOf = (v: PdfValue | undefined) => (v as { n: number }).n;

describe("bundle", () => {
  it("joins files with numbers, bookmarks and an index that leads to them", async () => {
    const link = (uri: string) =>
      `<< /Type /Annot /Subtype /Link /Rect [0 0 100 20] /A << /S /URI /URI (${uri}) >> >>`;
    const index = paper(["Index"], "/Annots [4 0 R 5 0 R]", [
      link("https://bundle.invalid/2"),
      link("https://elsewhere.example/"),
    ]);
    const r = await adapter.bundle({
      files: [
        { file: await put(index), index: true },
        {
          file: await put(
            paper(["one", "two"], "/Annots [4 0 R]", [link("https://bundle.invalid/0")]),
          ),
          title: "C-1 Contract",
        },
        { file: await put(paper(["three"], "/Rotate 90")), title: "R-1 उत्तर" },
      ],
      links: "https://bundle.invalid/",
      strip: ["Page {page} of {pages}", "Case 1 / 2027"],
      title: "Pleadings",
      outputPrefix: OUT,
    });
    expect(r).toMatchObject({ pageCount: 4, starts: [1, 2, 4] });
    const pdf = await get(r.file);
    expect(sha256Hex(pdf)).toBe(r.file.sha256);
    const { doc, pages, root } = open(pdf);
    expect(texts(pdf).map((t) => t.split(/\s*\n\s*/))).toEqual(
      ["Index", "one", "two", "three"].map((t, i) => [t, `Page ${i + 1} of 4`, "Case 1 / 2027"]),
    );
    // A strip below each page as it is seen: nothing is covered.
    expect(pages.map((p) => numbers(p.dict, "MediaBox"))).toEqual([
      ...[0, 1, 2].map(() => [0, -32, 300, 400]),
      [0, 0, 332, 400],
    ]);
    // The index leads to the third file; its other link, and one of a paper, are not taken over.
    const annots = pages.map((p) => (doc.resolve(p.dict.get("Annots")) as PdfValue[] | null) ?? []);
    expect(annots.map((a) => a.length)).toEqual([1, 0, 0, 0]);
    expect(refOf((doc.dict(annots[0]![0])!.get("Dest") as PdfValue[])[0])).toBe(pages[3]!.n);
    const outlines = doc.dict(root.get("Outlines"))!;
    const first = doc.dict(outlines.get("First"))!;
    const last = doc.dict(first.get("Next"))!;
    const title = (d: PdfDict) =>
      Buffer.from((d.get("Title") as { v: Uint8Array }).v.subarray(2))
        .swap16()
        .toString("utf16le");
    expect([title(first), title(last)]).toEqual(["C-1 Contract", "R-1 उत्तर"]);
    expect(refOf((first.get("Dest") as PdfValue[])[0])).toBe(pages[1]!.n);
    expect(refOf((last.get("Dest") as PdfValue[])[0])).toBe(pages[3]!.n);
  });

  it("merges without anything added", async () => {
    const f = await adapter.merge([await put(paper(["a"])), await put(paper(["b", "c"]))], OUT);
    expect(await adapter.pageCount(f)).toBe(3);
    const { pages, root } = open(await get(f));
    expect(texts(await get(f))).toEqual(["a", "b", "c"]);
    expect(numbers(pages[0]!.dict, "MediaBox")).toEqual([0, 0, 300, 400]);
    expect(root.has("Outlines")).toBe(false);
  });

  it("takes over what draws a page, and nothing that hides, starts or leads somewhere", async () => {
    const pdf = await get(
      (
        await adapter.bundle({
          files: [
            {
              file: await put(
                paper(
                  ["BT /A 12 Tf 20 200 Td (shown) Tj ET /F Do"],
                  "/Annots [6 0 R 7 0 R 8 0 R 9 0 R 10 0 R] /AA << /O 5 0 R >> /AF [4 0 R] /Metadata 11 0 R " +
                    // Drawings and fonts may have any name, those of entries left out elsewhere too.
                    "/Resources << /Font << /A 3 0 R >> /XObject << /F 12 0 R >> >>",
                  [
                    "<< /Type /Filespec /F (run.exe) /EF << /F 11 0 R >> >>",
                    "<< /S /JavaScript /JS (app.alert\\(1\\)) >>",
                    "<< /Subtype /FileAttachment /Rect [0 0 9 9] /FS 4 0 R >>",
                    "<< /Subtype /Link /Rect [0 0 9 9] /A 5 0 R >>",
                    "<< /Subtype /Highlight /Rect [10 10 90 90] /C [1 1 0] /QuadPoints [10 90 90 90 10 10 90 10] /A 5 0 R /AF [4 0 R] /T (Author) /Contents (private note) /P 13 0 R /AP << /N 12 0 R /D 11 0 R >> >>",
                    "<< /Subtype /Widget /Rect [10 10 90 90] /F 2 /V (hidden value) /AP << /N 12 0 R >> >>",
                    "<< /Subtype /Widget /Rect [10 10 90 90] /AS /On /V (secret value) /AA << /K 5 0 R >> /AP << /N << /On 12 0 R /Off 11 0 R >> >> >>",
                    stream("/Type /EmbeddedFile", "MZ hidden program"),
                    stream(
                      "/Type /XObject /Subtype /Form /BBox [0 0 80 80] /AF [4 0 R] /PieceInfo << /X 5 0 R >> /Resources << >>",
                      "1 0 0 rg 0 0 80 80 re f",
                    ),
                  ],
                  "/OpenAction 5 0 R /Names << /EmbeddedFiles << /Names [(x) 4 0 R] >> >>",
                ),
              ),
            },
          ],
          outputPrefix: OUT,
        })
      ).file,
    );
    const raw = pdf.toString("latin1");
    for (const word of "JavaScript JS EmbeddedFile Filespec AF AA PieceInfo Metadata OpenAction URI Contents\\( Author".split(
      " ",
    ))
      expect(raw, word).not.toMatch(new RegExp(`/${word}\\b`));
    const hex = (s: string) => Buffer.from(s, "latin1").toString("hex");
    for (const word of ["Author", "private note", "hidden value", "secret value", "app.alert"])
      expect(raw.includes(hex(word)), word).toBe(false);
    const { doc, pages } = open(pdf);
    for (const n of doc.xref.keys()) {
      const v = doc.object(n) as { k?: string } | null;
      if (v?.k === "stream")
        expect(String(Buffer.from(doc.decode(v as never)!))).not.toContain("MZ");
    }
    expect(texts(pdf)).toEqual(["shown"]);
    const marks = (doc.resolve(pages[0]!.dict.get("Annots")) as PdfDict[]).map((a) => doc.dict(a)!);
    expect(marks.map((a) => (a.get("Subtype") as { v: string }).v)).toEqual([
      "Highlight",
      "Widget",
    ]);
    expect(marks.map((a) => [...doc.dict(a.get("AP"))!.keys()])).toEqual([["N"], ["N"]]);
  });

  it("keeps a hidden layer hidden, and what was cut off cut off", async () => {
    const layered = file([
      "<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [6 0 R 7 0 R] /D << /OFF [6 0 R] >> >> >>",
      "<< /Type /Pages /Count 1 /Kids [4 0 R] >>",
      F1,
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /CropBox [0 100 300 400] /Contents 5 0 R " +
        "/Resources << /Properties << /L0 6 0 R /L1 7 0 R >> >> >>",
      // Red in the hidden layer; green in the shown one; blue where the page was cut off.
      stream(
        "",
        "/OC /L0 BDC 1 0 0 rg 0 200 150 200 re f EMC /OC /L1 BDC 0 1 0 rg 150 200 150 200 re f EMC " +
          "0 0 1 rg 0 0 300 100 re f Q",
      ),
      "<< /Type /OCG /Name (Draft) >>",
      "<< /Type /OCG /Name (Final) >>",
    ]);
    const { file: f } = await adapter.bundle({
      files: [{ file: await put(layered) }],
      strip: ["{page}"],
      outputPrefix: OUT,
    });
    const at = await look(f);
    expect(await at(0.25, 0.3)).toEqual([255, 255, 255]);
    expect(await at(0.75, 0.3)).toEqual([0, 255, 0]);
    expect(await at(0.1, 0.96)).toEqual([255, 255, 255]);
    expect(texts(await get(f))).toEqual(["1"]);
  });

  it("puts the strip below a page whichever way it is turned", async () => {
    const files = await Promise.all(
      [0, 90, 180, 270].map(async (t) => ({
        file: await put(paper([`turn ${t}`], `/Rotate ${t} /UserUnit ${t === 180 ? 2 : 1}`)),
      })),
    );
    const { file: f } = await adapter.bundle({ files, strip: ["{page}"], outputPrefix: OUT });
    const { pages } = open(await get(f));
    expect(pages.map((p) => numbers(p.dict, "MediaBox"))).toEqual([
      [0, -21, 300, 400],
      [0, 0, 321, 400],
      [0, 0, 300, 411],
      [-21, 0, 300, 400],
    ]);
  });
});

/** The page as it looks: the colour at a place, in parts of its sides from its upper left corner. */
async function look(f: DocFileRef, page = 1) {
  const [p] = await new PdfPictures({ storage, dpi: 72 }).drawPages(f, OUT, {
    pages: [page],
    format: "png",
  });
  const { data, info } = await sharp(await get(p!.picture))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = async (x: number, y: number) => {
    const i = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 3;
    // JPEG and drawing round a little.
    return [...data.subarray(i, i + 3)].map((v) => (v < 12 ? 0 : v > 243 ? 255 : v));
  };
  return Object.assign(at, { info });
}

describe("pictures", () => {
  /** Red, green on top; blue, white below. */
  const quarters = (w: number, h: number, channels: 3 | 4, alpha = 255) => {
    const b = Buffer.alloc(w * h * channels);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const c =
          y < h / 2
            ? x < w / 2
              ? [255, 0, 0]
              : [0, 255, 0]
            : x < w / 2
              ? [0, 0, 255]
              : [255, 255, 255];
        b.set(
          channels === 4 ? [...c, x < w / 2 && y < h / 2 ? alpha : 255] : c,
          (y * w + x) * channels,
        );
      }
    return sharp(b, { raw: { width: w, height: h, channels } });
  };
  const RED = [255, 0, 0];
  const GREEN = [0, 255, 0];
  const BLUE = [0, 0, 255];
  const WHITE = [255, 255, 255];
  async function drawn(body: Buffer) {
    const r = await adapter.bundle({ files: [{ file: await put(body) }], outputPrefix: OUT });
    const at = await look(r.file);
    const upright = at.info.height > at.info.width;
    return {
      upright,
      pdf: await get(r.file),
      corners: await Promise.all([at(0.4, 0.45), at(0.6, 0.45), at(0.4, 0.55), at(0.6, 0.55)]),
    };
  }

  it("draws every kind of PNG", async () => {
    const plain = [RED, GREEN, BLUE, WHITE];
    expect((await drawn(await quarters(60, 90, 3).png().toBuffer())).corners).toEqual(plain);
    expect(
      (await drawn(await quarters(61, 93, 3).png({ progressive: true }).toBuffer())).corners,
    ).toEqual(plain);
    expect(
      (await drawn(await quarters(60, 90, 3).png({ palette: true }).toBuffer())).corners,
    ).toEqual(plain);
    expect(
      (await drawn(await quarters(60, 90, 3).toColourspace("rgb16").png().toBuffer())).corners,
    ).toEqual(plain);
    // What lets the page show through does so, in every way a PNG can say it.
    const clear = [WHITE, GREEN, BLUE, WHITE];
    expect((await drawn(await quarters(60, 90, 4, 0).png().toBuffer())).corners).toEqual(clear);
    expect(
      (await drawn(await quarters(61, 93, 4, 0).png({ progressive: true }).toBuffer())).corners,
    ).toEqual(clear);
    expect(
      (await drawn(await quarters(60, 90, 4, 0).png({ palette: true }).toBuffer())).corners,
    ).toEqual(clear);
    const grey = await sharp(Buffer.from([0, 255, 255, 0]), {
      raw: { width: 2, height: 2, channels: 1 },
    })
      .resize(60, 60, { kernel: "nearest" })
      .png({ palette: true, colours: 2 })
      .toBuffer();
    expect((await drawn(grey)).corners).toEqual([[0, 0, 0], WHITE, WHITE, [0, 0, 0]]);
  });

  it("draws a photograph the way it was held, and leaves out what it says about itself", async () => {
    const plain = [RED, GREEN, BLUE, WHITE];
    // Where each corner comes to stand for the ways a camera can be held (EXIF 1 to 8).
    const held = [
      [0, 1, 2, 3],
      [1, 0, 3, 2],
      [3, 2, 1, 0],
      [2, 3, 0, 1],
      [0, 2, 1, 3],
      [2, 0, 3, 1],
      [3, 1, 2, 0],
      [1, 3, 0, 2],
    ];
    for (const [i, order] of held.entries()) {
      const body = await quarters(120, 60, 3)
        .withExif({ IFD0: { Artist: "Somebody", ImageDescription: "at home" } })
        .withMetadata({ orientation: i + 1 })
        .jpeg({ quality: 100, chromaSubsampling: "4:4:4", progressive: i % 2 === 1 })
        .toBuffer();
      const r = await drawn(Buffer.concat([body, enc("MZ after the end")]));
      expect(r.corners, `held ${i + 1}`).toEqual(order.map((k) => plain[k]));
      expect(r.upright, `held ${i + 1}`).toBe(i >= 4);
      for (const word of ["Exif", "Somebody", "at home", "MZ"])
        expect(r.pdf.includes(word), word).toBe(false);
    }
  });

  it("refuses a picture that is cut off, or too large to unpack", async () => {
    const body = await quarters(60, 90, 3).png().toBuffer();
    const join = async (b: Buffer) =>
      adapter.bundle({
        files: [{ file: await put(paper(["a"])) }, { file: await put(b) }],
        outputPrefix: OUT,
      });
    await expect(join(body.subarray(0, body.length - 40))).rejects.toMatchObject({
      code: "IPB-SEC-010",
      meta: { file: 1 },
    });
    const large = Buffer.from(body);
    large.writeUInt32BE(60_000, 16);
    large.writeUInt32BE(60_000, 20);
    await expect(join(large)).rejects.toMatchObject({
      code: "IPB-SEC-013",
      meta: { reason: "limit", file: 1 },
    });
  });
});

describe("refusals", () => {
  it("names the file that cannot be joined", async () => {
    const good = { file: await put(paper(["a"])) };
    const locked = await put(file(["<< /Type /Catalog >>"], "/Encrypt << /Filter /Standard >>"));
    const missing = await put(
      file([
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        "<< /Type /Page /MediaBox [0 0 300 400] /Contents 9 0 R >>",
      ]),
    );
    for (const [bad, reason] of [
      [await put(enc("nothing")), "malformed"],
      [locked, "encrypted"],
      [missing, "unreadable"],
      [{ ...good.file, sha256: "0".repeat(64) }, "hash_mismatch"],
      [{ ...good.file, storageKey: "tenant/tnt_a/in/none.pdf" }, "unavailable"],
    ] as const)
      await expect(
        adapter.bundle({ files: [good, { file: bad }], outputPrefix: OUT }),
      ).rejects.toMatchObject({ meta: { reason, file: 1 } });
  });

  it("holds to its limits, and an index leads to no file that is not there", async () => {
    const files = [{ file: await put(paper(["a", "b", "c"])) }];
    const less = (o: object) =>
      new PdfBundler({ storage, font, ...o }).bundle({ files, outputPrefix: OUT });
    await expect(less({ maxPages: 2 })).rejects.toMatchObject({ code: "IPB-SEC-013" });
    await expect(less({ maxTotalBytes: 100 })).rejects.toMatchObject({ code: "IPB-SEC-013" });
    await expect(less({ limits: { timeoutMs: 1 } })).rejects.toMatchObject({
      meta: { reason: "timeout" },
    });
    const lost = paper(["i"], "/Annots [4 0 R]", [
      "<< /Subtype /Link /Rect [0 0 100 20] /A << /S /URI /URI (https://bundle.invalid/7) >> >>",
    ]);
    await expect(
      adapter.bundle({
        files: [{ file: await put(lost), index: true }],
        links: "https://bundle.invalid/",
        outputPrefix: OUT,
      }),
    ).rejects.toMatchObject({ meta: { reason: "link_invalid" } });
    await expect(
      new PdfBundler({ storage }).bundle({ files, strip: ["{page}"], outputPrefix: OUT }),
    ).rejects.toMatchObject({ meta: { reason: "font_missing" } });
    await expect(adapter.split()).rejects.toMatchObject({ meta: { reason: "unsupported" } });
  });
});

describe("stamp", () => {
  it("puts text and a picture at one place of one page, and keeps the file's bytes", async () => {
    const own = paper(["one", "two"]);
    const red = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#f00" } })
      .png()
      .toBuffer();
    const out = await adapter.stamp(
      await put(own),
      { text: "PAID", image: await put(red), width: 0.5 },
      { page: 2, x: 0.25, y: 0.75 },
      OUT,
    );
    const pdf = await get(out);
    expect(pdf.subarray(0, own.length).equals(own)).toBe(true);
    expect(texts(pdf)[0]).toBe("one");
    expect(texts(pdf)[1]).toMatch(/^two\s+PAID$/);
    const at = await look(out, 2);
    expect(await at(0.7, 0.8)).toEqual([255, 0, 0]);
    expect(await at(0.2, 0.8)).toEqual([255, 255, 255]);
    expect(await at(0.7, 0.73)).toEqual([255, 255, 255]);
    expect(await (await look(out, 1))(0.7, 0.8)).toEqual([255, 255, 255]);
  });

  it("refuses a page that is not there, what would leave the page, and nothing at all", async () => {
    const f = await put(paper(["one"]));
    const at = (page: number, x: number, y: number) => ({ page, x, y });
    const no = (p: Promise<unknown>, reason: string) =>
      expect(p).rejects.toMatchObject({ meta: { reason } });
    await no(adapter.stamp(f, { text: "x" }, at(2, 0, 0), OUT), "page_missing");
    await no(adapter.stamp(f, { text: "long text" }, at(1, 0.95, 0), OUT), "no_room");
    await no(adapter.stamp(f, { text: "x" }, at(1, 0, 1), OUT), "no_room");
    await no(adapter.stamp(f, {}, at(1, 0, 0), OUT), "mark_empty");
    await no(adapter.stamp(f, { text: "x" }, at(1, 2, 0), OUT), "position_invalid");
  });
});
