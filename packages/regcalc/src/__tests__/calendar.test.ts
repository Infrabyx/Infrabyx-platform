// The working days of this package and of `@infrabyx/contracts/calendar` are the same rule in two
// places, because this package may import none of ours (ADR-0015): here they are compared (C5, R1-D-724).
import * as shared from "@infrabyx/contracts/calendar";
import { describe, expect, it } from "vitest";
import { addWorkingDays, holidayCalendar, networkDays } from "../index.js";
import * as moved from "../calendar.js";

describe("the old import and the shared calendar (C5)", () => {
  const off = ["2027-01-26", "2027-03-22", "2027-08-15", "2027-12-31"];
  const [old, now] = [holidayCalendar(off), shared.holidayCalendar(off)];
  const days = Array.from({ length: 420 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
  );

  it("both say the same of every day of fourteen months, and of the days after it", () => {
    for (const d of days) {
      expect(now.isBusinessDay(d), d).toBe(old.isBusinessDay(d));
      for (const n of [0, 1, 7, 30])
        expect(shared.addWorkingDays(d, n, now), `${d} + ${n}`).toBe(addWorkingDays(d, n, old));
      expect(shared.countDays("2026-12-01", d, { ends: "both", calendar: now })).toBe(
        networkDays("2026-12-01", d, old),
      );
    }
  });

  it("the package still gives the same functions under its own name", () => {
    expect([holidayCalendar, addWorkingDays, networkDays]).toEqual([
      moved.holidayCalendar,
      moved.addWorkingDays,
      moved.networkDays,
    ]);
  });
});
