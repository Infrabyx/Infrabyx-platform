// Archive writer (Ecosystem §12.1, archive standard 1.0 and 1.1; PL3 plan §7.2, PL3-D-22). Pure: rows,
// column metadata and run-time values come in, a folder tree, its signed manifest and a deterministic
// ZIP come out. The same input always gives the same bytes (except the ECDSA signature), which is
// what the golden-archive diff (IPB-09-35) and download-hash stability (IPB-09-37) rely on.
// PR-FBX-913 (R1-D-435): the writer runs in stages a job can resume part by part (`renderDataset`
// per dataset, then `packageArchive`, `signPackage` and `zipArchive`); `buildArchive` runs them all.
// With `chain` the archive is standard 1.1: a full archive or a daily or weekly incremental, whose
// windowed datasets go to `changes/` and their reversal entries to `reversals/`.
// PR-FBX-903 (R1-D-441): a folder profile places each dataset in a data folder (`profiles.ts`;
// `platform_reference_v1`, the default, writes what was written before); a dataset in a restricted
// folder goes into that folder's inner archive, sealed under its data key (`restricted.ts`), and
// the outer archive holds only the ciphertext, listed and hashed like any other file.
import { readFileSync } from "node:fs";
import {
  ArchiveManifestV1,
  RESTRICTED_FOLDER_ALG,
  type ArchiveKind,
  type ExportMap,
  type RestrictedFolderClass,
  type RestrictedFolderEntry,
} from "@infrabyx/contracts/export";
import {
  canonicalize,
  sha256Hex,
  signDetachedJws,
  type DerSigner,
  type Es256PublicJwk,
} from "@infrabyx/crypto";
import { CODE_TABLES, labelColumn } from "./code-tables.js";
import { toCsv, toJsonl } from "./csv.js";
import { auditFolder, coverPdf, datasetXlsx, verifierFor } from "./archive-extras.js";
import { folderOf, PLATFORM_REFERENCE_V1, type FolderProfile } from "./profiles.js";
import {
  keyFingerprint,
  normalisedCiphertext,
  restrictedAad,
  sealRestricted,
} from "./restricted.js";
import {
  attachmentMediaType,
  leftOutCsv,
  partsCsv,
  type Attachments,
  type StoredFile,
} from "./attachments.js";
import { writeZip } from "./zip.js";

/** The standard an archive with `chain` is written to (PR-FBX-913); without it, 1.0. */
export const ARCHIVE_STANDARD_VERSION = "1.1";
/** The standard of an archive built without `chain` (the 1.0 layout, unchanged). */
export const ARCHIVE_STANDARD_VERSION_1_0 = "1.0";
/** The default folder profile's id (`PLATFORM_REFERENCE_V1`). */
export const FOLDER_PROFILE = PLATFORM_REFERENCE_V1.id;
export const START = "00 Start Here";
export const DATA = "01 Data";
export { AUDIT } from "./archive-extras.js";
/** An incremental's windowed rows (PR-FBX-913), one JSONL file per dataset. */
export const CHANGES = "changes";
/** An incremental's reversal entries (PR-FBX-913), one JSONL file per dataset. */
export const REVERSALS = "reversals";
/** The run-time values a normalised (golden) archive uses instead of real ones (IPB-09-35). */
export const NORMALISED = {
  archiveId: "arc_00000000000000000000000000",
  instant: new Date("2000-01-01T00:00:00.000Z"),
  requester: "normalised",
  hash: "0".repeat(64),
} as const;

export interface ColumnInfo {
  name: string;
  /** PostgreSQL type name (`information_schema.columns.data_type`). */
  pgType: string;
  nullable: boolean;
  /** From the column's `dataclass:` comment (IPB-02-19). */
  dataClass: string;
  /** The sealed column an opened field comes from (R1-D-605). */
  openedFrom?: string;
}

export interface DatasetInput {
  /** Map entity name. */
  name: string;
  source: string;
  columns: readonly ColumnInfo[];
  rows: ReadonlyArray<Record<string, unknown>>;
  /**
   * An incremental's windowed dataset (PR-FBX-913): its rows go to `changes/<name>.jsonl`, and those
   * whose `reversalColumn` is set to `reversals/<name>.jsonl`, instead of `01 Data/`.
   */
  windowed?: boolean;
  /** The column that marks a reversal entry (the export map's `reversalOf`). */
  reversalColumn?: string;
  /**
   * The ids of every row there is, beside the changed ones of an incremental (the map's `changedAt`,
   * LDC-1004): `changes/<name>-ids.csv`. A row that the list does not name is gone.
   */
  ids?: { column: string; values: readonly string[] };
  /** Sealed columns still to be opened (`openDataset`); their values are in the rows as `#s<n>`. */
  sealed?: ReadonlyArray<{
    field: string;
    column: string;
    as: "text" | "json";
    dataClass: string;
  }>;
  /** The files the rows keep in STORAGE (the map's `attach`). */
  files?: readonly StoredFile[];
  /** What the map's `leaveOut` took out: how many rows, and why (PR-LD-61). Absent without a rule. */
  leftOut?: ReadonlyArray<{ rows: number; reason: string }>;
}

export interface Relationship {
  fromDataset: string;
  fromField: string;
  toDataset: string;
  toField: string;
}

export interface ArchiveSigner {
  /** KMS key id of the platform export-signing key (`kid`, C-22). */
  kid: string;
  sign: DerSigner;
  publicJwk: Es256PublicJwk;
}

export interface ArchiveInput {
  map: ExportMap;
  archiveId: string;
  tenantId: string;
  /** Owner legal name for the root folder (sanitised; no personal data in other names). */
  ownerName: string;
  product: string;
  release: string;
  scope: { type: ArchiveManifestV1["scope"]["type"]; ref: string | null };
  /** Hashed principal ids (`ids_only`). */
  requester: string;
  approvers: readonly string[];
  asOf: Date;
  predecessorArchiveId: string | null;
  datasets: readonly DatasetInput[];
  relationships?: readonly Relationship[];
  signer: ArchiveSigner;
  /** Replace run-time timestamps, ids and hashes (the golden-archive normalisers). */
  normalise?: boolean;
  /** Standard 1.1 (PR-FBX-913): the archive's kind and place in its chain. Absent: standard 1.0. */
  chain?: ArchiveChain;
  /** The folder profile (PR-FBX-903); default `platform_reference_v1`. */
  profile?: FolderProfile;
  /**
   * The data key of each restricted class the archive includes (32 bytes, in memory only). A
   * dataset in a restricted folder whose class has no key here is refused.
   */
  restrictedKeys?: ReadonlyMap<RestrictedFolderClass, Uint8Array>;
  /**
   * What the product answered about legal holds (PR-OH-24 of 23 Dec). Absent: it did not answer,
   * and the archive says so; it never states that nothing is held on its own account.
   */
  legalHold?: LegalHoldStatement;
  /** The files carried beside the tables (R1-D-605); their bytes are given to `zipArchive`. */
  attachments?: Attachments;
  /**
   * The files of datasets in a restricted folder (LDC-1001), by that folder: they and the list of
   * those left out are written inside the sealed folder only.
   */
  sealedFiles?: ReadonlyMap<string, SealedFiles>;
  /** The one subject a product's own map was asked for. */
  subject?: string;
}

