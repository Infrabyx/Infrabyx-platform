// The golden fixtures are the oracle's outputs, never edited by hand (test/fixtures/README.md): each
// file must match test/fixtures/SHA256SUMS, and every file must be listed.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "@infrabyx/crypto";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../test/fixtures/", import.meta.url);

describe("golden fixtures", () => {
  it("match their SHA256SUMS, and every file is listed", () => {
    const sums = readFileSync(new URL("SHA256SUMS", ROOT), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => [l.slice(66), l.slice(0, 64)] as const);
    const listed = new Map(sums);
    expect(listed.size).toBe(sums.length);
    for (const [file, hash] of sums)
      expect(sha256Hex(new Uint8Array(readFileSync(new URL(file, ROOT)))), file).toBe(hash);
    const onDisk = readdirSync(ROOT, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => relative(fileURLToPath(ROOT), join(d.parentPath, d.name)))
      .filter((f) => f !== "SHA256SUMS" && f !== "README.md")
      .sort();
    expect(onDisk).toEqual([...listed.keys()].sort());
  });

  it("were written by the half-up copy of the oracle (owner, R1-D-401 (2))", () => {
    const oracle = JSON.parse(readFileSync(new URL("cic/oracle.json", ROOT), "utf8")) as {
      rounding: string;
      test_cic: string;
      copy: Record<string, string>;
      pack: Record<string, string>;
    };
    expect(oracle.rounding).toBe("half-up");
    expect(oracle.test_cic).toBe("ALL 35 CHECKS PASSED");
    expect(oracle.copy["cic_commercial.py"]).toBe(oracle.pack["cic_commercial.py"]);
    expect(oracle.copy["cic_tools.py"]).not.toBe(oracle.pack["cic_tools.py"]);
  });
});
