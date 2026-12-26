// The `pdf-mark` adapter (PR-UDF-139, R1-D-611): the line is on every page, whatever the page's own
// content and rotation do, the file's own bytes stay, and what cannot be marked is refused. Files
// are built by hand here; the real fonts and veraPDF are in `export`'s `pdf-mark.int.test.ts`.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/testing";
import { resolvePdfTextLimits, type DocFileRef } from "@infrabyx/contracts/ports";
import { PDF_MARK_MAX, PdfMarker, type MarkPlan } from "../mark.js";
import { extractPdfText } from "../parse.js";

const storage = new MemoryStorage();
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
const adapter = new PdfMarker({ storage, font });
const OUT = "tenant/tnt_a/copies";
const enc = (s: string) => Buffer.from(s, "latin1");
const { timeoutMs: _t, ...limits } = resolvePdfTextLimits();

function stream(dict: string, data: string | Buffer): Buffer {
  const z = deflateSync(typeof data === "string" ? enc(data) : data);
  return Buffer.concat([
    enc(`<< ${dict} /Length ${z.length} /Filter /FlateDecode >>\nstream\n`),
    z,
    enc("\nendstream"),
  ]);
}

/** Objects from 1 (the catalog), then a classic table or a cross-reference stream. */
function file(objects: Array<string | Buffer>, o: { xrefStream?: boolean; trailer?: string } = {}) {
  const parts: Buffer[] = [enc("%PDF-1.7\n")];
  let at = parts[0]!.length;
  const offsets: number[] = [];
  const add = (b: Buffer) => {
    parts.push(b);
    at += b.length;
  };
  objects.forEach((x, i) => {
    offsets.push(at);
    add(Buffer.concat([enc(`${i + 1} 0 obj\n`), Buffer.from(x as string), enc("\nendobj\n")]));
  });
  const n = objects.length + 1;
  const start = at;
  if (o.xrefStream) {
    const rows = Buffer.alloc((n + 1) * 5);
    [...offsets, start].forEach((v, i) => {
      rows.writeUInt8(1, (i + 1) * 5);
      rows.writeUInt32BE(v, (i + 1) * 5 + 1);
    });
    add(enc(`${n} 0 obj\n`));
    add(stream(`/Type /XRef /W [1 4 0] /Size ${n + 1} /Root 1 0 R`, rows));
    add(enc("\nendobj\n"));
  } else
    add(
      enc(
        `xref\n0 ${n}\n0000000000 65535 f \n${offsets.map((v) => `${String(v).padStart(10, "0")} 00000 n \n`).join("")}` +
          `trailer\n<< /Size ${n} /Root 1 0 R ${o.trailer ?? ""} >>\n`,
      ),
    );
  add(enc(`startxref\n${start}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const F1 = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
/** One page per content; `page` adds entries to every page's dictionary. */
function doc(contents: string[], page = "", o: Parameters<typeof file>[1] = {}) {
  return file(
    [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Count ${contents.length} /Kids [${contents.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> >>`,
      F1,
      ...contents.flatMap((c, i) => [
        `<< /Type /Page /Parent 2 0 R /Contents ${5 + i * 2} 0 R ${page} >>`,
        stream("", c),
      ]),
    ],
    o,
  );
}
const text = (s: string) => `BT /F1 12 Tf 72 700 Td (${s}) Tj ET`;

async function put(bytes: Uint8Array): Promise<DocFileRef> {
  const storageKey = `tenant/tnt_a/files/${ulid()}.pdf`;
  await storage.put(storageKey, bytes, {
    bucketClass: "CONFIDENTIAL",
    contentType: "application/pdf",
  });
  return { storageKey, sha256: sha256Hex(bytes) };
}
async function mark(bytes: Uint8Array, line = "Copy 42 for A*** B***") {
  const out = await adapter.watermark(await put(bytes), line, OUT);
  const body = Buffer.from((await storage.get(out.storageKey)).body);
  expect(sha256Hex(body)).toBe(out.sha256);
  return body;
}
const pagesOf = (b: Uint8Array) => extractPdfText(b, limits).pages.map((p) => p.text);
/** The decoded streams the update added. */
async function added(original: Buffer, line?: string) {
  const out = (await mark(original, line)).subarray(original.length);
  const { inflateSync } = await import("node:zlib");
  const found: string[] = [];
  for (let i = out.indexOf("stream\n"); i >= 0; i = out.indexOf("stream\n", i + 7)) {
    if (out.subarray(i - 3, i).toString() === "end") continue;
    try {
      found.push(inflateSync(out.subarray(i + 7)).toString("latin1"));
    } catch {
      /* the cross-reference stream is not compressed */
    }
  }
  return found.filter((s) => s.includes("/Artifact"));
}
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => ({ code: "none", meta: {} }),
    (e: { code: string; meta: { reason?: string } }) => e,
  );

