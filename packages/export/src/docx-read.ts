// A bounded reader of the tables in an untrusted `.docx` (Finbyx PR-FBX-68, Udofin PR-UDF-096; batch 5
// plan (a); R1-D-449; threat model §3.240). It shares `readXlsx`'s container checks and XML scanner
// (`office-read.ts`): the ZIP is checked against every limit before a byte is inflated, a DOCTYPE or
// an entity other than the five predefined ones is refused, and a macro project is refused. It
// returns the text of each top-level table's cells, nothing else: no formatting, no fields, no
// images, no external links.
//
// Refusals are `IpbError`s: `IPB-SEC-013` for a size, count or ratio limit, `IPB-SEC-012` for active
// content (a macro project, a DOCTYPE), `IPB-SEC-010` for anything that is not a well-formed Word
// document. Run the AV port (`FileScanPort`) on the upload first: this reader is not a malware scan.
import { active, directory, limit, malformed, Parts, scan } from "./office-read.js";

export interface DocxReadLimits {
  /** Compressed upload size (default 20 MiB). */
  maxFileBytes?: number;
  /** ZIP entries (default 1,000). */
  maxEntries?: number;
  /** Uncompressed size of one part (default 64 MiB). */
  maxPartBytes?: number;
  /** Uncompressed size of every part read together (default 128 MiB). */
  maxTotalBytes?: number;
  /** Largest uncompressed-to-compressed ratio of a part (default 200). */
  maxRatio?: number;
  /** Top-level tables (default 500). */
  maxTables?: number;
  /** Rows per table (default 10,000). */
  maxRows?: number;
  /** Cells per row (default 64). */
  maxColumns?: number;
  /** Characters per cell (default 10,000). */
  maxCellChars?: number;
}

export interface DocxTableRow {
  /** Each cell's text: runs joined, paragraphs and breaks as `\n`, tabs as `\t`, trimmed. */
  cells: string[];
  /** A cell of the row spans columns (`gridSpan`) or continues a vertical merge (`vMerge`). */
  merged: boolean;
}

export interface DocxTable {
  rows: DocxTableRow[];
}

const DEFAULTS: Required<DocxReadLimits> = {
  maxFileBytes: 20 * 1024 * 1024,
  maxEntries: 1000,
  maxPartBytes: 64 * 1024 * 1024,
  maxTotalBytes: 128 * 1024 * 1024,
  maxRatio: 200,
  maxTables: 500,
  maxRows: 10_000,
  maxColumns: 64,
  maxCellChars: 10_000,
};

/**
 * Read the text of every top-level table of a Word document's body, in document order. A table
 * nested in a cell adds its text to that cell. Refuses a macro project (`IPB-SEC-012`), anything over
 * a limit (`IPB-SEC-013`) and anything that is not a well-formed document (`IPB-SEC-010`).
 */
export function readDocxTables(bytes: Uint8Array, limits: DocxReadLimits = {}): DocxTable[] {
  const l = { ...DEFAULTS, ...limits };
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = new Parts(b, directory(b, l), l);
  if (parts.names().some((n) => /vbaProject\.bin$/i.test(n) || /activeX\/.*\.bin$/i.test(n)))
    throw active("a macro or ActiveX project");
  const xml = parts.text("word/document.xml");
  if (xml === null) throw malformed("no word/document.xml");

  const tables: DocxTable[] = [];
  let depth = 0; // table nesting
  let table: DocxTable | null = null;
  let row: DocxTableRow | null = null;
  let cell: string[] | null = null; // paragraphs of the current top-level cell
  let para = "";
  let inText = false;
  const cellText = (s: string) => {
    if (cell === null) return;
    para += s;
    if (para.length > l.maxCellChars) throw limit(`a cell is over ${l.maxCellChars} characters`);
  };
  for (const t of scan(xml)) {
    if (inText) cellText(t.text);
    const open = !t.close;
    switch (t.name) {
      case "tbl":
        if (open && !t.selfClose) {
          depth += 1;
          if (depth === 1) {
            if (tables.length >= l.maxTables) throw limit(`more than ${l.maxTables} tables`);
            table = { rows: [] };
          }
        } else if (t.close) {
          if (depth === 1 && table) {
            tables.push(table);
            table = null;
          }
          depth = Math.max(0, depth - 1);
        }
        break;
      case "tr":
        if (depth !== 1 || !table) break;
        if (open && !t.selfClose) {
          if (table.rows.length >= l.maxRows) throw limit(`more than ${l.maxRows} rows`);
          row = { cells: [], merged: false };
        } else if (t.close && row) {
          table.rows.push(row);
          row = null;
        }
        break;
      case "tc":
        if (depth !== 1 || !row) break;
        if (open && !t.selfClose) {
          if (row.cells.length >= l.maxColumns) throw limit(`more than ${l.maxColumns} cells`);
          cell = [];
          para = "";
        } else if (t.close && cell) {
          if (para) cell.push(para);
          row.cells.push(cell.join("\n").trim());
          cell = null;
          para = "";
        }
        break;
      case "gridSpan":
        if (depth === 1 && row && cell && Number(t.attrs["w:val"] ?? t.attrs.val ?? 1) > 1)
          row.merged = true;
        break;
      case "vMerge":
        // `<w:vMerge/>` (no value) or `w:val="continue"` continues a merge from the row above.
        if (depth === 1 && row && cell) {
          const v = t.attrs["w:val"] ?? t.attrs.val;
          if (v === undefined || v === "continue") row.merged = true;
        }
        break;
      case "p":
        if (t.close && cell !== null) {
          cell.push(para);
          para = "";
        }
        break;
      case "t":
        inText = open && !t.selfClose;
        break;
      case "tab":
        // A run's tab; a tab stop in paragraph properties (`w:tabs`) carries a position.
        if (open && t.attrs["w:pos"] === undefined) cellText("\t");
        break;
      case "br":
      case "cr":
        if (open) cellText("\n");
        break;
      default:
        break;
    }
  }
  if (depth !== 0) throw malformed("an unterminated table");
  return tables;
}
