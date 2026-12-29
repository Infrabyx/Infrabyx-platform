import { describe, expect, it } from "vitest";
import {
  addWorkingDays,
  CalendarError,
  countDays,
  daysByMonth,
  EntityCalendars,
  holidayCalendar,
  lastDay,
  localDay,
  monthDates,
  moveToWorkingDay,
  workingCalendar,
  WorkingCalendarData,
} from "./calendar.js";

const list = (over: Partial<WorkingCalendarData> = {}): WorkingCalendarData => ({
  name: "Example State",
  weeklyOff: "SAT_SUN",
  years: [2027],
  holidays: [
    { date: "2027-01-26", name: "Republic Day" },
    { date: "2027-08-15", name: "Independence Day" },
  ],
  source: "an example, no notification",
  sourceDate: "2026-12-29",
  confirmed: false,
  ...over,
});
const reason = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof CalendarError) return e.reason;
    throw e;
  }
  return "none";
};

describe("working days of a list (C5)", () => {
  // January 2027: the 1st is a Friday, the 26th a Tuesday.
  it("knows the holidays with their names, the week, and a day worked in spite of it", () => {
    const c = workingCalendar(list({ worked: ["2027-01-30"] }));
    expect(c.closedFor("2027-01-26")).toEqual(["Republic Day"]);
    expect(c.closedFor("2027-01-23")).toEqual(["weekly off"]);
    expect(c.isBusinessDay("2027-01-30")).toBe(true);
    expect(c.isBusinessDay("2027-01-25")).toBe(true);
    expect(c.unconfirmed).toEqual(["Example State"]);
    expect(workingCalendar(list({ confirmed: true })).unconfirmed).toEqual([]);
  });

  it("the three weeks: Sunday; Saturday too; the second and the fourth Saturday", () => {
    const saturdays = ["2027-01-02", "2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"];
    const open = (weeklyOff: WorkingCalendarData["weeklyOff"]) => {
      const c = workingCalendar(list({ weeklyOff }));
      expect(c.isBusinessDay("2027-01-03")).toBe(false);
      return saturdays.filter((d) => c.isBusinessDay(d));
    };
    expect(open("SUN")).toEqual(saturdays);
    expect(open("SAT_SUN")).toEqual([]);
    expect(open("SUN_AND_2ND_4TH_SAT")).toEqual(["2027-01-02", "2027-01-16", "2027-01-30"]);
  });

  it("with two lists a day works only when both say so", () => {
    const other = list({
      name: "Example bank",
      weeklyOff: "SUN",
      holidays: [{ date: "2027-01-14", name: "Bank holiday" }],
      worked: ["2027-01-26"],
    });
    const both = workingCalendar(list(), other);
    expect(both.isBusinessDay("2027-01-14")).toBe(false);
    expect(both.isBusinessDay("2027-01-26")).toBe(false);
    expect(both.isBusinessDay("2027-01-02")).toBe(false);
    expect(both.isBusinessDay("2027-01-15")).toBe(true);
  });

  it("a year that a list lacks is refused, never read as a year without holidays", () => {
    const c = workingCalendar(list(), list({ years: [2027, 2028], name: "Longer" }));
    expect(reason(() => c.isBusinessDay("2028-01-03"))).toBe("calendar_year_missing");
    expect(reason(() => addWorkingDays("2027-12-30", 5, c))).toBe("calendar_year_missing");
    expect(reason(() => workingCalendar())).toBe("calendar_required");
  });

  it("refuses a list with a day that does not exist, outside its years, or without its source", () => {
    const fails = (over: object) => WorkingCalendarData.safeParse({ ...list(), ...over }).success;
    expect(fails({})).toBe(true);
    expect(fails({ holidays: [{ date: "2027-02-30", name: "x" }] })).toBe(false);
    expect(fails({ holidays: [{ date: "2028-01-26", name: "x" }] })).toBe(false);
    expect(fails({ worked: ["2026-12-31"] })).toBe(false);
    expect(fails({ source: "" })).toBe(false);
    expect(fails({ states: ["MH"] })).toBe(false);
    expect(reason(() => workingCalendar({ ...list(), years: [] }))).toBe("input_invalid");
  });
});

