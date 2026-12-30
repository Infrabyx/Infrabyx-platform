// The DNBS-02 working: a trial balance mapped to the lines of the return, the figure of every line and
// column, its movement against the quarter before, the owned fund and leverage, and the 17 checks, as the
// owner's working master works them out (golden: test/desk-fixtures/dnbs02.json). The leverage limit is an
// input. It writes no iFile and no XBRL: a person types the figures into RBI's template.
import { Decimal } from "decimal.js";
import { ReturnsKernelError } from "../errors.js";
import { calendarDate } from "../packs.js";
import type { Dnbs02Pack } from "./packs.js";

export interface Dnbs02Cell {
  /** `Part 1|Y050|X010`. */
  readonly key: string;
  readonly part: string;
  readonly line: string;
  readonly label: string;
  readonly column: string;
  readonly heading: string;
  /** C: a credit adds; D: a debit adds. */
  readonly nature: "C" | "D";
}

const cellsByPack = new WeakMap<Dnbs02Pack, ReadonlyMap<string, Dnbs02Cell>>();
/** Every line by every column of Parts 1 to 9, in the order of the return, by its key. */
export function dnbs02Cells(pack: Dnbs02Pack): ReadonlyMap<string, Dnbs02Cell> {
  let map = cellsByPack.get(pack);
  if (!map) {
    map = new Map(
      pack.cells.map(([part, line, label, column, heading, nature]) => {
        const key = `${part}|${line}|${column}`;
        return [key, { key, part, line, label, column, heading, nature }] as const;
      }),
    );
    cellsByPack.set(pack, map);
  }
  return map;
}

export const DNBS02_SCALES = {
  Lakhs: 100_000,
  Crores: 10_000_000,
  Millions: 1_000_000,
  Thousands: 1000,
  Rupees: 1,
} as const;
export type Dnbs02Scale = keyof typeof DNBS02_SCALES;

export interface Dnbs02Target {
  readonly part: string;
  readonly line: string;
  /** Empty is X010. */
  readonly column: string;
}
/** The key of a target; empty without a part and a line. */
export const dnbs02Key = (t: Dnbs02Target | null | undefined): string =>
  t?.part && t.line ? `${t.part}|${t.line}|${t.column || "X010"}` : "";

export interface Dnbs02Ledger {
  readonly name: string;
  /** Rupees, as decimal text. */
  readonly amount: string;
  readonly side: "Dr" | "Cr" | null;
  readonly proposed: Dnbs02Target | null;
  readonly decision: "ACCEPT" | "CHANGE" | null;
  readonly changed: Dnbs02Target | null;
  /** A correction the lender must make in its books. */
  readonly books: string | null;
}
export interface Dnbs02Input {
  readonly company: string;
  /** YYYY-MM-DD, or empty while the profile is not filled. */
  readonly quarterEnd: string;
  readonly scale: Dnbs02Scale | null;
  /** A fraction: a line that moves by more is marked Review. */
  readonly review: string;
  /** In the reporting scale: a line that moves by this much or more is marked Large. */
  readonly large: string;
  /** The leverage limit in times, chosen by the caller; null where none binds the company. */
  readonly limit: string | null;
  readonly ledgers: readonly Dnbs02Ledger[];
  readonly splits: readonly {
    readonly ledger: string;
    readonly to: Dnbs02Target;
    readonly amount: string;
  }[];
  /** Counts, weights, text, totals or an override, by key. */
  readonly manual: Readonly<Record<string, string>>;
  readonly previous: Readonly<Record<string, string>>;
}

/** A figure, a text a person entered, or "" where there is none. */
export type Dnbs02Figure = Decimal | string;
export interface Dnbs02LedgerResult {
  readonly signed: Decimal;
  readonly key: string;
  /** The line's words, or null where the key is on no line of the return. */
  readonly line: string | null;
  readonly split: Decimal;
  readonly carried: Decimal;
}
export interface Dnbs02CellResult {
  readonly ledgers: number;
  readonly mapped: Decimal;
  readonly scaled: Decimal;
  readonly final: Dnbs02Figure;
  readonly movement: Decimal | null;
  readonly fraction: Decimal | null;
  readonly flag: "" | "Large" | "Review";
}
export const DNBS02_LEVERAGE = [
  "capital",
  "reserves",
  "owned_part1",
  "sources",
  "outside",
  "borrowings",
  "current",
  "provisions",
  "owned_part4",
  "net_owned",
  "ratio_a",
  "ratio_b",
  "ratio_shown",
  "limit",
  "result_a",
  "result_b",
] as const;
export type Dnbs02CheckCode =
  | "profile"
  | "ledgers"
  | "agrees"
  | "no_side"
  | "no_key"
  | "key_not_found"
  | "sources"
  | "applications"
  | "profit"
  | "balance"
  | "split_too_large"
  | "undecided"
  | "books"
  | "totals"
  | "large"
  | "review"
  | "leverage";
