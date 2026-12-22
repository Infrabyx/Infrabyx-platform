// The commercial code lists (PR-FBX-101, R1-D-522): the packs carry them, the kernel checks a file's
// coded fields against them, and the 3.10 lists are 3.11's with 3.11's catalogue changes reversed.
import { readFileSync } from "node:fs";
import { canonicalDigest } from "@infrabyx/crypto";
import { describe, expect, it } from "vitest";
import {
  checkCommercialCodes,
  checkFormatPack,
  isCommercialCode,
  loadFormatPacks,
  readCommercialFile,
  type CommercialFormatPack,
} from "./index.js";

const packs = loadFormatPacks(canonicalDigest);
const pack = (id: string) => packs.find((p) => p.id === id) as CommercialFormatPack;
const c310 = pack("ucrf-commercial-3.10");
const c311 = pack("ucrf-commercial-3.11");
const list = (p: CommercialFormatPack, name: string) => {
  const l = p.codes?.[name];
  if (!l) throw new Error(`${p.id} has no ${name}`);
  return l;
};
const DIR = new URL("../test/fixtures/cic/commercial/", import.meta.url);
const lines = (f: string) => readCommercialFile(new Uint8Array(readFileSync(new URL(f, DIR))));

describe("commercial code lists", () => {
  it("ships the lists FinbyxCl asked for in both commercial packs, each with its section and fields", () => {
    for (const p of [c310, c311]) {
      for (const [name, section, fields] of [
        ["legal_constitution", "8.1", ["BS.13"]],
        ["business_category", "8.2", ["BS.14", "RS.6", "GS.4"]],
        ["industry_type", "8.3", ["BS.15", "RS.7", "GS.5"]],
        ["location_type", "8.4", ["AS.2"]],
        ["account_status", "8.10", ["CR.26"]],
        ["guarantor_type", "GS.3", ["GS.3"]],
      ] as const) {
        expect(list(p, name).section, `${p.id} ${name}`).toBe(section);
        expect(list(p, name).fields).toEqual(fields);
      }
      expect(Object.keys(p.codes ?? {})).toHaveLength(21);
      expect(p.citation.sources.map((s) => s.sha256)).toContain(
        "b17d7778bb3d57e9b28ff31cd061afd21a476aba5255be86728c8786adf2e648",
      );
      expect(p.packVersion).toBe("1.1.0");
    }
    expect(list(c311, "asset_class").fields).toEqual(["CR.15", "GS.35"]);
    expect(list(c310, "asset_class").fields).toEqual(["CR.15"]);
    expect(list(c311, "legal_constitution").values).toMatchObject({
      "11": "Private Limited",
      "55": "Hindu Undivided Family",
      "90": "Individual",
    });
  });

  it("reverses 3.11's catalogue changes for 3.10, and changes nothing else", () => {
    expect(list(c310, "legal_constitution").values["85"]).toBe("Self Help Group");
    expect(list(c311, "legal_constitution").values["85"]).toBeUndefined();
    expect(list(c310, "relationship").values["54"]).toBe("Director - since resigned");
    expect(list(c311, "relationship").values["54"]).toBe("Related Party – withdrawal");
    expect(list(c310, "relationship").values["55"]).toBe("Individual Member of SHG");
    expect(list(c310, "credit_type").values["9036"]).toBeDefined();
    expect(list(c311, "credit_type").values["9036"]).toBeUndefined();
    for (const k of ["25", "26", "27", "28"]) {
      expect(list(c311, "account_status").values[k]).toBeDefined();
      expect(list(c310, "account_status").values[k]).toBeUndefined();
    }
    expect(Object.keys(list(c310, "guarantor_type").values)).toEqual(["1", "2", "3", "4"]);
    expect(Object.keys(list(c311, "guarantor_type").values)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    const changed = new Set([
      "legal_constitution",
      "relationship",
      "credit_type",
      "account_status",
      "guarantor_type",
    ]);
    for (const name of Object.keys(c311.codes ?? {}))
      if (!changed.has(name) && name !== "asset_class")
        expect(list(c310, name).values, name).toEqual(list(c311, name).values);
  });

  it("accepts a code in the list, a code also accepted and a code in a range, and nothing else", () => {
    const asset = list(c311, "asset_class");
    expect(isCommercialCode(asset, "0006")).toBe(true);
    expect(isCommercialCode(asset, "1214")).toBe(true);
    expect(isCommercialCode(asset, "1000")).toBe(true);
    expect(isCommercialCode(asset, "0003")).toBe(false);
    expect(isCommercialCode(asset, "2000")).toBe(false);
    expect(isCommercialCode(asset, "12")).toBe(false);
    expect(isCommercialCode(list(c311, "states"), "09")).toBe(true);
    expect(isCommercialCode(list(c311, "states"), "38")).toBe(false);
    expect(isCommercialCode(list(c311, "currency"), "INR")).toBe(true);
    expect(isCommercialCode(list(c311, "guarantor_type"), "5")).toBe(true);
    expect(isCommercialCode(list(c310, "guarantor_type"), "5")).toBe(false);
    expect(isCommercialCode(list(c311, "legal_constitution"), "constructor")).toBe(false);
  });

  it("finds exactly the fictitious fixtures' off-catalogue codes in the golden month-end and weekly files", () => {
    // scripts/cic-fixtures.py's fictitious workbook writes Business Category 01 and asset classifications 0000
    // and 0045, which no catalogue lists (8.2 starts at 03; 8.9 has 1000 for 0 days and 1045 for 45). The oracle's
    // checks pass them; the code check reports each one and nothing else.
    for (const f of ["me/build-NB12345671.tap", "w1/full-NB12345671.tap"]) {
      const got = checkCommercialCodes(lines(f), { pack: c311 });
      expect(new Set(got.map((g) => `${g.segment}.${g.field}`)), f).toEqual(
        new Set(["BS.14", "CR.15"]),
      );
      expect(got.every((g) => g.code === "code_unknown" && g.severity === "error")).toBe(true);
    }
  });

  it("reports an unknown code by line, segment and field, never the value, and leaves a blank field", () => {
    const file = lines("me/build-NB12345671.tap");
    const bs = file.findIndex((l) => l.startsWith("BS|"));
    const cr = file.findIndex((l) => l.startsWith("CR|"));
    const edit = (l: string, no: number, v: string) => {
      const s = l.split("|");
      s[no - 1] = v;
      return s.join("|");
    };
    const bad = [...file];
    bad[bs] = edit(edit(file[bs] as string, 13, "99"), 14, "");
    bad[cr] = edit(file[cr] as string, 26, "29");
    const before = checkCommercialCodes(file, { pack: c311 });
    const got = checkCommercialCodes(bad, { pack: c311 }).filter(
      (g) => !before.some((b) => b.line === g.line && b.field === g.field),
    );
    expect(got).toEqual([
      { code: "code_unknown", severity: "error", line: bs + 1, segment: "BS", field: 13 },
      { code: "code_unknown", severity: "error", line: cr + 1, segment: "CR", field: 26 },
    ]);
    expect(JSON.stringify(got)).not.toContain('"99"');
  });

  it("warns once when a pack holds no code lists", () => {
    const { codes: _codes, ...bare } = c311;
    expect(checkCommercialCodes(["BS|x"], { pack: bare as CommercialFormatPack })).toEqual([
      { code: "code_lists_not_held", severity: "warning" },
    ]);
  });

  it("refuses a pack whose code list names a field that cannot hold its codes", () => {
    const raw = JSON.parse(JSON.stringify(c311)) as Record<string, unknown> & {
      codes: Record<string, { fields: string[] }>;
    };
    delete raw.sha256;
    (raw.codes.credit_type as { fields: string[] }).fields = ["CR.9"];
    expect(() => checkFormatPack(raw, "0".repeat(64), canonicalDigest)).toThrow(
      /credit_type names CR\.9/,
    );
  });
});
