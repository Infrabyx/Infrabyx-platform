// A sealed bundle of files (Finbyx PR-FBX-105; IPB-01-29, IPB-02-51; R1-D-612; guide §7me): files a
// tenant keeps in STORAGE, together in one ZIP with a manifest that gives each one's SHA-256, signed
// through KMS with the export-signing key, and stored write-once under a retention date that the
// caller names. The layout is an archive's, so the verifier inside (and `infrabyx-export verify`)
// checks it offline.
//   * Nothing is left out: one file that is missing, changed, another tenant's, in quarantine or in
//     a compartment refuses the bundle, with the list.
//   * A run repeated with the same `bundleId` and content answers the bundle already stored.
//   * The lock cannot be lifted by anyone before the date, so only the classes meant for it are
//     accepted (`REGULATED`, `AUDIT`), and a date further than `maxYears` is taken for a mistake.
import { readFileSync } from "node:fs";
import { IpbError } from "@infrabyx/contracts/errors";
import { isValidStorageKey, type StoragePort } from "@infrabyx/contracts/ports";
import { canonicalize, sha256Hex, signDetachedJws } from "@infrabyx/crypto";
import { START, VERIFY_DIR, type ArchiveSigner } from "./archive.js";
import {
  ATTACHMENTS_DEFAULT_MAX_BYTES,
  collectAttachments,
  readAttachments,
  segment,
} from "./attachments.js";
import { readZip, writeZip } from "./zip.js";

export const BUNDLE_FORMAT = "infrabyx-file-bundle/1.0";
const FOLDER = "Files";
/** How far ahead a retention date may lie: the default, and the most `maxYears` may allow. */
export const BUNDLE_MAX_YEARS = { default: 10, max: 30 } as const;

export interface BundleFile {
  /** The product's id of the file; it names the file's folder in the bundle. */
  id: string;
  storageKey: string;
  /** As recorded when the file was accepted: the bytes must still match it. */
  sha256: string;
  name: string;
}

export interface BundleOptions {
  storage: StoragePort;
  /** `kmsArchiveSigner(kms, keyId)`: the platform's export-signing key. */
  signer: ArchiveSigner;
  tenantId: string;
  /** A ULID that the product keeps: also the bundle's name in STORAGE. The same id is the same bundle. */
  bundleId: string;
  product: string;
  release: string;
  /** What the bundle is, for whoever opens it: plain words, no personal data. */
  title: string;
  files: readonly BundleFile[];
  /** `tenant/<tenant id>/<module>`. */
  outputPrefix: string;
  /** When the bundle was made, fixed by the caller, so that a repeated run gives the same one. */
  createdAt: Date;
  /** Until when nobody can delete or replace it. It cannot be shortened afterwards. */
  retainUntil: Date;
  /** Default `REGULATED`. */
  bucketClass?: "REGULATED" | "AUDIT";
  /** The furthest retention date accepted, in years from `createdAt` (default 10, at most 30). */
  maxYears?: number;
  /** The files' size together (default 256 MiB, at most 1 GiB): they are held in memory. */
  maxBytes?: number;
  /** Called between files, so that a long run keeps its lease. */
  tick?: () => Promise<void>;
}

export interface SealedBundle {
  storageKey: string;
  sha256: string;
  bytes: number;
  /** SHA-256 of `manifest.json`: what to record in the ledger. */
  manifestSha256: string;
  retainUntil: string;
  files: number;
  /** It was stored by an earlier run of the same bundle. */
  existing: boolean;
}

const refused = (reason: string, detail: string, meta: Record<string, unknown> = {}) =>
  new IpbError("IPB-EXP-002", { detail, meta: { reason, ...meta } });
const json = (v: unknown) => Buffer.from(`${JSON.stringify(v, null, 2)}\n`, "utf8");

