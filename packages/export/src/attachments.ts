// The files a product's records keep in STORAGE, carried beside the tables (LawDocs PR-LD-25;
// R1-D-605), and the opening of values kept sealed (PR-LD-27, PR-OH-35). A file is left out, never
// dropped in silence: `00 Start Here/files-left-out.csv` lists each with its reason. One that
// belongs to another tenant, is in quarantine or in a separately keyed compartment never goes in.
import type { KmsPort, StoragePort } from "@infrabyx/contracts/ports";
import { isStorageIntegrityError, isValidStorageKey } from "@infrabyx/contracts/ports";
import { FIELD_ALG, sha256Hex, type SealedField } from "@infrabyx/crypto";
import { tenantFieldKeyId, type FieldCrypto } from "@infrabyx/tenancy";
import type { ColumnInfo, DatasetInput } from "./archive.js";
import { toCsv } from "./csv.js";

/** Files one archive carries at most, and their size together (the archive is built in memory). */
export const ATTACHMENTS_MAX_FILES = 20_000;
export const ATTACHMENTS_DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
export const ATTACHMENTS_LIMIT_BYTES = 1024 * 1024 * 1024;

/** A row's file, as the snapshot read it. */
export interface StoredFile {
  recordId: string;
  key: string;
  sha256: string | null;
  name: string | null;
}

export const LEFT_OUT_REASONS = {
  missing: "the file is no longer in storage",
  changed: "the file differs from the SHA-256 its record holds",
  not_ours: "the record does not point to a file of this workspace",
  quarantined: "the file is in quarantine",
  compartment: "the file is kept in a separately keyed compartment",
  too_many: "the archive already carries as many files, or as many bytes, as it may",
} as const;
export type LeftOutReason = keyof typeof LEFT_OUT_REASONS;

export interface Attachment {
  dataset: string;
  recordId: string;
  folder: string;
  path: string;
  /** Where STORAGE keeps it; never written into the archive. */
  key: string;
  bytes: number;
  sha256: string;
}
export interface LeftOut {
  dataset: string;
  recordId: string;
  name: string | null;
  reason: LeftOutReason;
}
export interface Attachments {
  files: readonly Attachment[];
  leftOut: readonly LeftOut[];
}

export const leftOutCsv = (rows: readonly LeftOut[]): string | Buffer =>
  toCsv(
    ["dataset", "record_id", "name", "reason", "meaning"],
    rows.map((r) => ({
      dataset: r.dataset,
      record_id: r.recordId,
      name: r.name ?? "",
      reason: r.reason,
      meaning: LEFT_OUT_REASONS[r.reason],
    })),
  );

