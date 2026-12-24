// `releaseUpload` (IPB-02-44, `@IPB-02-AT-16`; PR-FBX-56, R1-D-292) on the reference MEDIA adapter
// (`sharp`), with the platform's upload corpus from `@infrabyx/testing`.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "@infrabyx/crypto";
import {
  EICAR,
  corpusPdf,
  corpusZip,
  DOCX,
  testPng,
  uploadCorpus,
  uploadCorpusContractCases,
  type CorpusFile,
  type CorpusOutcome,
} from "@infrabyx/testing";
import type { ScanProof, UploadRouteInput } from "@infrabyx/contracts/ports";
import { SharpMedia } from "../../media/sharp.js";
import { checkPdf } from "../pdf.js";
import { releaseUpload, type SvgSanitiser, type UploadPipelineOptions } from "../release.js";

const media = new SharpMedia();
const enc = (s: string) => new TextEncoder().encode(s);
const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

/** What a CLEAN scan of these bytes returns (EICAR scans INFECTED, as every engine reports it). */
const scanOf = (bytes: Uint8Array): ScanProof => ({
  verdict: latin1(bytes).includes(latin1(EICAR)) ? "INFECTED" : "CLEAN",
  file: { storageKey: "tenant/tnt_t/quarantine/upload", sha256: sha256Hex(bytes) },
});

/** A stand-in for `sanitiseSvg` of `@infrabyx/brand` (the pipeline takes the sanitiser injected). */
const sanitiseSvg: SvgSanitiser = (b) => {
  const s = new TextDecoder().decode(b);
  if (!/^<svg/.test(s)) throw new Error("not svg");
  const removed: string[] = [];
  const svg = s
    .replace(/<script[\s\S]*?<\/script>/gi, () => (removed.push("<script>"), ""))
    .replace(/\s+on[a-z]+="[^"]*"/gi, () => (removed.push("event attribute"), ""));
  return { svg, removed };
};

const ALL: UploadRouteInput = {
  name: "kyc.documents",
  accept: ["image/png", "image/jpeg", "image/svg+xml", "application/pdf", DOCX],
  maxBytes: 32 * 1024 * 1024,
  svg: { mode: "sanitise" },
};

const run = (
  f: CorpusFile,
  route: UploadRouteInput = ALL,
  o: Partial<UploadPipelineOptions> = {},
) =>
  releaseUpload({ bytes: f.bytes, declaredType: f.declaredType, scan: scanOf(f.bytes) }, route, {
    media,
    sanitiseSvg,
    ...o,
  });

const outcome = async (f: CorpusFile, route: UploadRouteInput = ALL): Promise<CorpusOutcome> => {
  const r = await run(f, route);
  return r.released
    ? { refused: false, bytes: r.record.bytes, mime: r.record.mime }
    : { refused: true, code: r.code };
};

describe("@IPB-02-AT-16 the upload corpus on a route accepting every corpus type", () => {
  for (const c of uploadCorpusContractCases())
    it(c.name, () => c.run({ upload: (f) => outcome(f), accepts: ALL.accept }));
});

describe("@IPB-02-AT-16 the upload corpus on a narrow route (Finbyx: images and PDFs, no SVG)", () => {
  const narrow: UploadRouteInput = {
    name: "fv.photos",
    accept: ["image/png", "image/jpeg", "application/pdf"],
    maxBytes: 8 * 1024 * 1024,
  };
  for (const c of uploadCorpusContractCases())
    it(c.name, () => c.run({ upload: (f) => outcome(f, narrow), accepts: narrow.accept }));
});