describe("n working days (C5)", () => {
  const c = workingCalendar(list());
  it("goes over a week-end and a holiday, forwards and back; the first day never counts", () => {
    expect(addWorkingDays("2027-01-22", 1, c)).toBe("2027-01-25");
    expect(addWorkingDays("2027-01-22", 2, c)).toBe("2027-01-27");
    expect(addWorkingDays("2027-01-27", -2, c)).toBe("2027-01-22");
    expect(addWorkingDays("2027-01-23", 0, c)).toBe("2027-01-23");
    expect(addWorkingDays("2027-01-23", 1, c)).toBe("2027-01-25");
  });
  it("moves a closed day to the next or the previous one, and leaves an open one", () => {
    expect(moveToWorkingDay("2027-01-26", "next", c)).toBe("2027-01-27");
    expect(moveToWorkingDay("2027-01-26", "previous", c)).toBe("2027-01-25");
    expect(moveToWorkingDay("2027-01-27", "next", c)).toBe("2027-01-27");
  });
  it("refuses a day that does not exist, a part of a day and a calendar without a working day", () => {
    expect(reason(() => addWorkingDays("2027-02-29", 1, c))).toBe("input_invalid");
    expect(reason(() => addWorkingDays("2027-01-01", 1.5, c))).toBe("input_invalid");
    expect(reason(() => addWorkingDays("2027-01-01", 1, { isBusinessDay: () => false }))).toBe(
      "input_invalid",
    );
    const asks = { isBusinessDay: () => Promise.resolve(true) as unknown as boolean };
    expect(reason(() => addWorkingDays("2027-01-01", 1, asks))).toBe("input_invalid");
  });
});

describe("the last day of a period (C5)", () => {
  const c = workingCalendar(list());
  const on = (from: string, count: number, unit: "days" | "weeks" | "months" | "years") =>
    (["excluded", "included"] as const).map(
      (firstDay) => lastDay(from, { count, unit }, { firstDay }).on,
    );
  it("days, weeks and years, with the first day left out and counted", () => {
    expect(on("2027-01-01", 7, "days")).toEqual(["2027-01-08", "2027-01-07"]);
    expect(on("2027-01-01", 1, "days")).toEqual(["2027-01-02", "2027-01-01"]);
    expect(on("2027-01-01", 2, "weeks")).toEqual(["2027-01-15", "2027-01-14"]);
    expect(on("2028-02-29", 1, "years")).toEqual(["2029-02-28", "2029-02-28"]);
    expect(on("2027-04-01", 1, "years")).toEqual(["2028-04-01", "2028-03-31"]);
  });
  it("months end on the same day, or on the last day of a month that is too short", () => {
    expect(on("2027-01-15", 1, "months")).toEqual(["2027-02-15", "2027-02-14"]);
    expect(on("2027-01-31", 1, "months")).toEqual(["2027-02-28", "2027-02-28"]);
    expect(on("2027-01-29", 1, "months")).toEqual(["2027-02-28", "2027-02-28"]);
    expect(on("2027-01-28", 1, "months")).toEqual(["2027-02-28", "2027-02-27"]);
    expect(on("2028-01-29", 1, "months")).toEqual(["2028-02-29", "2028-02-28"]);
    expect(on("2027-03-01", 1, "months")).toEqual(["2027-04-01", "2027-03-31"]);
    expect(on("2027-11-30", 3, "months")).toEqual(["2028-02-29", "2028-02-29"]);
  });
  it("a closed last day stays, or goes to the next or the previous working day; both days are told", () => {
    const period = { count: 11, unit: "days" } as const;
    const of = (ifClosed: "stay" | "next" | "previous") =>
      lastDay("2027-01-15", period, { firstDay: "excluded", ifClosed, calendar: c });
    expect(of("stay")).toEqual({ counted: "2027-01-26", on: "2027-01-26" });
    expect(of("next")).toEqual({ counted: "2027-01-26", on: "2027-01-27" });
    expect(of("previous")).toEqual({ counted: "2027-01-26", on: "2027-01-25" });
  });
  it("working days: the first day counts only if it works", () => {
    const of = (from: string, firstDay: "excluded" | "included") =>
      lastDay(from, { count: 3, unit: "working_days" }, { firstDay, calendar: c }).on;
    expect(of("2027-01-25", "excluded")).toBe("2027-01-29");
    expect(of("2027-01-25", "included")).toBe("2027-01-28");
    expect(of("2027-01-23", "included")).toBe("2027-01-28");
  });
  it("asks for a calendar where the rule needs one", () => {
    const rule = { firstDay: "excluded" } as const;
    expect(reason(() => lastDay("2027-01-01", { count: 3, unit: "working_days" }, rule))).toBe(
      "calendar_required",
    );
    expect(
      reason(() =>
        lastDay("2027-01-01", { count: 3, unit: "days" }, { ...rule, ifClosed: "next" }),
      ),
    ).toBe("calendar_required");
    expect(reason(() => lastDay("2027-01-01", { count: 0, unit: "days" }, rule))).toBe(
      "input_invalid",
    );
  });
});

