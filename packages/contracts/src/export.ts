// Export map (IPB-09 §09.4.7.1) and archive manifest (Ecosystem §12.1 profile, archive standard
// 1.0) schemas used by `@infrabyx/export` and the products' maps (PL3 plan §7).
import { z } from "zod";

/** `<PRODUCT>-EXPORT-<major>.<minor>`, e.g. `REF-EXPORT-1.0`. */
export const MAP_VERSION_REGEX = /^[A-Z][A-Z0-9]{1,9}-EXPORT-(\d+)\.(\d+)$/;

const COLUMN = z.string().regex(/^[a-z][a-z0-9_]*$/);
/** The archive's own folders: no entity's files go there. */
const FIXED_ARCHIVE_FOLDERS = ["00 Start Here", "01 Data", "02 Audit Trail"];

export const ExportMapEntity = z
  .object({
    /** `<schema>.<table>` read by the exporter. */
    source: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
    id: z.string().min(1),
    /** Path templates of the files emitted per row; changes bump `map_version`. */
    files: z.array(z.string().min(1)).default([]),
    /** Columns exported; changes bump `map_version`. */
    fields: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).min(1),
    /** Manifest-only projections; changes never bump. */
    views: z.array(z.string()).default([]),
    /**
     * The column an archive cuts this dataset at (PR-FBX-913, R1-D-435): a time column of an
     * append-only or effective-dated table, rows after the as-of instant left out, and the column an
     * incremental's window reads. Without it the dataset changes in place: a past as-of over it is
     * refused, and an incremental carries it whole. Adding or changing it is a minor bump.
     */
    asOf: z
      .object({ column: z.string().regex(/^[a-z][a-z0-9_]*$/) })
      .strict()
      .optional(),
    /**
     * The column that says when a row was last changed, for a table whose rows change in place
     * (LDC-1004): an incremental then carries the rows changed in its window, and the ids of every
     * row there is, so that a row the list no longer names is gone. The product sets the column at
     * each change; a row without a value is always carried. A past as-of stays refused. Adding or
     * changing it is a minor bump.
     */
    changedAt: z.object({ column: COLUMN }).strict().optional(),
    /**
     * The table a view stands for, when `source` is a view (LDC-1002): the archive's list of
     * relationships is made from that table's foreign keys. The view has to read the table, and keep
     * the names of its key columns.
     */
    standsFor: z
      .string()
      .regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/)
      .optional(),
    /**
     * The column that marks a row as the reversal of another (its id), for an incremental's
     * `reversals/` (PR-FBX-913): a posting is reversed by a new entry, never deleted. Needs `asOf`.
     */
    reversalOf: z
      .object({ column: z.string().regex(/^[a-z][a-z0-9_]*$/) })
      .strict()
      .optional(),
    /**
     * Sealed columns the archive carries opened (PR-LD-27, PR-OH-35; R1-D-605): each becomes the
     * field named here, through the export service's `openSealed`. An export that opens one is
     * approved as a full export is. Adding one is a minor bump, removing one a major.
     */
    opens: z
      .array(
        z
          .object({
            field: COLUMN,
            column: COLUMN,
            /** The column holding the id of the key the value is sealed under, when it is kept. */
            keyIdColumn: COLUMN.optional(),
            /** `json`: the opened text is a JSON document. */
            as: z.enum(["text", "json"]).default("text"),
          })
          .strict(),
      )
      .min(1)
      .optional(),
    /**
     * The file each row keeps in STORAGE, carried beside the tables (PR-LD-25; R1-D-605): the
     * columns with its key, its SHA-256 and its name, and the folder it goes to, e.g. `03 Documents`.
     * For a dataset in a restricted folder that folder is inside the sealed one (LDC-1001).
     */
    attach: z
      .object({
        key: COLUMN,
        sha256: COLUMN.optional(),
        name: COLUMN.optional(),
        /** Its size in bytes, only to say before an export starts whether everything fits (PR-LD-70). */
        bytes: COLUMN.optional(),
        folder: z
          .string()
          .regex(/^\d{2} [A-Za-z0-9](?:[A-Za-z0-9 ()&,_-]{0,38}[A-Za-z0-9)])?$/)
          .refine((f) => !FIXED_ARCHIVE_FOLDERS.includes(f), "one of the archive's own folders"),
      })
      .strict()
      .optional(),
    /**
     * Rows the archive does not carry (PR-LD-61, R1-D-735): those whose column holds one of `values`,
     * or, with `set`, any value at all. For what a product keeps apart because a law asks for it.
     * The archive says for each rule how many rows it left out, and why: `reason`, in words that the
     * reader of the archive understands. The audit trail always goes whole.
     */
    leaveOut: z
      .array(
        z
          .object({
            column: COLUMN,
            values: z.array(z.string().min(1).max(120)).min(1).max(50).optional(),
            set: z.literal(true).optional(),
            reason: z
              .string()
              .trim()
              .min(10)
              .max(300)
              .regex(/^[^\p{Cc}\p{Cf}]*$/u, "one line of plain text"),
          })
          .strict()
          .refine((r) => (r.values === undefined) !== (r.set === undefined), "values or set"),
      )
      .min(1)
      .max(10)
      .optional(),
    /** The column naming the one subject a product's own map is asked for (PR-OH-35; R1-D-605). */
    subject: z.object({ column: COLUMN }).strict().optional(),
  })
  .strict()
  .refine((e) => !e.reversalOf || e.asOf, {
    message: "reversalOf needs asOf: reversals are read from an incremental's window",
    path: ["reversalOf"],
  })
  .refine((e) => !(e.changedAt && e.asOf), {
    message: "changedAt is for rows that change in place, asOf for rows that do not",
    path: ["changedAt"],
  })
  .refine((e) => !e.changedAt || e.fields.includes(e.id), {
    message: "changedAt needs the id among the fields",
    path: ["fields"],
  })
  .refine((e) => !(e.changedAt || e.standsFor) || e.source !== "audit.ledger", {
    message: "the audit trail has its own window and stands for itself",
    path: ["source"],
  })
  .refine(
    (e) => {
      const names = [...e.fields, ...(e.opens ?? []).map((o) => o.field)];
      return !e.opens || new Set(names).size === names.length;
    },
    { message: "an opened field has the name of another field", path: ["opens"] },
  )
  .refine((e) => !e.leaveOut || e.source !== "audit.ledger", {
    message: "the audit trail is a chain: no row of it can be left out",
    path: ["leaveOut"],
  })
  .refine((e) => !(e.opens || e.attach) || e.fields.includes(e.id), {
    message: "opens and attach need the id among the fields",
    path: ["fields"],
  });