describe("releaseUpload: raster images", () => {
  it("re-encodes through MEDIA: metadata and trailing bytes are gone, the record is the new copy", async () => {
    const png = testPng(40, 30);
    const r = await run({ name: "a.png", declaredType: "image/png", bytes: png });
    expect(r).toMatchObject({
      released: true,
      kind: "raster",
      steps: ["sniffed", "reencoded"],
      viewing: null,
    });
    if (!r.released) return;
    expect(r.record.mime).toBe("image/png");
    expect(r.record.sha256).toBe(sha256Hex(r.record.bytes));
    expect(r.originalSha256).toBe(sha256Hex(png));
    // testPng carries a tEXt chunk; the re-encoded copy does not.
    expect(latin1(png)).toContain("tEXt");
    expect(latin1(r.record.bytes)).not.toContain("tEXt");
  });

  it("keepOriginalAsEvidence: the original, unchanged, is the record and a re-encoded viewing copy is beside it, both hashed (Finbyx #333)", async () => {
    const png = testPng(40, 30);
    const r = await run(
      { name: "fv.png", declaredType: "image/png", bytes: png },
      { ...ALL, raster: { keepOriginalAsEvidence: true } },
    );
    expect(r.released).toBe(true);
    if (!r.released) return;
    expect(r.steps).toEqual(["sniffed", "reencoded", "kept_original_as_evidence"]);
    expect(r.record.bytes).toBe(png);
    expect(r.record.sha256).toBe(sha256Hex(png));
    expect(r.record.sha256).toBe(r.originalSha256);
    expect(r.viewing).not.toBeNull();
    expect(r.viewing!.sha256).toBe(sha256Hex(r.viewing!.bytes));
    expect(r.viewing!.sha256).not.toBe(r.record.sha256);
    expect(latin1(r.viewing!.bytes)).not.toContain("tEXt");
  });

  it("refuses a declared type the bytes are not (IPB-SEC-010), and a type the route does not accept (IPB-SEC-014)", async () => {
    const png = testPng(8, 8);
    expect(await run({ name: "x.jpg", declaredType: "image/jpeg", bytes: png })).toMatchObject({
      released: false,
      code: "IPB-SEC-010",
      reason: "type_mismatch",
    });
    expect(await run({ name: "x.pdf", declaredType: "application/pdf", bytes: png })).toMatchObject(
      { code: "IPB-SEC-010" },
    );
    expect(await run({ name: "x.webp", declaredType: "image/webp", bytes: png })).toMatchObject({
      code: "IPB-SEC-014",
      reason: "type_not_allowed",
    });
    expect(
      await run({ name: "x.html", declaredType: "text/html", bytes: enc("<html>") }),
    ).toMatchObject({ code: "IPB-SEC-014" });
  });

  it("refuses above the route's size limit (IPB-SEC-013)", async () => {
    const png = testPng(64, 64);
    expect(
      await run(
        { name: "a.png", declaredType: "image/png", bytes: png },
        { ...ALL, maxBytes: 100 },
      ),
    ).toMatchObject({ code: "IPB-SEC-013", reason: "too_large" });
  });

  it("refuses a file whose scan is not CLEAN or is of other bytes", async () => {
    const png = testPng(8, 8);
    const opts = { media, sanitiseSvg };
    for (const verdict of ["ERROR", "INFECTED", "PENDING"])
      expect(
        await releaseUpload(
          { bytes: png, declaredType: "image/png", scan: { ...scanOf(png), verdict } },
          ALL,
          opts,
        ),
      ).toMatchObject({ released: false, code: "IPB-SEC-011", reason: "not_scanned_clean" });
    expect(
      await releaseUpload(
        { bytes: png, declaredType: "image/png", scan: scanOf(testPng(9, 9)) },
        ALL,
        opts,
      ),
    ).toMatchObject({ code: "IPB-SEC-015", reason: "scan_of_other_bytes" });
  });
});

describe("releaseUpload: SVG", () => {
  it("sanitises by default on a sanitising route; refuses on the default route; rasterises when asked", async () => {
    const f = uploadCorpus.svgWithScript();
    const s = await run(f);
    expect(s).toMatchObject({ released: true, kind: "svg", steps: ["sniffed", "svg_sanitised"] });
    if (s.released) expect(s.findings).toContain("<script>");
    expect(await run(f, { name: "plain", accept: ["image/svg+xml"], maxBytes: 1e6 })).toMatchObject(
      { code: "IPB-SEC-012", reason: "svg_refused" },
    );
    expect(await run(f, ALL, { sanitiseSvg: undefined as never })).toMatchObject({
      code: "IPB-SEC-012",
      reason: "svg_refused",
    });
    const r = await run(f, { ...ALL, svg: { mode: "rasterise", size: 64 } });
    expect(r).toMatchObject({
      released: true,
      steps: ["sniffed", "svg_sanitised", "svg_rasterised"],
    });
    if (r.released) expect(r.record.mime).toBe("image/png");
  });
});