describe("day counts (C5)", () => {
  it("counts the ends that the caller names, and the working days alone with a calendar", () => {
    const days = (ends: "last" | "first" | "both" | "none") =>
      countDays("2027-01-25", "2027-02-02", { ends });
    expect([days("last"), days("first"), days("both"), days("none")]).toEqual([8, 8, 9, 7]);
    expect(countDays("2027-01-25", "2027-01-25", { ends: "none" })).toBe(0);
    const calendar = workingCalendar(list());
    expect(countDays("2027-01-25", "2027-02-02", { ends: "both", calendar })).toBe(6);
    expect(reason(() => countDays("2027-01-02", "2027-01-01", { ends: "both" }))).toBe(
      "input_invalid",
    );
  });
  it("across a month end: the day of the month is kept, and the days are split by month", () => {
    expect(monthDates("2027-01-31", 4)).toEqual([
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
    expect(monthDates("2027-01-31", 0)).toEqual([]);
    const split = daysByMonth("2027-01-30", "2027-03-02", { ends: "last" });
    expect(split).toEqual([
      { month: "2027-01", days: 1 },
      { month: "2027-02", days: 28 },
      { month: "2027-03", days: 2 },
    ]);
    expect(split.reduce((n, m) => n + m.days, 0)).toBe(
      countDays("2027-01-30", "2027-03-02", { ends: "last" }),
    );
  });
  it("tells the day in India of an instant", () => {
    expect(localDay(new Date("2027-01-07T20:30:00Z"))).toBe("2027-01-08");
    expect(localDay(new Date("2027-01-07T18:29:59Z"))).toBe("2027-01-07");
    expect(localDay(new Date("2027-01-07T20:30:00Z"), "UTC")).toBe("2027-01-07");
  });
  it("the old rule: Monday to Friday without the holidays, and no year is missing", () => {
    const c = holidayCalendar(["2027-01-26"]);
    expect(addWorkingDays("2027-01-22", 2, c)).toBe("2027-01-27");
    expect(c.isBusinessDay("2031-01-01")).toBe(true);
  });
  it("a use names its lists", () => {
    expect(EntityCalendars.safeParse({ office: ["mh"], bank: ["mh", "bank-mh"] }).success).toBe(
      true,
    );
    for (const wrong of [{ office: [] }, { Office: ["mh"] }, { office: ["M H"] }, []])
      expect(EntityCalendars.safeParse(wrong).success).toBe(false);
  });
});