export type ExportMapEntity = z.infer<typeof ExportMapEntity>;

export const EXPORT_NORMALISERS = [
  "timestamps_iso8601",
  "ulid_stable_sort",
  "runtime_ids",
  "zip_entry_times",
] as const;

export const ExportMap = z
  .object({
    map_version: z.string().regex(MAP_VERSION_REGEX),
    entities: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), ExportMapEntity),
    manifest: z.literal("manifest.json"),
    normalisers: z.array(z.enum(EXPORT_NORMALISERS)).default([]),
  })
  .strict();
export type ExportMap = z.infer<typeof ExportMap>;

/** `{ major, minor }` of a map version, or null when malformed. */
export function parseMapVersion(
  v: string,
): { product: string; major: number; minor: number } | null {
  const m = MAP_VERSION_REGEX.exec(v);
  if (!m) return null;
  return { product: v.slice(0, v.indexOf("-")), major: Number(m[1]), minor: Number(m[2]) };
}

/**
 * The bump a map change needs (IPB-09 §09.4.7.1): `major` when a file or field is removed or
 * renamed, `minor` when one is added, `none` for view-only changes.
 */
export function requiredMapBump(before: ExportMap, after: ExportMap): "none" | "minor" | "major" {
  let bump: "none" | "minor" | "major" = "none";
  const names = new Set([...Object.keys(before.entities), ...Object.keys(after.entities)]);
  for (const n of names) {
    const a = before.entities[n];
    const b = after.entities[n];
    if (a && !b) return "major";
    if (!a && b) {
      bump = "minor";
      continue;
    }
    if (!a || !b) continue;
    for (const key of ["files", "fields"] as const) {
      const was = new Set(a[key]);
      const now = new Set(b[key]);
      if ([...was].some((x) => !now.has(x))) return "major";
      if ([...now].some((x) => !was.has(x))) bump = "minor";
    }
    if (a.source !== b.source || a.id !== b.id) return "major";
    const opened = (e: ExportMapEntity) =>
      new Set((e.opens ?? []).map((o) => `${o.field} ${o.column} ${o.as}`));
    const [was, now] = [opened(a), opened(b)];
    if ([...was].some((x) => !now.has(x))) return "major";
    if (now.size > was.size) bump = "minor";
    if (a.subject?.column !== b.subject?.column) return "major";
    if (a.attach && a.attach.folder !== b.attach?.folder) return "major";
    if (JSON.stringify(a.attach) !== JSON.stringify(b.attach)) bump = "minor";
    if (JSON.stringify(a.leaveOut) !== JSON.stringify(b.leaveOut)) bump = "minor";
    // The cut and reversal columns change what an as-of or incremental archive holds (PR-FBX-913).
    if (a.asOf?.column !== b.asOf?.column || a.reversalOf?.column !== b.reversalOf?.column)
      bump = "minor";
    if (a.changedAt?.column !== b.changedAt?.column || a.standsFor !== b.standsFor) bump = "minor";
  }
  return bump;
}

