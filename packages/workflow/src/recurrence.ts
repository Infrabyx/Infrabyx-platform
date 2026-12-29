// The obligation vocabulary and its due dates (regulatory templates item (e); plan §6d; owner
// answer 3, R1-D-301; LDC-71, R1-D-329 (4); R1-D-333). A filed `Frequency / timeline` is mapped to
// one `Recurrence` by the product's reviewed table, never guessed:
// - `once` on a date;
// - a named period (daily to annual), due at the period's end plus an optional span; months,
//   quarters, half-years and years follow the financial year; weekly and fortnightly count from
//   an anchor date, the first period's end;
// - `event` with an offset before or after it (the product records each occurrence);
// - `interval` (LDC-71): every `count` `unit` from an anchor date, plus an optional span.
// A span is a count and a unit: hours, days, weeks, months, years, or business days, which need
// a `BusinessCalendar`, so they are refused without one. `holidayListCalendar` makes one from the
// holidays of a State that the product or the company gives (PR-LD-54): the platform ships no list,
// because each State notifies its own every year.
// Dates are local to the tenant's UTC offset (India's +05:30 by default, which has no daylight
// saving); a date-only due falls at the end of that local day.
import { CalendarError } from "@infrabyx/contracts/calendar";
import { z } from "zod";

export const SPAN_UNITS = ["hours", "days", "weeks", "months", "years", "business_days"] as const;
export type SpanUnit = (typeof SPAN_UNITS)[number];
export const RECURRENCE_PERIODS = [
  "daily",
  "weekly",
  "fortnightly",
  "monthly",
  "quarterly",
  "half_yearly",
  "annual",
] as const;
export type RecurrencePeriod = (typeof RECURRENCE_PERIODS)[number];

const localDate = z.iso.date();
/** A count and a unit (LDC-71). */
export const Span = z
  .object({ count: z.number().int().min(0).max(1000), unit: z.enum(SPAN_UNITS) })
  .strict();
export type Span = z.infer<typeof Span>;
/** A span before or after an event (owner answer 3; LDC-71 for units other than days). */
export const EventOffset = Span.extend({ direction: z.enum(["before", "after"]) }).strict();
export type EventOffset = z.infer<typeof EventOffset>;
/** An event key the product records (`AGM`, `board_meeting`, `allotment`). */
export const EVENT_KEY = /^[A-Za-z][A-Za-z0-9_.-]{1,63}$/;

export const Recurrence = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), on: localDate }).strict(),
  z
    .object({
      kind: z.literal("period"),
      period: z.enum(RECURRENCE_PERIODS),
      /** Weekly and fortnightly: the first period's end. */
      anchor: localDate.optional(),
      /** After the period's end (`Within 15 days of quarter-end`); none: the end itself. */
      due: Span.optional(),
    })
    .strict()
    .refine((r) => !["weekly", "fortnightly"].includes(r.period) || r.anchor !== undefined, {
      message: "a weekly or fortnightly period needs its anchor date",
    }),
  z
    .object({ kind: z.literal("event"), event: z.string().regex(EVENT_KEY), offset: EventOffset })
    .strict(),
  z
    .object({
      kind: z.literal("interval"),
      every: Span.refine((s) => s.count >= 1 && s.unit !== "hours", {
        message: "an interval is at least one day, week, month, year or business day",
      }),
      /** The first occurrence. */
      anchor: localDate,
      due: Span.optional(),
    })
    .strict(),
]);
export type Recurrence = z.infer<typeof Recurrence>;

/** Which local dates are business days (LDC-71); see `holidayListCalendar`. */
export interface BusinessCalendar {
  isBusinessDay(localDate: string): boolean;
}

