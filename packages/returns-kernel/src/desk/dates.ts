// Days as YYYY-MM-DD text: no clock and no time zone. Working days are Monday to Friday without the
// holidays the caller gives.
const DAY = 86_400_000;
const pad = (n: number): string => String(n).padStart(2, "0");
export const isoDay = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`;
const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);

export const addDays = (day: string, n: number): string =>
  new Date(at(day) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number =>
  Math.round((at(to) - at(from)) / DAY);
/** 0 is Sunday. */
export const weekday = (day: string): number => new Date(at(day)).getUTCDay();
/** The last day of a month (1 is January). */
export const endOfMonth = (y: number, m: number): string =>
  new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/** The same day `n` months later, or the last day of a shorter month. */
export function addMonths(day: string, n: number): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const [year, month] = [first.getUTCFullYear(), first.getUTCMonth() + 1];
  const last = endOfMonth(year, month);
  const same = isoDay(year, month, d);
  return same < last ? same : last;
}

/** The `n`-th working day after a day, or before it when `n` is negative. */
export function workingDay(day: string, n: number, holidays: ReadonlySet<string>): string {
  const step = n > 0 ? 1 : -1;
  let left = Math.abs(n);
  let d = day;
  while (left > 0) {
    d = addDays(d, step);
    const w = weekday(d);
    if (w !== 0 && w !== 6 && !holidays.has(d)) left -= 1;
  }
  return d;
}

/** The `k`-th month of a financial year (1 is April), as a year and a month. */
export const monthOfYear = (fy: number, k: number): readonly [number, number] => [
  k <= 9 ? fy : fy + 1,
  ((k + 2) % 12) + 1,
];
