// The late and unfiled report over the lines of the trackers, row for row as the owner's tool writes it
// (golden: test/desk-fixtures/late.json). The client's name and the remarks are the caller's, and stay in it.
import { calendarDate } from "../packs.js";
import { daysBetween } from "./dates.js";
import type { ReturnKind } from "./packs.js";

export const LATE_REPORT_COLUMNS = [
  "Client",
  "Type",
  "Return or cycle",
  "Period or month",
  "Reference date",
  "Due date",
  "Filed or last submission date",
  "Position",
  "Days late (to the as-on date where not filed)",
  "Remarks",
] as const;
export type LateReportRow = readonly (string | number | null)[];

export interface LateReportLine {
  readonly sheet: "Calendar" | "Submissions" | "Brought Forward";
  readonly code: string;
  readonly period: string;
  readonly ref: string | null;
  readonly due: string | null;
  readonly filed: string | null;
  readonly status: string | null;
  /** The return's name as it is printed; its code where it has none. */
  readonly item: string | null;
  readonly remarks: string;
  /** The day each credit information company received the cycle's file, in the report's order. */
  readonly submissions?: readonly (string | null)[];
}

const COMPANIES = ["CIBIL", "Experian", "Equifax", "CRIF"] as const;
/** The books of the report; the owner's tool has none for DAKSH. */
const BOOKS: Partial<Readonly<Record<ReturnKind, string>>> = {
  ret: "RET-M01",
  pravaah: "RET-M03",
  cic: "RET-M04",
};

/** The rows of one client's book: what was filed late, what is overdue, and a profile with gaps. */
export function lateReportRows(
  client: string,
  kind: ReturnKind,
  lines: readonly LateReportLine[],
  asOf: string,
): LateReportRow[] {
  calendarDate(asOf, "asOf");
  const book = BOOKS[kind];
  if (!book) return [];
  const rows: LateReportRow[] = [];
  const gaps = lines.filter((x) => x.status === "Complete the Profile").length;
  if (gaps)
    rows.push([
      client,
      book,
      "",
      "",
      null,
      null,
      null,
      `Profile incomplete - ${gaps} lines have no status until the Profile is completed`,
      "",
      "",
    ]);
  for (const x of lines) {
    if (x.status !== "Filed late" && x.status !== "OVERDUE") continue;
    const late = x.status === "Filed late";
    const name = x.item ?? x.code;
    const remarks = x.remarks.slice(0, 120);
    if (x.sheet === "Submissions") {
      const got = x.submissions ?? [];
      const last = got.reduce<string | null>((a, d) => (d && (!a || d > a) ? d : a), null);
      const missing = COMPANIES.filter((_, i) => !got[i]);
      const [month = "", cycle = ""] = x.period.split(" ");
      rows.push([
        client,
        `CIC ${name}`,
        cycle,
        month,
        x.ref,
        x.due,
        last,
        late ? "Filed late" : last ? `No file for: ${missing.join(", ")}` : "No file in folder",
        x.due === null ? "" : daysBetween(x.due, last && last > x.due ? last : asOf),
        remarks,
      ]);
      continue;
    }
    // an intimation the client's folder does not show may have gone by letter: it is asked
    const ask = kind === "pravaah" || x.remarks.toLowerCase().includes("confirm with client");
    rows.push([
      client,
      kind === "pravaah" ? "Intimation or statement (RET-M03)" : "RBI return (CIMS)",
      kind === "pravaah" ? name.slice(0, 90) : (name.split(" – ")[0] ?? "").slice(0, 40),
      x.period,
      x.ref,
      x.due,
      x.filed,
      late
        ? "Filed late"
        : ask
          ? "Not in folder - confirm with client"
          : "Not filed (no proof in folder)",
      (!x.filed && ask) || x.due === null ? "" : daysBetween(x.due, x.filed ?? asOf),
      remarks,
    ]);
  }
  return rows;
}

/** The report's order: client, type, reference date; the lines of a book stay in their order. */
export const lateReport = (rows: readonly LateReportRow[]): LateReportRow[] =>
  rows
    .map((r) => ({ r, k: [String(r[0]), String(r[1]), String(r[4] ?? "None")] as const }))
    .sort((a, b) => {
      for (const i of [0, 1, 2] as const) if (a.k[i] !== b.k[i]) return a.k[i] < b.k[i] ? -1 : 1;
      return 0;
    })
    .map((x) => x.r);
