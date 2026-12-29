// The obligation vocabulary's due dates (item (e), plan §6d; LDC-71; R1-D-333). Instants are
// shown as local dates at +05:30 (India), the default.
import { workingCalendar } from "@infrabyx/contracts/calendar";
import { describe, expect, it } from "vitest";
import {
  Recurrence,
  RecurrenceError,
  endOfLocalDay,
  eventDue,
  frequencyKey,
  holidayListCalendar,
  isYearMissing,
  localDateOf,
  moveToBusinessDay,
  nextDue,
  type BusinessCalendar,
} from "./recurrence.js";

const at = (s: string) => new Date(s);
const day = (d: Date | null) => (d ? localDateOf(d) : null);

describe("recurrence (item (e); LDC-71)", () => {
  it("named periods follow the financial year from April", () => {
    const after = at("2026-11-28T12:00:00+05:30");
    expect(day(nextDue({ kind: "period", period: "quarterly" }, after))).toBe("2026-12-31");
    expect(day(nextDue({ kind: "period", period: "half_yearly" }, after))).toBe("2027-03-31");
    expect(day(nextDue({ kind: "period", period: "annual" }, after))).toBe("2027-03-31");
    expect(day(nextDue({ kind: "period", period: "monthly" }, after))).toBe("2026-11-30");
    expect(day(nextDue({ kind: "period", period: "daily" }, after))).toBe("2026-11-28");
    // The end of the local day, not of the UTC one.
    expect(nextDue({ kind: "period", period: "daily" }, after)).toEqual(
      endOfLocalDay("2026-11-28"),
    );
    expect(endOfLocalDay("2026-11-28").toISOString()).toBe("2026-11-28T18:29:59.999Z");
    // A calendar-year company (fiscalYearStartMonth 1).
    expect(
      day(nextDue({ kind: "period", period: "annual" }, after, { fiscalYearStartMonth: 1 })),
    ).toBe("2026-12-31");
    // After the quarter's end, the next one.
    expect(day(nextDue({ kind: "period", period: "quarterly" }, endOfLocalDay("2026-12-31")))).toBe(
      "2027-03-31",
    );
  });

  it("a due span after the period's end (Within 15 days of quarter-end; Within 6 months of FY end)", () => {
    const q15 = { kind: "period", period: "quarterly", due: { count: 15, unit: "days" } } as const;
    expect(day(nextDue(q15, at("2026-11-28T12:00:00+05:30")))).toBe("2027-01-15");
    // On 10 January the September quarter's filing is past, the December quarter's not yet.
    expect(day(nextDue(q15, at("2027-01-10T12:00:00+05:30")))).toBe("2027-01-15");
    expect(day(nextDue(q15, at("2027-01-16T12:00:00+05:30")))).toBe("2027-04-15");
    const fy6 = { kind: "period", period: "annual", due: { count: 6, unit: "months" } } as const;
    expect(day(nextDue(fy6, at("2026-11-28T12:00:00+05:30")))).toBe("2027-09-30");
    expect(day(nextDue(fy6, at("2026-08-01T12:00:00+05:30")))).toBe("2026-09-30");
  });

  it("weekly and fortnightly count from their anchor", () => {
    const w = { kind: "period", period: "weekly", anchor: "2026-11-06" } as const;
    expect(day(nextDue(w, at("2026-11-28T12:00:00+05:30")))).toBe("2026-12-04");
    expect(day(nextDue(w, at("2026-10-01T12:00:00+05:30")))).toBe("2026-11-06");
    const f = { kind: "period", period: "fortnightly", anchor: "2026-11-06" } as const;
    expect(day(nextDue(f, at("2026-11-28T12:00:00+05:30")))).toBe("2026-12-04");
    expect(day(nextDue(f, at("2026-12-05T12:00:00+05:30")))).toBe("2026-12-18");
    expect(Recurrence.safeParse({ kind: "period", period: "weekly" }).success).toBe(false);
  });

  it("LDC-71: an interval of a count and a unit (Every two years)", () => {
    const two = {
      kind: "interval",
      every: { count: 2, unit: "years" },
      anchor: "2025-06-30",
    } as const;
    expect(day(nextDue(two, at("2026-11-28T12:00:00+05:30")))).toBe("2027-06-30");
    expect(day(nextDue(two, at("2025-01-01T12:00:00+05:30")))).toBe("2025-06-30");
    const months = {
      kind: "interval",
      every: { count: 18, unit: "months" },
      anchor: "2026-01-31",
    } as const;
    expect(day(nextDue(months, at("2026-11-28T12:00:00+05:30")))).toBe("2027-07-31");
    expect(Recurrence.safeParse({ ...two, every: { count: 6, unit: "hours" } }).success).toBe(
      false,
    );
    expect(Recurrence.safeParse({ ...two, every: { count: 0, unit: "years" } }).success).toBe(
      false,
    );
  });

  it("events: days or hours before or after (Within 30 days of the AGM; Within 6 hours)", () => {
    const agm = {
      kind: "event",
      event: "AGM",
      offset: { count: 30, unit: "days", direction: "after" },
    } as const;
    expect(day(eventDue(agm, at("2026-09-25T11:00:00+05:30")))).toBe("2026-10-25");
    expect(nextDue(agm, at("2026-11-28T00:00:00Z"))).toBeNull();
    const six = {
      kind: "event",
      event: "cyber_incident",
      offset: { count: 6, unit: "hours", direction: "after" },
    } as const;
    expect(eventDue(six, at("2026-11-28T10:15:00+05:30")).toISOString()).toBe(
      "2026-11-28T10:45:00.000Z",
    );
    const before = {
      kind: "event",
      event: "board_meeting",
      offset: { count: 7, unit: "days", direction: "before" },
    } as const;
    expect(day(eventDue(before, at("2026-12-10T15:00:00+05:30")))).toBe("2026-12-03");
  });

  it("business days need a calendar, and count with one", () => {
    const r = {
      kind: "event",
      event: "exit",
      offset: { count: 2, unit: "business_days", direction: "after" },
    } as const;
    expect(() => eventDue(r, at("2026-11-27T12:00:00+05:30"))).toThrow(RecurrenceError);
    try {
      eventDue(r, at("2026-11-27T12:00:00+05:30"));
    } catch (e) {
      expect((e as RecurrenceError).reason).toBe("business_calendar_required");
    }
    // Synthetic calendar: weekends off. 27 Nov 2026 is a Friday.
    const calendar: BusinessCalendar = {
      isBusinessDay: (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()),
    };
    expect(day(eventDue(r, at("2026-11-27T12:00:00+05:30"), { calendar }))).toBe("2026-12-01");
  });

  it("once, and the frequency table key", () => {
    expect(day(nextDue({ kind: "once", on: "2027-03-31" }, at("2026-11-28T00:00:00Z")))).toBe(
      "2027-03-31",
    );
    expect(nextDue({ kind: "once", on: "2026-03-31" }, at("2026-11-28T00:00:00Z"))).toBeNull();
    expect(frequencyKey("  Within 30 days\n (regulatory) ")).toBe("Within 30 days (regulatory)");
  });
});