/** The days that are off every week: Sundays; Saturdays too; or Sundays and the banks' two Saturdays. */
export const WEEKLY_OFF = ["SUN", "SAT_SUN", "SUN_AND_2ND_4TH_SAT"] as const;
export type WeeklyOff = (typeof WEEKLY_OFF)[number];
/** The holidays of one State or Union Territory, as somebody took them from its notification. */
export const HolidayList = z
  .object({
    /** Its two letters, `MH`. */
    state: z.string().regex(/^[A-Z]{2}$/),
    weeklyOff: z.enum(WEEKLY_OFF),
    /** The years for which the list is complete. A day of any other year is not guessed. */
    years: z.array(z.number().int().min(1900).max(9999)).min(1).max(100),
    holidays: z.array(localDate).max(5000),
  })
  .strict()
  .refine((l) => l.holidays.every((h) => l.years.includes(Number(h.slice(0, 4)))), {
    message: "a holiday lies outside the years of the list",
    path: ["holidays"],
  });
export type HolidayList = z.infer<typeof HolidayList>;

/**
 * The business days of a State from its list. A day of a year that the list does not cover throws
 * `RecurrenceError` with `calendar_year_missing`: a missing year must not read as a year without
 * holidays.
 */
export function holidayListCalendar(list: HolidayList): BusinessCalendar {
  const l = HolidayList.parse(list);
  const off = new Set(l.holidays);
  const years = new Set(l.years);
  return {
    isBusinessDay: (date) => {
      const x = ymd(localDate.parse(date));
      if (!years.has(x.y)) throw new RecurrenceError("calendar_year_missing");
      const day = new Date(toDays(x) * DAY).getUTCDay();
      if (day === 0 || off.has(date)) return false;
      if (day !== 6 || l.weeklyOff === "SUN") return true;
      const nth = Math.ceil(x.d / 7);
      return l.weeklyOff === "SUN_AND_2ND_4TH_SAT" && nth !== 2 && nth !== 4;
    },
  };
}

/** Where a due day goes that is no business day: to the one after it or the one before it. */
export type HolidayMove = "next" | "previous";
/** `date` itself when it is a business day, otherwise the nearest one in the direction. */
export function moveToBusinessDay(
  date: string,
  move: HolidayMove,
  calendar: BusinessCalendar,
): string {
  let n = toDays(ymd(localDate.parse(date)));
  for (let guard = 0; guard < 400; guard++, n += move === "next" ? 1 : -1)
    if (calendar.isBusinessDay(iso(fromDays(n)))) return iso(fromDays(n));
  throw new RecurrenceError("recurrence_invalid");
}

export interface DueOptions {
  /** The tenant's offset from UTC in minutes (default 330, +05:30). */
  utcOffsetMinutes?: number;
  /** The financial year's first month, 1 to 12 (default 4, April). */
  fiscalYearStartMonth?: number;
  calendar?: BusinessCalendar;
  /** With `calendar`: move a due day that is no business day (PR-LD-54); without it, it stays. */
  onHoliday?: HolidayMove;
}

/** A due date the vocabulary cannot compute without more (a business calendar, or a year of it). */
export class RecurrenceError extends Error {
  readonly status = 422;
  constructor(
    readonly reason: "business_calendar_required" | "calendar_year_missing" | "recurrence_invalid",
  ) {
    super(reason);
    this.name = "RecurrenceError";
  }
}

/** A year the calendar lacks: from `holidayListCalendar`, or from `workingCalendar` of contracts (C5). */
export const isYearMissing = (e: unknown): boolean =>
  (e instanceof RecurrenceError || e instanceof CalendarError) &&
  e.reason === "calendar_year_missing";

const DAY = 86_400_000;
interface Ymd {
  y: number;
  m: number; // 1-12
  d: number;
}
const ymd = (s: string): Ymd => {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  return { y, m, d };
};
const iso = (x: Ymd) =>
  `${String(x.y).padStart(4, "0")}-${String(x.m).padStart(2, "0")}-${String(x.d).padStart(2, "0")}`;
