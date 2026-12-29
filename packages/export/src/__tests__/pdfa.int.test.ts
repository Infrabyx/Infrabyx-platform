// PDF/A-2b of `toPdf`, checked by veraPDF (PR-FBX-52, R1-D-248; IPB-06-26). The contract
// Finbyx's statutory statements need (master prompt Part 7C AC3.1 step 6): the same statement
// renders to the same bytes twice, in this process and in another one, and the file passes the
// veraPDF PDF/A-2b profile; titled documents with `pdfua` also pass the PDF/UA-1 profile. veraPDF
// runs from the pinned image (TEST_IMAGES.verapdf) with no network, no capabilities, a read-only
// root and the PDFs mounted read-only, its JVM with the CVE-2026-114938 flag (R1-D-192).
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { PdfMarker, PdfTextExtractor } from "@infrabyx/connectors/pdf";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { FakeFileScan, MemoryStorage, TEST_IMAGES, withJvmMitigation } from "@infrabyx/testing";
import { toPdf, type PdfDocument, type PdfOptions } from "../pdf.js";
import { pdfMarkPlan } from "../pdf-mark.js";

const T = new Date("2026-11-04T00:00:00Z");
const OPTS: PdfOptions = { created: T, creator: "Infrabyx", pdfa: "2b", lang: "en-IN" };
const UA: PdfOptions = { ...OPTS, pdfua: true };

/** A statement shaped like a statutory one: every block type, links, a table over several pages. */
const STATEMENT: PdfDocument = {
  title: "Statement of account",
  blocks: [
    { type: "heading", level: 1, text: "Statement of account" },
    {
      type: "paragraph",
      runs: [
        "Period 1 April 2026 to 30 September 2026. Amounts in ",
        { text: "rupees (₹)", bold: true },
        "; see ",
        { text: "the schedule of charges", href: "https://example.com/charges" },
        " and ",
        { text: "the grievance policy", italic: true, href: "https://example.com/grievance" },
        ".",
      ],
    },
    { type: "heading", level: 2, text: "Summary" },
    {
      type: "bulletList",
      items: [
        ["Opening balance ₹1,25,000.00"],
        { runs: ["Charges"], items: [["Processing fee ₹500.00"], ["Late fee ₹0.00"]] },
        [{ text: "Closing balance ₹98,250.00", bold: true, underline: true }],
      ],
    },
    { type: "heading", level: 2, text: "Transactions" },
    {
      type: "table",
      header: ["Date", "Particulars", "Debit", "Credit", "Balance"],
      rows: Array.from({ length: 120 }, (_, i) => [
        `2026-${String(4 + Math.floor(i / 20)).padStart(2, "0")}-${String(1 + (i % 20)).padStart(2, "0")}`,
        i % 3 === 0 ? "EMI → principal and interest" : "Interest accrued",
        i % 3 === 0 ? "" : "₹812.40",
        i % 3 === 0 ? "₹4,200.00" : "",
        `₹${(125000 - i * 224).toLocaleString("en-IN")}.00`,
      ]),
    },
    { type: "pageBreak" },
    { type: "heading", level: 2, text: "Notes" },
    {
      type: "numberedList",
      items: [["Interest is charged at the agreed rate."], ["Report errors within 30 days."]],
    },
    { type: "paragraph", runs: [] },
  ],
};

/** 12 by 4 dots of one red. */
const JPEG =
  "/9j/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAAEAAwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAwX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCMAKi//9k=";

