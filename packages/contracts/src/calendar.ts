// @infrabyx/contracts/calendar — working days, the last day of a period and day counts (owner order of
// 29 Dec 2026, C5; R1-D-724). Plain functions on local dates (`YYYY-MM-DD`): no clock, no settings and no
// list of holidays. A list is data that somebody took from a source; a year it lacks is refused.
import { z } from "zod";

export type CalendarReason = "input_invalid" | "calendar_year_missing" | "calendar_required";

/** A day that cannot be worked out. `status` is 422: a product answers its usual validation problem. */
export class CalendarError extends Error {
  readonly status = 422;
  constructor(
    readonly reason: CalendarReason,
    message: string,
  ) {
    super(message);
    this.name = "CalendarError";
  }
}
const bad = (message: string) => new CalendarError("input_invalid", message);

/** The shape that `workflow`, `regcalc`, `registers` and `config` take too. */
export interface BusinessCalendar {
  /** The same answer every time for the same local date. */
  isBusinessDay(localDate: string): boolean;
}

const DAY = 86_400_000;
const exists = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
};
const dayOf = (date: string, what: string): number => {
  if (typeof date !== "string" || !exists(date))
    throw bad(`${what}: not a day of the calendar (YYYY-MM-DD)`);
  return Date.parse(`${date}T00:00:00Z`) / DAY;
};
const isoOf = (day: number): string => {
  const d = new Date(day * DAY);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() > 9999 || d.getUTCFullYear() < 1000)
    throw bad("the day is outside the calendar");
  return d.toISOString().slice(0, 10);
};
/** 0 = Sunday; 1970-01-01 was a Thursday. */
const weekday = (day: number): number => (((day + 4) % 7) + 7) % 7;

const LocalDate = z.string().refine(exists, "a day of the calendar, YYYY-MM-DD");

/** The days off every week: Sunday; Saturday too; or Sunday and the second and fourth Saturday. */
export const CALENDAR_WEEKLY_OFF = ["SUN", "SAT_SUN", "SUN_AND_2ND_4TH_SAT"] as const;
export type CalendarWeeklyOff = (typeof CALENDAR_WEEKLY_OFF)[number];

/** One list, as somebody took it from its source: of a State, a bank, a court, an exchange. */
export const WorkingCalendarData = z
  .strictObject({
    name: z.string().trim().min(1).max(200),
    weeklyOff: z.enum(CALENDAR_WEEKLY_OFF),
    /** The years for which the list is complete. */
    years: z.array(z.number().int().min(1900).max(2200)).min(1).max(100),
    holidays: z
      .array(z.strictObject({ date: LocalDate, name: z.string().trim().min(1).max(200) }))
      .max(5000),
    /** Days worked although the week or the list has them off. */
    worked: z.array(LocalDate).max(500).optional(),
    /** The notification or the page, and the day it was read. */
    source: z.string().trim().min(3).max(500),
    sourceDate: LocalDate,
    /** True once counsel, or whoever answers for it, has confirmed the list. */
    confirmed: z.boolean(),
  })
  .refine(
    (l) =>
      [...l.holidays.map((h) => h.date), ...(l.worked ?? [])].every((d) =>
        l.years.includes(Number(d.slice(0, 4))),
      ),
    "a day lies outside the years of the list",
  );
export type WorkingCalendarData = z.infer<typeof WorkingCalendarData>;

export interface WorkingCalendar extends BusinessCalendar {
  /** Why nobody works on that day: the names of its holidays, `weekly off`, or none for a working day. */
  closedFor(localDate: string): string[];
  /** The names of the lists that nobody has confirmed: a screen says so beside the day. */
  readonly unconfirmed: readonly string[];
}

/**
 * The working days of one or more lists together: a day works when every list says so. A day of a
 * year that one of them lacks is refused with `calendar_year_missing`, because a missing year must
 * not read as a year without holidays.
 */
