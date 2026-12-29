// Cell expressions: the formulas of a register's derived columns (PR-FBX-65, R1-D-439). A row's
// derived column is computed from the row's other columns the way the filed template's grey
// formula column is, in decimal, never typed. The language is the subset of Excel that the 34
// Finbyx workbooks with formulas use in their row columns (measured 12 Dec 2026):
//
// - values: numbers, "text", TRUE and FALSE, dates, and blank (an empty cell);
// - `{key}` reads the row's column `key`; `@name` a constant the caller supplies (a template's
//   Settings or Timelines cell);
// - + - * / & and = <> < > <= >=, with Excel's blanks (blank = "" and blank = 0 are both true;
//   blank is 0 in arithmetic and "" in `&`), date arithmetic (date ± days is a date, date − date
//   is days) and text compared without case;
// - IF, AND, OR, NOT, MIN, MAX, SUM, COUNT, ABS, ROUND, N, VALUE, SUBSTITUTE, SEARCH, ISERROR,
//   ISNUMBER, ISBLANK, TODAY, DATE, YEAR, MONTH, DAY, EDATE, DAYS, DATEDIF, NETWORKDAYS, WORKDAY.
//
// A range of a row's cells (`SUM(F5:J5)`) is written as the columns' list (`SUM({a},{b},{c})`);
// a template's holiday list is the caller's `BusinessCalendar`. Cross-row totals (`COUNTIF` over
// a column, a summary sheet) are reports, not row columns, and are not in the language. Parsed once
// into a tree; nothing is passed to `eval`; any other name or function is refused at parse time.
import { D, type Dec } from "./decimal.js";
import { RegcalcError } from "./errors.js";
import { addWorkingDays, networkDays, type BusinessCalendar } from "./calendar.js";

/** A date in a cell: whole days since 1970-01-01 (UTC). */
export class CellDate {
  constructor(readonly day: number) {}
  get iso(): string {
    return new Date(this.day * 86_400_000).toISOString().slice(0, 10);
  }
  static of(iso: string): CellDate | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const t = Date.parse(`${iso}T00:00:00Z`);
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== iso) return null;
    return new CellDate(Math.round(t / 86_400_000));
  }
}

/** A cell's value; `null` is blank. */
export type CellValue = Dec | string | boolean | CellDate | null;

/** Excel's error values, which `ISERROR` catches and anything else passes on. */
export class CellError extends Error {
  constructor(readonly code: "#VALUE!" | "#DIV/0!" | "#NUM!") {
    super(code);
    this.name = "CellError";
  }
}

export const CELL_FUNCTIONS = [
  "IF",
  "AND",
  "OR",
  "NOT",
  "MIN",
  "MAX",
  "SUM",
  "COUNT",
  "ABS",
  "ROUND",
  "N",
  "VALUE",
  "SUBSTITUTE",
  "SEARCH",
  "ISERROR",
  "ISNUMBER",
  "ISBLANK",
  "TODAY",
  "DATE",
  "YEAR",
  "MONTH",
  "DAY",
  "EDATE",
  "DAYS",
  "DATEDIF",
  "NETWORKDAYS",
  "WORKDAY",
] as const;
export type CellFunction = (typeof CELL_FUNCTIONS)[number];

// [min, max] arguments; max -1 is "any number".
const ARITY: Record<CellFunction, [number, number]> = {
  IF: [2, 3],
  AND: [1, -1],
  OR: [1, -1],
  NOT: [1, 1],
  MIN: [1, -1],
  MAX: [1, -1],
  SUM: [1, -1],
  COUNT: [1, -1],
  ABS: [1, 1],
  ROUND: [2, 2],
  N: [1, 1],
  VALUE: [1, 1],
  SUBSTITUTE: [3, 3],
  SEARCH: [2, 2],
  ISERROR: [1, 1],
  ISNUMBER: [1, 1],
  ISBLANK: [1, 1],
  TODAY: [0, 0],
  DATE: [3, 3],
  YEAR: [1, 1],
  MONTH: [1, 1],
  DAY: [1, 1],
  EDATE: [2, 2],
  DAYS: [2, 2],
  DATEDIF: [3, 3],
  NETWORKDAYS: [2, 2],
  WORKDAY: [2, 2],
};

