// A register's rows in the four formats its template names (regulatory templates item (a), part 1;
// plan §3 (a); R1-D-322): xlsx, csv, pdf and ods from one `RegisterDefinition`, so the headers are
// the filed labels in the filed order wherever the register goes. Every row is checked against
// its sheet first (`assertRow`), so a file never carries a value its definition refuses. CSV is
// formula-neutralised (it is meant to be opened in a spreadsheet); xlsx and ods neutralise as
// they always do.
import {
  RegisterDefinition,
  RegisterError,
  assertRow,
  orderedColumns,
  registerSheet,
  type RegisterColumn,
} from "@infrabyx/contracts/registers";
import { IpbError } from "@infrabyx/contracts/errors";
import type { KmsPort } from "@infrabyx/contracts/ports";
import { toHex } from "@infrabyx/crypto";
import { toCsv } from "./csv.js";
import type { PdfBlock, PdfDocument } from "./pdf.js";
import { toPdf } from "./pdf.js";
import { toOds } from "./ods.js";
import { toXlsx, type XlsxColumn, type XlsxColumnType, type XlsxSheet } from "./xlsx.js";

export const REGISTER_EXPORT_FORMATS = ["xlsx", "csv", "pdf", "ods"] as const;
export type RegisterExportFormat = (typeof REGISTER_EXPORT_FORMATS)[number];

/** Rows by sheet name, each keyed by column key. */
export type RegisterRows = Readonly<
  Record<string, ReadonlyArray<Readonly<Record<string, unknown>>>>
>;

export interface RegisterExportOptions {
  /** Document properties; default the definition's title. */
  title?: string;
  /** Fixed creation time, so the same input gives the same bytes (golden tests). */
  created?: Date;
  /** At most this many rows in all (default 100 000). */
  maxRows?: number;
  /**
   * Recompute each row before it is checked and written (PR-FBX-65): `@infrabyx/registers`
   * `registerDeriver(def, store.deriveOptions(code, asOf))` fills every derived column as of the
   * export's date, so the file never carries a stored figure. Without it the rows go as given.
   */
  derive?: (sheet: string, row: Readonly<Record<string, unknown>>) => Record<string, unknown>;
}

const TYPE: Record<RegisterColumn["type"], XlsxColumnType> = {
  text: "string",
  enum: "string",
  number: "number",
  integer: "integer",
  boolean: "boolean",
  date: "date",
  datetime: "datetime",
};

/** A cell value as the spreadsheet writers take it: a date as UTC midnight, empty as null. */
function cell(c: RegisterColumn, v: unknown): unknown {
  if (v === undefined || v === "" || v === null) return null;
  if (c.type === "date") return new Date(`${String(v)}T00:00:00Z`);
  if (c.type === "datetime") return new Date(String(v));
  return v;
}

