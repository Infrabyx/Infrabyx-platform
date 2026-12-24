import { describe, expect, it } from "vitest";
import { pdfMarkPlan } from "./pdf-mark.js";

describe("pdfMarkPlan (PR-UDF-139)", () => {
  it("gives each character its glyph, width and font, with only the fonts used", () => {
    const p = pdfMarkPlan("A₹");
    expect(p.fonts.map((f) => f.name)).toEqual(["NotoSans-Regular"]);
    expect(p.glyphs.map((g) => g[3])).toEqual([0x41, 0x20b9]);
    for (const [font, gid, width] of p.glyphs) {
      expect(font).toBe(0);
      expect(gid).toBeGreaterThan(0);
      expect(width).toBeGreaterThan(300);
    }
    expect(pdfMarkPlan("a →").fonts).toHaveLength(2);
  });

  it("refuses what the fonts cannot draw, as toPdf does", () => {
    expect(() => pdfMarkPlan("प्रति")).toThrow(
      expect.objectContaining({ reason: "shaping_required" }),
    );
    expect(() => pdfMarkPlan("漢")).toThrow(
      expect.objectContaining({ reason: "char_unsupported" }),
    );
  });
});