const SHA256_HEX = z.string().regex(/^[0-9a-f]{64}$/);

/** Archive kinds (PR-FBX-913): a full archive, or a daily or weekly incremental on a chain. */
export const ARCHIVE_KINDS = ["FULL", "DAILY", "WEEKLY"] as const;
export type ArchiveKind = (typeof ARCHIVE_KINDS)[number];

/** The archive standard versions this schema reads; 1.1 adds the chain fields (PR-FBX-913). */
export const ARCHIVE_STANDARD_VERSIONS = ["1.0", "1.1"] as const;

const ISO_INSTANT = z.iso.datetime({ offset: true });

/**
 * Classes of a restricted export folder (PR-FBX-903; owner #257 and #269): HR, privileged legal and
 * collections material. A restricted folder is a separate inner ZIP under AES-256-GCM with a fresh
 * data key wrapped by the tenant's KMS key (purpose `export`); only the ciphertext is in the archive.
 */
export const RESTRICTED_FOLDER_CLASSES = ["hr", "legal", "collections"] as const;
export type RestrictedFolderClass = (typeof RESTRICTED_FOLDER_CLASSES)[number];

/** The algorithm of a restricted folder's ciphertext: nonce (12) ‖ ciphertext ‖ tag (16). */
export const RESTRICTED_FOLDER_ALG = "A256GCM" as const;

/**
 * One restricted folder in `manifest.json` (PR-FBX-903). The outer manifest lists the ciphertext
 * file with its size and SHA-256 like any other, so the archive verifies without the key; the key's
 * SHA-256 lets a holder check a released key before opening the folder, and the plaintext and inner
 * manifest SHA-256 values check what it opens. The AAD is `archive_id ‖ 0x0A ‖ folder ‖ 0x0A ‖ class`.
 */
export const RestrictedFolderEntry = z
  .object({
    folder: z.string().min(1).max(80),
    class: z.enum(RESTRICTED_FOLDER_CLASSES),
    /** The ciphertext's path below the archive root; also listed in `files`. */
    file: z.string().max(240),
    alg: z.literal(RESTRICTED_FOLDER_ALG),
    key_sha256: SHA256_HEX,
    /** SHA-256 of the inner ZIP before encryption. */
    plaintext_sha256: SHA256_HEX,
    /** SHA-256 of the inner ZIP's `manifest.json`. */
    inner_manifest_sha256: SHA256_HEX,
    datasets: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).min(1),
  })
  .strict();
export type RestrictedFolderEntry = z.infer<typeof RestrictedFolderEntry>;

/**
 * `manifest.json` of an archive (Ecosystem §12.1, archive standard 1.0 and 1.1). Standard 1.1
 * (PR-FBX-913, R1-D-435) is additive: `kind`, `since`, `snapshot_at`, `chain_seq`,
 * `predecessor_pack_sha256` and `window_overlap_seconds`, required in 1.1 and absent in 1.0, so a
 * 1.0 reader that ignores unknown fields reads a 1.1 manifest.
 */