export async function sealBundle(o: BundleOptions): Promise<SealedBundle> {
  const storageKey = `${o.outputPrefix.replace(/\/$/, "")}/${o.bundleId}.zip`;
  if (!isValidStorageKey(storageKey) || !storageKey.startsWith(`tenant/${o.tenantId}/`))
    throw refused("output_prefix_invalid", "the bundle goes under the tenant's own prefix");
  const bucketClass = o.bucketClass ?? "REGULATED";
  if (bucketClass !== "REGULATED" && bucketClass !== "AUDIT")
    throw refused("class_invalid", "a bundle under a lock is REGULATED or AUDIT");
  const years = Math.min(o.maxYears ?? BUNDLE_MAX_YEARS.default, BUNDLE_MAX_YEARS.max);
  const latest = new Date(o.createdAt);
  latest.setUTCFullYear(latest.getUTCFullYear() + years);
  if (!(o.retainUntil > o.createdAt) || !(o.retainUntil <= latest))
    throw refused("retention_invalid", `retainUntil is after createdAt, by at most ${years} years`);
  if (!o.files.length) throw refused("empty", "a bundle has at least one file");
  if (new Set(o.files.map((f) => f.id)).size !== o.files.length)
    throw refused("duplicate_id", "two files have the same id");
  const title = o.title.replace(/\s+/g, " ").trim();
  if (!title || title.length > 200)
    throw refused("title_invalid", "a title of 1 to 200 characters");

  const root = segment(o.bundleId, 60);
  const found = await collectAttachments({
    storage: o.storage,
    tenantId: o.tenantId,
    root,
    sets: [
      {
        dataset: "file",
        folder: FOLDER,
        files: o.files.map((f) => ({
          recordId: f.id,
          key: f.storageKey,
          sha256: f.sha256,
          name: f.name,
        })),
      },
    ],
    maxBytes: o.maxBytes ?? ATTACHMENTS_DEFAULT_MAX_BYTES,
    ...(o.tick ? { tick: o.tick } : {}),
  });
  if (found.leftOut.length)
    throw refused("files_unusable", `${found.leftOut.length} file(s) cannot be sealed`, {
      files: found.leftOut.map((f) => ({ id: f.recordId, reason: f.reason })),
    });

  const out = new Map<string, Buffer>();
  const put = (path: string, b: string | Buffer) =>
    out.set(path, typeof b === "string" ? Buffer.from(b, "utf8") : b);
  put(`${START}/verify/export-signing-key.jwk.json`, json(o.signer.publicJwk));
  for (const f of ["verify.mjs", "LICENSE.txt"])
    put(`${START}/verify/${f}`, readFileSync(new URL(f, VERIFY_DIR)));
  put(
    `${START}/README.txt`,
    [
      title,
      "",
      `${found.files.length} file(s) in the folder "${FOLDER}", sealed on ${o.createdAt.toISOString()}.`,
      `Kept until ${o.retainUntil.toISOString()}; until then nobody can change or delete this bundle.`,
      "manifest.json gives the SHA-256 of every file and is signed (manifest.json.jws).",
      "",
      `To check it, with Node.js 20 or later:  node "${START}/verify/verify.mjs"`,
      `Public key fingerprint (SHA-256 of the JWK in JCS form): ${sha256Hex(canonicalize(o.signer.publicJwk))}`,
      "",
    ].join("\r\n"),
  );
  const entries = [
    ...[...out].map(([path, b]) => ({ path, bytes: b.length, sha256: sha256Hex(b) })),
    ...found.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256, id: f.recordId })),
  ].sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifestBytes = json({
    format: BUNDLE_FORMAT,
    archive_id: o.bundleId,
    title,
    producer: { product: o.product, release: o.release },
    tenant_id: o.tenantId,
    as_of: o.createdAt.toISOString(),
    retain_until: o.retainUntil.toISOString(),
    control_totals: { files: found.files.length },
    files: entries,
    pack_sha256: sha256Hex(
      entries
        .map((e) => `${e.path} ${e.sha256}\n`)
        .sort()
        .join(""),
    ),
    signature: { file: "manifest.json.jws", alg: "ES256", kid: o.signer.kid },
  });
  const manifestSha256 = sha256Hex(manifestBytes);
  const answer = (zip: Uint8Array, retainUntil: string, existing: boolean): SealedBundle => ({
    storageKey,
    sha256: sha256Hex(zip),
    bytes: zip.byteLength,
    manifestSha256,
    retainUntil,
    files: found.files.length,
    existing,
  });

  for (const [path, b] of await readAttachments(o.storage, found, o.tick)) out.set(path, b);
  const jws = await signDetachedJws({
    payload: manifestBytes,
    kid: o.signer.kid,
    sign: o.signer.sign,
    cty: "application/json",
  });
  put(`${START}/manifest.json`, manifestBytes);
  put(`${START}/manifest.json.jws`, `${jws}\n`);
  const zip = writeZip(new Map([...out].map(([p, b]) => [`${root}/${p}`, b] as const)), {
    entryTime: o.createdAt,
  });
  try {
    await o.storage.putWithRetention(storageKey, zip, o.retainUntil, {
      contentType: "application/zip",
      bucketClass,
      sha256: sha256Hex(zip),
    });
  } catch (e) {
    // Written once: an earlier run may have stored this very bundle (its signature differs).
    if ((e as { code?: unknown } | null)?.code !== "IPB-STOR-003") throw e;
    const was = await o.storage.get(storageKey);
    const same = readZip(was.body).get(`${root}/${START}/manifest.json`)?.equals(manifestBytes);
    if (!same || !was.retainUntil || new Date(was.retainUntil) < o.retainUntil)
      throw refused("bundle_exists", "another bundle is stored under this id");
    return answer(was.body, was.retainUntil, true);
  }
  return answer(zip, o.retainUntil.toISOString(), false);
}
