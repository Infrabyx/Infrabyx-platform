import { describe, expect, it } from "vitest";
import { ExportMapEntity, requiredMapBump, type ExportMap } from "@infrabyx/contracts/export";
import { attachmentMediaType, segment } from "./attachments.js";

describe("the name of a carried file (PR-LD-25)", () => {
  it.each([
    ["../../etc/passwd", ". . etc passwd"],
    ["C:\\temp\\a.pdf", "C temp a.pdf"],
    ["..", "Unnamed"],
    ["Offer..2026...pdf", "Offer.2026.pdf"],
    ["", "Unnamed"],
    ["CON.txt", "_CON.txt"],
    ["invoice\u202efdp.exe", "invoicefdp.exe"],
    ["a\u0000b\nc.pdf", "abc.pdf"],
    ["अनुबंध.pdf", "अनुबंध.pdf"],
  ])("%j becomes one plain segment", (name, want) => expect(segment(name, 80)).toBe(want));
  it("is cut to its length and keeps its extension", () => {
    const s = segment(`${"x".repeat(200)}.docx`, 60);
    expect(s).toHaveLength(60);
    expect(s.endsWith("x.docx")).toBe(true);
    expect(segment("😀".repeat(50), 11)).toBe("😀".repeat(5));
  });
  it("has a media type by its extension", () => {
    expect(attachmentMediaType("a/b.PDF")).toBe("application/pdf");
    expect(attachmentMediaType("a/b.exe")).toBe("application/octet-stream");
  });
});

describe("opens, attach and subject in an export map (R1-D-605)", () => {
  const e = { source: "a.b", id: "id", fields: ["id"] };
  const map = (x: object): ExportMap =>
    ({
      map_version: "REF-EXPORT-1.0",
      entities: { b: ExportMapEntity.parse({ ...e, ...x }) },
      manifest: "manifest.json",
      normalisers: [],
    }) as ExportMap;
  const opens = [{ field: "address", column: "address_enc" }];
  const attach = { key: "k", folder: "03 Documents" };
  it("refuses a doubled field, a missing id and the archive's own folders", () => {
    const bad = (x: object) => ExportMapEntity.safeParse({ ...e, ...x }).success;
    expect(bad({ opens })).toBe(true);
    expect(bad({ opens: [{ field: "id", column: "x_enc" }] })).toBe(false);
    expect(bad({ fields: ["name"], attach })).toBe(false);
    for (const folder of ["01 Data", "00 Start Here", "../x", "03 a/b", "Documents", "03 a."])
      expect(bad({ attach: { ...attach, folder } }), folder).toBe(false);
  });
  it("asks for the right step of the map version", () => {
    expect(requiredMapBump(map({}), map({ opens }))).toBe("minor");
    expect(requiredMapBump(map({ opens }), map({}))).toBe("major");
    expect(requiredMapBump(map({}), map({ attach }))).toBe("minor");
    expect(requiredMapBump(map({ attach }), map({}))).toBe("major");
    expect(requiredMapBump(map({}), map({ subject: { column: "c" } }))).toBe("major");
    expect(requiredMapBump(map({ opens, attach }), map({ opens, attach }))).toBe("none");
  });
  it("takes changedAt and standsFor, each a minor step (LDC-1002, LDC-1004)", () => {
    const ok = (x: object) => ExportMapEntity.safeParse({ ...e, ...x }).success;
    const changedAt = { column: "updated_at" };
    expect(ok({ changedAt, standsFor: "a.c" })).toBe(true);
    expect(ok({ changedAt, asOf: { column: "created_at" } })).toBe(false);
    expect(ok({ changedAt, fields: ["name"] })).toBe(false);
    expect(ok({ standsFor: "c" })).toBe(false);
    for (const x of [{ changedAt }, { standsFor: "a.c" }]) {
      expect(ok({ ...x, source: "audit.ledger" })).toBe(false);
      expect(requiredMapBump(map({}), map(x))).toBe("minor");
      expect(requiredMapBump(map(x), map({}))).toBe("minor");
      expect(requiredMapBump(map(x), map(x))).toBe("none");
    }
  });
});
