// `.docx` to ODT (PR-UDF-094; R1-D-755): what the converter refuses and how it ends, with small
// programs in the place of LibreOffice, which runs for real in the contract test beside this one.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { odtProblems, SofficeOdtConverter } from "../soffice.js";

const require = createRequire(import.meta.url);
const PizZip = require("pizzip") as new (d?: Uint8Array) => {
  file(name: string, data: string): unknown;
  file(name: string): { asText(): string };
  generate(o: { type: "nodebuffer"; compression?: "STORE" }): Buffer;
};
const docx = (text: string, extra: Record<string, string> = {}) => {
  const z = new PizZip();
  z.file(
    "word/document.xml",
    `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
  );
  for (const [k, v] of Object.entries(extra)) z.file(k, v);
  return new Uint8Array(z.generate({ type: "nodebuffer" }));
};
const odt = (text: string) => {
  const z = new PizZip();
  z.file("mimetype", "application/vnd.oasis.opendocument.text");
  const t = text.replace("&", "&amp;");
  z.file(
    "content.xml",
    `<office:document-content><office:body><office:text><text:p>${t}</text:p></office:text></office:body></office:document-content>`,
  );
  return new Uint8Array(z.generate({ type: "nodebuffer", compression: "STORE" }));
};
const edited = (
  from: Uint8Array,
  edit: (xml: string) => string,
  extra: Record<string, string> = {},
) => {
  const z = new PizZip(from);
  z.file("content.xml", edit(z.file("content.xml").asText()));
  for (const [k, v] of Object.entries(extra)) z.file(k, v);
  return new Uint8Array(z.generate({ type: "nodebuffer", compression: "STORE" }));
};

const root = mkdtempSync(join(tmpdir(), "soffice-test-"));
const work = join(root, "work");
const program = join(root, "soffice");
const made = join(root, "made.odt");
const seen = join(root, "seen");
const LETTER = "Dear A &amp; B, ₹1,00,000 is due.";
const as = (body: string) => {
  writeFileSync(program, `#!/bin/sh\n${body}\n`);
  chmodSync(program, 0o755);
};
const converter = (o: object = {}) =>
  new SofficeOdtConverter({ enabled: () => true, command: [program], workDir: work, ...o });

beforeEach(() => {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work);
  writeFileSync(made, odt("Dear A & B, ₹1,00,000 is due."));
  as(`env > ${seen}; echo "$@" >> ${seen}; cp ${made} out/document.odt`);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("SofficeOdtConverter", () => {
  it("gives back the converted file, and nothing of the run stays", async () => {
    const out = await converter().convertDocxToOdt(docx(LETTER));
    expect(Buffer.from(out).equals(readFileSync(made))).toBe(true);
    expect(readdirSync(work)).toEqual([]);
    const s = readFileSync(seen, "utf8");
    // No variable of the worker reaches the program: they may hold secrets.
    expect(s).not.toMatch(/IPB_|npm_|VITEST/);
    expect(s).toContain("-env:UserInstallation=file://");
  });

  it("is off until its setting is on", async () => {
    await expect(
      converter({ enabled: () => false }).convertDocxToOdt(docx(LETTER)),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "switched_off" } });
  });

  it("opens no file with a macro, and none that is no .docx", async () => {
    const c = converter();
    await expect(
      c.convertDocxToOdt(docx(LETTER, { "word/vbaProject.bin": "x" })),
    ).rejects.toMatchObject({ meta: { reason: "template_unsafe" } });
    await expect(c.convertDocxToOdt(new Uint8Array([1, 2]))).rejects.toMatchObject({
      meta: { reason: "not_a_docx" },
    });
    await expect(converter({ maxBytes: 10 }).convertDocxToOdt(docx(LETTER))).rejects.toMatchObject({
      meta: { reason: "too_large" },
    });
  });

  it.each([
    ["exit 3", "failed"],
    ["true", "no_result"],
    ["echo hello > out/document.odt", "bad_result"],
    ["sleep 30 & sleep 30", "timeout"],
  ])("a run that ends with %j is refused as %s and cleaned up", async (body, reason) => {
    as(body);
    const started = Date.now();
    await expect(
      converter({ timeoutMs: 400 }).convertDocxToOdt(docx(LETTER)),
    ).rejects.toMatchObject({ code: "IPB-PORT-002", meta: { reason } });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(readdirSync(work)).toEqual([]);
  });

  it("says so when LibreOffice is not there", async () => {
    await expect(
      converter({ command: [join(root, "nowhere")] }).convertDocxToOdt(docx(LETTER)),
    ).rejects.toMatchObject({ meta: { reason: "not_started" } });
  });
});

