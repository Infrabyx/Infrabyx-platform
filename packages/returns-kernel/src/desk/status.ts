// Which return applies, its calendar and the status of each line, as the owner's returns tracker gives
// them (golden: test/desk-fixtures/statuses.json). The day, the holidays, the profile and what was filed are
// inputs; the rules are a pack.
import { Decimal } from "decimal.js";
import { ReturnsKernelError } from "../errors.js";
import { calendarDate, inForce } from "../packs.js";
import {
  addDays,
  addMonths,
  daysBetween,
  endOfMonth,
  isoDay,
  monthOfYear,
  weekday,
  workingDay,
} from "./dates.js";
import {
  CREDIT_CYCLES,
  bookOf,
  flagOf,
  testTerms,
  type CreditCycle,
  type ReturnBook,
  type ReturnKind,
  type ReturnRule,
  type ReturnRulesPack,
} from "./packs.js";

/** What the rules ask about a company and its year. */
export interface ReturnProfile {
  /** The starting year of the financial year: 2026 is 1 April 2026 to 31 March 2027. */
  readonly fy: number;
  /** The day the statuses are read on. */
  readonly asOf: string;
  readonly holidays: readonly string[];
  /** A code of the pack's `layers`, and one of its `categories`; null where it is not known. */
  readonly layer: string | null;
  readonly category: string | null;
  /** Asset size in ₹ crore, a decimal text: the company's own, and its group's. */
  readonly assetsCrore: string | null;
  readonly groupAssetsCrore: string | null;
  /** The day the auditor signed the report, and the day the statutory auditor was appointed. */
  readonly signedOn: string | null;
  readonly auditorAppointedOn: string | null;
  /** The answers to the book's yes/no questions; one that is missing or null is reported. */
  readonly answers: Readonly<Record<string, boolean | null>>;
  /** A person's own decision on a return, by its code: it wins over the rules. */
  readonly overrides?: Readonly<Record<string, "Applies" | "Does not apply">>;
}

export type ReturnLineStatus =
  | "Filed"
  | "Filed on time"
  | "Filed late"
  | "OVERDUE"
  | "Due"
  | "Due within 7 days"
  | "Upcoming"
  | "Not applicable"
  | "Complete the Profile"
  | "Enter the due date"
  | "Enter the appointment date on the Profile";

export interface ReturnLine {
  readonly sheet: "Calendar" | "Submissions";
  readonly row: number;
  readonly code: string;
  readonly period: string;
  readonly ref: string;
  readonly due: string | null;
  readonly filed: string | null;
  readonly status: ReturnLineStatus | null;
  /** The questions this line's rule asks that nobody answered; the rule reads each as "no". */
  readonly unanswered: readonly string[];
  /** The day this credit information cycle first existed, where the line is of an earlier one. */
  readonly notBefore?: string;
}

/** What was filed, by the row of its line. */
export interface ReturnsFiled {
  readonly calendar: ReadonlyMap<number, string>;
  /** The day each of the four credit information companies received a cycle's file. */
  readonly submissions: ReadonlyMap<number, readonly (string | null)[]>;
}

export interface ReturnApplicability {
  readonly answer:
    "Applies" | "Does not apply" | "Complete the Profile" | "Outside these Directions";
  readonly overridden: boolean;
  readonly unanswered: readonly string[];
}

const MONTHS = [
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
  "January",
  "February",
  "March",
] as const;

const refuse = (message: string, field: string): never => {
  throw new ReturnsKernelError("input_invalid", message, field);
};
export const holidaySet = (days: readonly string[]): ReadonlySet<string> =>
  new Set(days.map((d, i) => calendarDate(d, `holidays[${i}]`)));

function crore(value: string | null, field: string): Decimal {
  if (value === null) return new Decimal(0);
  if (typeof value !== "string" || !/^\d{1,15}(\.\d{1,10})?$/.test(value))
    return refuse("must be an amount in ₹ crore as decimal text", field);
  return new Decimal(value);
}