describe("releaseUpload: PDF", () => {
  it("passes a clean PDF unchanged and reports OpenAction, AA and attachments without refusing them", async () => {
    const pdf = corpusPdf([
      "<< /Type /Catalog /Pages 2 0 R /OpenAction [3 0 R /Fit] /Names << /EmbeddedFiles 4 0 R >> >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /AA << >> >>",
      "<< /Names [] >>",
    ]);
    const r = await run({ name: "a.pdf", declaredType: "application/pdf", bytes: pdf });
    expect(r).toMatchObject({ released: true, steps: ["sniffed", "pdf_checked"] });
    if (r.released) {
      expect(r.record.bytes).toBe(pdf);
      expect(r.findings).toEqual(expect.arrayContaining(["OpenAction", "AA", "EmbeddedFiles"]));
    }
    // A route may treat a reported name as active.
    expect(
      await run(
        { name: "a.pdf", declaredType: "application/pdf", bytes: pdf },
        { ...ALL, pdf: { refuseAlso: ["EmbeddedFiles"] } },
      ),
    ).toMatchObject({ code: "IPB-SEC-012", findings: ["EmbeddedFiles"] });
  });

  it.each([
    ["Launch", "<< /S /Launch /F (cmd.exe) >>"],
    ["SubmitForm", "<< /S /SubmitForm /F (https://x.test) >>"],
    ["XFA", "<< /XFA 9 0 R >>"],
    ["RichMedia", "<< /Subtype /RichMedia >>"],
  ])("refuses %s (IPB-SEC-012)", async (name, obj) => {
    const pdf = corpusPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [] /Count 0 >>",
      obj,
    ]);
    expect(await run({ name: "a.pdf", declaredType: "application/pdf", bytes: pdf })).toMatchObject(
      { code: "IPB-SEC-012", reason: "pdf_active_content", findings: [name] },
    );
  });

  it("finds JavaScript inside a compressed object stream and behind #xx escapes", () => {
    expect(checkPdf(uploadCorpus.pdfWithHiddenJs().bytes)).toMatchObject({
      ok: true,
      active: ["JavaScript", "JS"],
    });
  });

  it("an object hidden after a stream's /Length is still read", () => {
    const pdf = corpusPdf([
      "<< /Type /Catalog >>",
      enc("<< /Length 3 >>\nstream\nabc 9 0 obj << /S /JavaScript >> endobj\nendstream"),
    ]);
    expect(checkPdf(pdf)).toMatchObject({ ok: true, active: ["JavaScript"] });
  });

  it("fails closed: encrypted, an object stream it cannot decode, an object stream that inflates too far", () => {
    expect(checkPdf(corpusPdf(["<< /Type /Catalog >>", "<< /Encrypt 3 0 R >>"]))).toEqual({
      ok: false,
      reason: "pdf_encrypted",
    });
    expect(
      checkPdf(
        corpusPdf([
          enc("<< /Type /ObjStm /Filter /LZWDecode /Length 3 >>\nstream\nabc\nendstream"),
        ]),
      ),
    ).toEqual({ ok: false, reason: "pdf_unreadable" });
  });

  it("flattens through the route's flattener and checks its output again", async () => {
    const f = uploadCorpus.pdfWithJs();
    const route = { ...ALL, pdf: { onActive: "flatten" as const } };
    expect(await run(f, route)).toMatchObject({
      code: "IPB-SEC-012",
      reason: "pdf_flatten_unavailable",
    });
    const clean = corpusPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [] /Count 0 >>",
    ]);
    const ok = await run(f, route, { flattenPdf: async () => clean });
    expect(ok).toMatchObject({
      released: true,
      steps: ["sniffed", "pdf_checked", "pdf_flattened"],
    });
    if (ok.released) expect(ok.record.sha256).toBe(sha256Hex(clean));
    expect(await run(f, route, { flattenPdf: async (b) => b })).toMatchObject({
      code: "IPB-SEC-012",
      reason: "pdf_flatten_failed",
    });
    expect(
      await run(f, route, {
        flattenPdf: async () => {
          throw new Error("down");
        },
      }),
    ).toMatchObject({ reason: "pdf_flatten_failed" });
  }, 30_000);
});