export type Dnbs02CheckResult = "" | "OK" | "CHECK" | "REVIEW";
export interface Dnbs02Result {
  readonly ledgers: readonly Dnbs02LedgerResult[];
  /** The cells that hold something: a ledger, an entry, or a figure of the quarter before. */
  readonly cells: ReadonlyMap<string, Dnbs02CellResult>;
  readonly leverage: readonly {
    readonly code: (typeof DNBS02_LEVERAGE)[number];
    readonly now: Dnbs02Figure;
    readonly before: Dnbs02Figure;
  }[];
  readonly checks: readonly {
    readonly code: Dnbs02CheckCode;
    readonly value: Decimal;
    readonly result: Dnbs02CheckResult;
  }[];
}

const ZERO = new Decimal(0);
const NUMBER = /^-?\d{1,30}(\.\d{1,10})?$/;
function decimal(v: unknown, field: string): Decimal {
  if (typeof v !== "string" || !NUMBER.test(v))
    throw new ReturnsKernelError("input_invalid", "must be a number as decimal text", field);
  return new Decimal(v);
}
/** A number where the entry is one, as a cell holds it; else its text. One that only looks like a number
 * ("9,300", "₹ 9300") would count as nought, so it is refused. */
function entry(v: unknown, field: string): Dnbs02Figure {
  if (v === undefined) return "";
  if (typeof v !== "string")
    throw new ReturnsKernelError(
      "input_invalid",
      "must be a number as decimal text, or a text",
      field,
    );
  const t = v.trim();
  if (t === "") return "";
  if (t.length > 200)
    throw new ReturnsKernelError("input_invalid", "must be a text of at most 200 signs", field);
  if (NUMBER.test(t)) return new Decimal(t);
  if (
    /^[-+(]?\d*\.?\d*(e[-+]?\d+)?\)?%?$/i.test(
      t.replace(
        /[\s,'₹\u2212]|rs\.?|inr|rupees|lakhs?|lacs?|crores?|thousands?|millions?|only|[cd]r\.?|\/-$/gi,
        "",
      ),
    )
  )
    throw new ReturnsKernelError("input_invalid", "must be a number as decimal text", field);
  return v;
}
/** Excel's N(): a number, or nought for a text. */
const n = (v: Dnbs02Figure | undefined): Decimal => (Decimal.isDecimal(v) ? v : ZERO);
const round = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

const KEYS = {
  capital: "Part 1|Y040|X010",
  reserves: "Part 1|Y080|X010",
  sources: "Part 1|Y970|X010",
  borrowings: "Part 1|Y760|X010",
  current: "Part 1|Y800|X010",
  provisions: "Part 1|Y860|X010",
  owned: "Part 4|Y080|X010",
  netOwned: "Part 4|Y160|X010",
  shown: "Part 1|Y980|X010",
  applications: "Part 2|Y540|X010",
} as const;
const ABOVE = "ABOVE THE LIMIT";
/** Ours: the tool divides by the owned fund whatever its sign, and reads a negative ratio as within. */
const NO_FUND = "NO OWNED FUND";

/**
 * The 16 lines of "Leverage and NOF" for one quarter; `at` gives a line's figure. The quarter before is
 * shown for comparison: a fund of nought there may be a figure that nobody gave.
 */
function leverageOf(
  at: (key: string) => Decimal,
  limit: Decimal | null,
  current: boolean,
): Dnbs02Figure[] {
  const owned = at(KEYS.capital).plus(at(KEYS.reserves));
  const outside = at(KEYS.sources).minus(owned);
  const fund = at(KEYS.owned);
  const ratio = (v: Decimal): Dnbs02Figure => (fund.isZero() ? "" : v.div(fund));
  const shown = (v: Dnbs02Figure) => (Decimal.isDecimal(v) ? round(v) : v);
  const a = ratio(outside);
  const b = ratio(at(KEYS.borrowings).plus(at(KEYS.current)));
  // the ratio itself is compared, not the rounded one that is shown: 7.004 is above 7
  const result = (r: Dnbs02Figure): string =>
    limit && (fund.lt(0) || (current && fund.isZero())) && outside.gt(0)
      ? NO_FUND
      : Decimal.isDecimal(r) && limit
        ? r.gt(limit)
          ? ABOVE
          : "Within the limit"
        : "";
  return [
    at(KEYS.capital),
    at(KEYS.reserves),
    owned,
    at(KEYS.sources),
    outside,
    at(KEYS.borrowings),
    at(KEYS.current),
    at(KEYS.provisions),
    fund,
    at(KEYS.netOwned),
    shown(a),
    shown(b),
    at(KEYS.shown),
    limit ?? "",
    result(a),
    result(b),
  ];
}

export function dnbs02Working(pack: Dnbs02Pack, i: Dnbs02Input): Dnbs02Result {
  const all = dnbs02Cells(pack);
  if (i.quarterEnd) calendarDate(i.quarterEnd, "quarterEnd");
  if (i.scale !== null && !Object.hasOwn(DNBS02_SCALES, i.scale))
    throw new ReturnsKernelError("input_invalid", "is not a scale of the return", "scale");
  // an entry on a line the return does not have would be dropped without a word
  for (const name of ["manual", "previous"] as const)
    for (const k of Object.keys(i[name]))
      if (!all.has(k))
        throw new ReturnsKernelError(
          "input_invalid",
          "is on no line of the return",
          `${name}.${k}`,
        );
  const largeFrom = decimal(i.large, "large");
  const reviewOver = decimal(i.review, "review");
  const limit = i.limit === null ? null : decimal(i.limit, "limit");
  const amounts = i.ledgers.map((l, k) => decimal(l.amount, `ledgers[${k}].amount`));
  const splits = i.splits.map((s, k) => ({
    // the workbook matches a ledger's name without regard to capitals
    ledger: s.ledger.toLowerCase(),
    key: dnbs02Key(s.to),
    amount: decimal(s.amount, `splits[${k}].amount`),
  }));
  const names = new Map<string, number>();
  for (const l of i.ledgers)
    names.set(l.name.toLowerCase(), (names.get(l.name.toLowerCase()) ?? 0) + 1);
  splits.forEach((s, k) => {
    // its amount would be added to a line and taken from no ledger, or from each of two
    const times = names.get(s.ledger) ?? 0;
    if (times !== 1)
      throw new ReturnsKernelError(
        "input_invalid",
        times ? "is the name of two ledgers" : "is no ledger",
        `splits[${k}].ledger`,
      );
    // its amount would be taken from a ledger and added to no line
    if (!all.has(s.key))
      throw new ReturnsKernelError(
        "input_invalid",
        "is on no line of the return",
        `splits[${k}].to`,
      );
  });

  const splitOf = new Map<string, Decimal>();
  for (const s of splits) splitOf.set(s.ledger, (splitOf.get(s.ledger) ?? ZERO).plus(s.amount));
  const ledgers = i.ledgers.map((l, k): Dnbs02LedgerResult => {
    const sign = l.side === "Cr" ? -1 : 1;
    const signed = (amounts[k] ?? ZERO).times(sign);
    const key = dnbs02Key(l.decision === "CHANGE" ? l.changed : l.proposed);
    const split = splitOf.get(l.name.toLowerCase()) ?? ZERO;
    return {
      signed,
      key,
      line: all.get(key)?.label ?? null,
      split,
      carried: signed.minus(split.times(sign)),
    };
  });

  const sums = new Map<string, { ledgers: number; carried: Decimal; split: Decimal }>();
  const add = (key: string, carried: Decimal, split: Decimal) => {
    if (!key) return;
    const x = sums.get(key) ?? { ledgers: 0, carried: ZERO, split: ZERO };
    sums.set(key, {
      ledgers: x.ledgers + 1,
      carried: x.carried.plus(carried),
      split: x.split.plus(split),
    });
  };
  for (const l of ledgers) add(l.key, l.carried, ZERO);
  for (const s of splits) add(s.key, ZERO, s.amount);

  const divisor = i.scale ? DNBS02_SCALES[i.scale] : 1;
  const cells = new Map<string, Dnbs02CellResult>();
  let [sources, applications, income, expense] = [ZERO, ZERO, ZERO, ZERO];
  for (const c of all.values()) {
    const s = sums.get(c.key);
    const given = entry(i.manual[c.key], `manual.${c.key}`);
    const before = entry(i.previous[c.key], `previous.${c.key}`);
    if (!s && given === "" && before === "") continue;
    const mapped = s ? s.carried.times(c.nature === "C" ? -1 : 1).plus(s.split) : ZERO;
    const scaled = round(mapped.div(divisor));
    const final: Dnbs02Figure = given !== "" ? given : s ? scaled : "";
    const words = [final, before].some((v) => typeof v === "string" && v !== "");
    const movement = (final === "" && before === "") || words ? null : n(final).minus(n(before));
    const fraction = movement === null || n(before).isZero() ? null : movement.div(n(before).abs());
    const flag =
      movement === null
        ? ""
        : movement.abs().gte(largeFrom)
          ? "Large"
          : fraction?.abs().gt(reviewOver)
            ? "Review"
            : "";
    cells.set(c.key, { ledgers: s?.ledgers ?? 0, mapped, scaled, final, movement, fraction, flag });
    if (c.part === "Part 1") sources = sources.plus(mapped);
    if (c.part === "Part 2") applications = applications.plus(mapped);
    if (c.part === "Part 3" && c.nature === "C") income = income.plus(mapped);
    if (c.part === "Part 3" && c.nature === "D") expense = expense.plus(mapped);
  }

  const now = leverageOf((k) => n(cells.get(k)?.final), limit, true);
  const then = leverageOf((k) => n(entry(i.previous[k], `previous.${k}`)), limit, false);
  type Check = readonly [value: Decimal, result: Dnbs02CheckResult];
  const none = i.ledgers.length === 0;
  const count = (k: number, bad: Dnbs02CheckResult): Check => [
    new Decimal(k),
    k === 0 ? "OK" : bad,
  ];
  const agrees = (v: Decimal): Check => [v, none ? "" : v.abs().lt(1) ? "OK" : "CHECK"];
  const flagged = (f: Dnbs02CellResult["flag"]) =>
    [...cells.values()].filter((c) => c.flag === f).length;
  const profit = income.minus(expense);
  const total = n(cells.get(KEYS.sources)?.final).minus(n(cells.get(KEYS.applications)?.final));
  const profile = [i.company, i.quarterEnd, i.scale].filter(Boolean).length;
  const checks: Record<Dnbs02CheckCode, Check> = {
    profile: [new Decimal(profile), profile === 3 ? "OK" : "CHECK"],
    ledgers: [new Decimal(i.ledgers.length), none ? "CHECK" : "OK"],
    agrees: agrees(round(ledgers.reduce((a, l) => a.plus(l.signed), ZERO))),
    no_side: count(i.ledgers.filter((l) => !l.side).length, "CHECK"),
    no_key: count(ledgers.filter((l) => !l.key).length, "CHECK"),
    key_not_found: count(ledgers.filter((l) => l.key && l.line === null).length, "CHECK"),
    sources: [sources, ""],
    applications: [applications, ""],
    profit: [profit, ""],
    balance: agrees(round(sources.plus(profit).minus(applications))),
    split_too_large: count(
      ledgers.filter((l, k) => l.split.gt(amounts[k] ?? ZERO)).length,
      "CHECK",
    ),
    undecided: count(i.ledgers.filter((l) => !l.decision).length, "REVIEW"),
    books: count(i.ledgers.filter((l) => l.books).length, "REVIEW"),
    totals: [total, total.abs().lt("0.005") ? "OK" : "CHECK"],
    large: count(flagged("Large"), "REVIEW"),
    review: count(flagged("Review"), "REVIEW"),
    leverage: count(now.filter((v) => v === ABOVE || v === NO_FUND).length, "REVIEW"),
  };
  return {
    ledgers,
    cells,
    leverage: DNBS02_LEVERAGE.map((code, k) => ({
      code,
      now: now[k] ?? "",
      before: then[k] ?? "",
    })),
    checks: (Object.entries(checks) as [Dnbs02CheckCode, Check][]).map(
      ([code, [value, result]]) => ({
        code,
        value,
        result,
      }),
    ),
  };
}