const work = mkdtempSync(join(tmpdir(), "ipb-pdfa-int-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
let runs = 0;

/** veraPDF on the files, one profile; the text report, one line per file (and failed rules). */
function verapdf(flavour: "2b" | "ua1", files: Record<string, Buffer>) {
  const dir = join(work, `run${++runs}`);
  mkdirSync(dir, { recursive: true });
  // The image runs as its own user (uid 100): the files must be readable by others.
  chmodSync(dir, 0o755);
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(join(dir, name), bytes);
    chmodSync(join(dir, name), 0o644);
  }
  const env = Object.entries(withJvmMitigation("verapdf")).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const r = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--read-only",
      "--tmpfs",
      "/tmp",
      ...env,
      "-v",
      `${dir}:/data:ro`,
      TEST_IMAGES.verapdf.image,
      "--flavour",
      flavour,
      "--format",
      "text",
      "-v",
      ...Object.keys(files).map((f) => `/data/${f}`),
    ],
    { encoding: "utf8", timeout: 300_000 },
  );
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const expectPass = (flavour: "2b" | "ua1", files: Record<string, Buffer>) => {
  const r = verapdf(flavour, files);
  for (const name of Object.keys(files)) expect(r.out).toContain(`PASS /data/${name} ${flavour}`);
  expect(r.out, r.out).not.toContain("FAIL");
  expect(r.status, r.out).toBe(0);
};

