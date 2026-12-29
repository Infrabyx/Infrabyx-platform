// The check of a `.docx` before it is opened (R1-D-766): the same finding, however the XML is written.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/testing";
import { DocxtemplaterDocgen } from "../docxtemplater.js";
import { templateSafetyProblems, type OoxmlZip } from "../template-safety.js";

const PizZip = createRequire(import.meta.url)("pizzip") as new (d?: Uint8Array) => OoxmlZip & {
  file(name: string, data: string | Uint8Array): unknown;
  generate(o: { type: "nodebuffer" }): Buffer;
};
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const doc = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`;
const rels = (inner: string) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
const TYPES = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;

function docx(parts: Record<string, string | Uint8Array>) {
  const z = new PizZip();
  const all = {
    "[Content_Types].xml": TYPES,
    "_rels/.rels": rels(
      `<Relationship Id="r1" Type="${REL}/officeDocument" Target="word/document.xml"/>`,
    ),
    "word/document.xml": doc("<w:p/>"),
    ...parts,
  };
  for (const [n, d] of Object.entries(all)) z.file(n, d);
  return z;
}
const problems = (parts: Record<string, string | Uint8Array>) =>
  templateSafetyProblems(new PizZip(docx(parts).generate({ type: "nodebuffer" }))).join("; ");
const body = (xml: string) => problems({ "word/document.xml": doc(xml) });
const relations = (inner: string) => problems({ "word/_rels/document.xml.rels": rels(inner) });
const char = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const instr = (t: string) => `<w:r><w:instrText xml:space="preserve">${t}</w:instrText></w:r>`;

describe("templateSafetyProblems", () => {
  it("finds what is loaded from outside in every spelling of a relationship", () => {
    const image = `${REL}/image`;
    for (const r of [
      `<Relationship Id="a" Type="${image}" Target="https://a.example/i.png" TargetMode="External"/>`,
      `<Relationship Id='a' Type='${image}' Target='file:///i.png' TargetMode='External'/>`,
      `<Relationship Id="a" Type="${image}" Target="i.png" TargetMode = "Ext&#101;rnal" ></Relationship>`,
      `<p:Relationship xmlns:p="x" Id="a" Type="${image}" Target="i.png" TargetMode="External"/>`,
      `<Relationship Id="a" Type="${REL}/hyperlink" Target="http://a.example" TargetMode="External"/>`,
    ])
      expect(relations(r), r).toMatch(/an external (image|hyperlink)/);
    for (const target of ["file:///i.png", "//a.example/i.png", "\\\\a\\i.png"])
      expect(relations(`<Relationship Id="a" Type="${image}" Target="${target}"/>`)).toMatch(
        /an address outside/,
      );
    for (const kind of ["aFChunk", "afchunk", "oleObject", "attachedTemplate", "control"])
      expect(relations(`<Relationship Id='a' Type='${REL}/${kind}' Target='x'/>`)).toMatch(
        /relationship/,
      );
    // Whatever the part is called.
    expect(
      problems({
        "word/other.bin": ` ${rels(`<Relationship Type="${image}" Target="x" TargetMode="External"/>`)}`,
      }),
    ).toMatch(/an external image/);
  });

  it("finds a field however its instruction is cut", () => {
    for (const xml of [
      char("begin") + instr("INCLUDE") + instr("TEXT x") + char("end"),
      char("begin") + instr("INCLUDETEX&#84; x") + char("end"),
      char("begin") + instr("INCLUDE<!-- -->PICTURE x") + char("end"),
      char("begin") + instr("<![CDATA[DDEAUTO]]> x") + char("end"),
      char("begin") + instr("INCLUDE") + instr("TEXT x"),
      instr("INCLUDE") + instr("TEXT x"),
      char("begin") + instr("RD x") + char("end"),
      `<w:p><w:fldSimple w:instr='INCLUDETEXT x'/></w:p>`,
      `<z:p xmlns:z="${W}"><z:r><z:instrText>DATABASE</z:instrText></z:r></z:p>`,
    ])
      expect(body(xml), xml).toMatch(/ field/);
    expect(
      body(
        char("begin") +
          char("begin") +
          instr("QUOTE INCLUDE") +
          char("end") +
          instr("TEXT x") +
          char("end"),
      ),
    ).toMatch(/named by another field/);
  });

  it("finds an import, a picture from an address and a drawing that loads something", () => {
    expect(body(`<q:altChunk xmlns:q="${W}"/>`)).toMatch(/altChunk/);
    expect(body(`<v:imagedata xmlns:v="urn:v" src="file:///i.png"/>`)).toMatch(/from an address/);
    const svg = (x: string) =>
      problems({ "word/media/a.svg": `<svg xmlns="http://www.w3.org/2000/svg">${x}</svg>` });
    for (const x of [
      `<image href="https://a.example/i.png"/>`,
      `<rect style="fill:url(https://a.example/#a)"/>`,
      `<style>@import "a.css";</style>`,
    ])
      expect(svg(x), x).toMatch(/loads something/);
    expect(
      svg(`<use href="#a"/><rect fill="url(#a)"/><image href="data:image/png;base64,AA"/>`),
    ).toBe("");
  });

  it("refuses a part that programs may read differently", () => {
    const utf16 = new Uint8Array(Buffer.from(`\ufeff${doc("<w:p/>")}`, "utf16le"));
    for (const part of [
      utf16,
      utf16.subarray(2),
      new Uint8Array([...new TextEncoder().encode(doc("")), 0xff]),
      doc("<w:p>"),
      doc("<w:p a='1' b=2/>"),
      `<!DOCTYPE a [<!ENTITY x "y">]>${doc("&x;")}`,
      doc("").replace("UTF-8", "UTF-7"),
    ])
      expect(problems({ "word/document.xml": part })).toMatch(/cannot be checked/);
  });

  it("lets an ordinary letter pass", () => {
    expect(
      problems({
        "word/document.xml": `\ufeff${doc(
          `<!-- made by a program --><w:p>${char("begin")}${instr(" PAGE ")}${char("separate")}<w:r><w:t>1 &lt; 2 &amp; INCLUDETEXT</w:t></w:r>${char("end")}${char("begin")}${instr('HYPERLINK "https://a.example/x"')}${char("end")}</w:p>`,
        )}`,
        "word/_rels/document.xml.rels": rels(
          `<Relationship Id="a" Type="${REL}/image" Target="media/i.png"/><Relationship Id="b" Type="${REL}/hyperlink" Target="https://a.example/x?a=1&amp;b=2" TargetMode="External"/>`,
        ),
        "word/media/i.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      }),
    ).toBe("");
    // Every tenth of the filed templates; all of them were read when this check was written.
    const root = fileURLToPath(
      new URL("../../../../../docs/regulatory-templates/", import.meta.url),
    );
    const filed = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".docx"))
      .sort()
      .filter((_, i) => i % 10 === 0);
    expect(filed.length).toBeGreaterThan(20);
    for (const f of filed)
      expect(templateSafetyProblems(new PizZip(readFileSync(join(root, f)))), f).toEqual([]);
  });

  it("checks the filled document as well", async () => {
    const storage = new MemoryStorage();
    const file = docx({
      "word/document.xml": doc(
        `<w:p>${char("begin")}${instr("DDEA")}</w:p><w:p><w:r><w:t>{#rows}</w:t></w:r></w:p><w:p>${instr("X")}</w:p><w:p><w:r><w:t>{/rows}</w:t></w:r></w:p><w:p>${instr("UTO y")}${char("end")}</w:p>`,
      ),
    }).generate({ type: "nodebuffer" });
    const storageKey = `tenant/tnt_a/templates/${ulid()}.docx`;
    const sha256 = sha256Hex(file);
    await storage.put(storageKey, file, {
      bucketClass: "GENERAL",
      contentType: "application/octet-stream",
      sha256,
    });
    const t = { templateId: "a", version: "1", file: { storageKey, sha256 } };
    const docgen = new DocxtemplaterDocgen({
      storage,
      templates: { list: async () => [t], get: async () => t },
    });
    const render = (rows: object[]) =>
      docgen.render({
        templateId: "a",
        data: { rows },
        format: "docx",
        outputPrefix: "tenant/tnt_a/letters",
      });
    await expect(render([{}])).resolves.toBeTruthy();
    await expect(render([])).rejects.toMatchObject({ meta: { reason: "template_unsafe" } });
  });
});
