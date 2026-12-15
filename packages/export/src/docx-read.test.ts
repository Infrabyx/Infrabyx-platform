// @IPB-09-AT-.. untrusted input: the bounded .docx table reader (PR-FBX-68, PR-UDF-096; R1-D-449;
// threat model §3.240). Tables back from a document, and every hostile shape refused.
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readDocxTables } from "./docx-read.js";
import { toDocx } from "./docx.js";
import { writeZip } from "./zip.js";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
  return null;
};

const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const doc = (body: string, extra: Record<string, string | Uint8Array> = {}) =>
  writeZip(
    new Map(
      Object.entries({
        "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
        "word/document.xml": `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
        ...extra,
      }).map(([k, v]) => [k, typeof v === "string" ? Buffer.from(v) : v]),
    ),
  );
const tc = (text: string, props = "") =>
  `<w:tc>${props ? `<w:tcPr>${props}</w:tcPr>` : ""}<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:tc>`;
const tr = (...cells: string[]) => `<w:tr>${cells.join("")}</w:tr>`;
const tbl = (...rows: string[]) => `<w:tbl>${rows.join("")}</w:tbl>`;

const FILED = new URL(
  "../../../docs/regulatory-templates/Templates/NBFC Policies/Account Aggregator/Annexures/AA-A01 FIP and FIU Onboarding Checklist.docx",
  import.meta.url,
);

describe("readDocxTables (PR-FBX-68, PR-UDF-096)", () => {
  it("reads back the tables toDocx writes, header first", () => {
    const bytes = toDocx({
      blocks: [
        { type: "paragraph", runs: ["Before the table"] },
        {
          type: "table",
          header: ["Sr.", "Check", "Done (Y/N)", "Remarks"],
          rows: [
            ["1", "Board approval & policy", "", ""],
            ["2", "FIU registration <with> the AA", "", ""],
          ],
        },
      ],
    });
    const [t, ...rest] = readDocxTables(bytes);
    expect(rest).toEqual([]);
    expect(t!.rows.map((r) => r.cells)).toEqual([
      ["Sr.", "Check", "Done (Y/N)", "Remarks"],
      ["1", "Board approval & policy", "", ""],
      ["2", "FIU registration <with> the AA", "", ""],
    ]);
    expect(t!.rows.every((r) => !r.merged)).toBe(true);
  });

  it("reads the filed AA-A01 checklist's table", () => {
    const tables = readDocxTables(new Uint8Array(readFileSync(FILED)));
    const t = tables.find((x) => x.rows[0]?.cells.join("|").includes("Done (Y/N)"));
    expect(t).toBeDefined();
    expect(t!.rows[0]!.cells.map((c) => c.trim())).toEqual([
      "Sr.",
      "Check",
      "Done (Y/N)",
      "Remarks",
    ]);
    expect(t!.rows.length).toBeGreaterThan(5);
    for (const r of t!.rows.slice(1)) expect(r.cells[1]!.length).toBeGreaterThan(0);
  });

  it("joins runs and paragraphs, keeps tabs and breaks, and flags merged rows", () => {
    const body = tbl(
      tr(
        tc("a"),
        `<w:tc><w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>x</w:t></w:r><w:r><w:tab/><w:t>y</w:t></w:r></w:p><w:p><w:r><w:t>z</w:t><w:br/><w:t>w</w:t></w:r></w:p></w:tc>`,
      ),
      tr(tc("spans", `<w:gridSpan w:val="2"/>`)),
      tr(tc("top", `<w:vMerge w:val="restart"/>`), tc("b")),
      tr(tc("", `<w:vMerge/>`), tc("c")),
    );
    const [t] = readDocxTables(doc(body));
    expect(t!.rows.map((r) => [r.cells, r.merged])).toEqual([
      [["a", "x\ty\nz\nw"], false],
      [["spans"], true],
      [["top", "b"], false],
      [["", "c"], true],
    ]);
  });

  it("adds a nested table's text to its cell and returns top-level tables only", () => {
    const inner = tbl(tr(tc("inner")));
    const body =
      tbl(tr(`<w:tc><w:p><w:r><w:t>outer</w:t></w:r></w:p>${inner}</w:tc>`)) +
      tbl(tr(tc("second")));
    const tables = readDocxTables(doc(body));
    expect(tables).toHaveLength(2);
    expect(tables[0]!.rows[0]!.cells).toEqual(["outer\ninner"]);
    expect(tables[1]!.rows[0]!.cells).toEqual(["second"]);
  });

  it("refuses a DOCTYPE or an entity declaration (no expansion)", () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE w [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><w:document ${W}><w:body>${tbl(tr(tc("&b;")))}</w:body></w:document>`;
    const bytes = writeZip(new Map([["word/document.xml", Buffer.from(bomb)]]));
    expect(code(() => readDocxTables(bytes))).toBe("IPB-SEC-012");
    expect(code(() => readDocxTables(doc(tbl(tr(tc("&ext;"))))))).toBe("IPB-SEC-010");
  });

  it("refuses a macro project, a ZIP bomb and a file that is not a document", () => {
    expect(code(() => readDocxTables(doc("", { "word/vbaProject.bin": Buffer.from("x") })))).toBe(
      "IPB-SEC-012",
    );
    // A part that inflates more than 200 times its compressed size.
    const zeros = Buffer.alloc(4 * 1024 * 1024);
    const bomb = writeZip(new Map([["word/document.xml", zeros]]));
    expect(deflateRawSync(zeros).length * 200).toBeLessThan(zeros.length);
    expect(code(() => readDocxTables(bomb))).toBe("IPB-SEC-013");
    expect(code(() => readDocxTables(Buffer.from("not a zip at all, just text")))).toBe(
      "IPB-SEC-010",
    );
    expect(code(() => readDocxTables(writeZip(new Map([["a.txt", Buffer.from("x")]]))))).toBe(
      "IPB-SEC-010",
    );
    expect(code(() => readDocxTables(doc("<w:tbl><w:tr>")))).toBe("IPB-SEC-010");
  });

  it("refuses too many rows, cells, tables or characters", () => {
    const rows = Array.from({ length: 6 }, (_, i) => tr(tc(String(i)))).join("");
    expect(code(() => readDocxTables(doc(`<w:tbl>${rows}</w:tbl>`), { maxRows: 5 }))).toBe(
      "IPB-SEC-013",
    );
    expect(
      code(() => readDocxTables(doc(tbl(tr(tc("a"), tc("b"), tc("c")))), { maxColumns: 2 })),
    ).toBe("IPB-SEC-013");
    expect(
      code(() => readDocxTables(doc(tbl(tr(tc("a"))) + tbl(tr(tc("b")))), { maxTables: 1 })),
    ).toBe("IPB-SEC-013");
    expect(code(() => readDocxTables(doc(tbl(tr(tc("x".repeat(11))))), { maxCellChars: 10 }))).toBe(
      "IPB-SEC-013",
    );
    expect(code(() => readDocxTables(doc(""), { maxFileBytes: 10 }))).toBe("IPB-SEC-013");
  });
});