describe("reading an ODT back", () => {
  const good = odt("Dear A & B, ₹1,00,000 is due.");
  it("accepts what holds every word of the letter", () => {
    expect(odtProblems(good, docx(LETTER))).toEqual([]);
  });
  it.each([
    ["a lost character", odt("Dear A & B, ₹1,00,00 is due."), "text_missing"],
    ["a macro", edited(good, (x) => x, { "Basic/Standard/a.xml": "x" }), "macro"],
    [
      "a picture from outside",
      edited(good, (x) =>
        x.replace(
          "</office:text>",
          '<draw:image xlink:href="https://example.invalid/a.png"/></office:text>',
        ),
      ),
      "outside_file",
    ],
    [
      "a picture behind a shape, from a file",
      edited(good, (x) =>
        x.replace(
          "<office:body>",
          "<office:styles><draw:fill-image xlink:href='file:///a.png'/></office:styles><office:body>",
        ),
      ),
      "outside_file",
    ],
    [
      "a program for an event",
      edited(good, (x) =>
        x.replace("<office:body>", "<office:scripts><script:event-listener/></office:scripts>$&"),
      ),
      "macro",
    ],
    ["a PDF", new Uint8Array(Buffer.from("%PDF-1.7")), "not_a_zip"],
    ["a .docx", docx(LETTER), "not_an_odt"],
  ])("refuses %s", (_n, file, problem) => {
    expect(odtProblems(file, docx(LETTER))).toContain(problem);
  });

  describe("headers, footers and notes", () => {
    const w = (name: string, x: string) => `<w:${name} xmlns:w="w">${x}</w:${name}>`;
    const run = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
    const page =
      '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
    const letter = (section = "") => {
      const z = new PizZip(
        docx(LETTER, {
          "word/header1.xml": w("hdr", run("Registered office Q") + page),
          "word/header2.xml": w("hdr", run("Zebra")),
          "word/footnotes.xml": w(
            "footnotes",
            `<w:footnote w:id="1">${run("Xylophone")}</w:footnote><w:footnote w:id="2">${run("%%")}</w:footnote>`,
          ),
          "word/_rels/document.xml.rels":
            '<Relationships><Relationship Id="r1" Type="x/header" Target="header1.xml"/><Relationship Id="r2" Type="x/header" Target="/word/header2.xml"/></Relationships>',
        }),
      );
      z.file(
        "word/document.xml",
        z
          .file("word/document.xml")
          .asText()
          .replace(
            "</w:body>",
            `<w:p><w:r><w:footnoteReference w:id="1"/></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="r1"/><w:headerReference w:type="first" r:id="r2"/>${section}</w:sectPr></w:body>`,
          ),
      );
      return new Uint8Array(z.generate({ type: "nodebuffer" }));
    };
    const made = (header: string, note: string) =>
      edited(good, (x) => x.replace("</office:text>", `<text:p>${note}</text:p></office:text>`), {
        "styles.xml": `<office:document-styles><style:header>${header}</style:header></office:document-styles>`,
      });

    it("have to be there; a page number may differ, and a header that is not shown may be left out", () => {
      expect(odtProblems(made("Registered office Q 1", "Xylophone"), letter())).toEqual([]);
    });
    it.each([
      ["a header", made("Registered office", "Xylophone"), letter()],
      ["a note", made("Registered office Q", ""), letter()],
      ["a first page's header", made("Registered office Q", "Xylophone"), letter("<w:titlePg/>")],
    ])("refuses the loss of %s", (_n, file, from) => {
      expect(odtProblems(file, from)).toEqual(["text_missing"]);
    });
  });
});