export type CellExpr =
  | { k: "num"; v: Dec }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "col"; key: string }
  | { k: "const"; name: string }
  | { k: "neg"; a: CellExpr }
  | { k: "bin"; op: "+" | "-" | "*" | "/" | "&"; a: CellExpr; b: CellExpr }
  | { k: "cmp"; op: "=" | "<>" | "<" | ">" | "<=" | ">="; a: CellExpr; b: CellExpr }
  | { k: "fn"; name: CellFunction; args: CellExpr[] };

const FN_SET = new Set<string>(CELL_FUNCTIONS);
const MAX_DEPTH = 64;
const bad = (src: string, why: string) =>
  new RegcalcError("rule_pack_invalid", `${why} in ${JSON.stringify(src)}`, "expression");

/**
 * Parses a cell expression (a leading `=` is allowed); refuses any token, name or function outside
 * the language, a wrong number of arguments and nesting deeper than 64.
 */
export function parseCellExpr(src: string): CellExpr {
  if (typeof src !== "string" || src.length === 0 || src.length > 2000)
    throw bad(String(src), "not an expression");
  const body = src.startsWith("=") ? src.slice(1) : src;
  const toks: string[] = [];
  const re =
    /\s*(\{[a-z][a-z0-9_]*\}|@[a-z][a-z0-9_]*|"(?:[^"]|"")*"|[0-9]+(?:\.[0-9]+)?|<=|>=|<>|[-+*/&=<>(),]|[A-Z]+)/y;
  let i = 0;
  while (i < body.length) {
    if (/^\s*$/.test(body.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(body);
    if (!m) throw bad(src, `unexpected ${JSON.stringify(body.slice(i, i + 10))}`);
    toks.push(m[1]!);
    i = re.lastIndex;
  }
  let p = 0;
  let depth = 0;
  const peek = () => toks[p];
  const take = (t?: string) => {
    const x = toks[p++];
    if (x === undefined || (t !== undefined && x !== t)) throw bad(src, `expected ${t ?? "more"}`);
    return x;
  };
  const nest = <T>(f: () => T): T => {
    if (++depth > MAX_DEPTH) throw bad(src, "nested too deeply");
    try {
      return f();
    } finally {
      depth--;
    }
  };
  const primary = (): CellExpr =>
    nest(() => {
      const t = take();
      if (t === "(") {
        const e = cmp();
        take(")");
        return e;
      }
      if (t === "-") return { k: "neg", a: primary() };
      if (t === "+") return primary();
      if (t.startsWith("{")) return { k: "col", key: t.slice(1, -1) };
      if (t.startsWith("@")) return { k: "const", name: t.slice(1) };
      if (t.startsWith('"')) return { k: "str", v: t.slice(1, -1).replace(/""/g, '"') };
      if (/^[0-9]/.test(t)) return { k: "num", v: new D(t) };
      if (t === "TRUE" || t === "FALSE") return { k: "bool", v: t === "TRUE" };
      if (FN_SET.has(t)) {
        const name = t as CellFunction;
        take("(");
        const args: CellExpr[] = [];
        if (peek() !== ")") {
          args.push(cmp());
          while (peek() === ",") {
            take(",");
            args.push(cmp());
          }
        }
        take(")");
        const [lo, hi] = ARITY[name];
        if (args.length < lo || (hi >= 0 && args.length > hi))
          throw bad(
            src,
            `${name} takes ${lo === hi ? lo : hi < 0 ? `${lo} or more` : `${lo} to ${hi}`} argument(s)`,
          );
        return { k: "fn", name, args };
      }
      throw bad(src, `unknown name ${t}`);
    });
  const term = (): CellExpr => {
    let a = primary();
    while (peek() === "*" || peek() === "/") a = { k: "bin", op: take() as "*", a, b: primary() };
    return a;
  };
  const add = (): CellExpr => {
    let a = term();
    while (peek() === "+" || peek() === "-") a = { k: "bin", op: take() as "+", a, b: term() };
    return a;
  };
  const concat = (): CellExpr => {
    let a = add();
    while (peek() === "&") a = { k: "bin", op: take() as "&", a, b: add() };
    return a;
  };
  const cmp = (): CellExpr =>
    nest(() => {
      const a = concat();
      const t = peek();
      if (t === "=" || t === "<>" || t === "<" || t === ">" || t === "<=" || t === ">=") {
        take();
        return { k: "cmp", op: t, a, b: concat() };
      }
      return a;
    });
  const e = cmp();
  if (p !== toks.length) throw bad(src, `unexpected ${toks[p]}`);
  return e;
}

/** The columns and constants an expression reads, and whether it reads `TODAY()`. */
export function cellExprRefs(
  e: CellExpr,
  out = { columns: new Set<string>(), constants: new Set<string>(), today: false },
) {
  if (e.k === "col") out.columns.add(e.key);
  else if (e.k === "const") out.constants.add(e.name);
  else if (e.k === "neg") cellExprRefs(e.a, out);
  else if (e.k === "bin" || e.k === "cmp") {
    cellExprRefs(e.a, out);
    cellExprRefs(e.b, out);
  } else if (e.k === "fn") {
    if (e.name === "TODAY") out.today = true;
    e.args.forEach((x) => cellExprRefs(x, out));
  }
  return out;
}

export interface CellScope {
  /** The row's value of column `key` (already typed: a date column gives a `CellDate`). */
  column(key: string): CellValue;
  /** A constant by name; `undefined` is refused (`input_invalid`). */
  constant?(name: string): CellValue | undefined;
  /** `TODAY()`: the date the row is computed as of (`YYYY-MM-DD`). */
  today: string;
  /** For NETWORKDAYS and WORKDAY; without one, Monday to Friday. */
  calendar?: BusinessCalendar;
}

const ZERO = new D(0);
const isNum = (v: CellValue): v is Dec => D.isDecimal(v);
const VALUE_ERR = () => new CellError("#VALUE!");

/** A number from text as `VALUE` and arithmetic read it: digits, a sign and a point only. */
function numText(s: string): Dec {
  const t = s.trim();
  if (!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(t)) throw VALUE_ERR();
  return new D(t);
}

/** A value in arithmetic: blank 0, TRUE 1, a date its day number, numeric text its number. */
function num(v: CellValue): Dec {
  if (v === null) return ZERO;
  if (isNum(v)) return v;
  if (typeof v === "boolean") return new D(v ? 1 : 0);
  if (v instanceof CellDate) return new D(v.day);
  return numText(v);
}

function date(v: CellValue): CellDate {
  if (v instanceof CellDate) return v;
  if (typeof v === "string") {
    const d = CellDate.of(v.trim());
    if (d) return d;
  }
  throw VALUE_ERR();
}

const whole = (v: CellValue): number => {
  const n = num(v).trunc();
  if (n.abs().gt(1_000_000)) throw new CellError("#NUM!");
  return n.toNumber();
};

function truth(v: CellValue): boolean {
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const u = v.toUpperCase();
    if (u === "TRUE" || u === "FALSE") return u === "TRUE";
    throw VALUE_ERR();
  }
  return !num(v).isZero();
}

