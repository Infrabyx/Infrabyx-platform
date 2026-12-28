// What a folder profile may add to an archive (Udofin PR-UDF-165, R1-D-692): each table also as an
// Excel file, a cover page as PDF, and a name of its own for the folder of the audit trail.
import { OfficeExportError } from "./ooxml.js";
import { toPdf } from "./pdf.js";
import { pdfNeedsShaping } from "./pdf-route.js";
import type { FolderProfile } from "./profiles.js";
import { instant, numberOf } from "./values.js";
import { toXlsx, type XlsxColumnType } from "./xlsx.js";

/** The folder of the audit trail, unless the profile names another one. */
export const AUDIT = "02 Audit Trail";
export const auditFolder = (p: FolderProfile): string => p.auditTrail ?? AUDIT;

const FIRST_DAY = Date.UTC(1900, 2, 1);
/** Excel keeps 15 digits of a number: one with more stays text, or its last digits would be lost. */
const exact = (v: unknown): boolean =>
  numberOf(v) !== null &&
  /^-?\d+(\.\d+)?$/.test(String(v)) &&
  String(v).replace(/[-.]/g, "").replace(/^0+/, "").length <= 15;
/** A column is a number or a day only when each of its values is one; otherwise it is text. */
function typeOf(pgType: string, values: readonly unknown[]): XlsxColumnType {
  const all = (ok: (v: unknown) => boolean) =>
    values.every((v) => v === null || v === undefined || ok(v));
  if (/^(smallint|integer|bigint|numeric)/.test(pgType) && all(exact)) return "number";
  if (pgType === "boolean" && all((v) => typeof v === "boolean")) return "boolean";
  if (
    pgType === "date" &&
    all((v) => typeof v === "string" && v.length === 10 && (instant(v) ?? 0) >= FIRST_DAY)
  )
    return "date";
  return "string";
}

/**
 * A table as an Excel file, or `null` when Excel cannot hold it (a text of more than 32 767
 * characters, more rows than a sheet has, or more than 64 MiB): the README then says so.
 */
export function datasetXlsx(
  name: string,
  columns: ReadonlyArray<{ name: string; pgType: string }>,
  output: readonly string[],
  rows: ReadonlyArray<Record<string, unknown>>,
  created: Date,
): Buffer | null {
  const types = new Map(columns.map((c) => [c.name, c.pgType]));
  try {
    return toXlsx(
      [
        {
          name: name.slice(0, 31),
          columns: output.map((header) => ({
            header,
            type: typeOf(
              types.get(header) ?? "text",
              rows.map((r) => r[header]),
            ),
          })),
          rows,
          autoFilter: true,
        },
      ],
      { created },
    );
  } catch (e) {
    if (
      e instanceof OfficeExportError &&
      ["cell_too_long", "too_large", "too_many_rows", "too_many_columns"].includes(e.reason)
    )
      return null;
    throw e;
  }
}

/** The cover page: what the archive is, what each folder holds, and how to check it. */
export function coverPdf(c: {
  owner: string;
  product: string;
  scope: string;
  asOf: string;
  archiveId: string;
  mapVersion: string;
  folders: ReadonlyArray<{ name: string; holds: string }>;
  fingerprint: string;
  created: Date;
}): Buffer {
  const draw = (owner: string) => ({
    title: `${c.product} archive`,
    blocks: [
      {
        type: "cover" as const,
        title: owner.slice(0, 200),
        subtitle: `${c.product} archive: ${c.scope}`,
        lines: [`As of ${c.asOf}`, `Archive ${c.archiveId}`, `Export map ${c.mapVersion}`],
      },
      { type: "heading" as const, level: 1 as const, text: "Folders" },
      {
        type: "table" as const,
        header: ["Folder", "What it holds"],
        rows: c.folders.map((f) => [f.name, f.holds]),
      },
      { type: "heading" as const, level: 1 as const, text: "Checking the archive" },
      {
        type: "paragraph" as const,
        runs: [
          "README.txt beside this page says how to check every file, the signature and the audit trail without a network. The SHA-256 fingerprint of the signing key is:",
        ],
      },
      { type: "paragraph" as const, runs: [c.fingerprint] },
    ],
  });
  const options = {
    created: c.created,
    pdfa: "2b" as const,
    lang: "en-IN",
    footer: { left: `Archive ${c.archiveId}`, right: "Page {page} of {pages}" },
  };
  const doc = draw(c.owner);
  // The writer has Latin letters only. The README, which is text, has the name as it is written.
  if (!pdfNeedsShaping(doc)) {
    try {
      return toPdf(doc, options);
    } catch (e) {
      if (!(e instanceof OfficeExportError && e.reason === "char_unsupported")) throw e;
    }
  }
  return toPdf(draw("Name of the organisation: see README.txt"), options);
}

/** The verifier, told the name of the folder; with the platform's own name it is the file as it is. */
export function verifierFor(source: Buffer, folder: string): Buffer {
  if (folder === AUDIT) return source;
  const text = source.toString("utf8");
  const at = "/^02 Audit Trail\\/audit-events-";
  if (text.split(at).length !== 2) throw new Error("the verifier has no single audit folder");
  const own = folder.replace(/[.()]/g, "\\$&");
  return Buffer.from(
    text.replace(at, () => `/^(?:02 Audit Trail|${own})\\/audit-events-`),
    "utf8",
  );
}
