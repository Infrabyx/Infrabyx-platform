import { describe, expect, it } from "vitest";
import { isinValid } from "../events/collateral-events.js";
import { CorporateAction, ListingsFile, afterCorporateAction } from "./security-reference.js";

const isin = (body: string): string =>
  [..."0123456789"].map((d) => body + d).find((v) => isinValid(v))!;
const [A, B] = [isin("INE000A0101"), isin("INE000B0101")];
const made = { sourceFileSha256: "a".repeat(64), fetchedAt: "2026-12-29T10:00:00Z", adapter: "x" };

describe("SECURITY_REFERENCE (PR-FBX-930, 931)", () => {
  it("a list names each code once, in the form of its exchange, and is not of a later day", () => {
    const row = { isin: A, code: "500001", active: true };
    const f = {
      exchange: "BSE",
      asOf: "2026-12-29",
      fileAsOf: "2026-12-28",
      listings: [row],
      ...made,
    };
    expect(ListingsFile.safeParse(f).success).toBe(true);
    for (const wrong of [
      { fileAsOf: "2026-12-30" },
      { listings: [row, row] },
      { listings: [{ ...row, code: "ABC" }] },
      { listings: [] },
    ])
      expect(ListingsFile.safeParse({ ...f, ...wrong }).success).toBe(false);
    const nse = { ...f, exchange: "NSE", listings: [{ ...row, code: "M&M" }] };
    expect(ListingsFile.safeParse(nse).success).toBe(true);
  });

  const to = (i: string, units: string) => ({ isin: i, units, underPledge: true });
  const act = (held: number, ...becomes: ReturnType<typeof to>[]) =>
    ({ isin: A, state: "ANNOUNCED", held, becomes }) as const;
  it.each([
    ["a bonus of 1 for 2", "10", act(2, to(A, "3")), ["15"], true],
    ["a bonus on an odd holding", "11", act(2, to(A, "3")), ["16.5"], true],
    ["a split into 5", "7", act(1, to(B, "5")), ["35"], true],
    ["ten into one", "25", act(10, to(B, "1")), ["2.5"], true],
    ["a merger, 3 for 7", "10", act(7, to(B, "3")), ["4.2857"], false],
    ["a demerger", "4", act(1, to(A, "1"), to(B, "0.25")), ["4", "1"], true],
  ])("%s", (_name, units, action, expected, exact) => {
    const got = afterCorporateAction(units, { ...action, becomes: [...action.becomes] });
    expect(got.map((x) => x.units)).toEqual(expected);
    expect(got.every((x) => x.exact)).toBe(exact);
  });

  it("a cancelled action changes nothing, and wrong units are refused", () => {
    const off = { ...act(2, to(A, "3")), state: "CANCELLED" as const, becomes: [to(A, "3")] };
    expect(afterCorporateAction("10.50", off)).toEqual([
      { isin: A, units: "10.5", exact: true, underPledge: null },
    ]);
    expect(() => afterCorporateAction("-1", off)).toThrow(RangeError);
  });

  it("only a credited action has a day of credit", () => {
    const a = { id: "1", kind: "SPLIT", recordDate: "2026-12-15", ...act(1, to(B, "5")), ...made };
    expect(CorporateAction.safeParse(a).success).toBe(true);
    expect(CorporateAction.safeParse({ ...a, creditedOn: "2026-12-20" }).success).toBe(false);
    const done = { ...a, state: "CREDITED" };
    expect(CorporateAction.safeParse(done).success).toBe(false);
    expect(CorporateAction.safeParse({ ...done, creditedOn: "2026-12-20" }).success).toBe(true);
  });
});