function text(v: CellValue): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return num(v).toString();
}

// Excel orders numbers (and dates) before text, text before logicals.
const rank = (v: Exclude<CellValue, null>) =>
  typeof v === "string" ? 1 : typeof v === "boolean" ? 2 : 0;

function compare(a: CellValue, b: CellValue): number {
  if (a === null && b === null) return 0;
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : ZERO;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : ZERO;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 1) {
    const x = (a as string).toLowerCase();
    const y = (b as string).toLowerCase();
    return x === y ? 0 : x < y ? -1 : 1;
  }
  if (ra === 2) return Number(a) - Number(b);
  return num(a).cmp(num(b));
}

// The day of month `m` months after `d`, clamped to the month's end (Excel's EDATE).
function edate(d: CellDate, months: number): CellDate {
  const t = new Date(d.day * 86_400_000);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new CellDate(Math.round(Date.UTC(y, m, Math.min(t.getUTCDate(), last)) / 86_400_000));
}

function datedif(a: CellDate, b: CellDate, unit: string): Dec {
  if (a.day > b.day) throw new CellError("#NUM!");
  const u = unit.toUpperCase();
  if (u === "D") return new D(b.day - a.day);
  const x = new Date(a.day * 86_400_000);
  const y = new Date(b.day * 86_400_000);
  let months = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
  if (y.getUTCDate() < x.getUTCDate()) months--;
  if (u === "M") return new D(months);
  if (u === "Y") return new D(Math.floor(months / 12));
  throw new CellError("#NUM!");
}

