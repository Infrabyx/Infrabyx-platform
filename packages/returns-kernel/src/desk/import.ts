// A lender's raw balances read into the segment rows of the commercial file, against the last file filed: the
// layouts "balance summary" and "keyed rows" of the owner's `raw_to_segments.py` (golden:
// test/desk-fixtures/cic-import.json). The mapping is the caller's. What is not certain is a line of the
// report; nothing is guessed, and no line holds a value.
import { Decimal } from "decimal.js";
import { z } from "zod";
import { cleanText, excelSort } from "../commercial/cells.js";
import type { CommercialDataSegment, CommercialRecord } from "../commercial/write.js";
import { ReturnsKernelError } from "../errors.js";
import { calendarDate, type CommercialFormatPack } from "../packs.js";
import {
  cellText,
  ddmmyyyyOf,
  isBlank,
  sheetsOf,
  type Cell,
  type Row,
  type WorkbookSheets,
} from "./cells.js";
import { ImportReport, type ImportReportLine } from "./report.js";
import { stateOf } from "./states.js";
import { COMMERCIAL_DATA_SEGMENTS as SEGMENTS, segmentWidth } from "./workbook.js";

/** The rows of each segment: the account, and its fields with the segment identifier first. */
export type SegmentRows = Partial<
  Record<CommercialDataSegment, (readonly [account: string, fields: readonly string[]])[]>
>;
type Rows = Map<CommercialDataSegment, [account: string, fields: string[]][]>;

export interface SourceImport {
  readonly rows: SegmentRows;
  readonly report: readonly ImportReportLine[];
  readonly rowsRead: number;
  readonly accounts: number;
  /** Every account number of the last file, closed ones too: none may be given again. */
  readonly known: readonly string[];
  /** YYYY-MM-DD: the day the new file is of. */
  readonly referenceDate: string;
  /** Whether the mapping fills the buckets of an overdue amount. */
  readonly buckets: boolean;
  /** The accounts whose overdue amount is of this raw file, not carried from the last one. */
  readonly overdueRead: readonly string[];
}
export interface SourceImportInput {
  /** The commercial pack in force on the reference date. */
  readonly pack: CommercialFormatPack;
  readonly sheets: WorkbookSheets;
  readonly mapping: ImportMapping;
  /** The lines of the last file filed (`readCommercialFile`). */
  readonly previousLines: readonly string[];
  /** YYYY-MM-DD. */
  readonly referenceDate: string;
}

// ---------------------------------------------------------------- the mapping

const column = z.number().int().min(1).max(702);
const about = { about: z.string().optional(), account: z.unknown().optional() };
const heading = z.string().trim().min(1);
/** The total lines a mapping may name: fixed patterns, so no text of a mapping is ever run as one. */
const TOTAL_LINES = {
  "^\\s*Total": /^\s*Total/i,
  "^\\s*Grand Total": /^\s*Grand Total/i,
} as const;
const COLUMNS = [
  "name",
  "address",
  "cin",
  "pan",
  "pin",
  "state",
  "director",
  "director_pan",
  "dob",
  "sanctioned",
  "loan_date",
  "loan_end",
  "closed_date",
  "balance",
  "constitution",
  "category",
  "industry",
  "status",
  "asset",
] as const;
type Column = (typeof COLUMNS)[number];
/** Without these a loan is matched, or its balance written, wrongly. */
const NEEDED: readonly Column[] = ["pan", "loan_date", "balance", "status"];

const segmentName = z.enum(SEGMENTS);
const fieldName = z.string().regex(/^CR\.(0[1-9]|[1-9]\d)$/);
const BalanceMappingSchema = z.strictObject({
  ...about,
  layout: z.literal("balance summary"),
  source: z.strictObject({
    /** The sheet's name; empty is the first sheet. */
    sheet: z.string(),
    header_row: z.number().int().min(0),
    name_col: column,
    balance_col: column,
    dpd_col: column.optional(),
    overdue_col: column.optional(),
    closed_col: column.optional(),
    remark_col: column.optional(),
    skip: z.enum(Object.keys(TOTAL_LINES) as [keyof typeof TOTAL_LINES]),
    buckets: z.boolean().optional(),
  }),
  update: z.strictObject({
    note: z.string().optional(),
    /** The fields of CR that move to the new reference date. */
    rolling: z.array(fieldName),
    /** `truncate` drops the paise; `round` is half up. */
    balance_rounding: z.enum(["truncate", "round"]),
    /** `missing`: a blank balance stops the file; without it, a blank is nil. */
    blank_balance: z.literal("missing").optional(),
  }),
});
const KeyedMappingSchema = z.strictObject({
  ...about,
  layout: z.literal("keyed rows"),
  source: z.strictObject({ header_find: heading, sheet: z.string().optional() }),
  columns: z
    .partialRecord(z.enum(COLUMNS), z.union([heading, z.array(heading).min(1)]))
    .refine((c) => NEEDED.every((k) => c[k] !== undefined), {
      message: `needs the columns ${NEEDED.join(", ")}`,
    }),
  /** The words of a closed loan; and of an open one, where they are others than `OPEN_WORDS`. */
  status: z.strictObject({
    closed: z.array(heading).min(1),
    open: z.array(heading).optional(),
  }),
  asset: z.strictObject({ map: z.record(z.string(), z.string().regex(/^\d{4}$/)) }),
  /** The columns compared with the last file: the segment, and the field's place after the identifier. */
  check_static: z.partialRecord(
    z.enum(COLUMNS),
    z.tuple([segmentName, z.number().int().min(1).max(44)]),
  ),
  states: z.record(z.string(), z.string().regex(/^\d{2}$/)),
});
const MappingSchema = z.discriminatedUnion("layout", [BalanceMappingSchema, KeyedMappingSchema]);
export type ImportMapping = z.input<typeof MappingSchema>;
type BalanceMapping = z.infer<typeof BalanceMappingSchema>;
type KeyedMapping = z.infer<typeof KeyedMappingSchema>;

