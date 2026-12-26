// @infrabyx/contracts/intake — a tenant's own files, read against a template before anything is
// stored or loaded (PR-FBX-104; docs/phases/R1-staged-import-plan.md; R1-D-616). Plain functions
// without zod: the server checks an upload with them and a page offers the empty template.
//
// A fault names the file, the row and the column, never the value: a finding is shown, stored and
// logged, and the files hold whole customer records.
import { holdsAadhaarLike, isAadhaarCarrierName, isAadhaarFieldName } from "./aadhaar.js";

export type IntakeColumnType =
  | { kind: "text"; max: number }
  | { kind: "code"; values: readonly string[] }
  /** The product's own expression, tried on at most `max` characters (200 without it). */
  | { kind: "pattern"; re: RegExp; max?: number }
  | { kind: "date" }
  /** With seconds or without, always with an offset or `Z`. */
  | { kind: "datetime" }
  /** Rupees and paise, `1234.50`: always two places, no sign, no separators. */
  | { kind: "amount" }
  | { kind: "decimal"; scale: number }
  | { kind: "integer"; min: number; max: number };

export type IntakeRow = Readonly<Record<string, string>>;

export interface IntakeColumn {
  name: string;
  type: IntakeColumnType;
  /** Always, never, or when the row says so. */
  required?: boolean | ((row: IntakeRow) => boolean);
  /** The template whose `id` column this one names. */
  ref?: string;
  /**
   * The column holds another long number, such as a loan account number, one in ten of which would
   * read as an Aadhaar number. Never for a column in which a person may type freely.
   */
  otherNumber?: boolean;
}

export interface IntakeTemplate {
  /** e.g. `customer`. */
  key: string;
  /** Changed with every change of a column. */
  version: string;
  /** The column with the record's own id in the old system; no two rows may share it. */
  id?: string;
  columns: readonly IntakeColumn[];
  /** Invented rows for the file a person downloads, each value in column order. */
  example?: readonly (readonly string[])[];
}

export const INTAKE_MAX_BYTES = 18 * 1024 * 1024;
export const INTAKE_MAX_ROWS = 200_000;
/** The most findings that are listed; the counts are always complete. */
export const INTAKE_MAX_LISTED = 5_000;
const MAX_COLUMNS = 200;
const MAX_CELL = 10_000;
const NAME = /^[a-z][a-z0-9_]{0,59}$/;

const wrong = (t: IntakeTemplate, what: string): never => {
  throw new TypeError(`intake template ${t.key}: ${what}`);
};

/** Checks a product's templates when it starts, so that a wrong one never meets a customer's file. */
export function intakeTemplates<const T extends readonly IntakeTemplate[]>(templates: T): T {
  const keys = new Map(templates.map((t) => [t.key, t]));
  if (keys.size !== templates.length) throw new TypeError("intake templates: a key is used twice");
  for (const t of templates) {
    if (!NAME.test(t.key) || !t.version) wrong(t, "needs a key in lower case and a version");
    if (!t.columns.length || t.columns.length > MAX_COLUMNS)
      wrong(t, `needs 1 to ${MAX_COLUMNS} columns`);
    const names = new Set(t.columns.map((c) => c.name));
    if (names.size !== t.columns.length) wrong(t, "a column is named twice");
    if (t.id !== undefined && !names.has(t.id)) wrong(t, `has no column ${t.id}`);
    for (const c of t.columns) {
      if (!NAME.test(c.name)) wrong(t, `${c.name} is not a column name`);
      if (isAadhaarFieldName(c.name) || isAadhaarCarrierName(c.name))
        wrong(t, `${c.name} asks for an Aadhaar number, which is not kept`);
      if (c.type.kind === "pattern" && (c.type.re.global || c.type.re.sticky))
        wrong(t, `${c.name}: an expression with the flag g or y answers differently each time`);
      if (c.ref !== undefined && keys.get(c.ref)?.id === undefined)
        wrong(t, `${c.name} names ${c.ref}, which is no template with an id`);
    }
    for (const row of t.example ?? [])
      if (row.length !== t.columns.length) wrong(t, "an example row has another number of cells");
  }
  return templates;
}