// Excel's ROUND: half away from zero, `n` places (negative rounds to tens, hundreds).
function round(x: Dec, n: number): Dec {
  if (n < -15 || n > 15) throw new CellError("#NUM!");
  const f = new D(10).pow(n);
  const r = x.abs().times(f).plus("0.5").floor().div(f);
  return x.isNeg() ? r.neg() : r;
}

/**
 * Evaluates `e` for one row. An Excel error the expression does not catch with `ISERROR` is thrown
 * as a `CellError`; an unknown constant is refused (`input_invalid`).
 */
export function evalCellExpr(e: CellExpr, s: CellScope): CellValue {
  const ev = (x: CellExpr) => evalCellExpr(x, s);
  switch (e.k) {
    case "num":
    case "str":
    case "bool":
      return e.v;
    case "col": {
      const v = s.column(e.key);
      return v === "" ? null : v;
    }
    case "const": {
      const v = s.constant?.(e.name);
      if (v === undefined) throw RegcalcError.input(`constant.${e.name}`, "required");
      return v;
    }
    case "neg":
      return num(ev(e.a)).neg();
    case "bin": {
      const a = ev(e.a);
      const b = ev(e.b);
      if (e.op === "&") return text(a) + text(b);
      const ad = a instanceof CellDate;
      const bd = b instanceof CellDate;
      if (e.op === "+" && (ad || bd) && !(ad && bd))
        return new CellDate(ad ? a.day + whole(b) : (b as CellDate).day + whole(a));
      if (e.op === "-" && ad && !bd) return new CellDate(a.day - whole(b));
      if (e.op === "-" && ad && bd) return new D(a.day - b.day);
      if ((ad || bd) && e.op !== "-" && e.op !== "+") throw VALUE_ERR();
      if (ad && bd) throw VALUE_ERR();
      const x = num(a);
      const y = num(b);
      if (e.op === "/" && y.isZero()) throw new CellError("#DIV/0!");
      return e.op === "+"
        ? x.plus(y)
        : e.op === "-"
          ? x.minus(y)
          : e.op === "*"
            ? x.times(y)
            : x.div(y);
    }
    case "cmp": {
      const c = compare(ev(e.a), ev(e.b));
      return { "=": c === 0, "<>": c !== 0, "<": c < 0, ">": c > 0, "<=": c <= 0, ">=": c >= 0 }[
        e.op
      ];
    }
    case "fn":
      return callFn(e.name, e.args, s, ev);
  }
}