/** The mapping, checked: a key it does not know, or a needed column left out, is refused. */
export function checkImportMapping(mapping: unknown): ImportMapping {
  const parsed = MappingSchema.safeParse(mapping);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new ReturnsKernelError(
    "input_invalid",
    issue?.message ?? "invalid",
    ["mapping", ...(issue?.path ?? [])].join("."),
  );
}

// ---------------------------------------------------------------- values

/** Asset classifications of a non-performing asset (UCRF Commercial, section 8). */
export const NPA = ["0002", "0004", "0009", "0010", "0011", "0012"];
const isOpen = (status: string) => status === "" || status === "01";
export const isDays = (s: string) => /^1\d{3}$/.test(s);
/** The words of a loan that runs, beside those of the mapping. */
const OPEN_WORDS = ["", "OPEN", "ACTIVE", "LIVE", "RUNNING", "CURRENT", "OUTSTANDING", "REGULAR"];
export const isNil = (s: string) => s === "" || s === "0";
/** A cell with nothing in it: blank, spaces, or the dash that stands for nothing. */
const isEmpty = (v: Cell | undefined): boolean => /^[\s\-\u2013\u2014.]*$/.test(cellText(v));
/** A cell that says an amount, a readable one or not. */
const saysAmount = (v: Cell | undefined): boolean =>
  !isEmpty(v) && num(v)?.trunc().isZero() !== true;
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const spaced = (v: string) =>
  v
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/[^A-Z0-9 ]/g, "")
    .trim();
const fieldRef = (seg: string, i: number) => `${seg}.${String(i).padStart(2, "0")}`;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A day as `DDMMYYYY`, or null where the cell is not one; a day that lost its first zero is not guessed. */
export function importDay(v: Cell | undefined): string | null {
  const s = cleanText(cellText(v)).trim();
  const n = (x: string | undefined) => Number(x);
  let m = ISO.exec(s);
  if (m) return ddmmyyyyOf(n(m[1]), n(m[2]), n(m[3]));
  m = /^(\d{2})(\d{2})(\d{4})$/.exec(s) ?? /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (m) return ddmmyyyyOf(n(m[3]), n(m[2]), n(m[1]));
  m = /^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4})$/.exec(s);
  if (m) return ddmmyyyyOf(n(m[3]), MONTHS.indexOf((m[2] ?? "").toLowerCase()) + 1, n(m[1]));
  // Excel's own number of the day
  if (/^\d{5}(\.0)?$/.test(s)) {
    const t = new Date(Date.UTC(1899, 11, 30) + Math.trunc(Number(s)) * 86_400_000);
    return ddmmyyyyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  return null;
}
const sortable = (ddmmyyyy: string) =>
  ddmmyyyy.slice(4) + ddmmyyyy.slice(2, 4) + ddmmyyyy.slice(0, 2);
