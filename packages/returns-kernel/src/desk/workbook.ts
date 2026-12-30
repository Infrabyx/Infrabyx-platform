// The commercial segment workbook read into the kernel's segment rows, as the owner's `read_workbook` reads it
// (golden: test/desk-fixtures/cic-commercial.json). A finding names a sheet and a row, never a value.
import type { CommercialDataSegment, CommercialRecord } from "../commercial/write.js";
import type { CommercialFormatPack } from "../packs.js";
import {
  cellText,
  ddmmyyyyOf,
  sheetsOf,
  type Cell,
  type Row,
  type WorkbookSheets,
} from "./cells.js";

export const COMMERCIAL_DATA_SEGMENTS = [
  "BS",
  "AS",
  "RS",
  "CR",
  "GS",
  "SS",
  "CD",
] as const satisfies readonly CommercialDataSegment[];

/** The segments every borrower's record has: a workbook without their sheet is not whole. */
const EVERY_RECORD: readonly CommercialDataSegment[] = ["BS", "AS", "RS", "CR"];

/** The fields of a segment in the pack, its identifier included. */
export const segmentWidth = (pack: CommercialFormatPack, seg: CommercialDataSegment): number =>
  pack.segments[seg].fields.length;

export interface CommercialWorkbookIssue {
  readonly code:
    | "header_missing"
    | "header_date"
    | "sheet_missing"
    | "column_missing"
    | "column_count"
    | "segment_wrong"
    | "account_missing";
  readonly sheet: string;
  readonly row?: number;
}
export interface CommercialWorkbook {
  readonly header: {
    readonly createdOn: string;
    readonly referenceDate: string;
    readonly cycle: string;
  } | null;
  readonly records: readonly CommercialRecord[];
  readonly issues: readonly CommercialWorkbookIssue[];
}

const text = (v: Cell | undefined): string => cellText(v).trim();
const DATE_CELL = /^(\d{4}-\d{2}-\d{2})(T.*)?$/;

/** A day as a person types it (DDMMYYYY), or as Excel keeps it without its first zero. */
function headerDay(v: Cell | undefined): string | null {
  const iso = DATE_CELL.exec(text(v))?.[1];
  const m = iso
    ? [iso, iso.slice(8), iso.slice(5, 7), iso.slice(0, 4)]
    : /^(\d{2})(\d{2})(\d{4})$/.exec(text(v).padStart(8, "0"));
  if (!m || !ddmmyyyyOf(Number(m[3]), Number(m[2]), Number(m[1]))) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/** Where a sheet's data starts and ends: from "Segment Identifier" up to any "Formula" column. */
function layout(rows: readonly Row[]) {
  for (const [n, row] of rows.slice(0, 15).entries()) {
    const names = row.map((c) => text(c).toLowerCase());
    const from = names.findIndex((x) => x.startsWith("segment identif"));
    if (from < 0) continue;
    const stop = names.findIndex((x, i) => i > from && /^(final )?formula/.test(x));
    const last = names.findLastIndex((x) => x !== "") + 1;
    const account = names.findIndex((x) => x.startsWith("a/c no"));
    return { head: n, from, to: stop < 0 ? last : stop, account };
  }
  return null;
}

export function readCommercialWorkbook(
  sheets: WorkbookSheets,
  pack: CommercialFormatPack,
): CommercialWorkbook {
  const book = sheetsOf(sheets);
  const issues: CommercialWorkbookIssue[] = [];
  const records: CommercialRecord[] = [];
  let header: CommercialWorkbook["header"] = null;

  const hd = book.get("HD") ?? [];
  const at = layout(hd);
  const row = at && hd.slice(at.head + 1).find((r) => text(r[at.from]) === "HD");
  if (!row) issues.push({ code: "header_missing", sheet: "HD" });
  else {
    const createdOn = headerDay(row[at.from + 3]);
    const referenceDate = headerDay(row[at.from + 4]);
    if (createdOn && referenceDate)
      header = { createdOn, referenceDate, cycle: text(row[at.from + 5]).toUpperCase() };
    else issues.push({ code: "header_date", sheet: "HD" });
  }

  for (const segment of COMMERCIAL_DATA_SEGMENTS) {
    const rows = book.get(segment);
    if (!rows) {
      if (EVERY_RECORD.includes(segment)) issues.push({ code: "sheet_missing", sheet: segment });
      continue;
    }
    const l = layout(rows);
    if (!l || l.account < 0) {
      issues.push({ code: "column_missing", sheet: segment });
      continue;
    }
    if (l.to - l.from !== segmentWidth(pack, segment)) {
      issues.push({ code: "column_count", sheet: segment });
      continue;
    }
    for (const [n, r] of rows.entries()) {
      if (n <= l.head) continue;
      const accountKey = text(r[l.account]);
      const fields = Array.from({ length: l.to - l.from - 1 }, (_, i) => r[l.from + 1 + i] ?? null);
      if (!fields.some((c) => text(c) !== "")) continue;
      if (!accountKey) {
        issues.push({ code: "account_missing", sheet: segment, row: n + 1 });
        continue;
      }
      if (text(r[l.from]) !== segment) {
        issues.push({ code: "segment_wrong", sheet: segment, row: n + 1 });
        continue;
      }
      records.push({
        accountKey,
        segment,
        fields: fields.map((v) => {
          const day = typeof v === "string" ? DATE_CELL.exec(v)?.[1] : undefined;
          return day ? { date: day } : v;
        }),
      });
    }
  }
  return { header, records, issues };
}
