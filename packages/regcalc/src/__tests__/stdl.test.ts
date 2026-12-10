// DNBS04A, the short-term dynamic liquidity statement (PR-FBX-81; R1-D-416): the format's lines
// and sub-items, A and B by bucket, C = B − A, D cumulative and E = C as a percentage of A.
import { describe, expect, it } from "vitest";
import { STDL_BUCKETS, STDL_INFLOWS, STDL_OUTFLOWS, stdlStatement } from "../index.js";

const s = (xs: readonly unknown[]) => xs.map((x) => (x === null ? null : String(x)));

describe("stdlStatement", () => {
  it("has the format's five buckets and its seven outflow and nine inflow lines", () => {
    expect(STDL_BUCKETS).toHaveLength(5);
    expect(STDL_OUTFLOWS.map((l) => l.code)).toEqual([
      "A.1",
      "A.2",
      "A.3",
      "A.4",
      "A.5",
      "A.6",
      "A.7",
    ]);
    expect(STDL_INFLOWS.map((l) => l.code)).toEqual(
      Array.from({ length: 9 }, (_, i) => `B.${i + 1}`),
    );
    expect(STDL_OUTFLOWS[1]!.parts).toHaveLength(10);
    expect(STDL_INFLOWS[2]!.parts).toHaveLength(13);
    expect(STDL_INFLOWS[2]!.parts![9]!.parts!.map((l) => l.code)).toEqual(["B.3.x.1", "B.3.x.2"]);
    expect(STDL_INFLOWS[6]!.parts).toHaveLength(14);
  });

  it("sums the sub-items, then gives A, B, C, D and E by bucket and in total", () => {
    const r = stdlStatement({
      lines: {
        "A.1.i": ["100", "50", "50", "200", "300"],
        "A.1.iii": ["20", "", null, "10"],
        "A.4": ["30", "30", "40", "100", "100"],
        "A.5.a": ["0", "0", "10"],
        "B.1": ["60"],
        "B.3.x.1": ["5"],
        "B.3.xiii": ["10", "10", "10", "30", "40"],
        "B.6": ["40", "40", "60", "200", "350"],
        "B.7.xiii.b": ["0", "0", "0", "-20"],
      },
    });
    const a1 = r.outflows.find((l) => l.code === "A.1")!;
    expect(a1).toMatchObject({ source: "PARTS", depth: 0 });
    expect(s(a1.amounts)).toEqual(["120", "50", "50", "210", "300"]);
    expect(String(a1.total)).toBe("730");
    expect(r.outflows.find((l) => l.code === "A.2")!.source).toBe("BLANK");
    expect(r.outflows.find((l) => l.code === "A.1.i")!.depth).toBe(1);
    expect(r.inflows.find((l) => l.code === "B.3.x.1")!.depth).toBe(2);
    expect(r.inflows.find((l) => l.code === "B.3.x")!.source).toBe("PARTS");
    expect(s(r.inflows.find((l) => l.code === "B.3")!.amounts)).toEqual([
      "15",
      "10",
      "10",
      "30",
      "40",
    ]);
    // Each parent comes before its sub-items, in the format's order.
    const codes = r.inflows.map((l) => l.code);
    expect(codes.indexOf("B.3")).toBeLessThan(codes.indexOf("B.3.i"));
    expect(codes.indexOf("B.3.x")).toBeLessThan(codes.indexOf("B.3.x.1"));
    expect(codes.indexOf("B.3.x.2")).toBeLessThan(codes.indexOf("B.3.xi"));

    expect(s(r.totalOutflows.amounts)).toEqual(["150", "80", "100", "310", "400"]);
    expect(s(r.totalInflows.amounts)).toEqual(["115", "50", "70", "210", "390"]);
    expect(s(r.mismatch.amounts)).toEqual(["-35", "-30", "-30", "-100", "-10"]);
    expect(s(r.cumulativeMismatch.amounts)).toEqual(["-35", "-65", "-95", "-195", "-205"]);
    expect(String(r.mismatch.total)).toBe("-205");
    expect(String(r.cumulativeMismatch.total)).toBe("-205");
    expect(r.mismatchPercent.amounts.map((v) => v!.toFixed(4))).toEqual([
      "-23.3333",
      "-37.5000",
      "-30.0000",
      "-32.2581",
      "-2.5000",
    ]);
    expect(r.mismatchPercent.total!.toFixed(4)).toBe("-19.7115");
    expect(r.basis.citation).toMatch(/paras 42 and 57\(1\), Annex IV \(DNBS04A\)/);
  });

  it("takes a line with sub-items as entered when none of them is", () => {
    const r = stdlStatement({ lines: { "B.7": ["10", "20"], "A.6": ["5"] } });
    expect(r.inflows.find((l) => l.code === "B.7")).toMatchObject({ source: "ENTERED" });
    expect(s(r.totalInflows.amounts)).toEqual(["10", "20", "0", "0", "0"]);
    expect(s(r.mismatchPercent.amounts)).toEqual(["100", null, null, null, null]);
  });

  it("refuses a line it does not know, a line entered with its sub-items, and bad amounts", () => {
    expect(() => stdlStatement({ lines: { "A.8": ["1"] } })).toThrow(/A\.8/);
    expect(() => stdlStatement({ lines: { "A.1": ["1"], "A.1.ii": ["1"] } })).toThrow(/A\.1/);
    expect(() => stdlStatement({ lines: { "B.3.x": ["1"], "B.3.x.2": ["1"] } })).toThrow(/B\.3\.x/);
    expect(() => stdlStatement({ lines: { "A.3": Array(6).fill("1") } })).toThrow(/A\.3/);
    expect(() => stdlStatement({ lines: { "A.3": ["abc"] } })).toThrow(/A\.3/);
    expect(() => stdlStatement({} as never)).toThrow(/lines/);
  });
});