/** A value as text (CSV and PDF): dates as written, booleans as Yes and No. */
function text(c: RegisterColumn, v: unknown): string {
  if (v === undefined || v === null) return "";
  if (c.type === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/**
 * The register as one file. `rows` names each sheet it writes (every sheet must be the
 * definition's); csv takes exactly one sheet. Refused with `RegisterError` (`row_invalid`, naming
 * the row's problems, or `definition_invalid`) before anything is written.
 */
interface Checked {
  sheet: RegisterDefinition["sheets"][number];
  cols: RegisterColumn[];
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

function pdfDocument(title: string, sheets: readonly Checked[]): PdfDocument {
  const blocks: PdfBlock[] = [{ type: "heading", level: 1, text: title }];
  for (const { sheet, cols, rows: rs } of sheets) {
    if (sheets.length > 1) blocks.push({ type: "heading", level: 2, text: sheet.name });
    blocks.push({
      type: "table",
      header: cols.map((c) => c.label),
      rows: rs.map((r) => cols.map((c) => text(c, r[c.key]))),
    });
  }
  return { title, blocks };
}

/**
 * The register as a PDF document model, rows checked as `registerExport` checks them. Pass it to
 * `renderPdf` when the rows hold Indic text: `toPdf` (and so `registerExport`'s `pdf`) refuses
 * text that needs shaping, and `renderPdf` sends it through DOCGEN instead (R1-D-96).
 */
export function registerPdfDocument(
  definition: RegisterDefinition,
  rows: RegisterRows,
  o: Pick<RegisterExportOptions, "title" | "maxRows"> = {},
): PdfDocument {
  const def = RegisterDefinition.parse(definition);
  return pdfDocument(o.title ?? `${def.code} ${def.title}`, checkedSheets(def, rows, o.maxRows));
}

function checkedSheets(def: RegisterDefinition, rows: RegisterRows, maxRows = 100_000): Checked[] {
  const names = Object.keys(rows);
  if (!names.length) throw new RangeError("name at least one sheet");
  const total = names.reduce((n, k) => n + rows[k]!.length, 0);
  if (total > maxRows) throw new RangeError(`at most ${maxRows} rows (${total} given)`);
  for (const n of names) registerSheet(def, n);
  // In the definition's sheet order, each sheet's rows checked against its columns.
  const sheets = def.sheets
    .filter((s) => names.includes(s.name))
    .map((s) => ({ sheet: s, cols: orderedColumns(s), rows: rows[s.name]! }));
  for (const { sheet, rows: rs } of sheets)
    rs.forEach((r, i) => {
      try {
        assertRow(sheet, r);
      } catch (e) {
        if (e instanceof RegisterError)
          throw new RegisterError(
            "row_invalid",
            e.problems.map((p) => ({
              ...p,
              column: `${sheet.name}[${i}].${(p as { column: string }).column}`,
            })),
          );
        throw e;
      }
    });
  return sheets;
}

const derivedRows = (rows: RegisterRows, derive: NonNullable<RegisterExportOptions["derive"]>) =>
  Object.fromEntries(
    Object.entries(rows).map(([sheet, rs]) => [sheet, rs.map((r) => derive(sheet, r))]),
  );

/** The definition, the format and the checked sheets: everything is refused before a write. */
function prepared(
  definition: RegisterDefinition,
  rows: RegisterRows,
  format: RegisterExportFormat,
  o: RegisterExportOptions,
): { def: RegisterDefinition; sheets: Checked[] } {
  const def = RegisterDefinition.parse(definition);
  if (!REGISTER_EXPORT_FORMATS.includes(format)) throw new RangeError(`unknown format ${format}`);
  if (format === "csv" && Object.keys(rows).length !== 1)
    throw new RangeError("a CSV file holds one sheet: export the sheets one at a time");
  return {
    def,
    sheets: checkedSheets(def, o.derive ? derivedRows(rows, o.derive) : rows, o.maxRows),
  };
}

/**
 * The register as one file, for the tenant's own use (INTERNAL). For a file that leaves the
 * tenant, use `registerExportExternal`, which writes a pseudonym for each person and party.
 */
export function registerExport(
  definition: RegisterDefinition,
  rows: RegisterRows,
  format: RegisterExportFormat,
  o: RegisterExportOptions = {},
): Buffer {
  const { def, sheets } = prepared(definition, rows, format, o);
  return write(def, sheets, format, o);
}

function write(
  def: RegisterDefinition,
  sheets: readonly Checked[],
  format: RegisterExportFormat,
  o: RegisterExportOptions,
): Buffer {
  const title = o.title ?? `${def.code} ${def.title}`;
  const props = { title, ...(o.created ? { created: o.created } : {}) };
  if (format === "csv") {
    const { cols, rows: rs } = sheets[0]!;
    // Header text from the labels, keyed by position so a repeated label keeps its own column.
    const keys = cols.map((_, i) => `c${i}`);
    const out = toCsv(
      keys,
      rs.map((r) => Object.fromEntries(cols.map((c, i) => [keys[i], text(c, r[c.key])]))),
      { neutraliseFormulas: true },
    );
    // toCsv writes the keys as the header line: put the labels there (same BOM and quoting).
    const lines = out.toString("utf8").split("\r\n");
    lines[0] = toCsv(
      cols.map((c) => c.label),
      [],
      { neutraliseFormulas: true },
    )
      .toString("utf8")
      .split("\r\n")[0]!;
    return Buffer.from(lines.join("\r\n"), "utf8");
  }
  if (format === "pdf")
    return toPdf(pdfDocument(title, sheets), o.created ? { created: o.created } : {});
  const xs: XlsxSheet[] = sheets.map(({ sheet, cols, rows: rs }) => ({
    name: sheet.name,
    columns: cols.map((c, i): XlsxColumn => ({
      header: c.label,
      type: TYPE[c.type],
      key: `c${i}`,
    })),
    rows: rs.map((r) => Object.fromEntries(cols.map((c, i) => [`c${i}`, cell(c, r[c.key])]))),
    // ODS cannot carry an AutoFilter (`toOds` refuses it); the xlsx gets one.
    ...(format === "xlsx" ? { autoFilter: true } : {}),
  }));
  return format === "xlsx" ? toXlsx(xs, props) : toOds(xs, props);
}

/** The KMS MAC key a pseudonym is made under, and the export's scope (PR-FBX-72, C-33). */
export interface RegisterMask {
  /** The KMS holding the tenant's MAC key; its `mac` is used, the key never leaves it. */
  kms: Pick<KmsPort, "mac" | "descriptor">;
  /** The tenant's MAC key id (as `KmsPort.createTenantMacKey` made it); never key bytes. */
  keyId: string;
  /**
   * What makes one export's pseudonyms its own: the same value has the same token within a scope
   * and a different one in another. Name the recipient and the purpose (`bureau:2026-12`).
   */
  scope: string;
}

/** The domain-separation label of export pseudonyms (C-33). */
export const EXPORT_PSEUDONYM_LABEL = "ipb/export-pseudonym/v1";
/** A pseudonym is 128 bits, as 32 lower-case hex characters (owner answer #272). */
export const EXPORT_PSEUDONYM_HEX = 32;
const SCOPE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/;
const enc = new TextEncoder();

/**
 * The pseudonym of `value` in `scope` (C-33): HMAC-SHA-256 through `KmsPort.mac` under the
 * tenant's MAC key, over `label ‖ 0x00 ‖ scope ‖ 0x00 ‖ value`, its first 128 bits in hex.
 */
export async function exportPseudonym(mask: RegisterMask, value: string): Promise<string> {
  const mac = mask.kms.mac?.bind(mask.kms);
  if (!mac)
    throw new IpbError("IPB-PORT-001", {
      detail: `KMS adapter ${mask.kms.descriptor.adapter} cannot make a MAC`,
      meta: { reason: "unsupported" },
    });
  if (!SCOPE.test(mask.scope))
    throw new RangeError("a pseudonym scope is 1 to 128 letters, digits and _ . : / -");
  const out = await mac(
    mask.keyId,
    enc.encode(`${EXPORT_PSEUDONYM_LABEL}\u0000${mask.scope}\u0000${value}`),
  );
  return toHex(out).slice(0, EXPORT_PSEUDONYM_HEX);
}

/**
 * The register as one file that leaves the tenant (EXTERNAL; PR-FBX-72, owner answer #272): every
 * `identifies` column carries the value's pseudonym (`exportPseudonym`), written as text. A
 * REGULATED column without `identifies`, and a derived column whose expression reads an
 * identifying one, is refused (IPB-EXP-004, `export_unmasked`), so nothing sealed leaves in the
 * clear. Rows are checked against their definition before they are masked,
 * and everything is refused before a MAC is asked for.
 */
export async function registerExportExternal(
  definition: RegisterDefinition,
  rows: RegisterRows,
  format: RegisterExportFormat,
  o: RegisterExportOptions & { mask: RegisterMask },
): Promise<Buffer> {
  const { def, sheets } = prepared(definition, rows, format, o);
  const unmasked = sheets.flatMap(({ sheet, cols }) => {
    const ids = new Set(cols.filter((c) => c.identifies).map((c) => c.key));
    // A derived column that reads an identifying one could carry its value out in the clear.
    const readsId = (c: RegisterColumn) =>
      [...(c.derived?.expr ?? "").matchAll(/\{([a-z][a-z0-9_]*)\}/g)].some((m) => ids.has(m[1]!));
    return cols
      .filter((c) => (c.dataClass === "REGULATED" && !c.identifies) || readsId(c))
      .map((c) => `${sheet.name}.${c.key}`);
  });
  if (unmasked.length)
    throw new IpbError("IPB-EXP-004", {
      detail: `REGULATED columns without identifies cannot leave the tenant: ${unmasked.join(", ")}`,
      meta: { reason: "export_unmasked", columns: unmasked },
    });
  if (!SCOPE.test(o.mask.scope))
    throw new RangeError("a pseudonym scope is 1 to 128 letters, digits and _ . : / -");
  const tokens = new Map<string, string>();
  const masked: Checked[] = [];
  for (const { sheet, cols, rows: rs } of sheets) {
    const out: Array<Record<string, unknown>> = [];
    for (const r of rs) {
      const row: Record<string, unknown> = { ...r };
      for (const c of cols) {
        const v = r[c.key];
        if (!c.identifies || v === undefined || v === null || v === "") continue;
        const k = String(v);
        let t = tokens.get(k);
        if (t === undefined) {
          t = await exportPseudonym(o.mask, k);
          tokens.set(k, t);
        }
        row[c.key] = t;
      }
      out.push(row);
    }
    // A pseudonym is text, whatever the column held.
    const textCols = cols.map((c) =>
      c.identifies ? ({ ...c, type: "text", enum: undefined } as RegisterColumn) : c,
    );
    masked.push({ sheet, cols: textCols, rows: out });
  }
  return write(def, masked, format, o);
}
