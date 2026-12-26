// The `pdf-bundle` adapter (PR-EQ-063, R1-D-663): files joined into one PDF, and a stamp at one place.
// What it writes is read back with the platform's own reader and drawn with pdfium, so that a page is
// judged by how it looks. Files are built by hand here; the real fonts are in `export`'s tests.
import { crc32, deflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/testing";
import { resolvePdfTextLimits, type DocFileRef } from "@infrabyx/contracts/ports";
import { PdfBundler } from "../bundle.js";
import { PdfMarker, type MarkPlan } from "../mark.js";
import { Doc, extractPdfText, pageList, type PdfDict, type PdfValue } from "../parse.js";
import { PdfPictures } from "../pictures.js";

// Each call starts a worker, which takes long on a machine that is busy.
vi.setConfig({ testTimeout: 60_000 });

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
      ["Index", "one", "two", "three"].map((t, i) => [`Page ${i + 1} of 4`, "Case 1 / 2027", t]),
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
    // The field that shows is a part of the page: programs draw none without its form.
    expect(marks.map((a) => (a.get("Subtype") as { v: string }).v)).toEqual(["Highlight"]);
    expect(marks.map((a) => [...doc.dict(a.get("AP"))!.keys()])).toEqual([["N"]]);
    const drawn = [...doc.dict(doc.dict(pages[0]!.resources)!.get("XObject"))!.keys()];
    // The page's own drawing is there too, for programs that look for it there; nothing names it.
    expect(drawn.map((k) => k[0])).toEqual(["F", "P", "M"]);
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

/** LZWDecode as other programs write it: codes that grow from 9 to 12 bits. */
function lzw(data: Buffer): Buffer {
  let bits = "";
  let width = 9;
  const put9 = (code: number) => (bits += code.toString(2).padStart(width, "0"));
  let table = new Map<string, number>();
  let next = 258;
  const fresh = () => {
    put9(256);
    table = new Map(Array.from({ length: 256 }, (_, i) => [String.fromCharCode(i), i]));
    [next, width] = [258, 9];
  };
  fresh();
  let word = "";
  for (const c of data.toString("latin1")) {
    if (table.has(word + c)) {
      word += c;
      continue;
    }
    put9(table.get(word)!);
    table.set(word + c, next++);
    if (next === 4095) fresh();
    else if (next === 512 || next === 1024 || next === 2048) width += 1;
    word = c;
  }
  put9(table.get(word)!);
  put9(257);
  return Buffer.from((bits + "0000000").match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
}
const packedAs = (filter: string, data: Buffer) =>
  Buffer.concat([
    enc(`<< /Filter /${filter} /Length ${data.length} >>\nstream\n`),
    data,
    enc("\nendstream"),
  ]);
/** One page with this content. */
const single = (content: Buffer, page = "", more: Array<string | Buffer> = [], catalog = "") =>
  file([
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    "<< /Type /Pages /Count 1 /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> /Kids [4 0 R] >>",
    F1,
    `<< /Type /Page /Parent 2 0 R /Contents 5 0 R ${page} >>`,
    content,
    ...more,
  ]);
const drawing = (ops: string, box = "0 0 80 80") =>
  stream(`/Type /XObject /Subtype /Form /BBox [${box}] /Resources << >>`, ops);
const reasonOf = (e: Promise<unknown>) =>
  e.then(
    () => "taken",
    (x: { meta?: { reason?: string; file?: number } }) => `${x.meta?.reason} ${x.meta?.file ?? ""}`,
  );

describe("a paper that somebody made to mislead", () => {
  const TEXT = "BT /F1 12 Tf 20 200 Td (hello) Tj ET\n";
  /** Red over the place of the strip, and over all below the page. */
  const OVER = "1 0 0 rg -50 -60 400 60 re f ";
  const joined = async (body: Buffer) => {
    const { file: f } = await adapter.bundle({
      files: [{ file: await put(body) }],
      strip: ["Page {page} of {pages}"],
      outputPrefix: OUT,
    });
    return f;
  };
  const LAYER = "/Resources << /Font << /F1 3 0 R >> /Properties << /L 6 0 R >> >>";
  const HIDDEN = "/OCProperties << /OCGs [6 0 R] /D << /OFF [6 0 R] >> >>";

  it.each([
    ["an open string", `${TEXT}(abc`],
    ["an open array", `${TEXT}[`],
    ["an open dictionary", `${TEXT}/Span <<`],
    ["an open picture", `${TEXT}BI /W 1 /H 1 /BPC 8 /CS /G ID `],
    [
      "an end of a picture that is none",
      `${TEXT}BI /W 1 /H 1 /BPC 8 /CS /G ID X]EI Q ${OVER} EI\n`,
    ],
    ["a number before an operator", `${TEXT}0Q ${OVER}`],
    ["more ends than starts", `${TEXT}Q Q Q ${OVER}`],
    ["a clip left behind", `${TEXT}q 0 0 1 1 re W n`],
    ["the strip's own name", `${TEXT}/S Do /IbxStrip Do`],
  ])("cannot reach the strip with %s", async (_, content) => {
    const f = await joined(single(stream("", content)));
    expect(texts(await get(f))[0]!.split(/\s*\n\s*/)).toEqual(["Page 1 of 1", "hello"]);
    const at = await look(f);
    expect(await at(0.05, 0.98)).toEqual([255, 255, 255]);
  });

  it("cannot reach it from a packing that few programs write", async () => {
    // Long enough for codes of 12 bits and a second table.
    const long = Array.from({ length: 900 }, (_, i) => `${(i * 7919) % 10007} 0 m\n`).join("");
    const content = enc(`0 1 0 rg 0 0 300 200 re f ${long} n Q ${OVER}`);
    const f = await joined(single(packedAs("LZWDecode", lzw(content))));
    const at = await look(f);
    expect(await at(0.5, 0.7)).toEqual([0, 255, 0]);
    expect(await at(0.05, 0.98)).toEqual([255, 255, 255]);
    const raw = single(packedAs("LZWDecode", lzw(content)));
    const { doc, pages } = open(raw);
    const read = (d: Doc, p: PdfDict) =>
      Buffer.from(d.decode(d.resolve(p.get("Contents")) as never, true)!);
    expect(read(doc, pages[0]!.dict).equals(content)).toBe(true);
    // Lengths: "ab" as it is, then "c" five times.
    const runs = open(single(packedAs("RunLengthDecode", Buffer.from([1, 97, 98, 252, 99, 128]))));
    expect(read(runs.doc, runs.pages[0]!.dict).toString()).toBe("abccccc");
    expect(await reasonOf(joined(single(packedAs("LZWDecode", Buffer.from([255, 255])))))).toBe(
      "unreadable 0",
    );
    expect(await reasonOf(joined(single(packedAs("JPXDecode", content))))).toBe("unreadable 0");
  });

  it("keeps a layer hidden that does not say what it is, or is left open", async () => {
    const red = "/OC /L BDC 1 0 0 rg 0 0 300 400 re f";
    for (const layer of ["<< /Name (x) >>", "<< /Type /OCG /Name (x) >>"])
      for (const end of ["", " EMC"]) {
        const f = await joined(single(stream("", red + end), LAYER, [layer], HIDDEN));
        expect(await (await look(f))(0.5, 0.5)).toEqual([255, 255, 255]);
      }
    // Hidden by what the layer is for, not by the list.
    const byUse = await joined(
      single(
        stream("", `${red} EMC`),
        LAYER,
        ["<< /Type /OCG /Name (x) /Usage << /View << /ViewState /OFF >> >> >>"],
        "/OCProperties << /OCGs [6 0 R] /D << /AS [<< /Event /View /Category [/View] /OCGs [6 0 R] >>] >> >>",
      ),
    );
    expect(await (await look(byUse))(0.5, 0.5)).toEqual([255, 255, 255]);
    // A part inside it that is no layer: its end is not the end of the layer.
    const inside = await joined(
      single(
        stream("", "/OC /L BDC /Span /MC0 BDC EMC 1 0 0 rg 0 0 300 400 re f EMC"),
        "/Resources << /Properties << /L 6 0 R /MC0 << /ActualText (secret) >> >> >>",
        ["<< /Type /OCG /Name (x) >>"],
        HIDDEN,
      ),
    );
    expect(await (await look(inside))(0.5, 0.5)).toEqual([255, 255, 255]);
    expect((await get(inside)).includes("ActualText")).toBe(false);
  });

  it("cannot draw the page from inside the page, under a name that it might guess", async () => {
    const names = ["S", "P", "L", "M0", "M1"];
    const again = names.map((n) => `/${n} Do /${n} Do`).join(" ");
    const f = await joined(
      single(stream("", `${TEXT}${again}`), "/Annots [6 0 R] /Resources << >>", [
        "<< /Type /Annot /Subtype /Stamp /F 4 /Rect [0 -40 300 40] /AP << /N 7 0 R >> >>",
        drawing(`0 0 1 rg 0 0 80 80 re f ${again}`),
      ]),
    );
    // The names that are there are hashes over the file, and each drawing is reached once.
    const { doc, pages } = open(await get(f));
    const drawn = doc.dict(doc.dict(pages[0]!.resources)!.get("XObject"))!;
    expect([...drawn.keys()]).toHaveLength(3);
    for (const name of drawn.keys()) expect(name).toMatch(/^([SP][0-9a-f]{32}|M[0-9a-f]{32}x\d+)$/);
    expect(await (await look(f))(0.05, 0.98)).toEqual([255, 255, 255]);
  });

  it("holds a packing that unpacks to very much within its limits", async () => {
    const runs = Buffer.alloc(400_000, Buffer.from([129, 0]));
    expect(await reasonOf(joined(single(packedAs("RunLengthDecode", runs))))).toBe("limit 0");
  });

  it("draws a mark that goes past the page only where the page was seen", async () => {
    const stamp = (rect: string, flags = 4) =>
      `<< /Type /Annot /Subtype /Stamp /F ${flags} /Rect [${rect}] /AP << /N 7 0 R >> >>`;
    const look1 = async (page: string, mark: string) => {
      const f = await joined(
        single(stream("", TEXT), `/Annots [6 0 R] ${page}`, [
          mark,
          drawing("0 0 1 rg 0 0 80 80 re f"),
        ]),
      );
      return { at: await look(f), pages: open(await get(f)).pages };
    };
    const below = await look1("", stamp("0 -32 300 40"));
    expect(await below.at(0.05, 0.98)).toEqual([255, 255, 255]);
    expect(await below.at(0.05, 0.9)).toEqual([0, 0, 255]);
    expect(below.pages[0]!.dict.has("Annots")).toBe(false);
    // Within the page one that is only for the screen stays a mark; one that is printed too is a
    // part of the page; and one that is wholly outside is not taken over.
    const within = await look1("", stamp("0 0 300 40", 0));
    expect(within.pages[0]!.dict.has("Annots")).toBe(true);
    const printed = await look1("", stamp("0 0 300 40"));
    expect(printed.pages[0]!.dict.has("Annots")).toBe(false);
    expect(await printed.at(0.05, 0.9)).toEqual([0, 0, 255]);
    const outside = await look1("/CropBox [0 100 300 400]", stamp("0 0 300 90"));
    expect(outside.pages[0]!.dict.has("Annots")).toBe(false);
    // One that is not turned with its page, from its upper left corner: past the paper's edge as
    // its box says, but within the page as it is seen, and the other way round.
    const unturned = await look1("/Rotate 90", stamp("200 200 300 240", 16));
    expect(unturned.pages[0]!.dict.has("Annots")).toBe(true);
    const crossing = await look1("/Rotate 90", stamp("250 340 350 390", 20));
    // Its corner is at (250, 390) of the page, which is (390, 250) of 400 by 316 as it is seen.
    expect(crossing.pages[0]!.dict.has("Annots")).toBe(false);
    expect(await crossing.at(395 / 400, 255 / 321)).toEqual([0, 0, 255]);
    expect(await crossing.at(385 / 400, 255 / 321)).toEqual([255, 255, 255]);
  });

  it("keeps the text under a highlight that brings a group of its own", async () => {
    const page = single(stream("", "0 0 0 rg 20 200 40 10 re f"), "/Annots [6 0 R]", [
      "<< /Type /Annot /Subtype /Highlight /F 4 /Rect [10 190 110 220] " +
        "/QuadPoints [10 220 110 220 10 190 110 190] /AP << /N 7 0 R >> >>",
      stream(
        "/Type /XObject /Subtype /Form /BBox [0 0 100 30] /Group << /S /Transparency /I true >> " +
          "/Resources << /ExtGState << /G << /BM /Multiply >> >> >>",
        "/G gs 1 1 0 rg 0 0 100 30 re f",
      ),
    ]);
    const at = await look(await joined(page));
    expect(await at(40 / 300, 195 / 421)).toEqual([0, 0, 0]);
    expect(await at(90 / 300, 195 / 421)).toEqual([255, 255, 0]);
  });

  it("takes over what a table calls free and its stream points to", async () => {
    // A file for old and new programs: the page's content is only in the stream.
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> /Kids [4 0 R] >>",
      F1,
      "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
      stream("", "BT /F1 12 Tf 20 200 Td (only new) Tj ET"),
    ];
    const plain = file(objects).toString("latin1");
    const at = plain.indexOf("5 0 obj");
    const table = plain.indexOf("xref\n");
    const row = Buffer.alloc(7);
    row.writeUInt8(1, 0);
    row.writeUInt32BE(at, 1);
    const body = Buffer.concat([
      enc(plain.slice(0, table) + "6 0 obj\n"),
      stream("/Type /XRef /W [1 4 2] /Index [5 1] /Size 7", row.toString("latin1")),
      enc("\nendobj\n"),
    ]);
    const both = Buffer.concat([
      body,
      enc(
        plain
          .slice(table)
          .replace(`${String(at).padStart(10, "0")} 00000 n`, "0000000000 00001 f")
          .replace("/Root 1 0 R", `/Root 1 0 R /XRefStm ${table}`)
          .replace(`startxref\n${table}`, `startxref\n${body.length}`),
      ),
    ]);
    expect(texts(await get(await joined(both)))[0]).toContain("only new");
  });

  it("refuses a mark that would be drawn past the page, whatever its box says", async () => {
    const mark = (m: string) =>
      reasonOf(joined(single(stream("", TEXT), `/Annots [<< /Type /Annot /F 4 ${m} >>]`)));
    const box = "/Rect [20 100 280 130]";
    for (const [points, past] of [
      ["/Subtype /Highlight /QuadPoints [%]", "0 0 300 0 0 -21 300 -21"],
      ["/Subtype /Line /L [%]", "0 -10 300 -10"],
      ["/Subtype /Ink /InkList [[%]]", "0 -10 300 -10"],
      ["/Subtype /Polygon /Vertices [%]", "0 100 300 100 150 -20"],
    ] as const) {
      expect(await mark(`${box} ${points.replace("%", past)}`), points).toBe("mark_undrawn 0");
      const within = "30 128 200 128 30 104 200 104";
      expect(await mark(`${box} ${points.replace("%", within)}`), points).toBe("taken");
    }
    expect(await mark(`${box} /Subtype /Line /BS << /W 30 >> /L [30 110 200 110]`)).toBe(
      "mark_undrawn 0",
    );
  });

  it("draws every other mark that shows, as a part of the page", async () => {
    const page = async (kind: string, flags = 4) => {
      const f = await joined(
        single(stream("", TEXT), "/Annots [6 0 R]", [
          `<< /Type /Annot /Subtype /${kind} /F ${flags} /Rect [0 0 300 40] /AP << /N 7 0 R >> >>`,
          drawing("0 0 1 rg 0 0 80 80 re f"),
        ]),
      );
      const { pages } = open(await get(f));
      return [await (await look(f))(0.05, 0.9), pages[0]!.dict.has("Annots")];
    };
    for (const kind of ["Watermark", "Redact", "Text", "Screen", "FileAttachment", "PrinterMark"])
      expect(await page(kind), kind).toEqual([[0, 0, 255], false]);
    expect(await page("Popup")).toEqual([[255, 255, 255], false]);
    expect(await page("Watermark", 2)).toEqual([[255, 255, 255], false]);
  });

  it("refuses what would be missing without a word, and names the file", async () => {
    const mark = (m: string) =>
      joined(single(stream("", TEXT), "/Annots [6 0 R]", [m, "<< /FT /Tx /V (Rs 5) >>"]));
    const box = "/Type /Annot /Rect [20 100 280 130] /F 4";
    expect(await reasonOf(mark(`<< ${box} /Subtype /Widget /FT /Tx /V (Rs 5) >>`))).toBe(
      "mark_undrawn 0",
    );
    expect(await reasonOf(mark(`<< ${box} /Subtype /Widget /Parent 7 0 R >>`))).toBe(
      "mark_undrawn 0",
    );
    expect(await reasonOf(mark(`<< ${box} /Subtype /FreeText /Contents (No) >>`))).toBe(
      "mark_undrawn 0",
    );
    // An empty field, a box that is not ticked and a signature say nothing.
    for (const nothing of ["/FT /Tx", "/FT /Btn /V /Off", "/FT /Sig /V 7 0 R"])
      expect(await reasonOf(mark(`<< ${box} /Subtype /Widget ${nothing} >>`))).toBe("taken");
    // Nor does a choice that was not made, though it stands under the one that was.
    const choice = (state: string) =>
      joined(
        single(stream("", TEXT), "/Annots [6 0 R]", [
          `<< ${box} /Subtype /Widget /Parent 7 0 R /AS /${state} /AP << /N << /B 8 0 R >> >> >>`,
          "<< /FT /Btn /Ff 32768 /V /A >>",
          drawing("0 g 0 0 80 80 re f"),
        ]),
      );
    expect(await reasonOf(choice("Off"))).toBe("taken");
    expect(await reasonOf(choice("A"))).toBe("mark_undrawn 0");
  });

  it("keeps a layer hidden that only the page has a name for, as some programs look it up", async () => {
    const f = await joined(
      single(
        stream("", "/F Do"),
        "/Resources << /Properties << /L 6 0 R >> /XObject << /F 7 0 R >> >>",
        [
          "<< /Type /OCG /Name (x) >>",
          stream(
            "/Type /XObject /Subtype /Form /BBox [0 0 300 400] /Resources << >>",
            "/OC /L BDC 1 0 0 rg 0 0 300 400 re f EMC",
          ),
        ],
        HIDDEN,
      ),
    );
    expect(await (await look(f))(0.5, 0.5)).toEqual([255, 255, 255]);
  });

  it("refuses a mark that turns out of the page, and lists without end; takes one without size", async () => {
    const mark = (m: string, page = "") =>
      reasonOf(joined(single(stream("", TEXT), `${page} /Annots [6 0 R]`, [m])));
    const square = "/Type /Annot /Subtype /Square /Rect [10 10 40 200]";
    // It stands upright on the turned page, and so reaches past its edge.
    expect(await mark(`<< ${square} /F 20 >>`, "/Rotate 270")).toBe("mark_undrawn 0");
    expect(await mark(`<< ${square} /F 4 >>`, "/Rotate 270")).toBe("taken");
    expect(
      await mark("<< /Type /Annot /Subtype /Widget /FT /Tx /V (x) /Rect [0 0 0 0] /F 4 >>"),
    ).toBe("taken");
    const twice = (k: number) => (k > 30 ? "[1 1]" : `[${7 + k} 0 R ${7 + k} 0 R]`);
    expect(
      await reasonOf(
        joined(
          single(stream("", TEXT), "/Annots [6 0 R]", [
            "<< /Type /Annot /Subtype /Ink /F 4 /Rect [10 10 40 40] /InkList 7 0 R >>",
            ...Array.from({ length: 31 }, (_, k) => twice(k + 1)),
          ]),
        ),
      ),
    ).toBe("limit 0");
  });

  it("takes over only what it knows of a page's resources", async () => {
    const f = await joined(
      single(
        stream("", TEXT),
        "/Resources << /Font << /F1 7 0 R >> /Shading << /X << /S /JavaScript /JS (app.alert\\(1\\)) >> >> " +
          "/Launch 6 0 R /XObject << /P 6 0 R /Q 8 0 R >> >>",
        [
          "<< /S /URI /URI (https://elsewhere.example/) /Win << /F (cmd.exe) >> >>",
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Unknown (private note) >>",
          stream("/Type /EmbeddedFile", "MZ"),
        ],
      ),
    );
    const raw = (await get(f)).toString("latin1");
    for (const word of ["JavaScript", "JS", "URI", "Win", "Launch", "Unknown", "EmbeddedFile"])
      expect(raw, word).not.toMatch(new RegExp(`/${word}\\b`));
    expect(texts(await get(f))[0]).toContain("hello");
  });

  it("copes with sizes that programs read in their own way", async () => {
    const f = await joined(single(stream("/Type /EmbeddedFile", TEXT), "/CropBox [0 0 0 0]"));
    expect(numbers(open(await get(f)).pages[0]!.dict, "MediaBox")).toEqual([0, -21, 300, 400]);
    expect(texts(await get(f))[0]).toContain("hello");
    expect(await reasonOf(joined(single(stream("", TEXT), "/UserUnit 10000000")))).toBe(
      "malformed 0",
    );
    // A small number keeps its digits.
    const small = await joined(
      single(
        stream("", "q /Pattern cs /P1 scn 0 0 300 400 re f Q"),
        "/Resources << /Pattern << /P1 << /Type /Pattern /PatternType 2 /Matrix [0.000004 0 0 0.000004 0 0] " +
          "/Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 75000000 0] /Extend [true true] " +
          "/Function << /FunctionType 2 /Domain [0 1] /C0 [0 1 0] /C1 [0 1 0] /N 1 >> >> >> >> >>",
      ),
    );
    expect(await (await look(small))(0.5, 0.5)).toEqual([0, 255, 0]);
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
    // One colour that is see-through, as it is packed and woven.
    const chunk = (kind: string, b: Buffer) => {
      const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
      size.writeUInt32BE(b.length);
      sum.writeUInt32BE(crc32(Buffer.concat([enc(kind), b])));
      return Buffer.concat([size, enc(kind), b, sum]);
    };
    for (const progressive of [false, true]) {
      const own = await quarters(61, 93, 3).png({ progressive }).toBuffer();
      const red = chunk("tRNS", Buffer.from([0, 255, 0, 0, 0, 0]));
      const body = Buffer.concat([own.subarray(0, 33), red, own.subarray(33)]);
      expect((await drawn(body)).corners).toEqual(clear);
    }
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
      for (const word of ["Exif", "Somebody", "at home", "MZ after the end"])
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
        files: [{ file: await put(lost), index: true }, ...files],
        links: "https://bundle.invalid/",
        outputPrefix: OUT,
      }),
    ).rejects.toMatchObject({ meta: { reason: "link_invalid", file: 0 } });
    await expect(
      new PdfBundler({ storage }).bundle({ files, strip: ["{page}"], outputPrefix: OUT }),
    ).rejects.toMatchObject({ meta: { reason: "font_missing" } });
    await expect(adapter.split()).rejects.toMatchObject({ meta: { reason: "unsupported" } });
  });
});