const fromDays = (n: number): Ymd => {
  const t = new Date(n * DAY);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const toDays = (x: Ymd) => Date.UTC(x.y, x.m - 1, x.d) / DAY;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addMonths = (x: Ymd, n: number): Ymd => {
  const idx = x.y * 12 + (x.m - 1) + n;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return { y, m, d: Math.min(x.d, lastDay(y, m)) };
};

function opts(o: DueOptions) {
  const off = o.utcOffsetMinutes ?? 330;
  const fy = o.fiscalYearStartMonth ?? 4;
  if (!Number.isInteger(off) || off < -720 || off > 840) throw new RangeError("utcOffsetMinutes");
  if (!Number.isInteger(fy) || fy < 1 || fy > 12) throw new RangeError("fiscalYearStartMonth");
  if (o.onHoliday !== undefined && !o.calendar)
    throw new RecurrenceError("business_calendar_required");
  return { off, fy, calendar: o.calendar, onHoliday: o.onHoliday };
}

/** The local date of an instant at the offset. */
export function localDateOf(at: Date, utcOffsetMinutes = 330): string {
  return iso(fromDays(Math.floor((at.getTime() + utcOffsetMinutes * 60_000) / DAY)));
}

/** The end of a local day (23:59:59.999) as an instant. */
export function endOfLocalDay(date: string, utcOffsetMinutes = 330): Date {
  return new Date((toDays(ymd(date)) + 1) * DAY - 1 - utcOffsetMinutes * 60_000);
}

function addDateSpan(
  date: string,
  span: Span,
  sign: 1 | -1,
  calendar: BusinessCalendar | undefined,
): string {
  const x = ymd(date);
  switch (span.unit) {
    case "days":
      return iso(fromDays(toDays(x) + sign * span.count));
    case "weeks":
      return iso(fromDays(toDays(x) + sign * 7 * span.count));
    case "months":
      return iso(addMonths(x, sign * span.count));
    case "years":
      return iso(addMonths(x, sign * 12 * span.count));
    case "business_days": {
      if (!calendar) throw new RecurrenceError("business_calendar_required");
      let n = toDays(x);
      for (let left = span.count, guard = 0; left > 0; guard++) {
        if (guard > 10_000) throw new RecurrenceError("recurrence_invalid");
        n += sign;
        if (calendar.isBusinessDay(iso(fromDays(n)))) left--;
      }
      return iso(fromDays(n));
    }
    default:
      throw new RecurrenceError("recurrence_invalid");
  }
}

/** A base local date (the end of that day) moved by a span, then off a holiday. */
function applySpan(
  base: string,
  span: Span | undefined,
  sign: 1 | -1,
  o: ReturnType<typeof opts>,
): Date {
  const due = spanned(base, span, sign, o);
  if (!o.onHoliday) return due;
  const on = localDateOf(due, o.off);
  const to = moveToBusinessDay(on, o.onHoliday, o.calendar!);
  return to === on ? due : endOfLocalDay(to, o.off);
}
function spanned(
  base: string,
  span: Span | undefined,
  sign: 1 | -1,
  o: ReturnType<typeof opts>,
): Date {
  if (!span || span.count === 0) return endOfLocalDay(base, o.off);
  if (span.unit === "hours")
    return new Date(endOfLocalDay(base, o.off).getTime() + sign * span.count * 3_600_000);
  return endOfLocalDay(addDateSpan(base, span, sign, o.calendar), o.off);
}

const MONTHS: Partial<Record<RecurrencePeriod, number>> = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  annual: 12,
};

/** The days of the periods that are shorter than a month. */
const PERIOD_DAYS: Partial<Record<RecurrencePeriod, number>> = {
  daily: 1,
  weekly: 7,
  fortnightly: 14,
};

/**
 * Whether the due day of `base` is over at `after` for certain. It is told from the days that the
 * calendar knows, so that last year's list is not needed for a day that has long passed: enough
 * business days between the two settle it. False means: work it out, and refuse if a year is missing.
 */
function isOver(
  base: string,
  span: Span | undefined,
  after: Date,
  o: ReturnType<typeof opts>,
): boolean {
  let first: number;
  let need = 1;
  if (span?.unit === "business_days" && span.count > 0) {
    if (!o.calendar) return false;
    first = toDays(ymd(base)) + 1;
    need = span.count;
  } else {
    const raw = spanned(base, span, 1, o);
    if (raw > after) return false;
    // No State has a month of holidays in a row.
    if (o.onHoliday !== "next" || raw.getTime() + 31 * DAY <= after.getTime()) return true;
    first = toDays(ymd(localDateOf(raw, o.off)));
  }
  const today = localDateOf(after, o.off);
  let n = toDays(ymd(today)) - (endOfLocalDay(today, o.off) > after ? 1 : 0);
  for (; n >= first && need > 0; n--)
    try {
      if (o.calendar!.isBusinessDay(iso(fromDays(n)))) need--;
    } catch (e) {
      if (!isYearMissing(e)) throw e;
      return false; // every day before it lies in an older year
    }
  return need === 0;
}

