// The working days of this package's own calculations, moved out of the share-loan part (C5; R1-D-724).
// `@infrabyx/contracts/calendar` is the place for a product: it knows lists by State, missing years and
// the last day of a period. This package may import no `@infrabyx` package (ADR-0015), so it keeps
// these three; `calendar.test.ts` proves that both answer the same.
import { RegcalcError } from "./errors.js";

export const dayOf = (iso: string, field: string): number => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  if (!Number.isFinite(t)) throw RegcalcError.input(field, "not a date (YYYY-MM-DD)");
  return Math.round(t / 86_400_000);
};

/**
 * Which dates (`YYYY-MM-DD`) are working days: the entity's calendar, or an exchange's trading days
 * for a loan against shares (PR-FBX-61). The same shape as `@infrabyx/workflow`'s
 * `BusinessCalendar`, so one object serves both. It must answer the same way every time it is asked.
 */
export interface BusinessCalendar {
  isBusinessDay(date: string): boolean;
}

export const isoOf = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);
const weekday = (day: number): boolean => {
  const wd = (day + 4) % 7; // 1970-01-01 was a Thursday: 0 = Sunday
  return wd !== 0 && wd !== 6;
};

/** Monday to Friday, with each of `holidays` (`YYYY-MM-DD`) excluded. */
export function holidayCalendar(holidays: readonly string[]): BusinessCalendar {
  const off = new Set(holidays.map((h, i) => dayOf(h, `holidays[${i}]`)));
  return { isBusinessDay: (date) => weekday(dayOf(date, "date")) && !off.has(dayOf(date, "date")) };
}

function working(day: number, calendar: BusinessCalendar | undefined): boolean {
  if (!calendar) return weekday(day);
  const r: unknown = calendar.isBusinessDay(isoOf(day));
  if (typeof r !== "boolean")
    throw RegcalcError.input("calendar", "isBusinessDay must return a boolean");
  return r;
}

/**
 * Excel's `NETWORKDAYS(from, to, holidays)`: working days from `from` to `to`, both counted. Without
 * a calendar, Monday to Friday with no holiday (the LEND-M01 model's formula).
 */
export function networkDays(from: string, to: string, calendar?: BusinessCalendar): number {
  const a = dayOf(from, "from");
  const b = dayOf(to, "to");
  const sign = b >= a ? 1 : -1;
  let n = 0;
  for (let d = Math.min(a, b); d <= Math.max(a, b); d++) if (working(d, calendar)) n++;
  return sign * n;
}

/** The date `n` working days after `from` (n ≥ 0; `from` itself when n is 0). */
export function addWorkingDays(from: string, n: number, calendar?: BusinessCalendar): string {
  if (!Number.isInteger(n) || n < 0)
    throw RegcalcError.range("n", "a whole number of days, 0 or more");
  let d = dayOf(from, "from");
  for (let left = n, guard = 0; left > 0; guard++) {
    if (guard > 10_000) throw RegcalcError.input("calendar", "no working day in 10,000 days");
    d++;
    if (working(d, calendar)) left--;
  }
  return isoOf(d);
}
