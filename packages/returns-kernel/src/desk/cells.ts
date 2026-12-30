// The cells of a workbook as a product's reader gives them. A JavaScript `number` is refused, as in the rest
// of the kernel: the reader passes a `Decimal` or a text, so no binary float enters an amount.
import { Decimal } from "decimal.js";
import type { CellValue } from "../commercial/cells.js";
import { ReturnsKernelError } from "../errors.js";
import { calendarDate } from "../packs.js";

export type SheetCell = CellValue | boolean | undefined;
/** Rows of cells by the name of their sheet. */
export type WorkbookSheets = Readonly<Record<string, readonly (readonly SheetCell[])[]>>;

/** A cell inside the desk: a date is its YYYY-MM-DD text. */
export type Cell = string | Decimal | null;
export type Row = readonly Cell[];

/** The sheets with their names in capitals and every cell checked. */
export function sheetsOf(sheets: WorkbookSheets): ReadonlyMap<string, readonly Row[]> {
  const out = new Map<string, readonly Row[]>();
  for (const [name, rows] of Object.entries(sheets)) {
    const key = name.trim().toUpperCase();
    if (out.has(key))
      throw new ReturnsKernelError("input_invalid", "two sheets have the same name", "sheets");
    out.set(
      key,
      rows.map((r, y) => Array.from(r, (v, x) => cellOf(v, `${name}[${y + 1}][${x + 1}]`))),
    );
  }
  return out;
}

function cellOf(v: SheetCell, field: string): Cell {
  if (v === null || v === undefined || typeof v === "string") return v ?? null;
  if (typeof v === "boolean") return String(v);
  if (Decimal.isDecimal(v)) {
    if (!v.isFinite())
      throw new ReturnsKernelError("input_invalid", "a Decimal must be finite", field);
    return v;
  }
  if (typeof v === "object" && typeof (v as { date?: unknown }).date === "string")
    return calendarDate(v.date, field);
  throw new ReturnsKernelError(
    "input_invalid",
    typeof v === "number"
      ? "a JavaScript number is refused; pass a Decimal or a string"
      : "must be a string, a Decimal, { date }, a boolean or null",
    field,
  );
}

export const cellText = (v: Cell | undefined): string =>
  v === null || v === undefined ? "" : typeof v === "string" ? v : v.toFixed();
export const isBlank = (v: Cell | undefined): boolean => cellText(v) === "";

/** A real day from its parts as DDMMYYYY, or null. */
export function ddmmyyyyOf(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1000 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
    ? `${String(d).padStart(2, "0")}${String(m).padStart(2, "0")}${y}`
    : null;
}
