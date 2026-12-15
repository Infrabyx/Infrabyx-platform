// @IPB-09-AT-.. untrusted input: checklist definitions drafted from a filed .docx (PR-FBX-68,
// PR-UDF-096; batch 5 plan (a); R1-D-449). The filed AA-A01 checklist drafts to a valid definition
// that keeps the file's SHA-256; hostile and wrong files are refused, never drafted in part.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "@infrabyx/crypto";
import { toDocx, writeZip } from "@infrabyx/export";
import { ChecklistDefinition } from "./checklist.js";
import { CHECKLIST_DOCX_MAX_ROWS, draftChecklistFromDocx } from "./checklist-docx.js";

const FILED = new URL(
  "../../../docs/regulatory-templates/Templates/NBFC Policies/Account Aggregator/Annexures/AA-A01 FIP and FIU Onboarding Checklist.docx",
  import.meta.url,
);
const meta = { code: "AA-A01", title: "FIP and FIU onboarding", version: "1.0.0" };
const fail = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    const x = e as { code?: string; meta?: { reason?: string }; name?: string };
    return x.meta?.reason ? `${x.code}:${x.meta.reason}` : (x.code ?? x.name);
  }
  return null;
};
const sheet = (rows: string[][], header = ["Sr.", "Check", "Done (Y/N)", "Remarks"]) =>
  toDocx({ blocks: [{ type: "table", header, rows }] });

describe("draftChecklistFromDocx (PR-FBX-68, PR-UDF-096)", () => {
  it("drafts the filed AA-A01 checklist, its source the file's SHA-256", () => {
    const bytes = new Uint8Array(readFileSync(FILED));
    const { draft, source, skipped } = draftChecklistFromDocx(bytes, {
      ...meta,
      name: "AA-A01 FIP and FIU Onboarding Checklist.docx",
    });
    expect(ChecklistDefinition.parse(draft)).toEqual(draft);
    expect(source).toEqual({
      sha256: sha256Hex(bytes),
      name: "AA-A01 FIP and FIU Onboarding Checklist.docx",
    });
    expect(draft.source).toEqual(source);
    expect(draft.items.length).toBeGreaterThan(5);
    expect(draft.items[0]!.id).toBe("I-1");
    expect(draft.items.every((i) => i.evidenceRequired === false && i.text.length > 0)).toBe(true);
    expect(skipped).toBeGreaterThanOrEqual(0);
  });

  it("matches the header loosely, numbers rows by Sr., skips blank rows and keeps ids unique", () => {
    const bytes = sheet(
      [
        ["1.", "Board approval", "", ""],
        ["", "", "", ""],
        ["3", "Policy filed", "", ""],
        ["a", "Unnumbered", "", ""],
        ["3", "Repeated number", "", ""],
      ],
      ["SR", "check.", " Done  (Y/N) ", "remarks"],
    );
    const { draft, skipped } = draftChecklistFromDocx(bytes, meta);
    expect(draft.items.map((i) => [i.id, i.text])).toEqual([
      ["I-1", "Board approval"],
      ["I-3", "Policy filed"],
      ["I-3b", "Unnumbered"],
      ["I-3bb", "Repeated number"],
    ]);
    expect(skipped).toBe(1);
    expect(draft.source?.name).toBeUndefined();
  });

  it("refuses a document without the checklist table, never drafting part of it", () => {
    expect(fail(() => draftChecklistFromDocx(sheet([["1", "x"]], ["No.", "Item"]), meta))).toBe(
      "IPB-SEC-010:no_checklist_table",
    );
    expect(
      fail(() =>
        draftChecklistFromDocx(toDocx({ blocks: [{ type: "paragraph", runs: ["text"] }] }), meta),
      ),
    ).toBe("IPB-SEC-010:no_checklist_table");
    // Every row blank: no items, so not a valid definition.
    expect(fail(() => draftChecklistFromDocx(sheet([["", "", "", ""]]), meta))).toBe(
      "IPB-SEC-010:draft_invalid",
    );
    expect(
      fail(() => draftChecklistFromDocx(sheet([["1", "x", "", ""]]), { ...meta, code: "bad" })),
    ).toBe("IPB-SEC-010:draft_invalid");
  });

  it("refuses more than 2,000 rows, an entity bomb and a file that is not a document", () => {
    const many = Array.from({ length: CHECKLIST_DOCX_MAX_ROWS + 1 }, (_, i) => [
      String(i + 1),
      `Check ${i + 1}`,
      "",
      "",
    ]);
    expect(fail(() => draftChecklistFromDocx(sheet(many), meta))).toBe("IPB-SEC-013:limit");
    const bomb = `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaa">]><w:document xmlns:w="w"><w:body/></w:document>`;
    expect(
      fail(() =>
        draftChecklistFromDocx(writeZip(new Map([["word/document.xml", Buffer.from(bomb)]])), meta),
      ),
    ).toBe("IPB-SEC-012:active");
    expect(fail(() => draftChecklistFromDocx(Buffer.from("plain text"), meta))).toBe(
      "IPB-SEC-010:malformed",
    );
    expect(
      fail(() => draftChecklistFromDocx(sheet([["1", "x", "", ""]]), { ...meta, name: "" })),
    ).toBe("RangeError");
  });
});
