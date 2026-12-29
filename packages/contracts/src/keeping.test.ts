import { describe, expect, it } from "vitest";
import {
  keepingOf,
  periodEnds,
  PROCESSING_YEAR,
  recordClasses,
  type KeepingPeriod,
} from "./keeping.js";

const confirmed = { by: "counsel", on: "2026-12-01" };
const period = (
  countsFrom: string,
  count: number,
  over: Partial<KeepingPeriod> = {},
): KeepingPeriod => ({
  source: { text: "An example rule", readOn: "2026-12-01" },
  confirmed,
  countsFrom,
  from: "day",
  keep: { count, unit: "years" },
  ...over,
});
const cls = (...periods: KeepingPeriod[]) =>
  recordClasses([{ class: "example", name: "Example", periods, atEnd: "review" }]).get("example")!;

describe("C3 how long a record is kept (R1-D-726)", () => {
  it("keeps through the last day and ends on the next", () => {
    const c = cls(period("filing", 8));
    expect(keepingOf(c, { filing: "2019-01-10" }, "2027-01-10")).toMatchObject({
      state: "kept",
      lastDay: "2027-01-10",
    });
    expect(keepingOf(c, { filing: "2019-01-10" }, "2027-01-11").state).toBe("ended");
  });

  it("counts the longest of several periods and says which", () => {
    const c = cls(period("completion", 3), period("last_entry", 8));
    const k = keepingOf(c, { completion: "2026-06-01", last_entry: "2020-01-01" }, "2028-06-01");
    expect(k).toMatchObject({ state: "kept", lastDay: "2029-06-01" });
    expect(k.because?.countsFrom).toBe("completion");
  });

  it("counts from the end of the financial year", () => {
    const p = cls(period("last_entry", 8, { from: "financial_year_end" })).periods[0]!;
    expect(periodEnds(p, { last_entry: "2026-03-31" })).toBe("2034-03-31");
    expect(periodEnds(p, { last_entry: "2026-04-01" })).toBe("2035-03-31");
  });

  it("never ends while an event has not happened, whatever else is over", () => {
    const c = cls(period("filing", 1), period("redemption", 1));
    expect(keepingOf(c, { filing: "2010-01-01" }, "2026-12-29")).toMatchObject({
      state: "open",
      lastDay: "2011-01-01",
      missing: ["redemption"],
    });
    expect(keepingOf(c, {}, "2026-12-29").lastDay).toBeNull();
    // A name that every object has is no fact.
    expect(keepingOf(cls(period("constructor", 1)), {}, "2026-12-29").state).toBe("open");
  });

  it("never ends while counsel has not confirmed a period", () => {
    const c = cls(period("filing", 1), period("filing", 2, { confirmed: null }));
    expect(keepingOf(c, { filing: "2020-01-01" }, "2026-12-29").state).toBe("unconfirmed");
  });

  it("one year from the last processing counts from 13 May 2027, for what is still there", () => {
    const year = { ...PROCESSING_YEAR, confirmed };
    const c = cls(period("completion", 1), year);
    const facts = { completion: "2025-06-01", last_processing: "2027-01-01" };
    // Before that day only the first rule holds, and it is over.
    expect(keepingOf(c, facts, "2026-12-29").state).toBe("ended");
    // A record that was not deleted by then is kept for the year.
    expect(keepingOf(c, facts, "2027-05-13")).toMatchObject({
      state: "kept",
      lastDay: "2028-01-01",
    });
    // One whose own period runs past that day knows both from the start.
    expect(
      keepingOf(c, { completion: "2026-06-01", last_processing: "2027-01-01" }, "2026-12-29"),
    ).toMatchObject({ state: "kept", lastDay: "2028-01-01" });
    expect(PROCESSING_YEAR.confirmed).toBeNull();
    // With no other rule it counts from the start.
    expect(keepingOf(cls(year), facts, "2026-12-29").lastDay).toBe("2028-01-01");
  });

  it("refuses a class named twice, a day that does not exist and an unknown field", () => {
    const one = { class: "example", name: "Example", periods: [period("filing", 1)] };
    expect(() =>
      recordClasses([
        { ...one, atEnd: "review" },
        { ...one, atEnd: "erase" },
      ]),
    ).toThrow(/twice/);
    expect(() =>
      keepingOf(cls(period("filing", 1)), { filing: "2026-02-30" }, "2026-12-29"),
    ).toThrow();
    expect(() => recordClasses([{ ...one, atEnd: "review", locked: true } as never])).toThrow();
  });
});
