// A commercial record's cells, cleaned as the oracle's `_s` cleans a workbook cell, and the order of
// accounts as Excel's A-to-Z sort gives it (`_excel_key`). Plan §3.3.
import { Decimal } from "decimal.js";
import { ReturnsKernelError } from "../errors.js";
import { calendarDate } from "../packs.js";
import { compareCodePoints, ddmmyyyy, pyFloat, pyStrip } from "../python.js";

/**
 * One cell of a segment row: text, a `Decimal` (an amount or a code read as a number), a calendar
 * date, or empty. A JavaScript `number` is refused, so a binary float never enters a file.
 */
export type CellValue = string | Decimal | { readonly date: string } | null;

/** Characters that creep in from copy and paste, and their plain equivalents (the oracle's map). */
const CLEAN: readonly (readonly [string, string])[] = [
  ["\u00a0", " "],
  ["\u200b", ""],
  ["\ufeff", ""],
  ["\u2013", "-"],
  ["\u2014", "-"],
  ["\u2018", "'"],
  ["\u2019", "'"],
  ["\u201c", '"'],
  ["\u201d", '"'],
  ["\u201f", '"'],
];

/** Text as the file carries it: the cleaning map, line breaks and `|` made spaces, then trimmed. */
export function cleanText(text: string): string {
  let t = text;
  for (const [a, b] of CLEAN) t = t.split(a).join(b);
  return pyStrip(t.replace(/[\r\n|]/g, " "));
}

/**
 * A cell as the file carries it. A whole `Decimal` is written without a point ("250000"); any other
 * in plain notation ("41.5"). A date is DDMMYYYY.
 */
export function cleanCell(value: CellValue, field: string): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return cleanText(value);
  if (Decimal.isDecimal(value)) {
    if (!value.isFinite())
      throw new ReturnsKernelError("input_invalid", "a Decimal must be finite", field);
    if (value.isZero()) return "0";
    return value.isInteger() ? value.toFixed(0) : value.toFixed();
  }
  if (typeof value === "object" && typeof (value as { date?: unknown }).date === "string")
    return ddmmyyyy(calendarDate((value as { date: string }).date, `${field}.date`));
  throw new ReturnsKernelError(
    "input_invalid",
    typeof value === "number"
      ? "a JavaScript number is refused; pass a Decimal or a string"
      : "must be a string, a Decimal, { date } or null",
    field,
  );
}

type SortKey = readonly [0, number] | readonly [1, string];

function excelKey(account: string): SortKey {
  const n = pyFloat(account);
  // Python orders NaN unpredictably; an account "nan" sorts as text here.
  return n === null || Number.isNaN(n) ? [1, account.toLowerCase()] : [0, n];
}

/**
 * Excel's A-to-Z sort of account numbers, as the oracle's `_excel_key`: numbers first by value (as
 * Python reads a number), then text without case. Stable: ties keep their order.
 */
export function excelSort(accounts: readonly string[]): string[] {
  const keyed = accounts.map((a) => ({ a, k: excelKey(a) }));
  keyed.sort((x, y) => {
    if (x.k[0] !== y.k[0]) return x.k[0] - y.k[0];
    if (x.k[0] === 0) return (x.k[1] as number) - (y.k[1] as number) || 0;
    return compareCodePoints(x.k[1] as string, y.k[1] as string);
  });
  return keyed.map((x) => x.a);
}
