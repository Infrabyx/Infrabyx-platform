// The oracle's cleaning helpers (`cic_tools.py`), shared by the consumer file and the commercial
// named-fields level: any usual date form to DDMMYYYY (`to_date`, `d8`), whole rupees (`amount`,
// rounded half up, owner R1-D-401 (2)), and the interest rate's `'%.2f'` (Python's binary
// rounding). Plan §3.3.
import { Decimal } from "decimal.js";
import { ReturnsKernelError } from "./errors.js";
import type { CellValue } from "./commercial/cells.js";
import { PY_WS, pyStrip } from "./python.js";

/** A calendar date the oracle's `datetime.date` can hold (years 1 to 9999). */
export interface PyDate {
  readonly y: number;
  readonly m: number;
  readonly d: number;
}

function mkDate(y: number, m: number, d: number): PyDate | null {
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] as number;
  return d > days ? null : { y, m, d };
}

/**
 * Python's `str(v)` for a cell: a `Decimal` in plain notation (where Python would print a float's
 * `.0`, the cleaning drops it anyway), a date as a workbook's datetime prints.
 */
export function pyStr(v: CellValue | undefined): string {
  if (v === null || v === undefined) return "None";
  if (typeof v === "string") return v;
  if (Decimal.isDecimal(v)) {
    if (!v.isFinite()) throw new ReturnsKernelError("input_invalid", "a Decimal must be finite");
    return v.isZero() ? "0" : v.toFixed();
  }
  if (typeof v === "object" && typeof (v as { date?: unknown }).date === "string")
    return `${(v as { date: string }).date} 00:00:00`;
  throw new ReturnsKernelError(
    "input_invalid",
    typeof v === "number"
      ? "a JavaScript number is refused; pass a Decimal or a string"
      : "must be a string, a Decimal, { date } or null",
  );
}

/** Python's `str(v or '')`: an empty string for a blank cell and for a zero amount. */
export function pyStrOr(v: CellValue | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  if (Decimal.isDecimal(v) && v.isZero()) return "";
  return pyStr(v);
}

const MONTHS: Readonly<Record<string, number>> = Object.fromEntries(
  ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"].map(
    (m, i) => [m, i + 1],
  ),
);
const YMD = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T][^\n]*)?$/;
const DMY = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})$/;
const DMONY = /^(\d{1,2})[-/. ]?([A-Z]{3})[A-Z]*[-/., ]*(\d{2,4})$/;
const century = (y: number) => (y < 100 ? y + (y > 40 ? 1900 : 2000) : y);

/**
 * The oracle's `to_date`: any usual date form to a date, or `null`. The day comes first in an
 * ambiguous text date (Indian usage); eight digits are DDMMYYYY where that reads as a date after
 * 1900, else YYYYMMDD; a number between 20000 and 80000 is an Excel serial date. ASCII digits only.
 */
export function toDate(v: CellValue | undefined): PyDate | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object" && !Decimal.isDecimal(v)) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((v as { date: string }).date);
    const p = m ? mkDate(Number(m[1]), Number(m[2]), Number(m[3])) : null;
    if (!p) throw new ReturnsKernelError("input_invalid", "must be a calendar date as YYYY-MM-DD");
    return p;
  }
  if (Decimal.isDecimal(v) && v.gt(20000) && v.lt(80000)) {
    const t = new Date(Date.UTC(1899, 11, 30) + v.trunc().toNumber() * 86_400_000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }
  const s = pyStrip(pyStr(v)).toUpperCase();
  if (/^\d{8}$/.test(s)) {
    const n = (a: number, b?: number) => Number(s.slice(a, b));
    return n(4) > 1900 && n(2, 4) <= 12
      ? mkDate(n(4), n(2, 4), n(0, 2))
      : mkDate(n(0, 4), n(4, 6), n(6));
  }
  let m = YMD.exec(s);
  if (m) return mkDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = DMY.exec(s);
  if (m) return mkDate(century(Number(m[3])), Number(m[2]), Number(m[1]));
  m = DMONY.exec(s);
  if (m && MONTHS[m[2] as string] !== undefined)
    return mkDate(century(Number(m[3])), MONTHS[m[2] as string] as number, Number(m[1]));
  return null;
}

/** `strftime('%d%m%Y')` as the oracle's Python writes it (a year before 1000 is not padded). */
export function formatD8(p: PyDate): string {
  return `${String(p.d).padStart(2, "0")}${String(p.m).padStart(2, "0")}${p.y}`;
}

/** The oracle's `d8`: a date in any usual form as DDMMYYYY, or "" where it is not understood. */
export function d8(v: CellValue | undefined): string {
  const p = toDate(v);
  return p ? formatD8(p) : "";
}

const AMOUNT_NOISE = new RegExp(`[,₹]|${PY_WS}|RS\\.?|INR`, "gu");

/**
 * The oracle's `amount`: whole rupees as text, "" when blank or not a number. Commas, the rupee sign,
 * `RS` and `INR` are removed; the value is rounded **half up** to the rupee (₹100.50 to ₹101; owner
 * R1-D-401 (2), `[VERIFY: the guides' rule]`). Negative only where `negative` is set, else its size.
 * A decimal string rounds as written (the oracle's copy rounds a float's shortest form, the same for
 * every amount of fewer than sixteen digits).
 */
export function amount(v: CellValue | undefined, negative = false): string {
  if (v === null || v === undefined || v === "") return "";
  let n: Decimal;
  if (Decimal.isDecimal(v)) {
    if (!v.isFinite()) throw new ReturnsKernelError("input_invalid", "a Decimal must be finite");
    n = v;
  } else {
    const s = pyStr(v).toUpperCase().replace(AMOUNT_NOISE, "");
    if (!/^-?\d+(\.\d+)?$/.test(s)) return "";
    n = new Decimal(s);
  }
  let r = n.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  if (r.isZero()) r = new Decimal(0);
  return (negative ? r : r.abs()).toFixed(0);
}

/**
 * Python's `'%.2f' % float(v)`: the double nearest the decimal text, rounded to two places on its
 * exact binary value, a tie to the even hundredth (15.125 gives 15.12, 17.375 gives 17.38, 2.675
 * gives 2.67). Used for the consumer file's interest rate, which is not an amount.
 */
export function pyFixed2(text: string): string {
  const x = Number(text);
  if (!Number.isFinite(x)) return x > 0 ? "inf" : x < 0 ? "-inf" : "nan";
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const neg = hi >>> 31 === 1;
  const exp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e = exp - 1075;
  if (exp === 0) e = -1074;
  else mant |= 1n << 52n;
  // x = mant × 2^e exactly; q = x × 100 rounded half to even
  let q: bigint;
  if (e >= 0) q = mant * 100n * (1n << BigInt(e));
  else {
    const num = mant * 100n;
    const den = 1n << BigInt(-e);
    q = num / den;
    const twice = (num % den) * 2n;
    if (twice > den || (twice === den && q % 2n === 1n)) q += 1n;
  }
  const digits = q.toString().padStart(3, "0");
  const body = `${digits.slice(0, -2)}.${digits.slice(-2)}`;
  return neg ? `-${body}` : body;
}