/** The files that go into one sealed folder, with their bytes by path. */
export interface SealedFiles extends Attachments {
  bytes: ReadonlyMap<string, Buffer>;
}

/** The product's statement of what is under legal hold, by dataset. */
export interface LegalHoldStatement {
  /** Datasets of the export map with a record under hold; empty confirms that none is. */
  datasets: readonly string[];
}

/** An archive's kind and place in its chain (archive standard 1.1, PR-FBX-913). */
export interface ArchiveChain {
  kind: ArchiveKind;
  /** The predecessor's as-of instant; null for a full archive. */
  since: Date | null;
  /** When the snapshot transaction ran; the archive's `asOf` is at or before it. */
  snapshotAt: Date;
  /** 0 for a full archive; the predecessor's plus one for an incremental. */
  chainSeq: number;
  predecessorPackSha256: string | null;
  /** Seconds before `since` an incremental's window also reads; 0 for a full archive. */
  windowOverlapSeconds: number;
}

export interface BuiltArchive {
  /** Root folder name, also the top folder inside the ZIP. */
  root: string;
  /** Every file, keyed by its path below the root. */
  files: Map<string, Buffer>;
  manifest: ArchiveManifestV1;
  manifestBytes: Buffer;
  jws: string;
  zip: Buffer;
  sha256: string;
  manifestHash: string;
}