const quoted = (s: string) => (/[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The file a person downloads: the first row, and the invented examples when asked. */
export function intakeTemplateCsv(t: IntakeTemplate, o: { example?: boolean } = {}): string {
  const rows = [t.columns.map((c) => c.name), ...(o.example ? (t.example ?? []) : [])];
  return rows.map((r) => `${r.map(quoted).join(",")}\r\n`).join("");
}

export type IntakeFileFault =
  "too_large" | "not_text" | "header" | "not_csv" | "no_rows" | "too_many_rows" | "aadhaar";

/** The whole file is refused and nothing of it may be kept. The message holds no value. */
export class IntakeFileError extends Error {
  override readonly name = "IntakeFileError";
  constructor(
    readonly reason: IntakeFileFault,
    /** The first row after the header is 1. */
    readonly rowNo?: number,
    readonly column?: string,
  ) {
    super(
      `the file is refused: ${reason}${rowNo ? `, row ${rowNo}` : ""}${column ? `, ${column}` : ""}`,
    );
  }
}

/** RFC 4180, read once from left to right. A quote in the wrong place refuses the file. */
function* records(src: string): Generator<string[]> {
  const n = src.length;
  let i = 0;
  let row: string[] = [];
  let rowNo = 0;
  const bad = () => new IntakeFileError("not_csv", rowNo || undefined);
  while (i < n) {
    let cell: string;
    if (src[i] === '"') {
      const parts: string[] = [];
      for (i++; ;) {
        const q = src.indexOf('"', i);
        if (q < 0) throw bad();
        parts.push(src.slice(i, q));
        i = q + 1;
        if (src[i] !== '"') break;
        parts.push('"');
        i++;
      }
      cell = parts.join("");
    } else {
      const from = i;
      while (i < n && src[i] !== "," && src[i] !== "\n" && src[i] !== "\r") {
        if (src[i] === '"') throw bad();
        i++;
      }
      cell = src.slice(from, i);
    }
    row.push(cell);
    if (row.length > MAX_COLUMNS + 1) throw bad();
    if (src[i] === ",") {
      i++;
      if (i < n) continue;
      row.push("");
    } else if (src[i] === "\r" && src[i + 1] === "\n") i += 2;
    else if (src[i] === "\n") i++;
    else if (i < n) throw bad();
    yield row;
    row = [];
    rowNo++;
  }
}

export interface IntakeFileRow {
  /** The first row after the header is 1. */
  rowNo: number;
  /** Every column by name, an empty cell as `""`; null when the row has another number of cells. */
  values: IntakeRow | null;
}

/**
 * Reads one file. The first row must be the template's, in its order; a byte-order mark before it is
 * dropped, because spreadsheet programs write one. Throws `IntakeFileError` for a file that is
 * refused whole; a wrong row is a finding of `checkIntakeRows`.
 */
export function readIntakeFile(
  t: IntakeTemplate,
  bytes: Uint8Array,
  o: { maxBytes?: number; maxRows?: number } = {},
): IntakeFileRow[] {
  const maxRows = Math.min(o.maxRows ?? INTAKE_MAX_ROWS, INTAKE_MAX_ROWS);
  if (bytes.byteLength > Math.min(o.maxBytes ?? INTAKE_MAX_BYTES, INTAKE_MAX_BYTES))
    throw new IntakeFileError("too_large");
  let src: string;
  try {
    src = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new IntakeFileError("not_text");
  }
  if (src.includes("\0")) throw new IntakeFileError("not_text");
  const names = t.columns.map((c) => c.name);
  const read = records(src);
  const header = read.next();
  if (header.done || header.value.join("\0") !== names.join("\0"))
    throw new IntakeFileError("header");
  const rows: IntakeFileRow[] = [];
  for (const cells of read) {
    const rowNo = rows.length + 1;
    if (rowNo > maxRows) throw new IntakeFileError("too_many_rows");
    const fits = cells.length === names.length;
    // A row with too many or too few cells is searched as well: it may not stay either.
    cells.forEach((cell, c) => {
      if (fits && t.columns[c]!.otherNumber) return;
      if (holdsAadhaarLike(cell)) throw new IntakeFileError("aadhaar", rowNo, names[c]);
    });
    rows.push({
      rowNo,
      values: fits ? Object.fromEntries(names.map((name, c) => [name, cells[c]!])) : null,
    });
  }
  if (!rows.length) throw new IntakeFileError("no_rows");
  return rows;
}

const isDate = (v: string): boolean => {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};
const DATETIME =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2})T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?(Z|[+-](0[0-9]|1[0-4]):[0-5][0-9])$/;

