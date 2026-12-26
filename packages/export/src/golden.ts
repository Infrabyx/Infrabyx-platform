// The golden archive (IPB-09-35, PL3 plan §7.4, A-10): the demo tenant exported with the run-time
// values normalised, so a PR's export can be compared byte for byte with the archive of the last
// release. The platform's golden archive is a committed fixture under `golden/<map version>/`
// (synthetic data only); products keep theirs the same way until the AUDIT bucket exists.
import type { ExportMap } from "@infrabyx/contracts/export";
import type { MutationKernel } from "@infrabyx/contracts/kernel";
import type { RestrictedFolderClass } from "@infrabyx/contracts/export";
import { buildArchive, type ArchiveSigner, type BuiltArchive } from "./archive.js";
import { openDataset, type OpenSealed } from "./attachments.js";
import type { FolderProfile } from "./profiles.js";
import { exportWorkerContext } from "./service.js";
import { entitiesFor, readSnapshot } from "./snapshot.js";

export async function goldenArchive(o: {
  kernel: MutationKernel;
  map: ExportMap;
  signer: ArchiveSigner;
  tenantId: string;
  product: string;
  /** A folder profile (PR-FBX-903); its restricted folders get a key of zeros, never written. */
  profile?: FolderProfile;
  /** Needed when the map `opens` a column, as for the export service (PR-LD-49). */
  openSealed?: OpenSealed;
}): Promise<BuiltArchive> {
  // A normalised archive holds the inner archive's hash in place of its ciphertext, so the key
  // only needs to be the right length.
  const restrictedKeys = new Map<RestrictedFolderClass, Uint8Array>(
    (o.profile?.folders ?? []).flatMap((f) =>
      f.restricted ? [[f.restricted, new Uint8Array(32)] as const] : [],
    ),
  );
  const scope = { type: "FULL_TENANT" as const, ref: null };
  const ctx = exportWorkerContext(o.tenantId);
  const snap = await readSnapshot(o.kernel, ctx, o.map, entitiesFor(o.map, scope));
  const datasets = [];
  for (const d of snap.datasets)
    datasets.push(
      await openDataset(d, {
        tenantId: o.tenantId,
        idField: o.map.entities[d.name]?.id ?? "id",
        ...(o.openSealed ? { open: o.openSealed } : {}),
      }),
    );
  return buildArchive({
    map: o.map,
    archiveId: "arc_00000000000000000000000000",
    tenantId: o.tenantId,
    ownerName: snap.ownerName,
    product: o.product,
    release: "normalised",
    scope,
    requester: "normalised",
    approvers: [],
    asOf: snap.asOf,
    predecessorArchiveId: null,
    datasets,
    relationships: snap.relationships,
    signer: o.signer,
    normalise: true,
    ...(o.profile ? { profile: o.profile, restrictedKeys } : {}),
    // Standard 1.1, as the export service writes it (PR-FBX-913): a full archive starting a chain.
    chain: {
      kind: "FULL",
      since: null,
      snapshotAt: snap.snapshotAt,
      chainSeq: 0,
      predecessorPackSha256: null,
      windowOverlapSeconds: 0,
    },
  });
}