const AUDIT_ENTITY = "audit_event";
const TIME_TYPES = /^(timestamp|date|time)/;
const WINDOWS_UNSAFE = /[\\/:*?"<>|]/g;

/** Plain, Windows-safe, NFC folder or file name segment (Ecosystem §12.1 naming). */
export function safeName(s: string, max = 80): string {
  const visible = [...s.normalize("NFC")]
    .map((ch) => (ch.charCodeAt(0) < 0x20 ? " " : ch))
    .join("");
  const n = visible.replace(WINDOWS_UNSAFE, " ").replace(/\s+/g, " ").trim();
  return n.slice(0, max).replace(/[. ]+$/, "") || "Unnamed";
}

const SCOPE_LABEL: Record<string, string> = {
  DATASET: "Dataset",
  LEGAL_ENTITY: "Legal Entity",
  MODULE: "Module",
  AUDIT_PACK: "Audit Pack",
  RE_PACK: "RE Pack",
  FULL_TENANT: "Full Tenant",
  EXIT: "Exit",
};

function jsonType(c: ColumnInfo): Record<string, unknown> {
  const t = c.pgType;
  let s: Record<string, unknown>;
  if (TIME_TYPES.test(t)) s = { type: "string", format: t === "date" ? "date" : "date-time" };
  else if (t === "integer" || t === "smallint") s = { type: "integer" };
  else if (t === "bigint" || t === "numeric")
    s = { type: "string", pattern: "^-?[0-9]+(\\.[0-9]+)?$" };
  else if (t === "boolean") s = { type: "boolean" };
  else if (t === "ARRAY") s = { type: "array", items: { type: "string" } };
  else if (t === "jsonb" || t === "json") s = {};
  else s = { type: "string" };
  if (c.nullable && typeof s.type === "string") s.type = [s.type, "null"];
  return { ...s, "x-dataclass": c.dataClass };
}

/** Output columns of a dataset: each column, then `<column>_label` where a code table exists. */
function outputColumns(d: DatasetInput): string[] {
  const out: string[] = [];
  for (const c of d.columns) {
    out.push(c.name);
    if (CODE_TABLES[c.name]) out.push(labelColumn(c.name));
  }
  return out;
}

function withLabels(d: DatasetInput, rows: ReadonlyArray<Record<string, unknown>>) {
  const coded = d.columns.filter((c) => CODE_TABLES[c.name]).map((c) => c.name);
  if (!coded.length) return rows;
  return rows.map((r) => {
    const o = { ...r };
    for (const c of coded) {
      const v = r[c];
      o[labelColumn(c)] = typeof v === "string" ? (CODE_TABLES[c]?.[v] ?? null) : null;
    }
    return o;
  });
}

/** The `ulid_stable_sort` normaliser: rows by id; audit events by sequence. */
function sortRows(d: DatasetInput, idField: string): Array<Record<string, unknown>> {
  const rows = [...d.rows];
  if (d.name === AUDIT_ENTITY) return rows.sort((a, b) => Number(a.seq) - Number(b.seq));
  const key = (r: Record<string, unknown>) => String(r[idField] ?? "");
  return rows.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** The `timestamps_iso8601` and `runtime_ids` normalisers for golden archives. */
function normaliseRows(d: DatasetInput, rows: Array<Record<string, unknown>>) {
  const times = d.columns.filter((c) => TIME_TYPES.test(c.pgType)).map((c) => c.name);
  return rows.map((r, i) => {
    const o = { ...r };
    for (const c of times) if (o[c] !== null && o[c] !== undefined) o[c] = NORMALISED.instant;
    if (d.name === AUDIT_ENTITY) {
      o.id = `led_normalised_${String(i + 1).padStart(6, "0")}`;
      // Since audit/0006 `seq` comes from a database-wide sequence and the lane from the
      // transaction id, so both are run-time values (REF-EXPORT-1.4).
      if ("seq" in o) o.seq = i + 1;
      if (o.lane !== undefined && o.lane !== null) {
        o.lane = 0;
        o.lane_seq = i + 1;
      }
      for (const h of ["prev_hash", "entry_hash", "before_digest", "after_digest"])
        if (o[h]) o[h] = NORMALISED.hash;
      if (o.trace_id) o.trace_id = "normalised";
      if (o.resource_id && /_[0-9A-HJKMNP-TV-Z]{26}$/.test(String(o.resource_id)))
        o.resource_id = String(o.resource_id).replace(/[0-9A-HJKMNP-TV-Z]{26}$/, "NORMALISED");
    }
    return o;
  });
}

export const VERIFY_DIR = new URL("../verify/", import.meta.url);

/** An instant as ISO 8601 in IST (UTC+05:30, no daylight saving), for the README only. */
export function istTime(d: Date): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().replace("Z", "+05:30");
}

/** The standard an input is written to: 1.1 with `chain`, else 1.0 (PR-FBX-913). */
export function standardOf(i: Pick<ArchiveInput, "chain">): "1.0" | "1.1" {
  return i.chain ? ARCHIVE_STANDARD_VERSION : ARCHIVE_STANDARD_VERSION_1_0;
}

/** The README's kind and chain section (standard 1.1 only). */
function chainSection(i: ArchiveInput): Array<[string, string[]]> {
  const c = i.chain;
  if (!c) return [];
  const full = c.kind === "FULL";
  return [
    [
      "Kind and chain",
      [
        full
          ? "Kind: FULL. This archive holds every record in scope as of the instant above and starts a chain (position 0); daily or weekly incrementals that follow it hold only what changed after it."
          : `Kind: ${c.kind}, position ${c.chainSeq} in its chain. It holds what changed after its predecessor's as-of instant (${c.since?.toISOString() ?? "none"}) up to this archive's: added rows under \`changes/\`, reversal entries under \`reversals/\`, the audit entries of the window, and datasets whose rows change in place in full under \`01 Data/\`.`,
        ...(full
          ? []
          : [
              `The window also reads the ${c.windowOverlapSeconds} seconds before that instant, so a record written while the predecessor was being made is never lost; a record can therefore appear in both. Load by id.`,
              `Predecessor: ${i.predecessorArchiveId ?? "none"} (pack SHA-256 ${c.predecessorPackSha256 ?? "none"}). Check a chain, oldest first, with \`node "00 Start Here/verify/verify.mjs" --chain <archive folder> <archive folder> …\`.`,
            ]),
        `The snapshot was read at ${c.snapshotAt.toISOString()} (UTC).`,
      ],
    ],
  ];
}

interface ReadmeLayout {
  profile: FolderProfile;
  /** Unrestricted data folders and their datasets. */
  byDataFolder: ReadonlyMap<string, string[]>;
  restricted: readonly RestrictedFolderEntry[];
  /** What the map leaves out of the tables, and why (PR-LD-61). */
  leftOut: readonly RowsLeftOut[];
  /** Datasets of this archive the product reports under legal hold. */
  held: readonly string[];
  /** `dataset.field` of every value the product keeps sealed and this archive holds opened. */
  opened: readonly string[];
  /** Tables with a list of the ids there are (LDC-1004). */
  idLists: readonly string[];
  /** Tables that Excel cannot hold. */
  noExcel: readonly string[];
}

/** What an incremental carries of tables whose rows change in place (LDC-1004). */
function idsSection(names: readonly string[]): Array<[string, string[]]> {
  if (!names.length) return [];
  return [
    [
      "Records that change or are deleted",
      [
        `For ${names.join(", ")}: \`${CHANGES}/<dataset>.jsonl\` holds the records added or changed in this archive's window, as they are now, and \`${CHANGES}/<dataset>-ids.csv\` the ids of all the records there are now. A record of an earlier archive that this list does not name was deleted since.`,
        `To check a chain for it, oldest archive first: \`node "${START}/verify/verify-changes.mjs" <full archive> <incremental> ...\`.`,
      ],
    ],
  ];
}

/** What the Excel files are, and which tables have none (PR-UDF-165). */
function excelSection(layout: ReadmeLayout): Array<[string, string[]]> {
  if (!layout.profile.excel) return [];
  return [
    [
      "Excel files",
      [
        "Each table is also an Excel file with the same rows, for reading. The CSV and JSONL files are the record: in Excel a text that starts with =, +, - or @ has an apostrophe before it, a character that Excel cannot hold is left out, and a number may be shown without its last zeros. The changes of an incremental archive and the audit trail have no Excel file.",
        ...(layout.noExcel.length
          ? [
              `Without an Excel file, because Excel cannot hold them: ${layout.noExcel.join(", ")}. Their CSV and JSONL files are complete.`,
            ]
          : []),
      ],
    ],
  ];
}

function filesSection(i: ArchiveInput): Array<[string, string[]]> {
  const a = i.attachments;
  if (!a) return [];
  const parts = a.parts ?? [];
  const inParts = parts.reduce((n, p) => n + p.files, 0);
  return [
    [
      "Files",
      [
        `${a.files.length - inParts} file(s) are carried beside the tables, each in a folder with its record's id. \`export-manifest.csv\` names the dataset and record of each.`,
        ...(parts.length
          ? [
              `This archive has ${parts.length} more ZIP file(s), with ${inParts} further file(s): ${parts[0]?.file}${parts.length > 1 ? ` to ${parts.at(-1)?.file}` : ""}. Download them all. \`${START}/files-in-parts.csv\` says which file is in which part, and the signed manifest holds the SHA-256 of each part.`,
              `To check this archive and its parts, put the ZIP files of the parts into one folder and run \`node "${START}/verify/verify-parts.mjs" <that folder>\`.`,
            ]
          : []),
        a.leftOut.length
          ? `${a.leftOut.length} file(s) are NOT in this archive. \`00 Start Here/files-left-out.csv\` lists each one and why.`
          : "No file was left out.",
      ],
    ],
  ];
}

/** A rule of the map that leaves rows out, with its count; one that met no row is told too. */
interface RowsLeftOut {
  dataset: string;
  rows: number;
  reason: string;
}

function leftOutSection(all: readonly RowsLeftOut[]): Array<[string, string[]]> {
  if (!all.length) return [];
  const n = all.reduce((sum, x) => sum + x.rows, 0);
  return [
    [
      "Records that are not in this archive",
      [
        `${n} record(s) are NOT in this archive, because the product keeps them apart. \`${START}/rows-left-out.csv\` names the dataset, the number and the reason. Ask the product if you need them.`,
      ],
    ],
  ];
}

function openedSection(opened: readonly string[]): Array<[string, string[]]> {
  if (!opened.length) return [];
  return [
    [
      "Values kept encrypted by the product",
      [
        `The product keeps these fields encrypted; here they can be read by anyone who has the file: ${opened.join(", ")}. Keep this archive as securely as the source records.`,
      ],
    ],
  ];
}

function readme(
  i: ArchiveInput,
  root: string,
  folders: readonly string[],
  datasets: string[],
  fp: string,
  layout: ReadmeLayout,
): {
  txt: string;
  md: string;
  guide: Array<{ name: string; holds: string }>;
} {
  const asOf = i.asOf.toISOString();
  const sections: Array<[string, string[]]> = [
    [
      "Purpose and scope",
      [
        `This archive holds the ${SCOPE_LABEL[i.scope.type] ?? i.scope.type} export of tenant ${i.tenantId} from ${i.product}, release ${i.release}, under export map ${i.map.map_version} and archive standard ${standardOf(i)} (folder profile ${layout.profile.id}).`,
        `Archive id: ${i.archiveId}. Predecessor: ${i.predecessorArchiveId ?? "none"}.`,
        ...(i.subject === undefined
          ? []
          : [`It holds only the records of ${i.subject}, not the whole of the tenant's data.`]),
      ],
    ],
    [
      "As of",
      [
        `${i.chain ? "This archive is as of" : "This archive was exported at"} ${asOf} (UTC), which is ${istTime(i.asOf)} in India Standard Time (IST, UTC+05:30). Every dataset shows the records as they were at that moment.`,
        "Every time inside the data files, manifests and audit trail is in UTC, written in ISO 8601 with its offset (`Z` means UTC). To read a time in IST, add 5 hours 30 minutes.",
      ],
    ],
    ...chainSection(i),
    [
      "Requester and approvers",
      [
        `Requester: ${i.requester}. Approvers: ${i.approvers.join(", ") || "none (the tenant owner's own export needs no approval)"}. Ids only; no names.`,
      ],
    ],
    [
      "Folder guide",
      folders.map((f) => {
        const sealed = layout.restricted.find((r) => r.folder === f);
        return f === START
          ? `${f}: this README, the manifests and signature, the data dictionary, relationships, code tables, JSON Schemas and the offline verifier.`
          : sealed
            ? `${f}: restricted (${sealed.class}); one encrypted file holding the datasets ${sealed.datasets.join(", ")}, opened only with its released key.${i.sealedFiles?.get(f)?.files.length ? " The files of its records are inside it." : ""}`
            : f === DATA && layout.profile.id === FOLDER_PROFILE
              ? `${f}: one CSV (and one JSONL) per dataset: ${datasets.join(", ")}.`
              : layout.byDataFolder.has(f)
                ? `${f}: one CSV (and one JSONL) per dataset: ${(layout.byDataFolder.get(f) ?? []).join(", ")}.`
                : f === CHANGES
                  ? `${f}: one JSONL file per dataset of the rows added in this incremental's window.`
                  : i.attachments?.files.some((x) => x.folder === f)
                    ? `${f}: files, each in a folder with its record's id.`
                    : f === REVERSALS
                      ? `${f}: one JSONL file per dataset of the entries in the window that reverse an earlier entry; nothing is deleted.`
                      : `${f}: the audit trail, one JSONL file per month, hash-chained.`;
      }),
    ],
    ...excelSection(layout),
    ...filesSection(i),
    ...idsSection(layout.idLists),
    ...leftOutSection(layout.leftOut),
    ...openedSection(layout.opened),
    [
      "Opening CSV files",
      [
        "The CSV files are UTF-8 with a byte-order mark, comma-separated (RFC 4180), with a header row. To keep leading zeros and long numbers, import them as text: in Excel use Data > From Text/CSV and set the columns to Text; in LibreOffice Calc choose the Text column type in the import dialog.",
        "Always open the CSV files as text, not by a double click. They hold each value exactly as it was entered, so a value that starts with =, +, - or @ is not changed, and a spreadsheet could run it as a formula.",
        "Code columns have a `_label` column beside them; the full code lists are in `00 Start Here/code-tables/`.",
      ],
    ],
    [
      "Verifying checksums and the signature",
      [
        "Every file's SHA-256 and size are listed in `00 Start Here/export-manifest.csv` and `manifest.json`. Check one file with `sha256sum <file>` (Linux), `shasum -a 256 <file>` (macOS), `Get-FileHash -Algorithm SHA256 <file>` (PowerShell) or `CertUtil -hashfile <file> SHA256` (Windows).",
        "`manifest.json.jws` is a detached JWS (RFC 7515 Appendix F, ES256) over `manifest.json`, made with the Infrabyx platform export-signing key.",
        `Signing key id: ${i.signer.kid}. Public key (JWK) in \`00 Start Here/verify/export-signing-key.jwk.json\`; its SHA-256 fingerprint is ${fp}.`,
        'To check everything at once (hashes, signature, control totals, CSV headers and the audit chain) run `node "00 Start Here/verify/verify.mjs"` from the archive folder with Node.js 20 or later. It needs no network.',
      ],
    ],
    [
      "Joining tables",
      [
        "`00 Start Here/relationships.csv` lists which column of one dataset refers to which column of another; `data-dictionary.csv` describes every column with its type and data class.",
      ],
    ],
    [
      "Glossary",
      [
        "Tenant: the organisation that owns this data. Ledger: the append-only, hash-chained audit trail. Data class: PUBLIC, INTERNAL, CONFIDENTIAL, REGULATED or SECRET (IPB-02).",
      ],
    ],
    [
      "Restricted folders",
      layout.restricted.length
        ? [
            `This archive contains ${layout.restricted.length === 1 ? "one restricted folder" : `${layout.restricted.length} restricted folders`}: ${layout.restricted.map((r) => `${r.folder} (${r.class})`).join(", ")}. Each is a separate ZIP encrypted under AES-256-GCM with its own data key; this archive holds only the encrypted file, which the checks above cover without the key.`,
            ...(layout.restricted.some((r) => {
              const x = i.sealedFiles?.get(r.folder);
              return x && (x.files.length || x.leftOut.length);
            })
              ? [
                  "The files of the records in a restricted folder are inside it. Once it is open, `file-list.csv` names the record of each, and `files-left-out.csv`, if it is there, the files that were left out and why.",
                ]
              : []),
            'The key is released once, to the person who asked for the export, after another person approves the release. Check a released key and open the folder with `node "00 Start Here/verify/verify.mjs" --key <key> --out <folder>`: it checks the key against the manifest, decrypts the folder, checks every file inside and writes them to the folder you name. Keep the key and the opened files as securely as the source records.',
          ]
        : [
            "This archive contains no restricted folder. HR, privileged legal and collections material is exported separately, encrypted, only with a second approver.",
          ],
    ],
    [
      "Retention and legal hold",
      [
        i.legalHold === undefined
          ? `${i.product} has not confirmed whether any record in this archive is under legal hold. Ask your organisation's administrator before you delete this archive or any part of it.`
          : layout.held.length
            ? `When this archive was made, these datasets held records under legal hold: ${layout.held.join(", ")}. Do not delete or change this archive until the hold is lifted.`
            : `No record in this archive is under legal hold; ${i.product} confirmed this when the archive was made. A hold placed later is not shown here.`,
        "Keep the archive as your own retention policy requires; the producing system keeps its own copies under its retention schedule.",
      ],
    ],
    [
      "Contacts",
      ["Ask your organisation's administrator, or raise a support request in the product."],
    ],
  ];
  const txt = [
    root,
    "",
    ...sections.flatMap(([h, ps]) => [h.toUpperCase(), ...ps.map((p) => `  ${p}`), ""]),
  ].join("\r\n");
  const md = [
    `# ${root}`,
    "",
    ...sections.flatMap(([h, ps]) => [`## ${h}`, "", ...ps.map((p) => `- ${p}`), ""]),
  ].join("\n");
  // The folder guide again, for the cover page: `<folder>: <what it holds>`.
  const guide = folders.map((name, k) => ({
    name,
    holds: (sections.find(([h]) => h === "Folder guide")?.[1][k] ?? "")
      .slice(name.length + 2)
      .replace("this README", "the README"),
  }));
  return { txt, md, guide };
}

/** What one dataset adds to an archive (`renderDataset`): its files and its manifest entries. */
export interface RenderedPart {
  dataset: string;
  /** Files below the root, in the order written. */
  files: Array<[string, Buffer]>;
  /** Data-dictionary rows. */
  dict: Array<Record<string, unknown>>;
  /** Control totals this dataset contributes. */
  totals: Record<string, number>;
  /** Record counts per file, for export-manifest.csv. */
  records: Array<[string, number]>;
  /** Whether it is listed among the `01 Data` datasets in the README. */
  listed: boolean;
  /** Folders it writes besides `00 Start Here`. */
  folders: string[];
  /** The restricted class of the folder it is written to (PR-FBX-903); absent when not restricted. */
  restricted?: RestrictedFolderClass;
  /** The data folder it is written to (PR-FBX-903); absent for the audit trail and windowed parts. */
  folder?: string;
  /** Excel cannot hold this table, so its file is left out and the README says so (PR-UDF-165). */
  noExcel?: true;
  /** Rows the map's `leaveOut` kept out of it, by rule (PR-LD-61). */
  leftOut?: ReadonlyArray<{ rows: number; reason: string }>;
}

/** An archive packaged but not yet signed (`packageArchive`). */
export interface PackagedArchive {
  root: string;
  /** The files `packageArchive` adds besides the rendered parts, manifest.json last. */
  files: Array<[string, Buffer]>;
  manifest: ArchiveManifestV1;
  manifestBytes: Buffer;
}

/** The input with the golden normalisers applied to its run-time values. */
export function normalisedInput(input: ArchiveInput): ArchiveInput {
  if (!input.normalise) return input;
  return {
    ...input,
    archiveId: NORMALISED.archiveId,
    asOf: NORMALISED.instant,
    release: "normalised",
    requester: NORMALISED.requester,
    approvers: input.approvers.map(() => NORMALISED.requester),
    ...(input.predecessorArchiveId ? { predecessorArchiveId: NORMALISED.archiveId } : {}),
    ...(input.chain
      ? {
          chain: {
            ...input.chain,
            since: input.chain.since ? NORMALISED.instant : null,
            snapshotAt: NORMALISED.instant,
            predecessorPackSha256: input.chain.predecessorPackSha256 ? NORMALISED.hash : null,
          },
        }
      : {}),
  };
}

export function rootName(i: ArchiveInput): string {
  const ymd = i.asOf.toISOString().slice(0, 10);
  const kind =
    i.chain && i.chain.kind !== "FULL" ? ` ${i.chain.kind === "DAILY" ? "Daily" : "Weekly"}` : "";
  return safeName(
    `${safeName(i.ownerName, 60)} - ${safeName(i.product, 20)} Archive - ${SCOPE_LABEL[i.scope.type] ?? i.scope.type}${kind} - as of ${ymd}`,
    150,
  );
}

function pathGuard(root: string) {
  return (path: string) => {
    if (`${root}/${path}`.length > 240) throw new Error(`path too long: ${path}`);
  };
}

const jsonText = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/**
 * Render one dataset (a job's `render` step, PR-FBX-913): its JSON Schema, its data files and its
 * data-dictionary rows. `input` must already be normalised (`normalisedInput`) when `normalise` is set.
 */
export function renderDataset(i: ArchiveInput, d: DatasetInput): RenderedPart {
  const left = d.leftOut ? { leftOut: d.leftOut } : {};
  const root = rootName(i);
  const guard = pathGuard(root);
  const files: Array<[string, Buffer]> = [];
  const put = (path: string, b: Buffer | string) => {
    guard(path);
    files.push([path, typeof b === "string" ? Buffer.from(b, "utf8") : b]);
  };
  if (d.sealed?.length) throw new Error(`dataset ${d.name} still has sealed values`);
  const entity = i.map.entities[d.name];
  if (!entity) throw new Error(`dataset ${d.name} is not in map ${i.map.map_version}`);
  const target = folderOf(i.profile ?? PLATFORM_REFERENCE_V1, d.name);
  if (target.restricted && (d.windowed || d.name === AUDIT_ENTITY))
    throw new Error(`dataset ${d.name} cannot be in restricted folder ${target.name}`);

  let rows = sortRows(d, entity.id);
  if (i.normalise) rows = normaliseRows(d, rows);
  const cols = outputColumns(d);
  const labelled = withLabels(d, rows);
  const totals: Record<string, number> = {};
  const records: Array<[string, number]> = [];
  const dict: Array<Record<string, unknown>> = [];
  const folders: string[] = [];
  for (const c of d.columns) {
    dict.push({
      dataset: d.name,
      field: c.name,
      type: c.pgType,
      nullable: c.nullable ? "Y" : "N",
      data_class: c.dataClass,
      code_table: CODE_TABLES[c.name] ? `code-tables/${c.name}.csv` : "",
      source: c.openedFrom
        ? `${d.source}.${c.openedFrom} (kept sealed; opened here)`
        : `${d.source}.${c.name}`,
    });
    if (CODE_TABLES[c.name])
      dict.push({
        dataset: d.name,
        field: labelColumn(c.name),
        type: "text",
        nullable: "Y",
        data_class: "PUBLIC",
        code_table: `code-tables/${c.name}.csv`,
        source: "label of the code",
      });
  }
  const props: Record<string, unknown> = {};
  for (const c of d.columns) {
    props[c.name] = jsonType(c);
    if (CODE_TABLES[c.name])
      props[labelColumn(c.name)] = { type: ["string", "null"], "x-dataclass": "PUBLIC" };
  }
  put(
    `${START}/schemas/${d.name}.schema.json`,
    jsonText({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: `urn:infrabyx:export:${i.map.map_version}:${d.name}`,
      title: d.name,
      description: `Rows of ${d.source} exported under ${i.map.map_version}`,
      type: "object",
      properties: props,
      required: d.columns.filter((c) => !c.nullable).map((c) => c.name),
      additionalProperties: false,
    }),
  );
  if (d.name === AUDIT_ENTITY) {
    const ymd = i.asOf.toISOString().slice(0, 10);
    const audit = auditFolder(i.profile ?? PLATFORM_REFERENCE_V1);
    const byMonth = new Map<string, Array<Record<string, unknown>>>();
    for (const r of labelled) {
      const at = r.occurred_at instanceof Date ? r.occurred_at : new Date(String(r.occurred_at));
      const m = at.toISOString().slice(0, 7);
      byMonth.set(m, [...(byMonth.get(m) ?? []), r]);
    }
    if (!byMonth.size) byMonth.set(ymd.slice(0, 7), []);
    for (const [m, rs] of byMonth) {
      const path = `${audit}/audit-events-${m}.jsonl`;
      put(
        path,
        toJsonl(
          d.columns.map((c) => c.name),
          rs,
        ),
      );
      records.push([path, rs.length]);
    }
    const last = rows.at(-1);
    totals[d.name] = rows.length;
    totals["audit_event.last_seq"] = last ? Number(last.seq) : 0;
    if (i.map.entities[AUDIT_ENTITY]) folders.push(audit);
    return { dataset: d.name, files, dict, totals, records, listed: false, folders };
  }
  if (d.windowed) {
    const rev = d.reversalColumn;
    const isRev = (r: Record<string, unknown>) =>
      rev !== undefined && r[rev] !== null && r[rev] !== undefined;
    const changes = labelled.filter((r) => !isRev(r));
    const reversals = labelled.filter(isRev);
    put(`${CHANGES}/${d.name}.jsonl`, toJsonl(cols, changes));
    records.push([`${CHANGES}/${d.name}.jsonl`, changes.length]);
    totals[`${CHANGES}.${d.name}`] = changes.length;
    folders.push(CHANGES);
    if (d.ids) {
      const path = `${CHANGES}/${d.name}-ids.csv`;
      const column = d.ids.column;
      const ids = [...d.ids.values].sort();
      put(
        path,
        toCsv(
          [column],
          ids.map((x) => ({ [column]: x })),
        ),
      );
      records.push([path, ids.length]);
      totals[`ids.${d.name}`] = ids.length;
    }
    if (rev !== undefined) {
      put(`${REVERSALS}/${d.name}.jsonl`, toJsonl(cols, reversals));
      records.push([`${REVERSALS}/${d.name}.jsonl`, reversals.length]);
      totals[`${REVERSALS}.${d.name}`] = reversals.length;
      folders.push(REVERSALS);
    }
    return { dataset: d.name, files, dict, totals, records, listed: false, folders, ...left };
  }
  totals[d.name] = rows.length;
  const dir = target.name;
  put(`${dir}/${d.name}.csv`, toCsv(cols, labelled));
  put(`${dir}/${d.name}.jsonl`, toJsonl(cols, labelled));
  records.push([`${dir}/${d.name}.csv`, rows.length]);
  records.push([`${dir}/${d.name}.jsonl`, rows.length]);
  const excel = i.profile?.excel ? datasetXlsx(d.name, d.columns, cols, labelled, i.asOf) : null;
  if (excel) {
    put(`${dir}/${d.name}.xlsx`, excel);
    records.push([`${dir}/${d.name}.xlsx`, rows.length]);
  }
  return {
    dataset: d.name,
    files,
    dict,
    totals,
    records,
    listed: true,
    folders: [dir],
    folder: dir,
    ...(target.restricted ? { restricted: target.restricted } : {}),
    ...(i.profile?.excel && !excel ? { noExcel: true as const } : {}),
    ...left,
  };
}

/** The folder order of an archive: start, the profile's data folders, then the fixed ones. */
function folderOrder(p: FolderProfile): string[] {
  return [START, ...p.folders.map((f) => f.name), auditFolder(p), CHANGES, REVERSALS];
}

/** A sealed folder's list of the files of its records. No dataset has a name with a hyphen. */
const FILE_LIST = "file-list.csv";

/** A restricted folder's sealed inner archive, as the package holds it. */
interface SealedFolder {
  entry: RestrictedFolderEntry;
  sealed: Buffer;
}

/**
 * Write one restricted folder's inner archive and seal it (PR-FBX-903): its datasets' files, their
 * schemas, its own data dictionary and `manifest.json`, zipped under the folder's name, then sealed
 * under the class's data key with the archive, folder and class as AAD.
 */
function sealFolder(
  i: ArchiveInput,
  folder: string,
  cls: RestrictedFolderClass,
  parts: readonly RenderedPart[],
): SealedFolder {
  const key = i.restrictedKeys?.get(cls);
  if (!key || key.byteLength !== 32)
    throw new Error(`restricted folder ${folder} (${cls}) has no key of 32 bytes`);
  const inner = new Map<string, Buffer>();
  const totals: Record<string, number> = {};
  const records = new Map<string, number>();
  const dict: Array<Record<string, unknown>> = [];
  const local = (p: string) =>
    p.startsWith(`${START}/schemas/`)
      ? p.slice(START.length + 1)
      : p.startsWith(`${folder}/`)
        ? p.slice(folder.length + 1)
        : null;
  for (const part of parts) {
    for (const [p, b] of part.files) {
      const l = local(p);
      if (l === null) throw new Error(`restricted part ${part.dataset} writes outside ${folder}`);
      inner.set(l, b);
    }
    for (const [p, n] of part.records) {
      const l = local(p);
      if (l !== null) records.set(l, n);
    }
    Object.assign(totals, part.totals);
    dict.push(...part.dict);
  }
  inner.set(
    "data-dictionary.csv",
    toCsv(["dataset", "field", "type", "nullable", "data_class", "code_table", "source"], dict),
  );
  const own = i.sealedFiles?.get(folder);
  if (own) {
    for (const f of own.files) {
      const b = own.bytes.get(f.path);
      if (!b) throw new Error("a file of a restricted folder was not read");
      if (inner.has(f.path)) throw new Error(`two files at ${f.path}`);
      inner.set(f.path, b);
    }
    if (own.files.length)
      inner.set(
        FILE_LIST,
        toCsv(
          ["path", "sha256", "bytes", "media_type", "dataset", "record_id"],
          own.files.map((f) => ({
            path: f.path,
            sha256: f.sha256,
            bytes: f.bytes,
            media_type: attachmentMediaType(f.path),
            dataset: f.dataset,
            record_id: f.recordId,
          })),
        ),
      );
    if (own.leftOut.length) inner.set("files-left-out.csv", leftOutCsv(own.leftOut));
  }
  const files = [...inner.keys()].sort().map((p) => {
    const b = inner.get(p) as Buffer;
    return { path: p, bytes: b.length, sha256: sha256Hex(b), records: records.get(p) ?? null };
  });
  const datasets = parts.map((p) => p.dataset).sort();
  const manifestBytes = Buffer.from(
    jsonText({
      archive_id: i.archiveId,
      folder,
      class: cls,
      map_version: i.map.map_version,
      as_of: i.asOf.toISOString(),
      datasets,
      control_totals: totals,
      files,
    }),
    "utf8",
  );
  inner.set("manifest.json", manifestBytes);
  const zipped = new Map<string, Uint8Array>();
  for (const [p, b] of inner) zipped.set(`${folder}/${p}`, b);
  const zip = writeZip(zipped, { entryTime: i.normalise ? NORMALISED.instant : i.asOf });
  const plaintextSha = sha256Hex(zip);
  const sealed = i.normalise
    ? normalisedCiphertext(plaintextSha)
    : sealRestricted(key, zip, restrictedAad(i.archiveId, folder, cls));
  return {
    sealed,
    entry: {
      folder,
      class: cls,
      file: `${folder}/${safeName(`restricted-${cls}`)}.zip.enc`,
      alg: RESTRICTED_FOLDER_ALG,
      key_sha256: i.normalise ? NORMALISED.hash : keyFingerprint(key),
      plaintext_sha256: plaintextSha,
      inner_manifest_sha256: sha256Hex(manifestBytes),
      datasets,
    },
  };
}

/**
 * Package the rendered parts (a job's `package` step): code tables, data dictionary,
 * relationships, verifier, README and the manifest, not yet signed. `input` as for `renderDataset`.
 */
export function packageArchive(i: ArchiveInput, parts: readonly RenderedPart[]): PackagedArchive {
  const root = rootName(i);
  // A misspelt dataset would pass a held record off as free, so it is refused.
  const unknown = (i.legalHold?.datasets ?? []).filter((d) => !Object.hasOwn(i.map.entities, d));
  if (unknown.length)
    throw new Error(`legal hold: not in export map ${i.map.map_version}: ${unknown.join(", ")}`);
  const heldHere = new Set(
    parts.map((p) => p.dataset).filter((d) => i.legalHold?.datasets.includes(d)),
  );
  const guard = pathGuard(root);
  const profile = i.profile ?? PLATFORM_REFERENCE_V1;
  const all = new Map<string, Buffer>();
  const added: Array<[string, Buffer]> = [];
  const put = (path: string, b: Buffer | string) => {
    guard(path);
    const buf = typeof b === "string" ? Buffer.from(b, "utf8") : b;
    added.push([path, buf]);
    all.set(path, buf);
  };
  // Restricted parts go into their folder's sealed inner archive, never into the outer one.
  const byFolder = new Map<string, RenderedPart[]>();
  for (const p of parts)
    if (p.restricted && p.folder) byFolder.set(p.folder, [...(byFolder.get(p.folder) ?? []), p]);
  const sealedFolders: SealedFolder[] = [];
  for (const f of profile.folders) {
    const group = byFolder.get(f.name);
    if (!group || !f.restricted) continue;
    const sf = sealFolder(
      i,
      f.name,
      f.restricted,
      [...group].sort((a, b) => (a.dataset < b.dataset ? -1 : 1)),
    );
    sealedFolders.push(sf);
  }
  const sorted = [...parts]
    .filter((p) => !p.restricted)
    .sort((a, b) => (a.dataset < b.dataset ? -1 : 1));
  for (const p of sorted) for (const [path, b] of p.files) all.set(path, b);
  for (const sf of sealedFolders) put(sf.entry.file, sf.sealed);
  const totals: Record<string, number> = {};
  const records = new Map<string, number>();
  const dict: Array<Record<string, unknown>> = [];
  const datasetNames: string[] = [];
  const byDataFolder = new Map<string, string[]>();
  const used = new Set<string>([START]);
  for (const sf of sealedFolders) used.add(sf.entry.folder);
  for (const p of sorted) {
    if (p.listed && p.folder)
      byDataFolder.set(p.folder, [...(byDataFolder.get(p.folder) ?? []), p.dataset]);
    Object.assign(totals, p.totals);
    for (const [path, n] of p.records) records.set(path, n);
    dict.push(...p.dict);
    if (p.listed) datasetNames.push(p.dataset);
    for (const f of p.folders) used.add(f);
  }
  for (const [name, codes] of Object.entries(CODE_TABLES).sort(([a], [b]) => (a < b ? -1 : 1)))
    put(
      `${START}/code-tables/${name}.csv`,
      toCsv(
        ["code", "label"],
        Object.entries(codes).map(([code, label]) => ({ code, label })),
      ),
    );
  put(
    `${START}/data-dictionary.csv`,
    toCsv(["dataset", "field", "type", "nullable", "data_class", "code_table", "source"], dict),
  );
  put(
    `${START}/relationships.csv`,
    toCsv(
      ["from_dataset", "from_field", "to_dataset", "to_field"],
      [...(i.relationships ?? [])]
        .sort((a, b) => (canonicalize(a) < canonicalize(b) ? -1 : 1))
        .map((r) => ({
          from_dataset: r.fromDataset,
          from_field: r.fromField,
          to_dataset: r.toDataset,
          to_field: r.toField,
        })),
    ),
  );
  const jwkText = jsonText(i.signer.publicJwk);
  const fp = sha256Hex(canonicalize(i.signer.publicJwk));
  put(`${START}/verify/export-signing-key.jwk.json`, jwkText);
  put(
    `${START}/verify/verify.mjs`,
    verifierFor(readFileSync(new URL("verify.mjs", VERIFY_DIR)), auditFolder(profile)),
  );
  put(`${START}/verify/LICENSE.txt`, readFileSync(new URL("LICENSE.txt", VERIFY_DIR)));
  put(
    `${START}/verify/README.txt`,
    [
      "Offline verifier for this archive (Apache-2.0).",
      "",
      'Run from the archive folder:  node "00 Start Here/verify/verify.mjs"',
      "It checks every file's size and SHA-256, the pack hash, the manifest signature with",
      "export-signing-key.jwk.json, the CSV headers against schemas/, the row counts against the",
      "control totals, and the audit trail hash chain. Exit code 0 means every check passed.",
      ...(i.chain
        ? [
            "To check a chain of archives, oldest first, add --chain and the archive folders:",
            '  node "00 Start Here/verify/verify.mjs" --chain <full archive> <incremental> ...',
          ]
        : []),
      ...(sealedFolders.length
        ? [
            "To open a restricted folder with its released key, checking every file inside:",
            '  node "00 Start Here/verify/verify.mjs" --key <key> --out <folder to write to>',
          ]
        : []),
      `Public key fingerprint (SHA-256 of the JWK in JCS form): ${fp}`,
      "",
    ].join("\r\n"),
  );
  const attached = (i.attachments?.files ?? []).filter((f) => !f.part);
  const further = i.attachments?.parts ?? [];
  const folders = [
    ...folderOrder(profile).filter((f) => used.has(f)),
    ...[...new Set(attached.map((f) => f.folder))].sort(),
  ];
  if (i.attachments?.leftOut.length)
    put(`${START}/files-left-out.csv`, leftOutCsv(i.attachments.leftOut));
  if (further.length) {
    put(
      `${START}/files-in-parts.csv`,
      partsCsv(
        (i.attachments?.files ?? []).filter((f) => f.part),
        (d) => (i.legalHold === undefined ? "" : heldHere.has(d) ? "Y" : "N"),
      ),
    );
    put(`${START}/verify/verify-parts.mjs`, readFileSync(new URL("verify-parts.mjs", VERIFY_DIR)));
  }
  const idLists = parts
    .filter((p) => Object.hasOwn(p.totals, `ids.${p.dataset}`))
    .map((p) => p.dataset)
    .sort();
  if (idLists.length)
    put(
      `${START}/verify/verify-changes.mjs`,
      readFileSync(new URL("verify-changes.mjs", VERIFY_DIR)),
    );
  const without = parts.flatMap((p) =>
    (p.leftOut ?? []).map((x) => ({ dataset: p.dataset, rows: x.rows, reason: x.reason })),
  );
  if (without.length)
    put(`${START}/rows-left-out.csv`, toCsv(["dataset", "rows", "reason"], without));
  const r = readme(i, root, folders, datasetNames, fp, {
    leftOut: without,
    idLists,
    noExcel: parts
      .filter((p) => p.noExcel)
      .map((p) => p.dataset)
      .sort(),
    profile,
    byDataFolder,
    restricted: sealedFolders.map((s) => s.entry),
    held: [...heldHere].sort(),
    opened: sorted
      .flatMap((p) =>
        (i.map.entities[p.dataset]?.opens ?? []).map((o) => `${p.dataset}.${o.field}`),
      )
      .sort(),
  });
  put(`${START}/README.txt`, r.txt);
  put(`${START}/README.md`, r.md);
  if (profile.cover)
    put(
      `${START}/cover.pdf`,
      coverPdf({
        owner: safeName(i.ownerName, 200),
        product: i.product,
        scope: SCOPE_LABEL[i.scope.type] ?? i.scope.type,
        asOf: `${istTime(i.asOf)} IST`,
        archiveId: i.archiveId,
        mapVersion: i.map.map_version,
        folders: r.guide,
        fingerprint: fp,
        created: i.asOf,
      }),
    );

  const byPath = new Map(attached.map((f) => [f.path, f]));
  for (const f of attached) {
    guard(f.path);
    if (all.has(f.path)) throw new Error(`two files at ${f.path}`);
  }
  const listed = [...all.keys(), ...byPath.keys()].sort();
  const entries = listed.map((p) => {
    const f = byPath.get(p);
    if (f) return { path: p, bytes: f.bytes, sha256: f.sha256 };
    const b = all.get(p) as Buffer;
    return { path: p, bytes: b.length, sha256: sha256Hex(b) };
  });
  const pack = sha256Hex(
    entries
      .map((e) => `${e.path} ${e.sha256}\n`)
      .sort()
      .join(""),
  );
  const asOf = i.asOf.toISOString();
  put(
    `${START}/export-manifest.csv`,
    toCsv(
      [
        "path",
        "sha256",
        "bytes",
        "media_type",
        "record_count",
        "legal_entity",
        "dataset",
        "schema_version",
        "as_of",
        "created_at",
        "source_ids",
        "restricted",
        "retention_class",
        "legal_hold",
        "upsi",
      ],
      entries.map((e) => {
        const ds =
          /^(?!00 Start Here\/)[^/]+\/([a-z0-9_]+)\.(?:csv|jsonl|xlsx)$/.exec(e.path) ??
          /^changes\/([a-z0-9_]+)-ids\.csv$/.exec(e.path) ??
          (e.path.startsWith(`${auditFolder(profile)}/`) ? [e.path] : null);
        const sealed = sealedFolders.find((s) => s.entry.file === e.path);
        const file = byPath.get(e.path);
        const isHeld = sealed
          ? sealed.entry.datasets.some((d) => heldHere.has(d))
          : file
            ? heldHere.has(file.dataset)
            : ds !== null && heldHere.has(ds[1] ?? AUDIT_ENTITY);
        return {
          path: e.path,
          sha256: e.sha256,
          bytes: e.bytes,
          media_type: file ? attachmentMediaType(e.path) : mediaType(e.path),
          record_count: records.get(e.path) ?? "",
          legal_entity: "",
          dataset: file ? file.dataset : ds ? (ds[1] ?? AUDIT_ENTITY) : "",
          schema_version: ds ? i.map.map_version : "",
          as_of: asOf,
          created_at: asOf,
          source_ids: file ? file.recordId : "",
          restricted: sealed ? "Y" : "N",
          retention_class: "audit",
          // Blank when the product did not answer: neither Y nor N would be true.
          legal_hold: i.legalHold === undefined ? "" : isHeld ? "Y" : "N",
          upsi: "N",
        };
      }),
    ),
  );
  const c = i.chain;
  const manifest = ArchiveManifestV1.parse({
    archive_standard_version: standardOf(i),
    archive_id: i.archiveId,
    folder_profile: profile.id,
    map_version: i.map.map_version,
    producer: { product: i.product, release: i.release },
    tenant_id: i.tenantId,
    scope: i.scope,
    requester: i.requester,
    approvers: [...i.approvers],
    as_of: asOf,
    control_totals: totals,
    predecessor_archive_id: i.predecessorArchiveId,
    ...(c
      ? {
          kind: c.kind,
          since: c.since ? c.since.toISOString() : null,
          snapshot_at: c.snapshotAt.toISOString(),
          chain_seq: c.chainSeq,
          predecessor_pack_sha256: c.predecessorPackSha256,
          window_overlap_seconds: c.windowOverlapSeconds,
        }
      : {}),
    files: entries,
    ...(sealedFolders.length ? { restricted_folders: sealedFolders.map((s) => s.entry) } : {}),
    ...(further.length ? { parts: further } : {}),
    pack_sha256: pack,
    signature: { file: "manifest.json.jws", alg: "ES256", kid: i.signer.kid },
  });
  const manifestBytes = Buffer.from(jsonText(manifest), "utf8");
  put(`${START}/manifest.json`, manifestBytes);
  return { root, files: added, manifest, manifestBytes };
}

/** Sign a packaged archive's manifest (a job's `sign` step): the detached JWS (C-22). */
export async function signPackage(i: ArchiveInput, pkg: PackagedArchive): Promise<string> {
  return signDetachedJws({
    payload: pkg.manifestBytes,
    kid: i.signer.kid,
    sign: i.signer.sign,
    cty: "application/json",
  });
}

/** Put the parts, the package and the signature together into the deterministic ZIP. */
export function zipArchive(
  i: ArchiveInput,
  parts: readonly RenderedPart[],
  pkg: PackagedArchive,
  jws: string,
  attached: ReadonlyMap<string, Buffer> = new Map(),
): BuiltArchive {
  const files = new Map<string, Buffer>();
  // A restricted part is only in its folder's sealed inner archive, which the package holds.
  for (const p of [...parts]
    .filter((x) => !x.restricted)
    .sort((a, b) => (a.dataset < b.dataset ? -1 : 1)))
    for (const [path, b] of p.files) files.set(path, b);
  for (const [path, b] of pkg.files) files.set(path, b);
  for (const [path, b] of attached) files.set(path, b);
  files.set(`${START}/manifest.json.jws`, Buffer.from(`${jws}\n`, "utf8"));
  const zipped = new Map<string, Uint8Array>();
  for (const [p, b] of files) zipped.set(`${pkg.root}/${p}`, b);
  const zip = writeZip(zipped, { entryTime: i.normalise ? NORMALISED.instant : i.asOf });
  return {
    root: pkg.root,
    files,
    manifest: pkg.manifest,
    manifestBytes: pkg.manifestBytes,
    jws,
    zip,
    sha256: sha256Hex(zip),
    manifestHash: sha256Hex(pkg.manifestBytes),
  };
}

export async function buildArchive(input: ArchiveInput): Promise<BuiltArchive> {
  const i = normalisedInput(input);
  const parts = i.datasets.map((d) => renderDataset(i, d));
  const pkg = packageArchive(i, parts);
  return zipArchive(i, parts, pkg, await signPackage(i, pkg));
}

function mediaType(p: string): string {
  if (p.endsWith(".csv")) return "text/csv";
  if (p.endsWith(".jsonl")) return "application/jsonl";
  if (p.endsWith(".json")) return "application/json";
  if (p.endsWith(".md")) return "text/markdown";
  if (p.endsWith(".mjs")) return "text/javascript";
  if (p.endsWith(".pdf")) return "application/pdf";
  if (p.endsWith(".xlsx"))
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return "text/plain";
}