const HIDDEN_LAYER = "/OCProperties << /OCGs [6 0 R] /D << /OFF [6 0 R] >> >>";
const redPicture = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "#f00" } })
    .png()
    .toBuffer();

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

  it("is seen whatever the page leaves open, and however programs read it", async () => {
    const own = (end: string, more = "") =>
      put(
        single(
          stream("", `BT /F1 12 Tf 20 200 Td (hello) Tj ET\n${end}`),
          "/Resources << /Font << /F1 3 0 R >> /Properties << /L 6 0 R >> >>",
          ["<< /Type /OCG /Name (x) >>"],
          more,
        ),
      );
    const red = await put(
      await sharp({ create: { width: 40, height: 20, channels: 3, background: "#f00" } })
        .png()
        .toBuffer(),
    );
    const stamp = async (f: Promise<DocFileRef>) =>
      adapter.stamp(await f, { image: red, width: 0.5 }, { page: 1, x: 0.25, y: 0.75 }, OUT);
    const hidden = "/OCProperties << /OCGs [6 0 R] /D << /OFF [6 0 R] >> >>";
    const clip = "0 0 1 1 re W n";
    const inside = "BI /W 1 /H 1 /BPC 8 /CS /G";
    for (const end of [
      "",
      "/OC /L BDC BT",
      `${clip} ${inside} ID X EI`,
      `/OC /L BDC ${inside} /F /A85 ID 5l~>EI`,
      `/OC /L BDC ${clip} [`,
      ...["(", "[", "<<", "<41", "<< >", `${inside} ID X`].map((x) => `${clip} ${x}`),
      ...["0Q", "\x80q", "-q", "+q", "--q", "1-1q", "/a\x80q", "[q]"].map((x) => `${clip} ${x}`),
      // An order without its values, half a sign of a dictionary, a name that eats what follows.
      ...["rg", "1 re", "/P BDC", "Tj", "/OC << /M <00>> >> BDC"].map((x) => `${clip} ${x}`),
      ...["/A#0 q", "/A# q", "/A#zq q", "/A#00 q"].map((x) => `${clip} ${x}`),
      `${clip} ${inside} ID X]EI \x80 q  EI`,
      `${clip} ${inside} ID X]EI q \x01 EI`,
      `${inside} ID X]EI /OC /L BDC \x80 EI`,
    ])
      expect(await (await look(await stamp(own(end, hidden))))(0.5, 0.8), end).toEqual([255, 0, 0]);
    // What the page says is still there.
    expect(texts(await get(await stamp(own("", hidden))))[0]).toBe("hello");
    const odd = await get(await stamp(own(`${clip} [`, hidden)));
    expect(texts(odd)[0]).toBe("hello");
  });

  it("is seen where a drawing of the page leaves a layer open, or refuses", async () => {
    const page = async (use: string, resources: string, content: string) =>
      put(
        single(
          stream("", use),
          `/Resources << ${resources} >>`,
          [
            "<< /Type /OCG /Name (x) >>",
            stream(
              "/Type /XObject /Subtype /Form /BBox [0 0 300 400] /Resources << /Properties << /L 6 0 R >> >>",
              content,
            ),
          ],
          HIDDEN_LAYER,
        ),
      );
    const stamp = async (f: DocFileRef) =>
      adapter.stamp(
        f,
        { image: await put(await redPicture()), width: 0.5 },
        { page: 1, x: 0.25, y: 0.75 },
        OUT,
      );
    // As many ends as could be missing are written before the stamp: for each time it is drawn.
    for (const content of [
      "/OC /L BDC 0 0 9 9 re f EMC",
      "/OC /L BDC 0 0 9 9 re f",
      "BI /W 1 /H 1 /BPC 8 /CS /G ID X]EI /OC /L BDC EI ",
    ]) {
      const f = await stamp(await page("/F Do /F Do", "/XObject << /F 7 0 R >>", content));
      expect(await (await look(f))(0.5, 0.8), content).toEqual([255, 0, 0]);
    }
    // How often a program draws a soft mask, a pattern or a letter is its own affair.
    const mask = "/ExtGState << /G << /SMask << /S /Alpha /G 7 0 R >> >> >>";
    expect(await reasonOf(stamp(await page("/G gs", mask, "/OC /L BDC 0 0 9 9 re f")))).toMatch(
      /^malformed/,
    );
  });

  it("counts the drawings that a page calls, and the letters that draw them on a later page", async () => {
    const layer = "<< /Type /OCG /Name (x) >>";
    const own = "/Resources << /Properties << /L 4 0 R >> >>";
    const form = (n: string, x: string, resources = own) =>
      stream(`/Type /XObject /Subtype /Form /BBox [0 0 300 400] ${resources} ${n}`, x);
    // Six drawings side by side, each with a picture, and one that programs may read differently.
    const picture = "BI /W 1 /H 1 /BPC 8 /CS /G ID X EI";
    const six = Array.from({ length: 6 }, () => form("", "0 0 9 9 re f /Im Do"));
    const names = [...six, ""].map((_, i) => `/F${i} ${i + 5} 0 R`).join(" ");
    const f = await put(
      paper(
        [[...six, ""].map((_, i) => `/F${i} Do`).join(" ") + " (x) Tj"],
        `/Resources << /XObject << ${names} >> >>`,
        [layer, ...six, form("", `/OC /L BDC ${picture} EMC`)],
        HIDDEN_LAYER.replaceAll("6 0 R", "4 0 R"),
      ),
    );
    const red = { image: await put(await redPicture()), width: 0.5 };
    const at = await look(await adapter.stamp(f, red, { page: 1, x: 0.25, y: 0.75 }, OUT));
    expect(await at(0.5, 0.8)).toEqual([255, 0, 0]);

    // The letter draws /X: harmless on the first page, a layer left open on the second.
    const letter =
      "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 9 9] /FontMatrix [1 0 0 1 0 0] /FirstChar 65 " +
      "/LastChar 65 /Widths [9] /Encoding << /Differences [65 /A] >> /CharProcs << /A 6 0 R >> >>";
    const page = (x: number) =>
      `<< /Type /Page /Parent 2 0 R /Contents 9 0 R /Resources << /Font << /T 5 0 R >> ` +
      `/XObject << /X ${x} 0 R >> >> >>`;
    const pages = file([
      `<< /Type /Catalog /Pages 2 0 R ${HIDDEN_LAYER.replaceAll("6 0 R", "4 0 R")} >>`,
      "<< /Type /Pages /Count 2 /MediaBox [0 0 300 400] /Kids [10 0 R 11 0 R] >>",
      F1,
      layer,
      letter,
      stream("", "9 0 d0 /X Do"),
      form("", "0 0 9 9 re f"),
      form("", "/OC /L BDC 0 0 9 9 re f"),
      stream("", "BT /T 1 Tf (A) Tj ET"),
      page(7),
      page(8),
    ]);
    const place = { page: 2, x: 0.25, y: 0.75 };
    const first = await adapter.stamp(await put(pages), red, { ...place, page: 1 }, OUT);
    expect(await reasonOf(adapter.stamp(first, red, place, OUT))).toMatch(/^malformed/);
    const marker = new PdfMarker({ storage, font });
    expect(await reasonOf(marker.watermark(await put(pages), "COPY", OUT))).toMatch(/^malformed/);
  });

  it("leaves programs nothing to find that was not read here", async () => {
    const f = await put(
      file([
        // Some programs end a name at a zero byte, or take the first of two values.
        "<< /Type /Catalog /Pages 2 0 R /OCProperties#00 << /OCGs [6 0 R] >> >>",
        "<< /Type /Pages /Count 1 /MediaBox [0 0 300 400] /Kids [4 0 R] >>",
        F1,
        "<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /XObject 7 0 R >> >>",
        stream("", "0 0 9 9 re f"),
        "<< /Type /OCG /Name (x) >>",
        "<< /X 8 0 R /X 9 0 R >>",
        stream("/Type /XObject /Subtype /Form /BBox [0 0 1 1]", "/OC /L BDC"),
        stream("/Type /XObject /Subtype /Form /BBox [0 0 1 1] /DP << /Predictor 2 >>", "0 g"),
      ]),
    );
    const own = await get(f);
    const all = await get(await adapter.stamp(f, { text: "x" }, { page: 1, x: 0, y: 0 }, OUT));
    expect(all.subarray(0, own.length).equals(own)).toBe(true);
    const added = all.subarray(own.length).toString("latin1");
    // Object 2 stands in the file as it would be written.
    for (const n of [1, 4, 7, 9]) expect(added, `${n}`).toContain(`\n${n} 0 obj\n`);
    expect(added).not.toContain("\n2 0 obj");
    expect(added).not.toMatch(/OCProperties|\/DP|\n8 0 obj/);
    expect(added).toContain("/X 9 0 R");
    // A file that every program reads in the same way gets nothing but its marks.
    const plain = await put(paper(["one"]));
    const marked = await get(
      await adapter.stamp(plain, { text: "x" }, { page: 1, x: 0, y: 0 }, OUT),
    );
    expect(marked.subarray((await get(plain)).length).toString("latin1")).not.toContain(
      "\n1 0 obj",
    );
  });

  it("gives a paper no way to draw the marks, or what no table lists", async () => {
    const at = { page: 1, x: 0.1, y: 0.1 };
    const added = async (f: Buffer, content: Parameters<PdfBundler["stamp"]>[1]) =>
      (await get(await adapter.stamp(await put(f), content, at, OUT)))
        .subarray(f.length)
        .toString("latin1");
    const page = (contents: string, x: string) =>
      paper([`BT /F1 12 Tf (x) Tj ET ${contents}`], `/Resources << /XObject << ${x} >> >>`);

    // The picture would have been object 7, and the page draws that.
    const red = { image: await put(await redPicture()), width: 0.5 };
    const own = page("/X Do", "/X 7 0 R");
    const guessed = await added(own, red);
    expect(open(own).doc.trailer.get("Size")).toBeLessThanOrEqual(7);
    expect(guessed).not.toContain("\n7 0 obj");
    expect(guessed).toContain("/X null");

    // An object that no table lists, another generation, and an object that is a reference.
    const base = page("/X Do", "/X 4 1 R /Y 99 0 R").toString("latin1");
    const cut = base.indexOf("xref\n");
    const hidden = "99 0 obj\n<< /Hidden true >>\nendobj\n";
    const f = enc(
      base.slice(0, cut) +
        hidden +
        base.slice(cut).replace(/startxref\n\d+/, `startxref\n${cut + hidden.length}`),
    );
    expect(await added(f, { text: "x" })).toMatch(/\/X 4 0 R \/Y null/);

    // One object twice in a table, and a table before that programs may or may not find.
    const plain = paper(["one"]).toString("latin1");
    const row = /\nxref\n0 (\d+)\n/.exec(plain)!;
    const first = plain.slice(row.index + row[0].length + 20, row.index + row[0].length + 40);
    const twice = plain.replace("trailer\n", `1 1\n${first}trailer\n`);
    for (const [name, x] of [
      ["as it is", plain],
      ["twice", twice],
      ["before", plain.replace(/trailer\s*<</, "trailer\n<< /Prev 3 0 R")],
    ] as const) {
      const catalog = (await added(enc(x), { text: "x" })).includes("\n1 0 obj\n");
      expect(catalog, name).toBe(name !== "as it is");
    }
  });

  it("writes again what a program that searches the file would find elsewhere", async () => {
    const other = "<< /Type /Pages /Count 0 /Kids [] >>";
    const pack = (d: string) => stream(`/Type /${d} /N 1 /First 4`, `2 0 ${other}`);
    const base = paper(["one"], "", [pack("Obj#53tm")]).toString("latin1");
    const plain = paper(["one"], "", ["null"]).toString("latin1");
    const before = (f: string, x: string, comment = "") => {
      const cut = f.indexOf("xref\n");
      const at = f.slice(0, cut) + `2 0 ${comment}obj\n${x}\nendobj\n`;
      return at + f.slice(cut).replace(/startxref\n\d+/, `startxref\n${at.length}`);
    };
    for (const [name, f] of [
      ["as it is", plain],
      ["a later copy", before(plain, other)],
      ["behind a comment", before(plain, other, "% x\n")],
      ["in an object stream", base],
    ] as const) {
      const stamped = await adapter.stamp(
        await put(enc(f)),
        { text: "x" },
        { page: 1, x: 0, y: 0 },
        OUT,
      );
      const once = await get(stamped);
      const has = (all: Uint8Array, from: number) =>
        Buffer.from(all).subarray(from).toString("latin1").includes("\n2 0 obj\n");
      expect(has(once, f.length), name).toBe(name !== "as it is");
      // The next mark finds it at the place that a search gives.
      const twice = await get(
        await adapter.stamp(stamped, { text: "x" }, { page: 1, x: 0, y: 0.5 }, OUT),
      );
      expect(has(twice, once.length), name).toBe(false);
    }
    // More than any program takes.
    const high = plain.replace("trailer\n", "8388608 1\n0000000009 00000 n \ntrailer\n");
    expect(
      await reasonOf(
        adapter.stamp(await put(enc(high)), { text: "x" }, { page: 1, x: 0, y: 0 }, OUT),
      ),
    ).toMatch(/^malformed/);
  });

  it("takes content with more values than some programs keep as one in doubt", async () => {
    const out = async (n: number) => {
      const f = paper([`BT /F1 12 Tf (x) Tj ET ${"1 ".repeat(n)} w`]);
      const all = await get(
        await adapter.stamp(await put(f), { text: "x" }, { page: 1, x: 0, y: 0 }, OUT),
      );
      return all.subarray(f.length).toString("latin1").includes("/Subtype /Form");
    };
    expect([await out(32), await out(33)]).toEqual([false, true]);
  });

  it("copies a layered paper once, however many marks follow", async () => {
    const big = Array.from({ length: 300 }, (_, i) => `<< /N ${i} /T (${"t".repeat(300)}) >>`);
    const kids = big.map((_, i) => `${i + 7} 0 R`).join(" ");
    const f = paper(
      ["one"],
      "",
      ["null", "null", "<< /Type /OCG /Name (x) >>", ...big],
      `${HIDDEN_LAYER} /Kept#5f [${kids}]`,
    );
    const sizes = [f.length];
    let last = await put(f);
    for (const y of [0.1, 0.2, 0.3]) {
      last = await adapter.stamp(last, { text: "x" }, { page: 1, x: 0, y }, OUT);
      sizes.push((await get(last)).length);
    }
    const grown = sizes.slice(1).map((n, i) => n - sizes[i]!);
    expect(grown[0]).toBeGreaterThan(100_000);
    expect(Math.max(...grown.slice(1))).toBeLessThan(40_000);
  });

  it("writes content that many pages share once", async () => {
    const shared = file([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 3 /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> /Kids [5 0 R 6 0 R 7 0 R] >>",
      F1,
      stream("", "0 0 1 1 re W n q BT /F1 12 Tf 20 200 Td (same) Tj ET"),
      ...Array.from({ length: 3 }, () => "<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>"),
    ]);
    const out = await get(
      await new PdfMarker({ storage, font }).watermark(await put(shared), "COPY", OUT),
    );
    expect(texts(out).map((t) => t.split(/\s*\n\s*/))).toEqual(Array(3).fill(["same", "COPY"]));
    const { doc, pages } = open(out);
    const parts = pages.map((p) => (p.dict.get("Contents") as PdfValue[]).map(refOf));
    expect(new Set(parts.map((p) => p[1])).size).toBe(1);
    expect(new Set(parts.map((p) => p[2])).size).toBe(3);
    expect(doc.odd).toBe(false);
  });

  it("is seen on a paper with a hidden layer and a picture in it, the second time too", async () => {
    const picture = "q 40 0 0 40 20 100 cm BI /W 2 /H 2 /BPC 8 /CS /G ID abcd\nEI Q";
    const once = async (f: DocFileRef, y: number) =>
      adapter.stamp(
        f,
        { image: await put(await redPicture()), width: 0.5 },
        { page: 1, x: 0.25, y },
        OUT,
      );
    const own = await put(
      single(
        stream("", `/OC /L BDC 0 0 9 9 re f EMC ${picture}`),
        "/Resources << /Properties << /L 6 0 R >> >>",
        ["<< /Type /OCG /Name (x) >>"],
        HIDDEN_LAYER,
      ),
    );
    const at = await look(await once(await once(own, 0.75), 0.1));
    expect(await at(0.5, 0.8)).toEqual([255, 0, 0]);
    expect(await at(0.5, 0.15)).toEqual([255, 0, 0]);
  });

  it("cannot be drawn by the page itself, nor hidden by content that programs unpack differently", async () => {
    const page = async (content: Buffer | string, page = "") => {
      const f = await put(single(content as never, page));
      return adapter.stamp(
        f,
        { image: await put(await redPicture()), width: 0.2 },
        { page: 1, x: 0.1, y: 0.1 },
        OUT,
      );
    };
    // The names of what a stamp adds are hashes over the file.
    const guess = await page(stream("", "q 300 0 0 300 0 0 cm /IbxStamp0 Do Q"));
    expect(await (await look(guess))(0.8, 0.8)).toEqual([255, 255, 255]);
    const { doc, pages } = open(await get(guess));
    for (const kind of ["XObject", "ColorSpace"])
      for (const name of doc.dict(doc.dict(pages[0]!.resources)!.get(kind))!.keys())
        expect(name).toMatch(/^Ibx[A-Za-z0-9]*x[0-9a-f]{32}$/);
    // A length that is wrong, so that another program may read other bytes: what was read here is
    // what is written, and not the stream of the file.
    const wrong = await page("<< /Length 3 >>\nstream\n0 0 9 9 re f 0 0 1 1 re W n\nendstream");
    const last = open(await get(wrong));
    const content = last.doc.resolve(last.pages[0]!.dict.get("Contents"));
    expect(Array.isArray(content)).toBe(false);
    expect(String(Buffer.from(last.doc.decode(content as never)!))).toContain("0 0 9 9 re f");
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