export function workingCalendar(...lists: readonly WorkingCalendarData[]): WorkingCalendar {
  if (lists.length === 0)
    throw new CalendarError("calendar_required", "no list of holidays was given");
  const all = lists.map((raw) => {
    const r = WorkingCalendarData.safeParse(raw);
    if (!r.success) throw bad(`the list of holidays: ${r.error.issues[0]?.message ?? "wrong"}`);
    const names = new Map<string, string>();
    for (const h of r.data.holidays)
      names.set(h.date, names.has(h.date) ? `${names.get(h.date)}, ${h.name}` : h.name);
    return {
      ...r.data,
      names,
      has: new Set(r.data.years),
      works: new Set(r.data.worked ?? []),
    };
  });
  const closedFor = (date: string): string[] => {
    const day = dayOf(date, "date");
    const year = Number(date.slice(0, 4));
    const wd = weekday(day);
    const nth = Math.ceil(Number(date.slice(8)) / 7);
    const why = new Set<string>();
    for (const l of all) {
      if (!l.has.has(year))
        throw new CalendarError("calendar_year_missing", `${l.name}: the year ${year} is missing`);
      if (l.works.has(date)) continue;
      const holiday = l.names.get(date);
      if (holiday) why.add(holiday);
      else if (
        wd === 0 ||
        (wd === 6 &&
          (l.weeklyOff === "SAT_SUN" ||
            (l.weeklyOff === "SUN_AND_2ND_4TH_SAT" && (nth === 2 || nth === 4))))
      )
        why.add("weekly off");
    }
    return [...why];
  };
  return {
    closedFor,
    isBusinessDay: (date) => closedFor(date).length === 0,
    unconfirmed: all.filter((l) => !l.confirmed).map((l) => l.name),
  };
}

/**
 * Monday to Friday, with each of `holidays` off. It knows no missing year: for a period that ends in
 * law use `workingCalendar`. The same rule as `holidayCalendar` of `@infrabyx/regcalc`.
 */
export function holidayCalendar(holidays: readonly string[]): BusinessCalendar {
  const off = new Set(holidays.map((h, i) => dayOf(h, `holidays[${i}]`)));
  return {
    isBusinessDay: (date) => {
      const day = dayOf(date, "date");
      return weekday(day) !== 0 && weekday(day) !== 6 && !off.has(day);
    },
  };
}

const FAR = 100_000;
function works(day: number, calendar: BusinessCalendar): boolean {
  const r: unknown = calendar.isBusinessDay(isoOf(day));
  if (typeof r !== "boolean") throw bad("isBusinessDay must return a boolean");
  return r;
}
/** The `n`-th working day after `day`, or before it for a negative `n`; `day` itself for 0. */
function step(day: number, n: number, calendar: BusinessCalendar): number {
  const by = n < 0 ? -1 : 1;
  let d = day;
  let closed = 0;
  for (let left = Math.abs(n); left > 0;) {
    d += by;
    if (works(d, calendar)) {
      left--;
      closed = 0;
    } else if (++closed > 366) throw bad("no working day within a year");
  }
  return d;
}
const whole = (n: number, what: string, min: number): number => {
  if (!Number.isInteger(n) || n < min || n > FAR)
    throw bad(`${what}: a whole number from ${min} to ${FAR}`);
  return n;
};

/** The date `n` working days after `from`, or before it for a negative `n`. `from` never counts. */
export function addWorkingDays(from: string, n: number, calendar: BusinessCalendar): string {
  return isoOf(step(dayOf(from, "from"), whole(n, "n", -FAR), calendar));
}

/** `date` itself when it works, otherwise the nearest working day in the direction. */
export function moveToWorkingDay(
  date: string,
  move: "next" | "previous",
  calendar: BusinessCalendar,
): string {
  const day = dayOf(date, "date");
  return isoOf(works(day, calendar) ? day : step(day, move === "next" ? 1 : -1, calendar));
}

/** Which of the two ends count: the last alone (the first day is left out), the first, both, none. */
export type DayEnds = "last" | "first" | "both" | "none";

/**
 * The days from `from` to `to`; with `calendar`, the working days alone. `ends` has no default,
 * because "within 7 days", "a stay of 7 nights" and "7 clear days" count differently.
 */
export function countDays(
  from: string,
  to: string,
  o: { ends: DayEnds; calendar?: BusinessCalendar },
): number {
  const [a, b] = span(from, to, o.ends);
  if (!o.calendar) return Math.max(0, b - a + 1);
  let n = 0;
  for (let d = a; d <= b; d++) if (works(d, o.calendar)) n++;
  return n;
}
/** The first and the last day that count. */
function span(from: string, to: string, ends: DayEnds): [number, number] {
  const a = dayOf(from, "from");
  const b = dayOf(to, "to");
  if (b < a) throw bad("to: lies before from");
  if (b - a > FAR) throw bad("to: lies too far after from");
  return [
    ends === "last" || ends === "none" ? a + 1 : a,
    ends === "first" || ends === "none" ? b - 1 : b,
  ];
}