/** The end of the period that holds `date`, moved by `k` periods; null before a weekly anchor. */
function periodEnd(
  r: { period: RecurrencePeriod; anchor?: string | undefined },
  date: string,
  k: number,
  fy: number,
): string | null {
  const x = ymd(date);
  if (r.period === "daily") return iso(fromDays(toDays(x) + k));
  if (r.period === "weekly" || r.period === "fortnightly") {
    const step = r.period === "weekly" ? 7 : 14;
    const a = toDays(ymd(r.anchor!));
    const i = Math.max(0, Math.ceil((toDays(x) - a) / step)) + k;
    return i < 0 ? null : iso(fromDays(a + i * step));
  }
  const len = MONTHS[r.period]!;
  const since = x.y * 12 + (x.m - 1) - (fy - 1);
  const start = Math.floor(since / len) * len + k * len;
  const endIdx = start + len - 1 + (fy - 1);
  const y = Math.floor(endIdx / 12);
  const m = (endIdx % 12) + 1;
  return iso({ y, m, d: lastDay(y, m) });
}

/**
 * The first due instant strictly after `after`, or null when there is none (`once` already past,
 * or an `event`, whose due comes from `eventDue`). Throws `RecurrenceError` for business days
 * without a calendar.
 */
export function nextDue(
  recurrence: Recurrence,
  after: Date,
  options: DueOptions = {},
): Date | null {
  const r = Recurrence.parse(recurrence);
  const o = opts(options);
  const today = localDateOf(after, o.off);
  if (r.kind === "event") return null;
  if (r.kind === "once") {
    if (isOver(r.on, undefined, after, o)) return null;
    const at = applySpan(r.on, undefined, 1, o);
    return at > after ? at : null;
  }
  if (r.kind === "period") {
    // A due offset can carry the due of an earlier period past `after`: start a few periods back.
    const length = PERIOD_DAYS[r.period] ?? 28;
    const back = r.due ? 2 + Math.ceil(spanDays(r.due) / length) : 1;
    for (let k = -back; k < 100_000; k++) {
      const end = periodEnd(r, today, k, o.fy);
      if (end === null || isOver(end, r.due, after, o)) continue;
      const due = applySpan(end, r.due, 1, o);
      if (due > after) return due;
    }
    throw new RecurrenceError("recurrence_invalid");
  }
  // interval
  for (let k = 0; k < 100_000; k++) {
    const base = addDateSpan(
      r.anchor,
      { count: r.every.count * k, unit: r.every.unit },
      1,
      o.calendar,
    );
    if (isOver(base, r.due, after, o)) continue;
    const due = applySpan(base, r.due, 1, o);
    if (due > after) return due;
  }
  throw new RecurrenceError("recurrence_invalid");
}

/** The due instant of an `event` obligation for one occurrence of its event. */
export function eventDue(recurrence: Recurrence, occurredAt: Date, options: DueOptions = {}): Date {
  const r = Recurrence.parse(recurrence);
  if (r.kind !== "event") throw new RecurrenceError("recurrence_invalid");
  const o = opts(options);
  const sign = r.offset.direction === "after" ? 1 : -1;
  if (r.offset.unit === "hours")
    return new Date(occurredAt.getTime() + sign * r.offset.count * 3_600_000);
  return applySpan(localDateOf(occurredAt, o.off), r.offset, sign, o);
}

function spanDays(s: Span): number {
  const per: Record<SpanUnit, number> = {
    hours: 1 / 24,
    days: 1,
    weeks: 7,
    months: 31,
    years: 366,
    business_days: 2,
  };
  return s.count * per[s.unit];
}

/** The key of a frequency table: the filed text with its spaces collapsed. */
export const frequencyKey = (text: string): string =>
  text.normalize("NFC").trim().replace(/\s+/g, " ");