const MEDIA: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
};
export const attachmentMediaType = (path: string): string =>
  MEDIA[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

/** Characters that steer how a name is shown (bidirectional controls, zero width) or break it. */
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** One plain path segment of at most `max` characters that keeps its extension. */
export function segment(name: string, max: number): string {
  let s = name
    .normalize("NFC")
    .replace(UNSEEN, "")
    .replace(/[\\/:*?"<>|]/g, " ")
    // A strict reader takes ".." anywhere in a name for a way out of the folder, and refuses the ZIP.
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  if (!s) s = "Unnamed";
  if (RESERVED.test(s)) s = `_${s}`;
  if (s.length <= max) return s;
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(s)?.[0] ?? "";
  const stem = [...s.slice(0, s.length - ext.length)];
  let out = "";
  for (const ch of stem) {
    if (out.length + ch.length + ext.length > max) break;
    out += ch;
  }
  return `${out.trimEnd()}${ext}`;
}

/** Whether STORAGE still has the object: a failed read of one that is there is tried again. */
async function gone(storage: StoragePort, key: string): Promise<boolean> {
  return !(await storage.list(key)).keys.includes(key);
}

export interface CollectOptions {
  storage: StoragePort;
  tenantId: string;
  /** The archive's root folder name, for the length of each path. */
  root: string;
  sets: ReadonlyArray<{ dataset: string; folder: string; files: readonly StoredFile[] }>;
  maxBytes?: number;
  /** Called between files, so that a long run keeps its lease. */
  tick?: () => Promise<void>;
}

/** Read every file once: which go into the archive, under which path, and which are left out. */
export async function collectAttachments(o: CollectOptions): Promise<Attachments> {
  const files: Attachment[] = [];
  const leftOut: LeftOut[] = [];
  const used = new Set<string>();
  const maxBytes = Math.min(o.maxBytes ?? ATTACHMENTS_DEFAULT_MAX_BYTES, ATTACHMENTS_LIMIT_BYTES);
  let bytes = 0;
  for (const set of o.sets) {
    const rows = [...set.files].sort((a, b) =>
      a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0,
    );
    for (const f of rows) {
      await o.tick?.();
      const out = (reason: LeftOutReason) =>
        leftOut.push({ dataset: set.dataset, recordId: f.recordId, name: f.name, reason });
      const [, tenant, module] = f.key.split("/");
      // The service reads STORAGE with its own rights, so the key itself must be the tenant's. An
      // archive or a staged part is not a record's file.
      if (
        !isValidStorageKey(f.key) ||
        tenant !== o.tenantId ||
        module === "export" ||
        module === "export_stage"
      ) {
        out("not_ours");
        continue;
      }
      if (files.length >= ATTACHMENTS_MAX_FILES || bytes >= maxBytes) {
        out("too_many");
        continue;
      }
      let got;
      try {
        got = await o.storage.get(f.key);
      } catch (e) {
        if (isStorageIntegrityError(e)) {
          out("changed");
          continue;
        }
        if (!(await gone(o.storage, f.key))) throw e;
        out("missing");
        continue;
      }
      if (got.meta.bucketClass === "QUARANTINE") {
        out("quarantined");
        continue;
      }
      if (got.meta.compartment) {
        out("compartment");
        continue;
      }
      const sha256 = sha256Hex(got.body);
      if (f.sha256 !== null && f.sha256 !== sha256) {
        out("changed");
        continue;
      }
      if (bytes + got.body.byteLength > maxBytes) {
        out("too_many");
        continue;
      }
      bytes += got.body.byteLength;
      const id = segment(f.recordId, 40);
      const room = 240 - `${o.root}/${set.folder}/${id}/`.length - 4;
      const base = segment(f.name ?? f.key.slice(f.key.lastIndexOf("/") + 1), Math.min(80, room));
      let path = `${set.folder}/${id}/${base}`;
      for (let n = 2; used.has(path.toLowerCase()); n++) path = `${set.folder}/${id}/${n} ${base}`;
      used.add(path.toLowerCase());
      files.push({
        dataset: set.dataset,
        recordId: f.recordId,
        folder: set.folder,
        path,
        key: f.key,
        bytes: got.body.byteLength,
        sha256,
      });
    }
  }
  return { files, leftOut };
}

/** Read the packaged files again for the ZIP; each must still be what the signed manifest says. */
export async function readAttachments(
  storage: StoragePort,
  a: Attachments,
  tick?: () => Promise<void>,
): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const f of a.files) {
    await tick?.();
    const b = Buffer.from((await storage.get(f.key)).body);
    if (sha256Hex(b) !== f.sha256) throw new Error("a file changed while the archive was made");
    out.set(f.path, b);
  }
  return out;
}

/** One sealed value to open: where it is kept, and the value as the database holds it. */
export interface SealedValue {
  tenantId: string;
  dataset: string;
  /** `<schema>.<table>`. */
  source: string;
  column: string;
  rowId: string;
  value: unknown;
  /** The map's `keyIdColumn`; null when the map names none or the row holds none. */
  keyId: string | null;
}
/** Opens one value and answers its text. It throws when it cannot: nothing is left out in silence. */
export type OpenSealed = (v: SealedValue) => Promise<string>;

/**
 * An `openSealed` over the platform's field encryption: `cryptoFor` answers a tenant's own, e.g.
 * `(t) => fieldCryptoForTenant(kms, t)`, or `tenantKeys.crypto` where tenants may have a key of their
 * own, since one worker serves many tenants. `table` answers the
 * table name a value was sealed under, when that is not `<schema>.<table>`.
 */
export function fieldOpener(
  cryptoFor: (
    tenantId: string,
  ) => Pick<FieldCrypto, "decryptFieldText"> | Promise<Pick<FieldCrypto, "decryptFieldText">>,
  kms: Pick<KmsPort, "descriptor">,
  table: (v: SealedValue) => string = (v) => v.source,
): OpenSealed {
  // One tenant's at a time, so that its unwrapped keys are kept for the length of an export only.
  let at: { tenantId: string; crypto: Pick<FieldCrypto, "decryptFieldText"> } | undefined;
  return async (v) => {
    if (at?.tenantId !== v.tenantId)
      at = { tenantId: v.tenantId, crypto: await cryptoFor(v.tenantId) };
    const { crypto } = at;
    if (!(v.value instanceof Uint8Array)) throw new Error("the sealed value is not binary");
    const sealed: SealedField = {
      enc: v.value,
      keyId: v.keyId ?? tenantFieldKeyId(kms, v.tenantId),
      alg: FIELD_ALG,
    };
    return crypto.decryptFieldText(v.tenantId, sealed, {
      table: table(v),
      column: v.column,
      rowId: v.rowId,
    });
  };
}

const OPEN_AT_ONCE = 16;

/** Open a dataset's sealed values: each becomes a field of its own, and no `#` column stays. */
export async function openDataset(
  d: DatasetInput,
  o: { tenantId: string; idField: string; open?: OpenSealed; tick?: () => Promise<void> },
): Promise<DatasetInput> {
  const sealed = d.sealed ?? [];
  if (!sealed.length && !d.files) return d;
  if (sealed.length && !o.open) throw new Error("no openSealed is configured");
  const rows: Array<Record<string, unknown>> = [];
  for (let at = 0; at < d.rows.length; at += OPEN_AT_ONCE) {
    await o.tick?.();
    rows.push(
      ...(await Promise.all(
        d.rows.slice(at, at + OPEN_AT_ONCE).map(async (r) => {
          const row = Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("#")));
          for (const [i, s] of sealed.entries()) {
            const value = r[`#s${i}`];
            if (value === null || value === undefined) {
              row[s.field] = null;
              continue;
            }
            const keyId = r[`#k${i}`];
            const text = await (o.open as OpenSealed)({
              tenantId: o.tenantId,
              dataset: d.name,
              source: d.source,
              column: s.column,
              rowId: String(r[o.idField]),
              value,
              keyId: typeof keyId === "string" ? keyId : null,
            });
            if (typeof text !== "string") throw new Error("openSealed answered no text");
            row[s.field] = s.as === "json" ? (JSON.parse(text) as unknown) : text;
          }
          return row;
        }),
      )),
    );
  }
  const { sealed: _sealed, files: _files, ...rest } = d;
  const columns: ColumnInfo[] = [
    ...d.columns,
    ...sealed.map((s) => ({
      name: s.field,
      pgType: s.as === "json" ? "jsonb" : "text",
      nullable: true,
      dataClass: s.dataClass,
      openedFrom: s.column,
    })),
  ];
  return { ...rest, columns, rows };
}