/** Refuses a profile the rules cannot read, rather than reading it as "no". */
function checkProfile(pack: ReturnRulesPack, p: ReturnProfile): void {
  if (!Number.isInteger(p.fy) || p.fy < 1900 || p.fy > 9998)
    refuse("must be the starting year of the financial year", "fy");
  calendarDate(p.asOf, "asOf");
  if (p.signedOn !== null) calendarDate(p.signedOn, "signedOn");
  if (p.auditorAppointedOn !== null) calendarDate(p.auditorAppointedOn, "auditorAppointedOn");
  if (p.layer !== null && !Object.hasOwn(pack.layers, p.layer))
    refuse("is not a layer of the pack", "layer");
  if (p.category !== null && !Object.hasOwn(pack.categories, p.category))
    refuse("is not a category of the pack", "category");
  const codes = new Set(pack.books.flatMap((b) => b.items.map((i) => i.code)));
  for (const [code, v] of Object.entries(p.overrides ?? {})) {
    if (!codes.has(code)) refuse("is no return of the pack", `overrides.${code}`);
    if ((v as unknown) !== "Applies" && (v as unknown) !== "Does not apply")
      refuse('must be "Applies" or "Does not apply"', `overrides.${code}`);
  }
}

/** Whether a rule's test holds: "and" binds before "or"; a word nobody set is "no". */
export function ruleHolds(test: string, flags: Readonly<Record<string, boolean>>): boolean {
  const alternatives = testTerms(test);
  return (
    alternatives.length === 0 ||
    alternatives.some((all) =>
      all.every((t) => (flags[flagOf(t)] === true) !== t.startsWith("not ")),
    )
  );
}

function applicabilityOf(
  pack: ReturnRulesPack,
  book: ReturnBook,
  p: ReturnProfile,
): (item: ReturnRule) => ReturnApplicability {
  const assets = crore(p.assetsCrore, "assetsCrore");
  const group = crore(p.groupAssetsCrore, "groupAssetsCrore");
  const { answers } = p;
  const flags: Record<string, boolean> = {
    A100: assets.gte(100),
    A500: assets.gte(500),
    A5000: assets.gte(5000),
    A100G: Decimal.max(assets, group).gte(100),
    ...Object.fromEntries(Object.keys(pack.layers).map((k) => [k, p.layer === k])),
    ...Object.fromEntries(Object.keys(pack.categories).map((k) => [k, p.category === k])),
    ...Object.fromEntries(Object.keys(book.answers).map((k) => [k, answers[k] === true])),
    NOPF: answers.PF === false && answers.CUST === false,
  };
  const complete =
    p.layer !== null &&
    p.category !== null &&
    assets.gt(0) &&
    book.required.every((k) => typeof answers[k] === "boolean");
  const outside = book.outside !== null && p.category === book.outside;
  return (item) => {
    const override = p.overrides?.[item.code];
    if (override !== undefined) return { answer: override, overridden: true, unanswered: [] };
    const asked = [...new Set(testTerms(item.test).flat().map(flagOf))];
    const unanswered = asked.filter((k) => k in book.answers && typeof answers[k] !== "boolean");
    // a group that nobody sized is not a small one
    if (asked.includes("A100G") && p.groupAssetsCrore === null && assets.lt(100))
      unanswered.push("groupAssetsCrore");
    const answer = !complete
      ? "Complete the Profile"
      : outside
        ? "Outside these Directions"
        : ruleHolds(item.test, flags)
          ? "Applies"
          : "Does not apply";
    return { answer, overridden: false, unanswered };
  };
}

/** Whether each return of a book applies to a company, by its code. */
export function returnApplicability(
  pack: ReturnRulesPack,
  kind: ReturnKind,
  profile: ReturnProfile,
): ReadonlyMap<string, ReturnApplicability> {
  checkProfile(pack, profile);
  const book = bookOf(pack, kind);
  const of = applicabilityOf(pack, book, profile);
  return new Map(book.items.map((i) => [i.code, of(i)]));
}

const filedStatus = (due: string | null, filed: string): ReturnLineStatus =>
  due === null ? "Filed" : filed <= due ? "Filed on time" : "Filed late";
const dueStatus = (due: string, asOf: string): ReturnLineStatus =>
  asOf > due ? "OVERDUE" : daysBetween(asOf, due) <= 7 ? "Due within 7 days" : "Due";

