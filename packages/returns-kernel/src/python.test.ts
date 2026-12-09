import { describe, expect, it } from "vitest";
import { compareCodePoints, ddmmyyyy, pyFloat, pyStrip, pyStrptimeDMY } from "./python.js";

describe("the Python behaviours the oracle depends on", () => {
  it("strip as str.strip(): \\x1c to \\x1f and \\x85 are space, a byte order mark is not", () => {
    expect(pyStrip("\x1c\x85 a b\u3000\x1f")).toBe("a b");
    expect(pyStrip("\ufeffa")).toBe("\ufeffa");
  });

  it("float() of a string", () => {
    expect(pyFloat(" 7 ")).toBe(7);
    expect(pyFloat("1_000")).toBe(1000);
    expect(pyFloat("1e3")).toBe(1000);
    expect(pyFloat("-.5")).toBe(-0.5);
    expect(pyFloat("5.")).toBe(5);
    expect(pyFloat("-Infinity")).toBe(-Infinity);
    expect(pyFloat("nan")).toBeNaN();
    for (const bad of ["", "0x10", "1__0", "_1", "1_", "1e", ".", "abc", "1,000"])
      expect(pyFloat(bad), bad).toBeNull();
  });

  it("strptime(v, '%d%m%Y'), with one-digit days and months as Python reads them", () => {
    expect(pyStrptimeDMY("30112026")).toBe("2026-11-30");
    expect(pyStrptimeDMY("3011202")).toBe("1202-01-30");
    expect(pyStrptimeDMY("1122026")).toBe("2026-02-11");
    expect(pyStrptimeDMY(" 1122026")).toBe("2026-12-01");
    expect(pyStrptimeDMY("29022028")).toBe("2028-02-29");
    for (const bad of [
      "31022026",
      "29022027",
      "2026-11-30",
      "3/12/2026",
      "31112026",
      "01010000",
      "011220261",
    ])
      expect(pyStrptimeDMY(bad), bad).toBeNull();
  });

  it("orders strings by code point and writes DDMMYYYY", () => {
    expect(["\uffff", "\u{1f600}"].sort(compareCodePoints)).toEqual(["\uffff", "\u{1f600}"]);
    expect(ddmmyyyy("2026-11-30")).toBe("30112026");
  });
});