export const ArchiveManifestV1 = z
  .object({
    archive_standard_version: z.enum(ARCHIVE_STANDARD_VERSIONS),
    archive_id: z.string().regex(/^arc_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    folder_profile: z.string().min(1),
    map_version: z.string().regex(MAP_VERSION_REGEX),
    producer: z.object({ product: z.string(), release: z.string() }).strict(),
    tenant_id: z.string().min(1),
    scope: z
      .object({
        type: z.enum([
          "DATASET",
          "LEGAL_ENTITY",
          "MODULE",
          "AUDIT_PACK",
          "RE_PACK",
          "FULL_TENANT",
          "EXIT",
        ]),
        ref: z.string().nullable(),
      })
      .strict(),
    /** Hashed principal ids, never names (`ids_only`). */
    requester: z.string(),
    approvers: z.array(z.string()),
    as_of: ISO_INSTANT,
    control_totals: z.record(z.string(), z.number().int().nonnegative()),
    predecessor_archive_id: z.string().nullable(),
    /** 1.1: FULL, DAILY or WEEKLY. */
    kind: z.enum(ARCHIVE_KINDS).optional(),
    /** 1.1: an incremental's lower bound, its predecessor's `as_of`; null for a full archive. */
    since: ISO_INSTANT.nullable().optional(),
    /** 1.1: when the snapshot transaction ran (`as_of` is the instant asked, at or before it). */
    snapshot_at: ISO_INSTANT.optional(),
    /** 1.1: 0 for a full archive, the predecessor's plus one for an incremental. */
    chain_seq: z.number().int().nonnegative().optional(),
    /** 1.1: the predecessor's `pack_sha256`; null for a full archive. */
    predecessor_pack_sha256: SHA256_HEX.nullable().optional(),
    /**
     * 1.1: seconds before `since` an incremental's window also reads, so that a row written by a
     * transaction still open at the predecessor's snapshot is not lost; 0 for a full archive.
     */
    window_overlap_seconds: z.number().int().nonnegative().optional(),
    files: z
      .array(
        z
          .object({
            path: z.string().max(240),
            bytes: z.number().int().nonnegative(),
            sha256: SHA256_HEX,
          })
          .strict(),
      )
      .min(1),
    /**
     * Restricted folders (PR-FBX-903), each an encrypted inner archive; absent when there are none,
     * so an archive without one is unchanged. Additive in both standards.
     */
    restricted_folders: z.array(RestrictedFolderEntry).min(1).max(8).optional(),
    /**
     * Further ZIP files of this archive, numbered from 1 (PR-LD-70); absent when there are none.
     * They hold files only, listed in `00 Start Here/files-in-parts.csv`. Additive in both standards.
     */
    parts: z
      .array(
        z
          .object({
            number: z.number().int().positive(),
            file: z.string().min(1).max(240),
            bytes: z.number().int().positive(),
            sha256: SHA256_HEX,
            files: z.number().int().positive(),
          })
          .strict(),
      )
      .min(1)
      .refine((p) => p.every((x, i) => x.number === i + 1), "the parts are numbered 1, 2, 3 …")
      .optional(),
    /** SHA-256 over the sorted `path ‖ 0x20 ‖ sha256 ‖ 0x0A` lines. */
    pack_sha256: SHA256_HEX,
    /** Detached JWS beside the manifest (C-22, PL3-D-06). */
    signature: z
      .object({ file: z.literal("manifest.json.jws"), alg: z.literal("ES256"), kid: z.string() })
      .strict(),
  })
  .strict()
  .superRefine((m, ctx) => {
    const added = [
      "kind",
      "since",
      "snapshot_at",
      "chain_seq",
      "predecessor_pack_sha256",
      "window_overlap_seconds",
    ] as const;
    const issue = (message: string, path: string) =>
      ctx.addIssue({ code: "custom", message, path: [path] });
    if (m.restricted_folders) {
      const listed = new Set(m.files.map((f) => f.path));
      const folders = new Set<string>();
      for (const r of m.restricted_folders) {
        if (!listed.has(r.file))
          issue(`restricted file ${r.file} is not in files`, "restricted_folders");
        if (folders.has(r.folder))
          issue(`restricted folder ${r.folder} twice`, "restricted_folders");
        folders.add(r.folder);
      }
    }
    if (m.archive_standard_version === "1.0") {
      for (const k of added) if (m[k] !== undefined) issue(`${k} is a 1.1 field`, k);
      return;
    }
    for (const k of added) if (m[k] === undefined) issue(`${k} is required in 1.1`, k);
    if (m.kind === undefined || m.snapshot_at === undefined || m.chain_seq === undefined) return;
    if (Date.parse(m.snapshot_at) < Date.parse(m.as_of))
      issue("snapshot_at is before as_of", "snapshot_at");
    if (m.kind === "FULL") {
      if (m.since !== null) issue("a full archive has no since", "since");
      if (m.chain_seq !== 0) issue("a full archive starts a chain at 0", "chain_seq");
      if (m.predecessor_pack_sha256 !== null)
        issue("a full archive has no predecessor pack", "predecessor_pack_sha256");
      if (m.window_overlap_seconds !== 0)
        issue("a full archive has no window", "window_overlap_seconds");
      return;
    }
    if (!m.since || Date.parse(m.since) >= Date.parse(m.as_of))
      issue("an incremental's since is before its as_of", "since");
    if (m.chain_seq < 1) issue("an incremental follows its predecessor", "chain_seq");
    if (!m.predecessor_archive_id)
      issue("an incremental names its predecessor", "predecessor_archive_id");
    if (!m.predecessor_pack_sha256)
      issue("an incremental names its predecessor's pack", "predecessor_pack_sha256");
  });
export type ArchiveManifestV1 = z.infer<typeof ArchiveManifestV1>;
