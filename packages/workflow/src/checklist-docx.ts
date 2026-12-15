// A checklist definition drafted from a filed `.docx` (Finbyx PR-FBX-68, Udofin PR-UDF-096; batch 5
// plan (a); R1-D-449). The filed checklists keep their checks in a table headed
// `Sr. | Check | Done (Y/N) | Remarks`; this reads the first such table through the bounded reader
// (`@infrabyx/export` `readDocxTables`: no DTD or entity is expanded, the ZIP is checked before it
// is inflated, a macro project is refused) and returns a draft for a person to correct and register
// with `ChecklistService.define`. Nothing is stored.
import { IpbError } from "@infrabyx/contracts/errors";
import { sha256Hex } from "@infrabyx/crypto";
import { readDocxTables, type DocxTable } from "@infrabyx/export";
import { ChecklistDefinition } from "./checklist.js";

/** The filed checklists' header row, in order (case, spacing and a trailing full stop ignored). */
export const CHECKLIST_DOCX_HEADER = ["Sr.", "Check", "Done (Y/N)", "Remarks"] as const;
/** The largest file read (20 MiB), the most rows taken and the longest cell. */
export const CHECKLIST_DOCX_MAX_BYTES = 20 * 1024 * 1024;
export const CHECKLIST_DOCX_MAX_ROWS = 2000;
export const CHECKLIST_DOCX_MAX_CELL_CHARS = 10_000;

export interface DraftChecklistInput {
  code: string;
  title: string;
  version: string;
  /** The filed file's name, kept on the draft's `source` (1 to 255 characters). */
  name?: string;
}

export interface ChecklistDraft {
  /** A valid definition, every item `evidenceRequired: false` until a person decides. */
  draft: ChecklistDefinition;
  source: { sha256: string; name?: string };
  /** Body rows left out: blank, without a check, or merged. */
  skipped: number;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().replace(/\.$/, "").toLowerCase();
const HEADER = CHECKLIST_DOCX_HEADER.map(norm);

const invalid = (reason: string, detail: string) =>
  new IpbError("IPB-SEC-010", { detail, meta: { reason } });

/**
 * Draft a checklist definition from a filed `.docx`. The file is read through the bounded reader
 * (`IPB-SEC-010`, `-012`, `-013` for a malformed, active or oversized file). A file without the
 * checklist table, or whose draft is not a valid definition, is `IPB-SEC-010` with `meta.reason`
 * `no_checklist_table` or `draft_invalid`; more than 2,000 rows is `IPB-SEC-013`. Never a partial
 * draft. Each body row becomes an item: its id `I-<Sr.>` (or `I-<n>` in order when `Sr.`
 * is not a number), its text the `Check` cell.
 */
export function draftChecklistFromDocx(
  bytes: Uint8Array,
  input: DraftChecklistInput,
): ChecklistDraft {
  if (input.name !== undefined && (input.name.length < 1 || input.name.length > 255))
    throw new RangeError("a file name is 1 to 255 characters");
  const tables = readDocxTables(bytes, {
    maxFileBytes: CHECKLIST_DOCX_MAX_BYTES,
    maxCellChars: CHECKLIST_DOCX_MAX_CELL_CHARS,
  });
  const table = tables.find((t: DocxTable) => {
    const head = t.rows[0]?.cells.map(norm) ?? [];
    return head.length >= HEADER.length && HEADER.every((h, i) => head[i] === h);
  });
  if (!table)
    throw invalid(
      "no_checklist_table",
      `no table headed ${CHECKLIST_DOCX_HEADER.join(" | ")} in the document`,
    );
  const body = table.rows.slice(1);
  if (body.length > CHECKLIST_DOCX_MAX_ROWS)
    throw new IpbError("IPB-SEC-013", {
      detail: `more than ${CHECKLIST_DOCX_MAX_ROWS} rows`,
      meta: { reason: "limit" },
    });

  const items: ChecklistDefinition["items"] = [];
  const ids = new Set<string>();
  let skipped = 0;
  for (const row of body) {
    const sr = (row.cells[0] ?? "").trim().replace(/\.$/, "");
    const text = (row.cells[1] ?? "").trim();
    if (row.merged || !text) {
      skipped += 1;
      continue;
    }
    let id = /^\d{1,6}$/.test(sr) ? `I-${Number(sr)}` : `I-${items.length + 1}`;
    while (ids.has(id)) id = `${id}b`;
    ids.add(id);
    items.push({ id, text, evidenceRequired: false });
  }
  const parsed = ChecklistDefinition.safeParse({
    code: input.code,
    title: input.title,
    version: input.version,
    items,
  });
  if (!parsed.success)
    throw invalid("draft_invalid", parsed.error.issues[0]?.message ?? "not a valid definition");
  const source = {
    sha256: sha256Hex(bytes),
    ...(input.name !== undefined ? { name: input.name } : {}),
  };
  return { draft: { ...parsed.data, source }, source, skipped };
}
