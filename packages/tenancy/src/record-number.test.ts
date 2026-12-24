// The form of a record number (PR-LD-06).
import { describe, expect, it } from "vitest";
import { formatRecordNumber, parseRecordNumber, RecordNumbers } from "./record-number.js";

describe("record numbers", () => {
  it("are written with at least six digits and read as a person types them", () => {
    const p = { product: "LD", kind: "DOC", year: 2026, serial: 123 };
    expect(formatRecordNumber(p)).toBe("LD-DOC-2026-000123");
    expect(formatRecordNumber({ ...p, serial: 12_345_678 })).toBe("LD-DOC-2026-12345678");
    for (const typed of [
      "LD-DOC-2026-000123",
      " ld-doc-2026-000123 ",
      "LD DOC 2026 000123",
      "LD – DOC – 2026 – 000123",
    ])
      expect(parseRecordNumber(typed), typed).toEqual(p);
    for (const bad of [
      "",
      "LD-DOC-2026-123",
      "LD-DOC-26-000123",
      "LD-DOC-2026-000000",
      "LD-DOC-2026-000123x",
      "LD-2026-000123",
    ])
      expect(parseRecordNumber(bad), bad).toBeNull();
    for (const serial of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => formatRecordNumber({ ...p, serial })).toThrow(RangeError);
  });

  it("refuse a wrong product, kind or sequence, and two kinds on one sequence", () => {
    const make = (product: string, sequences: Record<string, string>) => () =>
      new RecordNumbers({ product, sequences });
    expect(make("LD", { DOC: "core.doc_number" })).not.toThrow();
    expect(make("ld", { DOC: "core.doc_number" })).toThrow(/product code/);
    expect(make("LD", { doc: "core.doc_number" })).toThrow(/kind of record/);
    expect(make("LD", { DOC: "doc_number" })).toThrow(/sequence/);
    expect(make("LD", { DOC: "core.x; drop table y" })).toThrow(/sequence/);
    expect(make("LD", { DOC: "core.n", INV: "core.n" })).toThrow(/of its own/);
  });
});