/** Whether a cell that is not empty is of its column's type. */
export function intakeCellFits(type: IntakeColumnType, v: string): boolean {
  if (v.length > MAX_CELL) return false;
  switch (type.kind) {
    case "text":
      return v.trim().length > 0 && v.length <= type.max;
    case "code":
      return type.values.includes(v);
    case "pattern":
      return v.length <= (type.max ?? 200) && type.re.test(v);
    case "date":
      return isDate(v);
    case "datetime": {
      const m = DATETIME.exec(v);
      return m !== null && isDate(m[1]!);
    }
    case "amount":
      return /^[0-9]{1,15}\.[0-9]{2}$/.test(v);
    case "decimal":
      return (
        /^[0-9]{1,12}(\.[0-9]{1,12})?$/.test(v) && (v.split(".")[1]?.length ?? 0) <= type.scale
      );
    case "integer":
      return /^-?[0-9]{1,15}$/.test(v) && Number(v) >= type.min && Number(v) <= type.max;
  }
}

export type IntakeFindingCode =
  /** The row has another number of cells than the first row. */
  | "cells"
  | "required"
  | "type"
  /** Another row of the file has the same id. */
  | "double"
  /** The id that the column names is in none of the files. */
  | "no_such_record"
  /** The template that the column names was not uploaded. */
  | "file_missing";

/** Holds no value of the file, so that it can be shown, stored and logged. */
export interface IntakeFinding {
  template: string;
  rowNo: number;
  column?: string;
  code: IntakeFindingCode;
}

export interface IntakeFile {
  template: IntakeTemplate;
  rows: Iterable<IntakeFileRow>;
}

export interface IntakeReport {
  /** At most `INTAKE_MAX_LISTED`, in the order of the files. */
  findings: IntakeFinding[];
  /** Every finding, by template and code. */
  counts: Record<string, Partial<Record<IntakeFindingCode, number>>>;
  rows: Record<string, number>;
  total: number;
}

/**
 * The dry run's own checks, one row at a time, for rows that are read in parts: each cell, doubles,
 * and the links between the files. It keeps the ids, never a whole row.
 */
export class IntakeCheck {
  private readonly out: IntakeReport = { findings: [], counts: {}, rows: {}, total: 0 };
  private readonly ids = new Map<string, Set<string>>();
  private readonly links: {
    template: string;
    rowNo: number;
    column: string;
    ref: string;
    id: string;
  }[] = [];

  /** The rows of this template come next. Each template once. */
  file(t: IntakeTemplate): (row: IntakeFileRow) => void {
    if (this.ids.has(t.key)) throw new TypeError(`intake: the file ${t.key} is given twice`);
    const seen = new Set<string>();
    this.ids.set(t.key, seen);
    this.out.rows[t.key] = 0;
    return ({ rowNo, values }) => {
      this.out.rows[t.key]!++;
      if (values === null) return this.add(t.key, rowNo, "cells");
      for (const c of t.columns) {
        const v = values[c.name] ?? "";
        if (v === "") {
          if (typeof c.required === "function" ? c.required(values) : c.required)
            this.add(t.key, rowNo, "required", c.name);
          continue;
        }
        if (!intakeCellFits(c.type, v)) this.add(t.key, rowNo, "type", c.name);
        if (c.name === t.id) {
          if (seen.has(v)) this.add(t.key, rowNo, "double", c.name);
          seen.add(v);
        }
        if (c.ref !== undefined)
          this.links.push({ template: t.key, rowNo, column: c.name, ref: c.ref, id: v });
      }
    };
  }

  /** Once, after the last file: the links are checked now. */
  report(): IntakeReport {
    for (const l of this.links.splice(0)) {
      const known = this.ids.get(l.ref);
      if (!known) this.add(l.template, l.rowNo, "file_missing", l.column);
      else if (!known.has(l.id)) this.add(l.template, l.rowNo, "no_such_record", l.column);
    }
    return this.out;
  }

  private add(template: string, rowNo: number, code: IntakeFindingCode, column?: string): void {
    const of = (this.out.counts[template] ??= {});
    of[code] = (of[code] ?? 0) + 1;
    this.out.total++;
    if (this.out.findings.length < INTAKE_MAX_LISTED)
      this.out.findings.push({
        template,
        rowNo,
        code,
        ...(column === undefined ? {} : { column }),
      });
  }
}

/**
 * The dry run's own checks over all files of a batch. It changes nothing. A product runs its own
 * rules afterwards.
 */
export function checkIntakeFiles(files: readonly IntakeFile[]): IntakeReport {
  const check = new IntakeCheck();
  for (const { template, rows } of files) {
    const row = check.file(template);
    for (const r of rows) row(r);
  }
  return check.report();
}