function lineStatus(
  answer: ReturnApplicability["answer"],
  ref: string,
  due: string | null,
  filed: string | null,
  asOf: string,
): ReturnLineStatus | null {
  if (answer !== "Applies")
    return answer === "Complete the Profile" ? "Complete the Profile" : "Not applicable";
  if (filed) return filedStatus(due, filed);
  if (due === null) return null;
  return asOf <= due && ref > asOf ? "Upcoming" : dueStatus(due, asOf);
}

/** The status of a return brought forward from an earlier year, by its own due date. */
export function broughtForwardStatus(
  due: string | null,
  filed: string | null,
  asOf: string,
): ReturnLineStatus {
  calendarDate(asOf, "asOf");
  if (due !== null) calendarDate(due, "due");
  if (filed !== null) return filedStatus(due, calendarDate(filed, "filed"));
  return due === null ? "Enter the due date" : dueStatus(due, asOf);
}

const LAST_MONTH: Readonly<Record<string, (k: number) => number>> = {
  M: (k) => k,
  Q: (k) => 3 * k,
  H: (k) => 6 * k,
  Y: () => 12,
};
const LABEL: Readonly<Record<string, (k: number) => string>> = {
  W: (k) => `Week ${k}`,
  M: (k) => MONTHS[k - 1] ?? "",
  Q: (k) => `Quarter ${k}`,
  H: (k) => (k === 1 ? "Half-year to 30 September" : "Half-year to 31 March"),
  Y: () => "Year",
};

/** The reference date and the due date of a calendar line; null for a week outside the year. */
function datesOf(
  item: ReturnRule,
  k: number,
  p: Pick<ReturnProfile, "fy" | "signedOn" | "auditorAppointedOn">,
  holidays: ReadonlySet<string>,
): { ref: string; due: string | null } | null {
  const { fy } = p;
  if (item.rule === "week") {
    const first = isoDay(fy, 4, 1);
    const friday = addDays(first, ((5 - weekday(first) + 7) % 7) + 7 * (k - 1));
    if (friday > isoDay(fy + 1, 3, 31)) return null;
    // the Friday, or the working day before it where the Friday is a holiday
    return { ref: workingDay(addDays(friday, 1), -1, holidays), due: addDays(friday, item.days) };
  }
  if (item.rule === "audit_report") {
    const last = isoDay(fy + 1, 12, 31);
    const due = p.signedOn ? workingDay(p.signedOn, item.days, holidays) : last;
    return { ref: isoDay(fy + 1, 3, 31), due: due < last ? due : last };
  }
  if (item.rule === "auditor_appointed") {
    const on = p.auditorAppointedOn;
    return { ref: on ?? isoDay(fy + 1, 3, 31), due: on ? addMonths(on, item.days) : null };
  }
  const month = LAST_MONTH[item.periodicity ?? ""]?.(k);
  if (month === undefined) return null;
  const ref = endOfMonth(...monthOfYear(fy, month));
  return { ref, due: item.rule === "months" ? addMonths(ref, item.days) : addDays(ref, item.days) };
}

const cyclesOn = (pack: ReturnRulesPack, day: string): ReturnRulesPack["creditCycles"][number] => {
  const c = pack.creditCycles.find((x) => inForce(x, day));
  if (!c) throw new ReturnsKernelError("pack_invalid", "no credit cycle holds the day", "pack");
  return c;
};

/** The reference date and the due date of a credit information cycle of a month (1 is January). */
export function creditCycleDates(
  pack: ReturnRulesPack,
  year: number,
  month: number,
  cycle: CreditCycle,
): { ref: string; due: string; used: boolean } {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12)
    refuse("must be a month of a year, 1 to 12", "month");
  if (!CREDIT_CYCLES.includes(cycle)) refuse("is not a cycle", "cycle");
  const rule = cyclesOn(pack, isoDay(year, month, 1));
  const ref =
    cycle === "ME" ? endOfMonth(year, month) : isoDay(year, month, rule.referenceDays[cycle]);
  return { ref, due: addDays(ref, rule.dueDays[cycle]), used: !rule.notUsed.includes(cycle) };
}

