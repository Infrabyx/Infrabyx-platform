// How long records are kept (docs/phases/R1-keeping-periods-plan.md; R1-D-726; IPB-02-24): a class of
// records, its periods with their sources, and the day on which its time ends. Plain data and
// functions: no clock, no list of any product, and nothing here deletes.
import { z } from "zod";
import { lastDay } from "./calendar.js";

const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "a day as YYYY-MM-DD")
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d);
  }, "no such day");
const Id = z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/, "a lower-case id");

export const KeepingPeriod = z.strictObject({
  /** The law, rule or contract, and the day on which somebody last read it there. */
  source: z.strictObject({ text: z.string().min(3).max(500), readOn: Day }),
  /** Who confirmed the period, by role, and when. Null: nobody in the product has taken it over yet. */
  confirmed: z.strictObject({ by: z.string().min(2).max(100), on: Day }).nullable(),
  /**
   * The event whose day it counts from, such as `filing`, `last_entry`, `completion`, `redemption` or
   * `last_processing`. The product gives the day of each event as a fact of the record.
   */
  countsFrom: Id,
  /** That very day (the default), or the 31 March that ends its financial year. */
  from: z.enum(["day", "financial_year_end"]).default("day"),
  keep: z.strictObject({
    count: z.number().int().min(1).max(1200),
    unit: z.enum(["days", "weeks", "months", "years"]),
  }),
  /** The rule holds only from this day on: a record that is gone by then does not know it. */
  appliesFrom: Day.optional(),
});
export type KeepingPeriod = z.infer<typeof KeepingPeriod>;

export const RecordClass = z.strictObject({
  class: Id,
  name: z.string().min(2).max(200),
  periods: z.array(KeepingPeriod).min(1).max(10),
  /** What a person should do when the time has ended. A word for a screen: no code acts on it. */
  atEnd: z.enum(["review", "erase", "anonymise", "hand_over"]),
});
export type RecordClass = z.infer<typeof RecordClass>;

/** The classes of a product, each once. It throws on a wrong or doubled one. */
export function recordClasses(
  list: readonly z.input<typeof RecordClass>[],
): Map<string, RecordClass> {
  const out = new Map<string, RecordClass>();
  for (const c of list.map((x) => RecordClass.parse(x))) {
    if (out.has(c.class)) throw new RangeError(`the class ${c.class} is named twice`);
    out.set(c.class, c);
  }
  return out;
}

/**
 * At least one year from the last processing, for personal data and its logs: put it beside the other
 * periods of such a class, and give `last_processing` as a fact.
 */
export const PROCESSING_YEAR: Readonly<KeepingPeriod> = Object.freeze<KeepingPeriod>({
  source: {
    text: "Digital Personal Data Protection Rules, 2025, rule 8(3) [OWNER-DECIDED 30 Dec 2026, on research]",
    readOn: "2026-12-29",
  },
  confirmed: null,
  countsFrom: "last_processing",
  from: "day",
  keep: { count: 1, unit: "years" },
  appliesFrom: "2027-05-13",
});

/** The day of each event of one record. Null or absent: it has not happened, or nobody knows. */
export type KeepingFacts = Readonly<Record<string, string | null | undefined>>;

export interface Keeping {
  /**
   * `open`: an event is missing, so there is no last day. `kept`: until `lastDay`. `unconfirmed`: the
   * days are over, but nobody has confirmed a period. `ended`: every period is over and confirmed.
   */
  state: "open" | "kept" | "unconfirmed" | "ended";
  /** The last day of the longest period whose event is known. Null when none is. */
  lastDay: string | null;
  /** The period that decides `lastDay`. */
  because: KeepingPeriod | null;
  /** Events that a period waits for. */
  missing: string[];
}

const financialYearEnd = (day: string) => {
  const y = Number(day.slice(0, 4));
  return `${day.slice(5) > "03-31" ? y + 1 : y}-03-31`;
};

/** The last day of one period, or null while its event is missing. The day of the event does not count. */
export function periodEnds(p: KeepingPeriod, facts: KeepingFacts): string | null {
  const fact = Object.hasOwn(facts, p.countsFrom) ? facts[p.countsFrom] : null;
  if (fact === null || fact === undefined) return null;
  const day = Day.parse(fact);
  return lastDay(p.from === "financial_year_end" ? financialYearEnd(day) : day, p.keep, {
    firstDay: "excluded",
  }).on;
}

/**
 * Until when a record is kept, as seen on `today` (`localDay(now)`). The longest period counts. A rule
 * that applies only later counts for a record that is still there on that day.
 */
export function keepingOf(cls: RecordClass, facts: KeepingFacts, today: string): Keeping {
  Day.parse(today);
  const all = cls.periods.map((p) => ({ p, ends: periodEnds(p, facts) }));
  const now = all.filter(({ p }) => !p.appliesFrom || p.appliesFrom <= today);
  let later = all.filter((x) => !now.includes(x));
  // With no rule in force yet, the later ones count already.
  const counted = now.length ? [...now] : later.splice(0);
  // One period can carry the record to the day on which the next rule begins, and so on.
  for (;;) {
    const open = counted.some((x) => x.ends === null);
    const end = counted.reduce((m, x) => (x.ends && x.ends > m ? x.ends : m), "");
    const next = later.filter(({ p }) => open || p.appliesFrom! <= end);
    if (next.length === 0) break;
    counted.push(...next);
    later = later.filter((x) => !next.includes(x));
  }
  const longest = counted.reduce<(typeof all)[number] | null>(
    (m, x) => (x.ends && (!m || x.ends > m.ends!) ? x : m),
    null,
  );
  const missing = [
    ...new Set(counted.filter((x) => x.ends === null).map((x) => x.p.countsFrom)),
  ].sort();
  const over = !longest || longest.ends! < today;
  return {
    state: missing.length
      ? "open"
      : !over
        ? "kept"
        : counted.every(({ p }) => p.confirmed)
          ? "ended"
          : "unconfirmed",
    lastDay: longest?.ends ?? null,
    because: longest?.p ?? null,
    missing,
  };
}