describe("the holidays of a State (PR-LD-54)", () => {
  // 26 January 2027 is a Tuesday, 25 January a Monday.
  const list = {
    state: "MH",
    weeklyOff: "SUN_AND_2ND_4TH_SAT" as const,
    years: [2027],
    holidays: ["2027-01-26"],
  };
  const mh = holidayListCalendar(list);
  const reason = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return e instanceof RecurrenceError ? e.reason : (e as Error).name;
    }
    return "none";
  };

  it("knows Sundays, the State's holidays and the Saturdays that are off", () => {
    const saturdays = ["2027-01-02", "2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"];
    const open = (weeklyOff: "SUN" | "SAT_SUN" | "SUN_AND_2ND_4TH_SAT") => {
      const c = holidayListCalendar({ ...list, weeklyOff });
      return saturdays.map((d) => c.isBusinessDay(d));
    };
    expect(open("SUN_AND_2ND_4TH_SAT")).toEqual([true, false, true, false, true]);
    expect(open("SUN")).toEqual([true, true, true, true, true]);
    expect(open("SAT_SUN")).toEqual([false, false, false, false, false]);
    expect(mh.isBusinessDay("2027-01-03")).toBe(false);
    expect(mh.isBusinessDay("2027-01-26")).toBe(false);
    expect(mh.isBusinessDay("2027-01-25")).toBe(true);
  });

  it("never reads a year that is not in the list as a year without holidays", () => {
    expect(reason(() => mh.isBusinessDay("2028-01-26"))).toBe("calendar_year_missing");
    expect(reason(() => moveToBusinessDay("2026-12-27", "next", mh))).toBe("calendar_year_missing");
    expect(() => holidayListCalendar({ ...list, holidays: ["2028-01-26"] })).toThrow();
    expect(() => holidayListCalendar({ ...list, state: "Maharashtra" })).toThrow();
    expect(() => holidayListCalendar({ ...list, years: [] })).toThrow();
  });

  it("nextDue moves a due day to the next or the previous business day, and never gives one twice", () => {
    const monthly = {
      kind: "interval" as const,
      every: { count: 1, unit: "months" as const },
      anchor: "2027-01-26",
    };
    const due = (after: string, onHoliday?: "next" | "previous") =>
      day(
        nextDue(monthly, endOfLocalDay(after), {
          calendar: mh,
          ...(onHoliday ? { onHoliday } : {}),
        }),
      );
    expect(due("2027-01-10")).toBe("2027-01-26");
    expect(due("2027-01-10", "next")).toBe("2027-01-27");
    expect(due("2027-01-10", "previous")).toBe("2027-01-25");
    // After the moved day comes the next one, not the 26th again.
    expect(due("2027-01-25", "previous")).toBe("2027-02-26");
    expect(due("2027-01-26", "next")).toBe("2027-01-27");
    expect(due("2027-01-27", "next")).toBe("2027-02-26");
    // 26 June 2027 is the fourth Saturday, 27 June a Sunday.
    expect(due("2027-06-01", "next")).toBe("2027-06-28");
    expect(due("2027-06-01", "previous")).toBe("2027-06-25");
    const once = { kind: "once" as const, on: "2027-01-26" };
    const o = { calendar: mh, onHoliday: "next" as const };
    expect(day(nextDue(once, endOfLocalDay("2027-01-26"), o))).toBe("2027-01-27");
    expect(nextDue(once, endOfLocalDay("2027-01-27"), o)).toBeNull();
    expect(
      day(
        eventDue(
          { kind: "event", event: "AGM", offset: { count: 1, unit: "days", direction: "after" } },
          at("2027-01-25T12:00:00+05:30"),
          o,
        ),
      ),
    ).toBe("2027-01-27");
  });

  it("takes the calendar of contracts too, and knows its missing year (C5)", () => {
    const c = workingCalendar({
      name: "Example State",
      weeklyOff: list.weeklyOff,
      years: list.years,
      holidays: list.holidays.map((date) => ({ date, name: "Republic Day" })),
      source: "an example, no notification",
      sourceDate: "2026-12-29",
      confirmed: false,
    });
    for (let n = 0; n < 365; n++) {
      const d = new Date(Date.UTC(2027, 0, 1 + n)).toISOString().slice(0, 10);
      expect(c.isBusinessDay(d), d).toBe(mh.isBusinessDay(d));
    }
    const missing = (x: BusinessCalendar) => {
      try {
        moveToBusinessDay("2028-01-01", "next", x);
      } catch (e) {
        return isYearMissing(e);
      }
      return null;
    };
    expect([missing(c), missing(mh)]).toEqual([true, true]);
    expect(isYearMissing(new RecurrenceError("recurrence_invalid"))).toBe(false);
  });

  it("asks the list only for days that can still be due", () => {
    const annual = { kind: "period" as const, period: "annual" as const };
    // The end of the last financial year lies in a year that the list lacks.
    const y = holidayListCalendar({ ...list, years: [2028], holidays: [] });
    const o = { calendar: y, onHoliday: "next" as const };
    expect(day(nextDue(annual, at("2027-06-01T12:00:00+05:30"), o))).toBe("2028-03-31");
    expect(reason(() => nextDue(annual, at("2028-06-01T12:00:00+05:30"), o))).toBe(
      "calendar_year_missing",
    );
    expect(
      reason(() => nextDue(annual, at("2027-06-01T12:00:00+05:30"), { onHoliday: "next" })),
    ).toBe("business_calendar_required");
  });

  it("needs last year's list only where it decides", () => {
    const monthly = { kind: "period" as const, period: "monthly" as const };
    const o = { calendar: mh, onHoliday: "next" as const };
    // 31 December 2026 is not in the list, but ten January days are.
    expect(day(nextDue(monthly, at("2027-01-10T12:00:00+05:30"), o))).toBe("2027-02-01");
    expect(
      nextDue({ kind: "once", on: "2026-12-31" }, at("2027-01-10T12:00:00+05:30"), o),
    ).toBeNull();
    const quarterly = {
      kind: "period" as const,
      period: "quarterly" as const,
      due: { count: 10, unit: "business_days" as const },
    };
    // Ten business days after 31 March 2027, a Wednesday; 10 April is a second Saturday.
    expect(day(nextDue(quarterly, at("2027-02-20T12:00:00+05:30"), { calendar: mh }))).toBe(
      "2027-04-13",
    );
    // The first of January is a day of the list, but nothing before it is known.
    const newYear = holidayListCalendar({ ...list, holidays: ["2027-01-01"] });
    expect(
      reason(() =>
        nextDue(monthly, endOfLocalDay("2027-01-01"), { calendar: newYear, onHoliday: "next" }),
      ),
    ).toBe("calendar_year_missing");
  });
});

describe("a long time to act after a short period", () => {
  const walk = (r: Recurrence, n: number) => {
    let after = at("2027-01-01T12:00:00+05:30");
    return Array.from({ length: n }, () => {
      after = nextDue(r, after)!;
      return day(after);
    });
  };
  it("leaves no turn out", () => {
    for (const count of [10, 30, 100])
      expect(
        walk({ kind: "period", period: "daily", due: { count, unit: "days" } }, 4),
        `${count}`,
      ).toEqual(["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"]);
    const weekly = (period: "weekly" | "fortnightly", count: number) =>
      walk({ kind: "period", period, anchor: "2026-01-05", due: { count, unit: "days" } }, 3);
    expect(weekly("weekly", 45)).toEqual(["2027-01-07", "2027-01-14", "2027-01-21"]);
    expect(weekly("fortnightly", 90)).toEqual(["2027-01-10", "2027-01-24", "2027-02-07"]);
  });
});