/** The day the credit data of the next cycle after a day (or of that day) is due. */
export function nextCreditDue(pack: ReturnRulesPack, day: string): string {
  const [y = 0, m = 1] = calendarDate(day, "day").split("-").map(Number);
  const rule = cyclesOn(pack, day);
  // before the weekly cycles: within the days of a cycle, counted from the day itself
  if (rule.notUsed.length > 0) return addDays(day, rule.dueDays.W2);
  for (const c of CREDIT_CYCLES) {
    const dates = creditCycleDates(pack, y, m, c);
    if (day <= dates.ref) return dates.due;
  }
  throw new ReturnsKernelError("pack_invalid", "no cycle follows the day", "pack");
}

/** Every line of a book's year with its dates and its status, in the order of its sheets. */
export function returnLines(
  pack: ReturnRulesPack,
  kind: ReturnKind,
  profile: ReturnProfile,
  filed: ReturnsFiled,
): ReturnLine[] {
  checkProfile(pack, profile);
  const book = bookOf(pack, kind);
  const holidays = holidaySet(profile.holidays);
  const of = applicabilityOf(pack, book, profile);
  const items = new Map(book.items.map((x) => [x.code, x]));
  const day = (d: string, row: number) => calendarDate(d, `filed[${row}]`);
  // a day filed on a row the book does not have would be dropped without a word
  const calendarRows = new Set(book.calendar.map((c) => c.row));
  for (const row of filed.calendar.keys())
    if (!calendarRows.has(row)) refuse("is no line of the calendar", `filed[${row}]`);
  for (const [row, days] of filed.submissions) {
    if (!book.submissions.some((s) => s.firstRow <= row && row <= s.lastRow))
      refuse("is no line of the submissions", `filed[${row}]`);
    if (days.length > 4) refuse("has more than the four companies", `filed[${row}]`);
  }
  const out: ReturnLine[] = [];
  for (const c of book.calendar) {
    const item = items.get(c.code);
    const dates = item && datesOf(item, c.period, profile, holidays);
    if (!item || !dates) {
      // the 53rd week, in a year without one
      if (filed.calendar.has(c.row)) refuse("is no line of this year", `filed[${c.row}]`);
      continue;
    }
    const a = of(item);
    const given = filed.calendar.get(c.row);
    const on = given === undefined ? null : day(given, c.row);
    out.push({
      sheet: "Calendar",
      row: c.row,
      code: c.code,
      period: c.label ?? LABEL[item.periodicity ?? ""]?.(c.period) ?? "",
      ...dates,
      filed: on,
      status:
        a.answer === "Applies" && item.rule === "auditor_appointed" && !on && dates.due === null
          ? "Enter the appointment date on the Profile"
          : lineStatus(a.answer, dates.ref, dates.due, on, profile.asOf),
      unanswered: a.unanswered,
    });
  }
  for (const s of book.submissions) {
    const item = items.get(s.code) as ReturnRule;
    const a = of(item);
    for (let row = s.firstRow; row <= s.lastRow; row += 1) {
      const n = row - s.firstRow;
      const cycle = CREDIT_CYCLES[n % 4] as CreditCycle;
      const k = Math.floor(n / 4) + 1;
      const { ref, due, used } = creditCycleDates(pack, ...monthOfYear(profile.fy, k), cycle);
      const got = (filed.submissions.get(row) ?? [])
        .filter((d): d is string => d !== null)
        .map((d) => day(d, row))
        .sort();
      const last = got.at(-1) ?? null;
      const early = a.answer === "Applies" && !used;
      const first = early
        ? pack.creditCycles.find(
            (c) => c.from !== null && c.from > ref && !c.notUsed.includes(cycle),
          )
        : undefined;
      out.push({
        sheet: "Submissions",
        row,
        code: s.code,
        period: `${MONTHS[k - 1] ?? ""} ${cycle}`,
        ref,
        due,
        filed: last,
        // filed is filed with all four companies; one or two of them leave the line open
        status: early
          ? "Not applicable"
          : lineStatus(a.answer, ref, due, got.length === 4 ? last : null, profile.asOf),
        unanswered: a.unanswered,
        ...(first?.from ? { notBefore: first.from } : {}),
      });
    }
  }
  return out;
}