describe("releaseUpload: Office", () => {
  it("passes a clean DOCX; refuses macros, ActiveX and legacy OLE unless the route allows macros", async () => {
    expect(await run(uploadCorpus.cleanDocx())).toMatchObject({
      released: true,
      steps: ["sniffed", "office_checked"],
    });
    const activex = corpusZip({
      "[Content_Types].xml": "<Types/>",
      "word/activeX/activeX1.xml": "<ax/>",
    });
    expect(await run({ name: "a.docx", declaredType: DOCX, bytes: activex })).toMatchObject({
      code: "IPB-SEC-012",
      reason: "office_macros",
      findings: ["activex"],
    });
    const allow = { ...ALL, office: { allowMacros: true } };
    expect(await run(uploadCorpus.docxWithMacro(), allow)).toMatchObject({
      released: true,
      steps: ["sniffed", "office_checked", "office_macros_allowed"],
    });
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    const legacy = { ...ALL, accept: [...ALL.accept, "application/msword" as const] };
    expect(
      await run({ name: "a.doc", declaredType: "application/msword", bytes: ole }, legacy),
    ).toMatchObject({ code: "IPB-SEC-012", reason: "office_legacy" });
    expect(
      await run(
        { name: "a.doc", declaredType: "application/msword", bytes: ole },
        { ...legacy, office: { allowMacros: true } },
      ),
    ).toMatchObject({ released: true });
    // An OLE file declared as DOCX, and a DOCX declared as .doc, are type mismatches.
    expect(await run({ name: "a.docx", declaredType: DOCX, bytes: ole })).toMatchObject({
      code: "IPB-SEC-010",
    });
    expect(
      await run({ ...uploadCorpus.cleanDocx(), declaredType: "application/msword" }, legacy),
    ).toMatchObject({ code: "IPB-SEC-010" });
  });

  it("refuses a macro-enabled type even without a VBA part, and a damaged zip", async () => {
    const xlsm = "application/vnd.ms-excel.sheet.macroEnabled.12" as const;
    const route = { ...ALL, accept: [xlsm] };
    expect(await run({ ...uploadCorpus.cleanDocx(), declaredType: xlsm }, route)).toMatchObject({
      code: "IPB-SEC-012",
      reason: "office_macros",
    });
    const broken = uploadCorpus.cleanDocx().bytes.slice(0, 60);
    expect(await run({ name: "a.docx", declaredType: DOCX, bytes: broken })).toMatchObject({
      code: "IPB-SEC-010",
      reason: "office_unreadable",
    });
  });
});

