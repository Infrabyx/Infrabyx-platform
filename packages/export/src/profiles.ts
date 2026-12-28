// Folder profiles (PR-FBX-903, R1-fbx-903-904-plan §3.4; owner #269, R1-D-441). A profile names an
// archive's data folders in order and places each dataset in one of them; its id is signed into the
// manifest (`folder_profile`). `platform_reference_v1` is the default: one data folder, `01 Data`,
// and an archive written under it is byte for byte what it was before profiles existed. A product
// registers its own profile in code beside its export map. A folder may be restricted with a class
// (`hr`, `legal`, `collections`): its datasets are written to a separate inner archive under
// AES-256-GCM (see `restricted.ts`), and only when the export asks for that class.
// Fixed folders stay outside any profile: `00 Start Here`, `02 Audit Trail`, `changes` and
// `reversals`. A profile may give the audit trail a folder of its own (`auditTrail`, PR-UDF-165). A tenant's own folder names wait until a product asks for them.
import { RESTRICTED_FOLDER_CLASSES, type RestrictedFolderClass } from "@infrabyx/contracts/export";

export interface FolderProfileFolder {
  /** Plain, Windows-safe folder name, e.g. `01 Data` or `07 People`. */
  name: string;
  /** Marks the folder restricted, with its class. */
  restricted?: RestrictedFolderClass;
}

export interface FolderProfile {
  /** `[a-z][a-z0-9_]{2,63}`, e.g. `platform_reference_v1` or `finbyx_tenant_v1`. */
  id: string;
  /** Data folders in order; the first unrestricted one receives every dataset not placed. */
  folders: readonly FolderProfileFolder[];
  /** Dataset name to folder name. */
  datasets?: Readonly<Record<string, string>>;
  /** The folder of the audit trail (PR-UDF-165); default `02 Audit Trail`. */
  auditTrail?: string;
  /** Write each table as an Excel file too, beside its CSV and JSONL. */
  excel?: boolean;
  /** Write `00 Start Here/cover.pdf`. */
  cover?: boolean;
}

export const PLATFORM_REFERENCE_V1: FolderProfile = Object.freeze({
  id: "platform_reference_v1",
  folders: Object.freeze([Object.freeze({ name: "01 Data" })]),
});

/** Folder names no profile may use: the archive's fixed folders. */
export const FIXED_FOLDERS = ["00 Start Here", "02 Audit Trail", "changes", "reversals"] as const;

const PROFILE_ID = /^[a-z][a-z0-9_]{2,63}$/;
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9 ()&,._-]{0,59}$/;
const DATASET = /^[a-z][a-z0-9_]*$/;

/**
 * Check a profile and return it frozen: a valid id; 1 to 32 folders with plain, distinct names that
 * are not fixed folders; at least one unrestricted folder; at most one folder per restricted class
 * (one key release names one folder); every dataset placed in a folder of the profile.
 */
export function defineFolderProfile(p: FolderProfile): FolderProfile {
  const bad = (m: string) => new RangeError(`folder profile ${p.id}: ${m}`);
  if (!PROFILE_ID.test(p.id)) throw new RangeError("a folder profile id is [a-z][a-z0-9_]{2,63}");
  if (!p.folders.length || p.folders.length > 32) throw bad("1 to 32 folders");
  const names = new Set<string>();
  const classes = new Set<string>();
  for (const f of p.folders) {
    if (!FOLDER_NAME.test(f.name) || f.name.endsWith(" ") || f.name.endsWith("."))
      throw bad(`folder name "${f.name}" is not a plain name`);
    if ((FIXED_FOLDERS as readonly string[]).includes(f.name))
      throw bad(`${f.name} is a fixed folder`);
    if (names.has(f.name)) throw bad(`folder ${f.name} twice`);
    names.add(f.name);
    if (f.restricted !== undefined) {
      if (!(RESTRICTED_FOLDER_CLASSES as readonly string[]).includes(f.restricted))
        throw bad(`unknown restricted class ${String(f.restricted)}`);
      if (classes.has(f.restricted)) throw bad(`two folders of class ${f.restricted}`);
      classes.add(f.restricted);
    }
  }
  if (!p.folders.some((f) => f.restricted === undefined)) throw bad("no unrestricted folder");
  if (p.auditTrail !== undefined) {
    const own = p.auditTrail;
    if (!FOLDER_NAME.test(own) || own.endsWith(" ") || own.endsWith("."))
      throw bad(`folder name "${own}" is not a plain name`);
    // Windows does not tell capital letters from small ones.
    const taken = [...names, ...FIXED_FOLDERS.filter((f) => f !== "02 Audit Trail")];
    if (taken.some((n) => n.toLowerCase() === own.toLowerCase()))
      throw bad(`the audit trail cannot be in ${own}, which has another use`);
  }
  for (const [d, f] of Object.entries(p.datasets ?? {})) {
    if (!DATASET.test(d)) throw bad(`dataset name ${d}`);
    if (!names.has(f)) throw bad(`dataset ${d} is placed in ${f}, which is not a folder`);
  }
  return Object.freeze({
    id: p.id,
    folders: Object.freeze(p.folders.map((f) => Object.freeze({ ...f }))),
    ...(p.datasets ? { datasets: Object.freeze({ ...p.datasets }) } : {}),
    ...(p.auditTrail === undefined ? {} : { auditTrail: p.auditTrail }),
    ...(p.excel ? { excel: true } : {}),
    ...(p.cover ? { cover: true } : {}),
  });
}

/** The folder a dataset is written to under a profile. */
export function folderOf(p: FolderProfile, dataset: string): FolderProfileFolder {
  const placed = p.datasets?.[dataset];
  const f = placed
    ? p.folders.find((x) => x.name === placed)
    : p.folders.find((x) => x.restricted === undefined);
  if (!f) throw new RangeError(`folder profile ${p.id} has no folder for ${dataset}`);
  return f;
}

/** The restricted classes a profile can hold, in folder order. */
export function restrictedClassesOf(p: FolderProfile): RestrictedFolderClass[] {
  return p.folders.flatMap((f) => (f.restricted ? [f.restricted] : []));
}