describe("toPdf PDF/A-2b: byte-identical renders that veraPDF accepts (PR-FBX-52)", () => {
  it("renders the same statement to the same bytes twice, and in another process", () => {
    const first = toPdf(STATEMENT, UA);
    const second = toPdf(STATEMENT, UA);
    expect(second.equals(first)).toBe(true);
    // The built package in a fresh Node process (test:int runs after the build).
    const dist = new URL("../../dist/index.js", import.meta.url).href;
    const script =
      `import { toPdf } from ${JSON.stringify(dist)};` +
      "const [doc, o] = JSON.parse(process.argv[1]); o.created = new Date(o.created);" +
      'process.stdout.write(toPdf(doc, o).toString("base64"));';
    const out = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", script, JSON.stringify([STATEMENT, UA])],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    expect(Buffer.from(out, "base64").equals(first)).toBe(true);
  });

  it("passes veraPDF's PDF/A-2b profile: the statement, a document without title or links, an empty one", () => {
    expectPass("2b", {
      "statement.pdf": toPdf(STATEMENT, OPTS),
      "statement-ua.pdf": toPdf(STATEMENT, UA),
      "plain-text.pdf": toPdf(
        { blocks: [{ type: "paragraph", runs: ["Arrows ← ↑ → ↓ and ₹ only, no title."] }] },
        { pdfa: "2b" },
      ),
      "empty.pdf": toPdf({ blocks: [] }, { pdfa: "2b" }),
    });
  });

  it("PR-LD-62: passes both profiles when the code of a title is written in pieces", () => {
    const pdf = Array.from({ length: 90 }, (_, i) =>
      toPdf({ ...STATEMENT, title: `File ${10 + i}` }, UA),
    ).find((b) => /\/Title <FEFF0046 {2}/.test(b.toString("latin1")))!;
    expectPass("2b", { "pieces.pdf": pdf });
    expectPass("ua1", { "pieces.pdf": pdf });
  });

  it("passes veraPDF's PDF/UA-1 profile with pdfua (IPB-06-26)", () => {
    expectPass("ua1", { "statement-ua.pdf": toPdf(STATEMENT, UA) });
  });

  it("passes both profiles in the drawing of IBM Plex Sans (R1-D-698)", () => {
    const pdf = toPdf(STATEMENT, { ...UA, look: { face: "plex" } });
    expectPass("2b", { "plex.pdf": pdf });
    expectPass("ua1", { "plex.pdf": pdf });
  });

  it("passes both profiles with running headers and footers as pagination artifacts (PR-LDC-72)", () => {
    const running: PdfOptions = {
      ...UA,
      header: { left: "Statement of account", right: "Loan 0001" },
      footer: { left: "Printed 2 Dec 2026 14:05 IST", right: "Page {page} of {pages}" },
    };
    const files = { "statement-running.pdf": toPdf(STATEMENT, running) };
    expectPass("2b", files);
    expectPass("ua1", files);
  });

  it("PR-UDF-156, PR-LD-43: passes both profiles with serifs, a colour and a logo that is partly clear", () => {
    const alt = "Example Limited";
    const look = { face: "serif" as const, textSize: 12, lineSpacing: 1.5, colour: "#7a1f2b" };
    // 60 by 20 dots with an alpha channel; the checksums of the parts are not read.
    const part = (kind: string, body: Buffer) => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length);
      return Buffer.concat([size, Buffer.from(kind, "latin1"), body, Buffer.alloc(4)]);
    };
    const row = [0, ...Array.from({ length: 60 }, (_, x) => [122, 31, 43, x * 4]).flat()];
    const png = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      part("IHDR", Buffer.from([0, 0, 0, 60, 0, 0, 0, 20, 8, 6, 0, 0, 0])),
      part("IDAT", deflateSync(Buffer.from(Array(20).fill(row).flat()))),
    ]);
    const jpeg = Buffer.from(JPEG, "base64");
    const files = {
      "look-png.pdf": toPdf(STATEMENT, { ...UA, look: { ...look, logo: { bytes: png, alt } } }),
      "look-jpeg.pdf": toPdf(STATEMENT, { ...UA, look: { ...look, logo: { bytes: jpeg, alt } } }),
      // PR-LDC-90: a cover page, statuses, a page that lies across, the logo in each head.
      "look-report.pdf": toPdf(
        {
          title: "Compliance report",
          blocks: [
            { type: "cover", title: "Compliance report", subtitle: "Board", lines: [alt] },
            { type: "heading", level: 1, text: "Compliance report" },
            { type: "status", tone: "good", word: "Compliant", note: "41 of 44" },
            { type: "status", tone: "attention", word: "Due soon" },
            { type: "status", tone: "problem", word: "Overdue" },
            { type: "status", tone: "open", word: "Not started" },
            { type: "pageBreak", orientation: "landscape" },
            {
              type: "table",
              header: ["Item", "Due"],
              rows: Array.from({ length: 60 }, (_, i) => [`Item ${i + 1}`, "31-12-2026"]),
            },
          ],
        },
        {
          ...UA,
          header: { left: alt, right: "Confidential" },
          footer: { right: "Page {page} of {pages}" },
          look: { ...look, headerFill: "#f3dfe2", logo: { bytes: png, alt, on: "every" } },
        },
      ),
    };
    expectPass("2b", files);
    expectPass("ua1", files);
  });

  it("PR-UDF-162: passes both profiles with QR codes and their captions", () => {
    const qr = toPdf(
      {
        title: "Tax invoice",
        blocks: [
          { type: "heading", level: 1, text: "Tax invoice" },
          { type: "qr", text: "aZ0-_.".repeat(170), caption: "Signed code of the invoice portal" },
          { type: "qr", text: "https://example.in/i/1", alt: "Address of the invoice", points: 60 },
        ],
      },
      UA,
    );
    expectPass("2b", { "qr.pdf": qr });
    expectPass("ua1", { "qr.pdf": qr });
  });

  it("PR-UDF-139: a copy marked by the pdf-mark adapter still passes both profiles", async () => {
    const storage = new MemoryStorage();
    const marker = new PdfMarker({ storage, font: pdfMarkPlan });
    const reader = new PdfTextExtractor({ storage });
    const line =
      "Copy for A*** B*** · 24 Dec 2026 · verify the original at https://example.com → ₹";
    const bytes = toPdf(STATEMENT, UA);
    const file = {
      storageKey: `tenant/tnt_a/statements/${ulid()}.pdf`,
      sha256: sha256Hex(bytes),
    };
    await storage.put(file.storageKey, bytes, {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/pdf",
    });
    const copy = await marker.watermark(file, line, "tenant/tnt_a/copies");
    const scan = await new FakeFileScan(storage).scan(copy);
    const { pages } = await reader.extractText({ file: copy, scan });
    expect(pages.length).toBeGreaterThan(2);
    for (const p of pages) expect(p.text).toContain(line);
    const files = { "copy.pdf": Buffer.from((await storage.get(copy.storageKey)).body) };
    expectPass("2b", files);
    expectPass("ua1", files);
  });

  it("and veraPDF does reject the plain PDF 1.7 output (no metadata, no output intent)", () => {
    const r = verapdf("2b", { "plain.pdf": toPdf(STATEMENT, { created: T }) });
    expect(r.out, r.out).toContain("FAIL /data/plain.pdf 2b");
    expect(r.out).toContain("6.6.2.1-1");
    expect(r.status).not.toBe(0);
  });
});