/** `n` months on; `held` tells whether the month is too short for the day. */
function plusMonths(day: number, n: number): { day: number; held: boolean } {
  const [y, m, d] = isoOf(day).split("-").map(Number) as [number, number, number];
  const at = y * 12 + (m - 1) + n;
  const year = Math.floor(at / 12);
  const month = at - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return { day: Date.UTC(year, month, Math.min(d, last)) / DAY, held: d > last };
}

/**
 * The same day of each of the next `count` months. The day is kept: from 31 Jan it is 28 Feb and
 * then 31 Mar again, where adding a month to the month before would stay at 28.
 */
export function monthDates(from: string, count: number): string[] {
  const day = dayOf(from, "from");
  return Array.from({ length: whole(count, "count", 0) }, (_, i) =>
    isoOf(plusMonths(day, i + 1).day),
  );
}

/** How many of the counted days fall into each month (`2027-02`): for an amount that is split by month. */
export function daysByMonth(
  from: string,
  to: string,
  o: { ends: DayEnds; calendar?: BusinessCalendar },
): { month: string; days: number }[] {
  const [a, b] = span(from, to, o.ends);
  const out: { month: string; days: number }[] = [];
  for (let d = a; d <= b; d++) {
    const month = isoOf(d).slice(0, 7);
    if (out.at(-1)?.month !== month) out.push({ month, days: 0 });
    if (!o.calendar || works(d, o.calendar)) out.at(-1)!.days++;
  }
  return out;
}

export interface CalendarPeriod {
  count: number;
  unit: "days" | "working_days" | "weeks" | "months" | "years";
}
export interface LastDayRule {
  /**
   * Whether the day the period starts on counts. A text that says "from" a day usually leaves it
   * out (General Clauses Act 1897, s. 9 [OWNER-DECIDED 30 Dec 2026, on research]); a contract can say otherwise.
   */
  firstDay: "excluded" | "included";
  /**
   * What a closed last day does: it stays (the default), or goes to the next or the previous
   * working day (for an act in a court or an office: s. 10 of the same Act [OWNER-DECIDED 30 Dec 2026, on research]).
   */
  ifClosed?: "stay" | "next" | "previous";
  /** Needed for `working_days`, `next` and `previous`. */
  calendar?: BusinessCalendar;
}

/**
 * The last day of a period. `counted` is where the count ends, `on` the day after `ifClosed`; both,
 * so that a screen can say why they differ. Months end on the same day of a later month; when that
 * month is too short, on its last day.
 */
export function lastDay(
  from: string,
  period: CalendarPeriod,
  rule: LastDayRule,
): { on: string; counted: string } {
  const start = dayOf(from, "from");
  const n = whole(period.count, "count", 1);
  if (rule.firstDay !== "excluded" && rule.firstDay !== "included")
    throw bad("firstDay: excluded or included");
  const { calendar, ifClosed = "stay" } = rule;
  if (!calendar && (period.unit === "working_days" || ifClosed !== "stay"))
    throw new CalendarError("calendar_required", "this rule needs a calendar");
  const first = rule.firstDay === "included" ? 1 : 0;
  let day: number;
  switch (period.unit) {
    case "days":
      day = start + n - first;
      break;
    case "weeks":
      day = start + n * 7 - first;
      break;
    case "months":
    case "years": {
      const to = plusMonths(start, period.unit === "years" ? n * 12 : n);
      // From 1 Mar with that day, a month ends on 31 Mar; from 31 Jan, on 28 Feb and not on the 27th.
      day = to.held ? to.day : to.day - first;
      break;
    }
    case "working_days":
      day = step(first ? start - 1 : start, n, calendar!);
      break;
    default:
      throw bad("unit: days, working_days, weeks, months or years");
  }
  const counted = isoOf(day);
  return {
    counted,
    on: ifClosed === "stay" ? counted : moveToWorkingDay(counted, ifClosed, calendar!),
  };
}

/** The local date of an instant: 02:00 on Friday in India is a Friday, though it is Thursday in UTC. */
export function localDay(at: Date, timeZone = "Asia/Kolkata"): string {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) throw bad("at: not an instant");
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const of = (type: string) => p.find((x) => x.type === type)!.value;
  return `${of("year").padStart(4, "0")}-${of("month")}-${of("day")}`;
}

/** The uses of a calendar at a company, each with the lists that count for it. */
export const EntityCalendars = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "a use: small letters, digits and _"),
  z
    .array(z.string().regex(/^[a-z0-9_-]{1,40}$/, "a list's code: small letters, digits, _ and -"))
    .min(1)
    .max(10),
);
export type EntityCalendars = z.infer<typeof EntityCalendars>;
