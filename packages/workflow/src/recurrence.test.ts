// The obligation vocabulary's due dates (item (e), plan §6d; LDC-71; R1-D-333). Instants are
// shown as local dates at +05:30 (India), the default.
import { describe, expect, it } from "vitest";
import {
  Recurrence,
  RecurrenceError,
  endOfLocalDay,
  eventDue,
  frequencyKey,
  localDateOf,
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