function callFn(
  name: CellFunction,
  args: CellExpr[],
  s: CellScope,
  ev: (x: CellExpr) => CellValue,
): CellValue {
  const a = (i: number) => ev(args[i]!);
  switch (name) {
    case "IF":
      return truth(a(0)) ? a(1) : args.length > 2 ? a(2) : false;
    case "AND":
      return args.map((_, i) => truth(a(i))).every(Boolean);
    case "OR":
      return args.map((_, i) => truth(a(i))).some(Boolean);
    case "NOT":
      return !truth(a(0));
    case "MIN":
    case "MAX":
    case "SUM":
    case "COUNT": {
      // As over a range of cells: blanks and text are skipped; dates count as numbers.
      const vs = args.map((_, i) => a(i)).filter((v) => v !== null && typeof v !== "string");
      if (name === "COUNT") return new D(vs.filter((v) => typeof v !== "boolean").length);
      const ns = vs.map(num);
      if (name === "SUM") return ns.reduce((x, y) => x.plus(y), ZERO);
      if (!ns.length) return ZERO;
      const r = name === "MIN" ? D.min(...ns) : D.max(...ns);
      return vs.every((v) => v instanceof CellDate) ? new CellDate(r.toNumber()) : r;
    }
    case "ABS":
      return num(a(0)).abs();
    case "ROUND":
      return round(num(a(0)), whole(a(1)));
    case "N": {
      const v = a(0);
      return isNum(v) || v instanceof CellDate || typeof v === "boolean" ? num(v) : ZERO;
    }
    case "VALUE": {
      const v = a(0);
      return typeof v === "string" ? numText(v) : num(v);
    }
    case "SUBSTITUTE": {
      const find = text(a(1));
      const t = text(a(0));
      return find === "" ? t : t.split(find).join(text(a(2)));
    }
    case "SEARCH": {
      const at = text(a(1))
        .toLowerCase()
        .indexOf(text(a(0)).toLowerCase());
      if (at < 0) throw VALUE_ERR();
      return new D(at + 1);
    }
    case "ISERROR":
      try {
        a(0);
        return false;
      } catch (err) {
        if (err instanceof CellError) return true;
        throw err;
      }
    case "ISNUMBER": {
      const v = a(0);
      return isNum(v) || v instanceof CellDate;
    }
    case "ISBLANK":
      return a(0) === null;
    case "TODAY": {
      const t = CellDate.of(s.today);
      if (!t) throw RegcalcError.input("today", "not a date (YYYY-MM-DD)");
      return t;
    }
    case "DATE": {
      const t = Date.UTC(whole(a(0)), whole(a(1)) - 1, whole(a(2)));
      if (!Number.isFinite(t)) throw new CellError("#NUM!");
      return new CellDate(Math.round(t / 86_400_000));
    }
    case "YEAR":
      return new D(new Date(date(a(0)).day * 86_400_000).getUTCFullYear());
    case "MONTH":
      return new D(new Date(date(a(0)).day * 86_400_000).getUTCMonth() + 1);
    case "DAY":
      return new D(new Date(date(a(0)).day * 86_400_000).getUTCDate());
    case "EDATE":
      return edate(date(a(0)), whole(a(1)));
    case "DAYS":
      return new D(date(a(0)).day - date(a(1)).day);
    case "DATEDIF":
      return datedif(date(a(0)), date(a(1)), text(a(2)));
    case "NETWORKDAYS":
      return new D(networkDays(date(a(0)).iso, date(a(1)).iso, s.calendar));
    case "WORKDAY": {
      const from = date(a(0));
      const n = whole(a(1));
      if (n >= 0) return CellDate.of(addWorkingDays(from.iso, n, s.calendar))!;
      // Backwards: the n-th working day before `from`.
      let d = from.day;
      for (let left = -n, guard = 0; left > 0; guard++) {
        if (guard > 10_000) throw new CellError("#NUM!");
        d--;
        const iso = new CellDate(d).iso;
        const working = s.calendar
          ? s.calendar.isBusinessDay(iso)
          : ![0, 6].includes(new Date(d * 86_400_000).getUTCDay());
        if (working) left--;
      }
      return new CellDate(d);
    }
  }
}