describe("pdf-mark: a line on every page", () => {
  it.each([
    ["a classic table", {}],
    ["a cross-reference stream", { xrefStream: true }],
  ])("PR-UDF-139: marks every page of a file with %s and keeps its bytes", async (_n, o) => {
    const original = doc([text("One"), text("Two"), text("Three")], "", o);
    const out = await mark(original);
    expect(out.subarray(0, original.length).equals(original)).toBe(true);
    const pages = pagesOf(out);
    expect(pages).toHaveLength(3);
    ["One", "Two", "Three"].forEach((t, i) => {
      expect(pages[i]).toContain(t);
      expect(pages[i]).toContain("Copy 42 for A*** B***");
    });
  });

  it("can mark a marked copy again", async () => {
    const twice = await mark(await mark(doc([text("One")]), "First"), "Second");
    expect(pagesOf(twice)[0]).toMatch(/One[\s\S]*First[\s\S]*Second/);
  });

  it("draws in the page's first state, whatever the page's own content leaves open", async () => {
    const [open] = await added(doc([`q q 0 0 0 0 re W n ${text("x")}`]));
    expect(open!.match(/\n(Q\n)+/)![0]).toBe("\nQ\nQ\nQ\n");
    // A page that closes more than it opened gets the missing `q` before it.
    const over = doc([`Q Q ${text("x")}`]);
    const { inflateSync } = await import("node:zlib");
    const out = (await mark(over)).subarray(over.length).toString("latin1");
    const starts = [...out.matchAll(/stream\n/g)].flatMap((m) => {
      try {
        return [inflateSync(enc(out.slice(m.index + 7))).toString("latin1")];
      } catch {
        return [];
      }
    });
    expect(starts.some((s) => s.startsWith("q\nq\nq\nQ Q"))).toBe(true);
  });

  it("stands at the foot of the page as it is seen: rotated pages and a crop box", async () => {
    const cm = async (page: string) =>
      / ?([-\d. ]+) cm/.exec((await added(doc(["n"], page)))[0]!)![1];
    expect(await cm("")).toBe("1 0 0 1 0 0");
    expect(await cm("/Rotate 90")).toBe("0 1 -1 0 595 0");
    expect(await cm("/Rotate 180")).toBe("-1 0 0 -1 595 842");
    expect(await cm("/Rotate -90")).toBe("0 -1 1 0 0 842");
    expect(await cm("/CropBox [20 30 500 700]")).toBe("1 0 0 1 20 30");
  });

  it("breaks a long text into lines, and refuses one that needs more than three", async () => {
    const [ops] = await added(doc(["n"]), "word ".repeat(40).trim());
    expect(ops!.match(/ Tm /g)).toHaveLength(2);
    const narrow = doc(["n"], "/MediaBox [0 0 120 842]");
    const r = await refusal(mark(narrow, "word ".repeat(40).trim()));
    expect(r).toMatchObject({ code: "IPB-SEC-010", meta: { reason: "mark_too_long" } });
  });

  it("keeps a page's own fonts, and takes names that no page can know", async () => {
    const page = "/Resources << /Font << /F1 3 0 R /IbxMark0 3 0 R >> >>";
    const [ops] = await added(doc([text("x")], page));
    expect(ops).toMatch(/\/IbxMark0x[0-9a-f]{32} 8 Tf/);
  });
});

describe("pdf-mark: refusals", () => {
  it("refuses an encrypted file, a broken cross-reference, and what is not a PDF", async () => {
    const enced = doc(["n"], "", { trailer: "/Encrypt << /Filter /Standard >>" });
    expect(await refusal(mark(enced))).toMatchObject({ meta: { reason: "encrypted" } });
    const broken = enc(
      doc(["n"])
        .toString("latin1")
        .replace(/startxref\n\d+/, "startxref\n999999"),
    );
    expect(await refusal(mark(broken))).toMatchObject({ meta: { reason: "malformed" } });
    expect(await refusal(mark(enc("hello")))).toMatchObject({ code: "IPB-SEC-010" });
  });

  it("refuses bytes that are not the file's own, and stores nothing", async () => {
    const f = await put(doc(["n"]));
    const r = await refusal(adapter.watermark({ ...f, sha256: "0".repeat(64) }, "x", OUT));
    expect(r).toMatchObject({ code: "IPB-SEC-015", meta: { reason: "hash_mismatch" } });
  });

  it("refuses an empty, a long or a two-line text, and a prefix outside the tenant's", async () => {
    for (const t of ["", "  ", "x".repeat(PDF_MARK_MAX + 1), "a\nb", "a\u2028b"])
      expect(await refusal(mark(doc(["n"]), t))).toMatchObject({
        meta: { reason: "text_invalid" },
      });
    const f = await put(doc(["n"]));
    expect(await refusal(adapter.watermark(f, "x", "elsewhere"))).toMatchObject({
      meta: { reason: "output_prefix_invalid" },
    });
  });

  it("a hostile file ends at the worker's limits", async () => {
    const bomb = doc([`${" ".repeat(20 * 1024 * 1024)}n`]);
    expect(await refusal(mark(bomb))).toMatchObject({ code: "IPB-SEC-013" });
  });
});

describe("pdf-mark: PDF/A", () => {
  it("goes through the converter, and is unsupported without one", async () => {
    const f = await put(doc(["n"]));
    expect(adapter.descriptor.capabilities?.toPdfA).toBe("unsupported");
    expect(await refusal(adapter.toPdfA(f, OUT))).toMatchObject({
      meta: { reason: "unsupported" },
    });
    const seen: number[] = [];
    const pdf = doc([text("converted")]);
    const with_ = new PdfMarker({
      storage,
      font,
      converter: { convertPdf: async (b) => (seen.push(b.length), pdf) },
    });
    expect(with_.descriptor.capabilities?.toPdfA).toBeUndefined();
    const out = await with_.toPdfA(f, OUT);
    expect(out.sha256).toBe(sha256Hex(pdf));
    expect(seen).toHaveLength(1);
  });
});