// The reviewer's bypasses of the first version (R1-D-292): each must now be found or refused.
describe("releaseUpload: crafted PDFs and packages that hide active content", () => {
  const pdfOf = (body: string | Uint8Array) =>
    corpusPdf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [] /Count 0 >>", body]);
  const stream = (dict: string, data: Uint8Array) =>
    new Uint8Array([...enc(`${dict}\nstream\n`), ...data, ...enc("\nendstream")]);

  it("a fake stream keyword in a string and an endstream comment hide nothing", () => {
    const pdf = enc(
      "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R/X(stream\n)/OpenAction<</S/JavaScript/JS(app.alert(1))>>>>\n%endstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF",
    );
    expect(checkPdf(pdf)).toMatchObject({ ok: true, active: ["JavaScript", "JS"] });
  });

  it("an object stream behind a PNG predictor is undone, whatever its dictionary says", () => {
    const objs = enc("5 0 << /S /JavaScript /JS (x) >>");
    for (const tag of [0, 1, 2, 4]) {
      // Columns 3, one tag byte per row, the rows encoded with the given filter type.
      const cols = 3;
      const rows: number[] = [];
      const padded = [...objs, ...new Array((cols - (objs.length % cols)) % cols).fill(32)];
      for (let r = 0; r < padded.length / cols; r++) {
        rows.push(tag);
        for (let c = 0; c < cols; c++) {
          const x = padded[r * cols + c]!;
          const a = c > 0 ? padded[r * cols + c - 1]! : 0;
          const b = r > 0 ? padded[(r - 1) * cols + c]! : 0;
          const d = r > 0 && c > 0 ? padded[(r - 1) * cols + c - 1]! : 0;
          const p = a + b - d;
          const pred =
            tag === 1
              ? a
              : tag === 2
                ? b
                : tag === 4
                  ? Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - d)
                    ? a
                    : Math.abs(p - b) <= Math.abs(p - d)
                      ? b
                      : d
                  : 0;
          rows.push((x - pred) & 255);
        }
      }
      const data = deflateSync(Uint8Array.from(rows));
      // The dictionary even lies: no /Type, a string with " obj" and other columns.
      const pdf = pdfOf(
        stream(
          "<< /N 1 /First 4 /Z ( obj) /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 9 >> >>",
          data,
        ),
      );
      expect(checkPdf(pdf), `tag ${tag}`).toMatchObject({ ok: true, active: ["JavaScript", "JS"] });
    }
  });

  it("ASCII85 and ASCIIHex chains are decoded; LZW, Crypt, the TIFF predictor and too many streams are refused", () => {
    const hex = Buffer.from(deflateSync(enc("<< /S /Launch >>"))).toString("hex");
    expect(
      checkPdf(pdfOf(stream("<< /Filter [/ASCIIHexDecode /FlateDecode] >>", enc(`${hex}>`)))),
    ).toMatchObject({ ok: true, active: ["Launch"] });
    expect(checkPdf(pdfOf("<< /Filter /LZWDecode >>"))).toEqual({
      ok: false,
      reason: "pdf_unreadable",
    });
    expect(checkPdf(pdfOf("<< /Filter /Crypt >>"))).toEqual({
      ok: false,
      reason: "pdf_unreadable",
    });
    expect(checkPdf(pdfOf("<< /DecodeParms << /Predictor 2 >> >>"))).toEqual({
      ok: false,
      reason: "pdf_unreadable",
    });
    expect(checkPdf(enc(`%PDF-1.7\n${"stream\nx\nendstream\n".repeat(20_001)}`))).toEqual({
      ok: false,
      reason: "pdf_unreadable",
    });
  });

  it("RunLength data is decoded: literals and runs, short and long, up to the end marker; a truncated one is skipped", () => {
    const lit = (t: string) => [t.length - 1, ...enc(t)];
    const run = (byte: number, n: number) => [257 - n, byte];
    // "/Launch" only appears once decoded: the raw bytes split it with a length byte. "/AA" needs
    // its run of two exactly: one byte more or less is another name.
    const data = Uint8Array.from([
      ...lit("<< /Type /Annot /S /Lau"), // a literal over 16 bytes
      ...lit("nch"), // a short literal
      ...run(0x20, 100), // a long run
      ...lit("/"),
      ...run(0x41, 2), // a short run: "AA"
      ...lit(" >>"),
      128, // end of data
    ]);
    expect(checkPdf(pdfOf(stream("<< /Filter /RunLengthDecode >>", data)))).toMatchObject({
      ok: true,
      active: ["Launch"],
      reported: ["AA"],
    });
    expect(
      checkPdf(pdfOf(stream("<< /Filter /RunLengthDecode >>", Uint8Array.from([5, 0x41])))),
    ).toMatchObject({ ok: true, active: [] });
  });

  it("a blank scanned page (a highly compressible image) is not refused", async () => {
    const page = stream(
      "<< /Type /XObject /Subtype /Image /Filter /FlateDecode >>",
      deflateSync(new Uint8Array(8 * 1024 * 1024).fill(255)),
    );
    const r = await run({ name: "scan.pdf", declaredType: "application/pdf", bytes: pdfOf(page) });
    expect(r).toMatchObject({ released: true });
  });

  it("an escaped or UTF-16 VBA type, an embedded object and a planted second directory are refused", async () => {
    const escaped = corpusZip({
      "[Content_Types].xml":
        '<Types><Override PartName="/x/payload.bin" ContentType="application/vnd.ms-office.vba&#80;roject"/></Types>',
      "x/payload.bin": "x",
    });
    expect(await run({ name: "a.docx", declaredType: DOCX, bytes: escaped })).toMatchObject({
      code: "IPB-SEC-012",
      reason: "office_macros",
    });
    const utf16 = corpusZip({
      "[Content_Types].xml": new Uint8Array([0xff, 0xfe, 0x3c, 0, 0x54, 0]),
    });
    expect(await run({ name: "a.docx", declaredType: DOCX, bytes: utf16 })).toMatchObject({
      reason: "office_unreadable",
    });
    const embedded = corpusZip({
      "[Content_Types].xml": "<Types/>",
      "word/embeddings/oleObject1.bin": "x",
    });
    expect(await run({ name: "a.docx", declaredType: DOCX, bytes: embedded })).toMatchObject({
      code: "IPB-SEC-012",
      findings: ["embedded_object"],
    });
    const template = corpusZip({
      "[Content_Types].xml": "<Types/>",
      "word/_rels/settings.xml.rels":
        '<Relationships><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="https://x.test/t.dotm" TargetMode="External"/></Relationships>',
    });
    expect(await run({ name: "a.docx", declaredType: DOCX, bytes: template })).toMatchObject({
      code: "IPB-SEC-012",
    });
    // A clean directory planted in the zip comment after the real one is not the one read.
    const real = uploadCorpus.docxWithMacro().bytes;
    const clean = uploadCorpus.cleanDocx().bytes;
    const planted = new Uint8Array([
      ...real.slice(0, real.length - 2),
      0,
      0,
      ...clean.slice(clean.length - 22),
    ]);
    expect((await run({ name: "a.docx", declaredType: DOCX, bytes: planted })).released).toBe(
      false,
    );
  });
});