/** A cell as the last file would hold it: a workbook's date as DDMMYYYY, else its clean text. */
const norm = (v: Cell | undefined): string => {
  const s = cellText(v);
  return (ISO.test(s) ? importDay(s) : null) ?? cleanText(s).trim();
};
/** A number, or null where the cell is not one. */
const num = (v: Cell | undefined): Decimal | null => {
  if (Decimal.isDecimal(v)) return v;
  const s = cellText(v).trim();
  return s.length <= 40 && /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d{1,2})?$/i.test(s)
    ? new Decimal(s)
    : null;
};
/** Whole rupees as text; never "-0". */
const rupees = (v: Decimal, half = false): string => {
  const r = half ? v.toDecimalPlaces(0, Decimal.ROUND_HALF_UP) : v.trunc();
  return r.isZero() ? "0" : r.toFixed(0);
};
const most = (counts: ReadonlyMap<string, number> | undefined): string =>
  [...(counts ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
function count(counts: Map<string, Map<string, number>>, of: string, value: string): void {
  const c = counts.get(of) ?? new Map<string, number>();
  counts.set(of, c.set(value, (c.get(value) ?? 0) + 1));
}

// ---------------------------------------------------------------- the last file

type Segments = Map<CommercialDataSegment, string[][]>;
export interface PreviousFile {
  readonly accounts: ReadonlyMap<string, Segments>;
  /** Its reference date, DDMMYYYY, as its header holds it. */
  readonly reference: string;
}
/**
 * The last file by account: a borrower's lines run from its BS segment. The import and the balances sheet
 * keep one facility for each borrower's record; a record with two is refused, as one of them would be lost.
 */
export function previousFile(lines: readonly string[]): PreviousFile {
  const blocks: string[][] = [];
  for (const l of lines) {
    const seg = l.split("|", 1)[0] ?? "";
    if (seg === "HD" || seg === "TS") continue;
    if (seg === "BS") blocks.push([]);
    blocks.at(-1)?.push(l);
  }
  const accounts = new Map<string, Segments>();
  for (const [n, b] of blocks.entries()) {
    const facilities = new Set(
      b.filter((l) => l.startsWith("CR|")).map((l) => l.split("|")[1] ?? ""),
    );
    if (facilities.size > 1)
      throw new ReturnsKernelError(
        "input_invalid",
        "a borrower's record holds two facilities: this import reads one for each record",
        "previousLines",
      );
    const key = [...facilities][0] ?? `#${n}`;
    const segs: Segments = accounts.get(key) ?? new Map();
    accounts.set(key, segs);
    for (const l of b) {
      const f = l.split("|");
      if (l.endsWith("|")) f.pop();
      const seg = SEGMENTS.find((s) => s === f[0]);
      if (!seg) continue;
      const have = segs.get(seg);
      if (have) have.push(f);
      else segs.set(seg, [f]);
    }
  }
  return { accounts, reference: lines[0]?.split("|")[4] ?? "" };
}
const at = (segs: Segments | undefined, seg: CommercialDataSegment, i: number): string =>
  segs?.get(seg)?.[0]?.[i] ?? "";

/** One import: the last file, the new date, the rows and the report as they grow. */
class Work {
  readonly report = new ImportReport();
  readonly rows: Rows = new Map();
  readonly previous: PreviousFile;
  constructor(
    readonly pack: CommercialFormatPack,
    readonly sheet: readonly Row[],
    previousLines: readonly string[],
    /** The reference date as DDMMYYYY. */
    readonly date: string,
  ) {
    this.previous = previousFile(previousLines);
  }
  readonly overdueRead: string[] = [];
  wide(seg: CommercialDataSegment, f: readonly string[]): string[] {
    return Array.from({ length: segmentWidth(this.pack, seg) }, (_, i) => f[i] ?? "");
  }
  add(seg: CommercialDataSegment, account: string, f: readonly string[]): void {
    const rows = this.rows.get(seg) ?? [];
    rows.push([account, this.wide(seg, f)]);
    this.rows.set(seg, rows);
  }
}
const inOrder = (accounts: Iterable<string>): string[] => excelSort([...accounts]);

// ---------------------------------------------------------------- a ledger summary

/**
 * A balances sheet or a ledger summary: every field of a borrower comes from the last file; only the
 * balance, the days past due, the overdue amount and a closing come from the raw file.
 */
function balanceSummary(w: Work, m: BalanceMapping): Pick<SourceImport, "rowsRead" | "accounts"> {
  const src = m.source;
  const { report: rep, date } = w;
  const prev = w.previous;
  const skip = TOTAL_LINES[src.skip];
  const byKey = new Map<string, string>();
  const keep = (k: string, acc: string) => {
    if (!byKey.has(k)) byKey.set(k, acc);
  };
  for (const acc of prev.accounts.keys()) {
    const k = compact(acc);
    byKey.set(k, acc);
    const short = k.startsWith("LAN") ? k.slice(3) : k;
    keep(short, acc);
    if (short.startsWith("20")) keep(short.slice(2), acc);
  }
  byKey.delete("");
  /** The account whose number the name ends with, as a word of its own: "1303" is not 303. */
  const atEnd = (name: string): string | undefined => {
    const chars = [...name.toUpperCase().slice(-200)];
    const own = chars.flatMap((c, i) => (/[A-Z0-9]/.test(c) ? [i] : []));
    for (let k = 0; k < own.length; k++) {
      const i = own[k] ?? 0;
      if (i > 0 && /[\p{L}\p{N}]/u.test(chars[i - 1] ?? "")) continue;
      const key = own
        .slice(k)
        .map((j) => chars[j])
        .join("");
      // "Block 3 03" is not 303, unless the number itself has the space
      const cut = /\s/.test(chars.slice(i, (own.at(-1) ?? 0) + 1).join(""));
      if (byKey.has(key) && (!cut || /\s/.test(byKey.get(key) ?? ""))) return key;
    }
    return undefined;
  };
  const names = [...prev.accounts].map(([acc, segs]) => [acc, compact(at(segs, "BS", 3))] as const);
  const seen = new Map<string, { n: number; r: Row }>();
  let rowsRead = 0;
  for (const [i, r] of w.sheet.entries()) {
    const n = i + 1;
    const name = cellText(r[src.name_col - 1]);
    const p = compact(name);
    if (n <= src.header_row) continue;
    // the whole name, unless letters of another script were left out of it
    const whole = !/[\p{L}\p{N}]/u.test(name.toUpperCase().replace(/[A-Z0-9]/g, ""));
    const key = whole && byKey.has(p) ? p : atEnd(name);
    // a total line, unless it is the ledger of a borrower whose name starts with the word
    if (skip.test(name) && !key) {
      // a total has no number at its end; a borrower called Total may have one
      if (/\d\W*$/.test(name) && saysAmount(r[src.balance_col - 1]))
        rep.add("row_unread", n, null, null);
      continue;
    }
    if (!p) {
      if (!isBlank(r[src.balance_col - 1])) rep.add("row_unread", n, null, null);
      continue;
    }
    rowsRead += 1;
    let hit = key === undefined ? undefined : byKey.get(key);
    if (hit !== undefined && compact(hit) !== key) rep.add("ledger_short_matched", n, hit, "CR.01");
    const owner = hit === undefined ? "" : compact(at(prev.accounts.get(hit), "BS", 3));
    const says = p.slice(0, p.length - (key ?? "").length);
    if (
      hit !== undefined &&
      /[A-Z]{3}/.test(says) &&
      owner.length >= 3 &&
      !says.includes(owner.slice(0, 6)) &&
      !owner.includes(says.slice(0, 6))
    )
      rep.add("ledger_name_differs", n, hit, "CR.01");
    if (!hit) {
      const near = names.filter(
        ([, nm]) =>
          nm.length >= 6 && (p.startsWith(nm.slice(0, 14)) || nm.startsWith(p.slice(0, 14))),
      );
      if (near.length === 1 && near[0]) {
        hit = near[0][0];
        rep.add("ledger_name_matched", n, hit, "CR.01");
      }
    }
    if (!hit) {
      rep.add("ledger_unmatched", n, null, null);
      continue;
    }
    const twice = seen.get(hit);
    if (twice) rep.add("ledger_twice", n, hit, "CR.01", { rows: [twice.n, n] });
    else seen.set(hit, { n, r });
  }

  for (const acc of inOrder(prev.accounts.keys())) {
    const segs = prev.accounts.get(acc) as Segments;
    const s = seen.get(acc);
    const cr = w.wide("CR", segs.get("CR")?.[0] ?? ["CR", acc]);
    const get = (i: number) => cr[i] ?? "";
    if (!isOpen(get(25))) {
      rep.add("account_closed_before", s?.n ?? null, acc, "CR.25");
      if (s && saysAmount(s.r[src.balance_col - 1]))
        rep.add("closed_before_with_balance", s.n, acc, "CR.10");
      continue;
    }
    for (const f of m.update.rolling) {
      const i = Number(f.slice(3));
      // the day of classification moves only where the last file moved it, or the class changes
      if (i === 15 && get(15) !== prev.reference) continue;
      cr[i] = date;
    }
    if (s) {
      balanceRow(rep, m, acc, s.n, s.r, cr, date);
      const ov = src.overdue_col === undefined ? null : num(s.r[src.overdue_col - 1]);
      if (ov?.isPositive() && !ov.trunc().isZero()) w.overdueRead.push(acc);
    } else rep.add(isNil(get(10)) ? "account_absent_nil" : "account_absent", null, acc, "CR.10");
    for (const seg of SEGMENTS)
      if (seg === "CR") w.add("CR", acc, cr);
      else for (const f of segs.get(seg) ?? []) w.add(seg, acc, f);
  }
  return { rowsRead, accounts: seen.size };
}

/** The buckets of an overdue amount by its days past due: one holds the amount, the others nil. */
function fillBuckets(cr: string[], wanted: boolean): void {
  const had = cr.slice(17, 22).some((x) => x !== "");
  if (!had && !wanted) return;
  for (let i = 17; i < 22; i++) cr[i] = had ? "0" : "";
  const days = isDays(cr[14] ?? "") ? Number(cr[14]?.slice(1)) : 0;
  if (!days || isNil(cr[16] ?? "")) return;
  cr[days <= 30 ? 17 : days <= 60 ? 18 : days <= 90 ? 19 : days <= 180 ? 20 : 21] = cr[16] ?? "";
}

/**
 * A facility after a person gave its days, its class or its overdue amount: the class date and the buckets
 * follow, as in `balanceRow`. The buckets of an NPA are the lender's own.
 */
export function restateFacility(
  cr: string[],
  classBefore: string,
  date: string,
  buckets: boolean,
): void {
  if (cr[14] !== classBefore) cr[15] = date;
  if (!NPA.includes(cr[14] ?? "")) fillBuckets(cr, buckets && isDays(cr[14] ?? ""));
}

/** A closing day after the reference date, or before the loan. */
export const unlikely = (on: string, loan: string, date: string): boolean =>
  sortable(on) > sortable(date) || (loan !== "" && sortable(on) < sortable(loan));

/** A facility closed by repayment on a day (DDMMYYYY): nothing is owed, status 02. */
export function closeFacility(cr: string[], on: string): void {
  cr[10] = "0";
  cr[16] = "0";
  if (isDays(cr[14] ?? "")) cr[14] = "0001";
  for (let i = 17; i < 22; i++) if (cr[i]) cr[i] = "0";
  cr[25] = "02";
  cr[26] = on;
}

/** One account's facility as on the new reference date. */
function balanceRow(
  rep: ImportReport,
  m: BalanceMapping,
  acc: string,
  n: number,
  r: Row,
  cr: string[],
  date: string,
): void {
  const src = m.source;
  const get = (i: number) => cr[i] ?? "";
  const col = (c: number | undefined): Cell => (c === undefined ? null : (r[c - 1] ?? null));
  const before = get(14);
  let balance = col(src.balance_col);
  const closed = col(src.closed_col);
  if (!isEmpty(closed)) {
    const on = importDay(closed);
    if (on) {
      closeFacility(cr, on);
      rep.add("account_closed", n, acc, "CR.25");
      if (saysAmount(balance) || saysAmount(col(src.overdue_col)))
        rep.add("closed_with_balance", n, acc, "CR.10");
      if (unlikely(on, get(3), date)) rep.add("closed_day_unlikely", n, acc, "CR.26");
      return;
    }
    rep.add("closed_date_unread", n, acc, "CR.26");
  }
  if (isBlank(balance) && m.update.blank_balance === "missing") {
    rep.add("balance_missing", n, acc, "CR.10");
    balance = get(10);
  }
  const b = isBlank(balance) ? new Decimal(0) : num(balance);
  if (b === null) rep.add("balance_not_number", n, acc, "CR.10");
  else {
    cr[10] = rupees(b, m.update.balance_rounding === "round");
    if (cr[10].startsWith("-")) rep.add("balance_credit", n, acc, "CR.10");
  }

  const remark = col(src.remark_col);
  const inRemark = /(\d{1,5})\s*days?\s*DPD/i.exec(cellText(remark))?.[1];
  let days = Number(inRemark ?? 0);
  const given = col(src.dpd_col);
  if (!isEmpty(remark) && inRemark === undefined && isBlank(given))
    rep.add("remark_unread", n, acc, "CR.14");
  let unread = false;
  if (!isBlank(given)) {
    const d = num(given);
    // days below nought are no days
    if (d !== null && !d.isNegative()) days = d.trunc().toNumber();
    else if (NPA.includes(before))
      days = 1; // named below: the class of an NPA is not changed by days
    else {
      unread = true;
      rep.add("days_not_number", n, acc, "CR.14");
    }
  }
  const ov = col(src.overdue_col);
  const said = isBlank(ov) ? null : num(ov);
  const amount = said?.isNegative() ? null : said;
  if (amount !== null) cr[16] = rupees(amount);
  else if (!isBlank(ov)) rep.add("overdue_not_number", n, acc, "CR.16");
  if (unread) {
    // the class waits for the days a person gives (`applyImportAnswers`)
    if (isBlank(ov))
      rep.add(isDays(before) ? "overdue_needed" : "overdue_with_days", n, acc, "CR.16");
    return;
  }
  if (days && NPA.includes(before)) {
    rep.add("days_on_npa", n, acc, "CR.14");
    days = 0;
  }
  if (days) {
    cr[14] = `1${String(Math.min(days, 999)).padStart(3, "0")}`;
    if (amount !== null && isNil(get(16))) rep.add("days_without_overdue", n, acc, "CR.16");
    if (amount === null && (!isDays(before) || isNil(get(16))))
      rep.add("overdue_needed", n, acc, "CR.16");
    else if (isBlank(ov)) rep.add("overdue_carried", n, acc, "CR.16");
  } else if (isDays(before)) {
    cr[14] = "0001";
    if (amount === null) cr[16] = "0";
    rep.add("days_cleared", n, acc, "CR.14");
  } else if (before !== "0001" && before !== "") rep.add("class_kept", n, acc, "CR.14");
  if (get(14) !== before) cr[15] = date;
  if (days && src.buckets && amount !== null) fillBuckets(cr, true);
  if (!days && !NPA.includes(get(14)) && amount !== null && !isNil(get(16)))
    rep.add("overdue_without_days", n, acc, "CR.14");
  // the tool leaves the buckets as they were; so does the file, and a person is told
  if (!NPA.includes(get(14))) {
    const now = [...cr];
    fillBuckets(now, false);
    const i = now.findIndex((v, k) => k > 16 && k < 22 && !isNil(get(k)) && v !== get(k));
    if (i > 0) rep.add("bucket_differs", n, acc, fieldRef("CR", i));
    return;
  }
  if (isBlank(ov) && !isNil(get(16))) rep.add("overdue_carried", n, acc, "CR.16");
  const inBuckets = cr.slice(17, 22).filter((x) => /^\d+$/.test(x));
  if (inBuckets.length && !Decimal.sum(...inBuckets).eq(/^\d+$/.test(get(16)) ? get(16) : 0))
    rep.add("bucket_npa", n, acc, "CR.17");
}

// ---------------------------------------------------------------- a loan sheet without account numbers

const headingOf = (v: Cell | string | undefined): string =>
  cellText(v).replace(/\s+/g, " ").replaceAll(" /", "/").replaceAll("/ ", "/").trim().toUpperCase();
/** Case, spaces, punctuation, LIMITED and LTD, and the first zeros of a code make no difference. */
const alike = (u: string, v: string): boolean => {
  const f = (x: string) =>
    spaced(x)
      .replace(/\bLIMITED\b/g, "LTD")
      .replace(/\bPVT\b/g, "PRIVATE");
  return f(u) === f(v) || (/^\d+$/.test(u) && /^\d+$/.test(v) && BigInt(u) === BigInt(v));
};
interface Loan {
  readonly n: number;
  readonly r: Row;
}

/** One row for each loan, matched to the last file on the borrower's PAN and the day of the loan. */
function keyedRows(w: Work, m: KeyedMapping): Pick<SourceImport, "rowsRead" | "accounts"> {
  const { sheet, report: rep, date } = w;
  const prev = w.previous;
  const S = prev.accounts;
  const find = headingOf(m.source.header_find);
  const head = sheet.findIndex((r) => r.some((c) => headingOf(c).startsWith(find)));
  if (head < 0)
    throw new ReturnsKernelError("input_invalid", "no row of the sheet has the heading", "sheets");
  const names = (sheet[head] ?? []).map(headingOf);
  const tight = (s: string) => s.replaceAll(" ", "");
  const where = new Map<Column, number>();
  for (const [key, want] of Object.entries(m.columns) as [Column, string | string[]][]) {
    const i = [want]
      .flat()
      .map((x) => {
        const exact = names.indexOf(headingOf(x));
        return exact >= 0
          ? exact
          : names.findIndex((h) => h !== "" && tight(h) === tight(headingOf(x)));
      })
      .find((x) => x >= 0);
    if (i !== undefined) where.set(key, i);
    else
      rep.add(NEEDED.includes(key) ? "column_needed" : "column_missing", null, null, null, {
        column: key,
      });
  }
  const cell = (r: Row, key: Column): Cell => {
    const i = where.get(key);
    return i === undefined ? null : (r[i] ?? null);
  };
  const was = (acc: string, seg: CommercialDataSegment, i: number) => at(S.get(acc), seg, i);

  const byLoan = new Map<string, string[]>();
  for (const acc of inOrder(S.keys())) {
    const k = `${was(acc, "BS", 7).toUpperCase()}|${was(acc, "CR", 3)}`;
    byLoan.set(k, [...(byLoan.get(k) ?? []), acc]);
  }
  const used = new Map<string, number>();
  const matched: (Loan & { acc: string })[] = [];
  const pending: (Loan & { pan: string })[] = [];
  const fresh: Loan[] = [];
  let rowsRead = 0;
  for (const [i, r] of sheet.entries()) {
    if (i <= head) continue;
    const n = i + 1;
    const pan = norm(cell(r, "pan")).toUpperCase();
    if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) {
      if (norm(cell(r, "name"))) rep.add("pan_missing", n, null, "BS.07");
      else if (saysAmount(cell(r, "balance")) && !/total/i.test(r.map(cellText).join(" ")))
        rep.add("row_unread", n, null, null);
      continue;
    }
    rowsRead += 1;
    const same = byLoan.get(`${pan}|${importDay(cell(r, "loan_date")) ?? ""}`) ?? [];
    const acc = same.find((x) => !used.has(x));
    if (acc) {
      used.set(acc, n);
      matched.push({ n, r, acc });
      if (same.length > 1) rep.add("loans_alike", n, acc, "CR.01", { accounts: same });
    } else if (same[0])
      rep.add("loan_twice", n, same[0], null, { rows: [used.get(same[0]) ?? 0, n] });
    else pending.push({ n, r, pan });
  }
  const byPan = new Map<string, string[]>();
  for (const [k, xs] of byLoan) {
    const pan = k.slice(0, k.indexOf("|"));
    byPan.set(pan, [...(byPan.get(pan) ?? []), ...xs]);
  }
  for (const { n, r, pan } of pending) {
    const open = (byPan.get(pan) ?? []).filter((x) => !used.has(x) && isOpen(was(x, "CR", 25)));
    const acc = open[0];
    if (open.length === 1 && acc) {
      used.set(acc, n);
      matched.push({ n, r, acc });
      rep.add("loan_date_differs", n, acc, "CR.03");
    } else fresh.push({ n, r });
  }

  const closedWords = m.status.closed.map(headingOf);
  const isClosed = (r: Row) => closedWords.includes(headingOf(cell(r, "status")));
  const openWords = new Set([...OPEN_WORDS, ...(m.status.open ?? []).map(headingOf)]);
  const statusKnown = (r: Row) => isClosed(r) || openWords.has(headingOf(cell(r, "status")));
  const classes = new Map(Object.entries(m.asset.map).map(([k, v]) => [headingOf(k), v]));
  /** The class a sheet's word stands for; null where the mapping does not know the word. */
  const classOf = (r: Row): string | null | undefined => {
    const word = headingOf(cell(r, "asset"));
    return word === "" ? undefined : (classes.get(word) ?? null);
  };
  /** What a word of the raw file's state column has meant in the last file. */
  const learned = new Map<string, Map<string, number>>();
  for (const { n, r, acc } of matched) {
    const said = spaced(norm(cell(r, "state")));
    const had = was(acc, "AS", 8);
    if (said && had) count(learned, said, had);
    if (!isOpen(was(acc, "CR", 25))) {
      rep.add("loan_closed_before", n, acc, "CR.25");
      if (saysAmount(cell(r, "balance"))) rep.add("closed_before_with_balance", n, acc, "CR.10");
      continue;
    }
    for (const seg of SEGMENTS)
      for (const row of S.get(acc)?.get(seg) ?? []) {
        const f = w.wide(seg, row);
        if (seg === "CR") facility(n, r, acc, f);
        w.add(seg, acc, f);
      }
    for (const [key, [seg, i]] of Object.entries(m.check_static) as [
      Column,
      [CommercialDataSegment, number],
    ][]) {
      const v = cell(r, key);
      const says =
        key === "loan_end" || key === "dob"
          ? (importDay(v) ?? norm(v))
          : Decimal.isDecimal(v)
            ? rupees(v)
            : norm(v);
      const has = was(acc, seg, i);
      if (says && has && !alike(says, has)) rep.add("record_differs", n, acc, fieldRef(seg, i));
    }
  }
  function facility(n: number, r: Row, acc: string, f: string[]): void {
    const before = f[14] ?? "";
    if (f[15] === prev.reference) f[15] = date;
    f[26] = date;
    const v = cell(r, "balance");
    const b = isBlank(v) ? new Decimal(0) : num(v);
    if (b === null) rep.add("balance_not_number", n, acc, "CR.10");
    else f[10] = rupees(b);
    if (!statusKnown(r)) rep.add("status_unknown", n, acc, "CR.25");
    if (!isClosed(r)) {
      if (isBlank(v) && !isNil(was(acc, "CR", 10))) rep.add("balance_blank", n, acc, "CR.10");
      if (f[10]?.startsWith("-")) rep.add("balance_credit", n, acc, "CR.10");
    }
    const asset = classOf(r);
    if (
      asset &&
      !NPA.includes(before) &&
      !(asset === "0001" && isDays(before) && !isNil(f[16] ?? ""))
    )
      f[14] = asset;
    if (f[14] !== before) f[15] = date;
    if (!isClosed(r)) {
      if (asset === null) rep.add("class_unknown", n, acc, "CR.14");
      else if (asset === undefined && where.has("asset")) rep.add("class_blank", n, acc, "CR.14");
      else if (asset !== undefined && f[14] !== asset) rep.add("class_differs", n, acc, "CR.14");
      // the layout has no overdue amount: the last file's stays, and somebody has to know it
      if (!isNil(f[16] ?? "")) rep.add("overdue_carried", n, acc, "CR.16");
      else if (asset === null || isDays(f[14] ?? "")) rep.add("overdue_with_days", n, acc, "CR.16");
      return;
    }
    const on = importDay(cell(r, "closed_date"));
    if (on && unlikely(on, f[3] ?? "", date)) rep.add("closed_day_unlikely", n, acc, "CR.26");
    closeFacility(f, on ?? date);
    rep.add(on ? "loan_closed" : "loan_closed_undated", n, acc, "CR.25");
    if (saysAmount(v)) rep.add("closed_with_balance", n, acc, "CR.10");
  }

  for (const acc of inOrder(S.keys())) {
    if (used.has(acc) || !isOpen(was(acc, "CR", 25))) continue;
    for (const seg of SEGMENTS)
      for (const row of S.get(acc)?.get(seg) ?? []) {
        const f = w.wide(seg, row);
        if (seg === "CR") {
          if (f[15] === prev.reference) f[15] = date;
          f[26] = date;
        }
        w.add(seg, acc, f);
      }
    rep.add(
      NPA.includes(was(acc, "CR", 14))
        ? "loan_absent_npa"
        : isNil(was(acc, "CR", 10))
          ? "loan_absent_nil"
          : "loan_absent",
      null,
      acc,
      "CR.10",
    );
  }
  if (fresh.length) newLoans();
  const all = new Set([...w.rows.values()].flatMap((xs) => xs.map(([acc]) => acc)));
  const place = new Map(inOrder(all).map((acc, i) => [acc, i]));
  for (const xs of w.rows.values())
    xs.sort((a, b) => (place.get(a[0]) ?? 0) - (place.get(b[0]) ?? 0));
  return { rowsRead, accounts: used.size + fresh.length };

  /**
   * A new loan is built from its row. What the sheet lacks is taken from the other loans only where those of
   * three borrowers or more all agree, and never what belongs to one borrower (`OWN_FIELDS`).
   */
  function newLoans(): void {
    const accs = [...S.keys()];
    const borrowers = new Set(accs.map((a) => was(a, "BS", 7)).filter(Boolean)).size;
    const firsts = new Map(
      (["BS", "AS", "RS", "CR"] as const).map((seg) => {
        const rows = accs.flatMap((a) => S.get(a)?.get(seg)?.slice(0, 1) ?? []);
        const column = (i: number) => rows.map((q) => q[i] ?? "");
        const fields = Array.from({ length: segmentWidth(w.pack, seg) }, (_, i) => {
          const values = column(i);
          const [v = ""] = values;
          return {
            always: borrowers >= 3 && values.every((x) => x === v) ? v : "",
            usual: values.filter(Boolean).length >= 0.9 * values.length && values.some(Boolean),
          };
        });
        const twins = new Map<number, number>();
        const twin = (i: number, js: readonly number[]): number | undefined => {
          if (!twins.has(i)) {
            const j = js.find((j) => rows.length > 1 && rows.every((q) => q[i] && q[i] === q[j]));
            twins.set(i, j ?? -1);
          }
          const j = twins.get(i);
          return j === -1 ? undefined : j;
        };
        return [seg, { fields, twin }] as const;
      }),
    );
    // the next number of the series the lender uses most
    const numbers = accs.flatMap((a) => {
      const x = /^([A-Z]*)(\d+)$/.exec(a);
      return x ? [{ prefix: x[1] ?? "", digits: x[2] ?? "" }] : [];
    });
    const series = new Map<string, Map<string, number>>();
    for (const x of numbers) if (x.prefix) count(series, "", x.prefix);
    const prefix = most(series.get(""));
    const mine = numbers.filter((x) => x.prefix === prefix).map((x) => x.digits);
    const width = mine.length ? Math.max(...mine.map((d) => d.length)) : 3;
    let next = mine.map(BigInt).reduce((a, b) => (b > a ? b : a), 0n) + 1n;

    const states = new Map([...learned].map(([said, codes]) => [said, most(codes)]));
    for (const [k, v] of Object.entries(m.states)) states.set(spaced(k), v);
    const relations = new Map<string, Map<string, number>>();
    for (const a of accs)
      if (S.get(a)?.has("RS")) count(relations, was(a, "BS", 12), was(a, "RS", 3));
    const code = (v: Cell) => {
      const s = cellText(v).trim();
      return /^\d{1,10}(\.0)?$/.test(s) ? s.replace(/\.0$/, "").padStart(2, "0") : norm(v);
    };
    const whole = (v: Cell) => rupees(num(v) ?? new Decimal(0));
    const amountRead = (v: Cell) => num(v)?.isPositive() === true && !num(v)?.isZero();
    const by = ({ r }: Loan) => sortable(importDay(cell(r, "loan_date")) ?? "01012100");
    const inTime = [...fresh].sort((a, b) =>
      by(a) === by(b) ? a.n - b.n : by(a) < by(b) ? -1 : 1,
    );
    for (const { n, r } of inTime) {
      const on = importDay(cell(r, "loan_date"));
      const closed = isClosed(r);
      if (closed && !(on && prev.reference && sortable(on) > sortable(prev.reference))) {
        rep.add("never_reported", n, null, null);
        continue;
      }
      const acc = `${prefix}${String(next).padStart(width, "0")}`;
      next += 1n;
      rep.add("new_number", n, acc, "CR.01");
      const con = code(cell(r, "constitution"));
      const address = norm(cell(r, "address"))
        .replace(/\s+/g, " ")
        .replace(/^[ ,]+|[ ,]+$/g, "");
      const digits = norm(cell(r, "pin")).replace(/\D/g, "");
      // a longer number is not cut into another place's PIN code
      const pin = digits.length > 6 ? "" : digits;
      const state = stateOf(spaced(cellText(cell(r, "state")).replaceAll("&", "AND")), pin, states);
      if (!state.sure)
        rep.add(state.code ? "new_state_read" : "new_state_unknown", n, acc, "AS.08");
      const relation = most(relations.get(con));
      if (!relation) rep.add("new_relation_unknown", n, acc, "RS.03");
      const gives: Record<"BS" | "AS" | "RS" | "CR", Record<number, string>> = {
        BS: {
          3: spaced(norm(cell(r, "name"))),
          7: norm(cell(r, "pan")).toUpperCase(),
          8: norm(cell(r, "cin")).toUpperCase(),
          12: con,
          13: code(cell(r, "category")),
          14: code(cell(r, "industry")),
        },
        AS: { 3: address.slice(0, 200).toUpperCase(), 8: state.code, 9: pin },
        RS: {
          3: relation,
          8: spaced(norm(cell(r, "director"))),
          12: importDay(cell(r, "dob")) ?? "",
          13: norm(cell(r, "director_pan")).toUpperCase(),
          25: address.slice(0, 200),
          30: state.code,
          31: pin,
        },
        CR: {
          1: acc,
          3: on ?? "",
          4: whole(cell(r, "sanctioned")),
          10: whole(cell(r, "balance")),
          12: importDay(cell(r, "loan_end")) ?? "",
          14: classOf(r) ?? "0001",
          15: date,
          16: "0",
          25: "01",
          26: date,
        },
      };
      const owed = cell(r, "balance");
      if (!isBlank(owed) && num(owed) === null) rep.add("balance_not_number", n, acc, "CR.10");
      if (!closed && isBlank(owed)) rep.add("balance_blank", n, acc, "CR.10");
      if (!closed && num(owed)?.isNegative()) rep.add("balance_credit", n, acc, "CR.10");
      if (!amountRead(cell(r, "sanctioned"))) rep.add("sanctioned_unread", n, acc, "CR.04");
      const asset = classOf(r);
      if (asset === null) rep.add("class_unknown", n, acc, "CR.14");
      else if (asset === undefined && where.has("asset")) rep.add("class_blank", n, acc, "CR.14");
      else if (asset && closed && asset !== "0001") rep.add("class_differs", n, acc, "CR.14");
      if (!closed && (asset === null || isDays(asset ?? "")))
        rep.add("overdue_with_days", n, acc, "CR.16");
      if (!statusKnown(r)) rep.add("status_unknown", n, acc, "CR.25");
      if (closed) {
        const end = importDay(cell(r, "closed_date"));
        Object.assign(gives.CR, { 10: "0", 14: "0001", 25: "02", 26: end ?? date });
        if (end && unlikely(end, on ?? "", date)) rep.add("closed_day_unlikely", n, acc, "CR.26");
        rep.add(end ? "new_closed" : "new_closed_undated", n, acc, "CR.25");
        if (saysAmount(owed)) rep.add("closed_with_balance", n, acc, "CR.10");
      }
      for (const seg of ["BS", "AS", "RS", "CR"] as const)
        newRow(seg, n, acc, gives[seg], must(firsts.get(seg)));
    }
  }
  function newRow(
    seg: "BS" | "AS" | "RS" | "CR",
    n: number,
    acc: string,
    known: Readonly<Record<number, string>>,
    earlier: EarlierFields,
  ): void {
    const f = w.wide(seg, [seg]);
    const last = f.length - 1;
    const givenAt = Object.keys(known).map(Number);
    for (let i = 1; i < last; i++) {
      const v = known[i];
      const own = OWN_FIELDS[seg];
      if (v !== undefined) f[i] = v;
      else {
        // a field that always equals another (the high credit and the amount sanctioned)
        const twin = earlier.twin(i, givenAt);
        const always = earlier.fields[i]?.always ?? "";
        if (twin !== undefined) f[i] = known[twin] ?? "";
        else if (always && !own.never.includes(i)) {
          f[i] = always;
          if (own.confirm.includes(i)) rep.add("new_field_copied", n, acc, fieldRef(seg, i));
        }
      }
      if (!f[i] && (earlier.fields[i]?.usual || own.needed.includes(i)))
        rep.add("new_field_blank", n, acc, fieldRef(seg, i));
    }
    w.add(seg, acc, f);
  }
}

interface EarlierFields {
  readonly fields: readonly { readonly always: string; readonly usual: boolean }[];
  readonly twin: (i: number, given: readonly number[]) => number | undefined;
}
/**
 * By segment: what is one borrower's or one loan's own, so that it is never taken from another; what may be
 * alike by chance (a town), so that a person confirms it; and what every new loan needs.
 */
const OWN_FIELDS: Readonly<
  Record<
    "BS" | "AS" | "RS" | "CR",
    Readonly<Record<"never" | "confirm" | "needed", readonly number[]>>
  >
> = {
  BS: {
    never: [4, 5, 6, 9, 10, 11, 19, 20, 21, 22, 23, 24, 25, 26],
    confirm: [15, 16, 17, 18],
    needed: [3, 7, 12],
  },
  AS: { never: [4, 5, 11, 12, 13, 15], confirm: [6, 7], needed: [3, 8, 9] },
  RS: {
    never: [
      4, 7, 9, 10, 11, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26, 27, 33, 34, 35, 36, 37, 38,
    ],
    confirm: [28, 29],
    needed: [3, 8],
  },
  CR: { never: [2, 13, 35, 37, 38, 39, 40], confirm: [7, 8, 23, 24], needed: [1, 3] },
};
const must = <T>(v: T | undefined): T => {
  if (v === undefined) throw new ReturnsKernelError("pack_invalid", "a segment is missing", "pack");
  return v;
};

/** A raw file read against the last file filed, by the caller's mapping. */
export function importSourceData(input: SourceImportInput): SourceImport {
  const m = MappingSchema.parse(checkImportMapping(input.mapping));
  const [y, mo, d] = calendarDate(input.referenceDate, "referenceDate").split("-");
  const sheets = sheetsOf(input.sheets);
  // the sheet the mapping names, never another in its place
  const sheet = m.source.sheet
    ? sheets.get(m.source.sheet.trim().toUpperCase())
    : [...sheets.values()][0];
  if (!sheet)
    throw new ReturnsKernelError(
      "input_invalid",
      m.source.sheet
        ? "the workbook has no sheet of the mapping's name"
        : "the workbook has no sheet",
      "sheets",
    );
  const w = new Work(input.pack, sheet, input.previousLines, `${d}${mo}${y}`);
  const done = m.layout === "keyed rows" ? keyedRows(w, m) : balanceSummary(w, m);
  return {
    rows: Object.fromEntries(w.rows),
    report: w.report.lines,
    known: [...w.previous.accounts.keys()],
    referenceDate: input.referenceDate,
    buckets: m.layout === "balance summary" && m.source.buckets === true,
    overdueRead: w.overdueRead,
    ...done,
  };
}

/** The rows as the commercial writer takes them (`commercialFile`). */
export const recordsOfRows = (rows: SegmentRows): CommercialRecord[] =>
  SEGMENTS.flatMap((segment) =>
    (rows[segment] ?? []).map(([accountKey, f]) => ({
      accountKey,
      segment,
      fields: f.slice(1).map((x) => x || null),
    })),
  );
