# R1 plan — batch 59: export folder profiles, restricted inner archives, delivery to a storage target and archive retention (PR-FBX-903), and the `STORAGE_TARGET` port (PR-FBX-904)

Status: **proposed, 12 Dec 2026 (fifty-eighth session); waits for the owner (question #269).** No code is written until the
owner approves. Owner answers #257 and #258 (10 Dec 2026, R1-D-422) set the direction; this plan fills in the rest, and
four of its decisions are on the locked list (cryptography, approval policy, data retention, regulatory submission).

## 1. The requests

- **PR-FBX-903 (`export`; IPB-EXP-001, -002, -006):** product folder profiles; restricted folders as separately encrypted
  inner archives with a second approver; delivery to a `StorageTarget`; a tenant-set archive retention. FinbyxCl renders
  behind the same port and delivers by download meanwhile.
- **PR-FBX-904 (`connectors`; IPB-01; Ecosystem Spec §12.2):** a `StorageTarget` SPI (`describe`, `verifyResidency`,
  `testWrite`, `put`, `head`, `list`, `retentionInfo`, `healthCheck`) for S3, Azure Blob, GCS, SharePoint or OneDrive,
  Google Drive, SFTP and an outbound-only agent, with fakes.
- **Owner #257:** restricted folders as inner archives under AES-256-GCM with a per-tenant KMS data key, on the existing
  KMS port; releasing the key needs a second approver (maker-checker), and every release is audited.
- **Owner #258:** an ADR and a delivery port, **SFTP the reference adapter** and object storage (S3) the alternative, both
  tested against local fakes, no account opened. Delivery to a regulator or bureau is a regulatory submission on the
  locked list: always started by a person under maker-checker, never automatically or by an agent; RBI portal returns
  stay download-and-upload by a person; download stays available in every case.

## 2. What exists

- `export` refuses any `restricted` folder (`IPB-EXP-001`) and any destination but `download` (`IPB-EXP-002`). One folder
  profile, `platform_reference_v1` (`00 Start Here`, `01 Data`, `02 Audit Trail`, `changes`, `reversals`), is a constant
  in `archive.ts`; the map's dataset paths name the folders. The manifest writes `restricted: "N"`. Events already carry
  `destination_type` and `folder_profile` as strings.
- Archives are a plain STORAGE `put` (CONFIDENTIAL class), kept `ARCHIVE_AVAILABLE_DAYS = 30` (a constant), then deleted by
  `sweep()` and recorded in `export.archive_deletion` (`IPB-EXP-006` after that). No retention setting exists for
  archives; `int.storage.retention.tenant_override_days` (TENANT, ORG_OWNER, R5, tighten only) is the nearest.
- KMS: `generateDataKey(keyId, aad)` with the C-14 context `{tenant_id, purpose}`; `KMS_PURPOSES` is `field`, `health`,
  `workflow`; `FieldEnvelope` and `fieldCryptoForTenant` already wrap per-tenant data keys.
- FILE_TRANSFER (ADR-0014): `SftpFileTransfer` (pinned host key, Ed25519 client key, IN allow-list, off by default) with
  `list`, `get`, `put` (`ifAbsent`), 256 MiB cap. STORAGE: S3 and MinIO adapters with `putWithRetention`,
  `retentionOf`. Neither has `head`, `describe`, an active residency check or a canary write.
- `StorageTargetConnected` and the portability events exist (PR-FBX-905).

## 3. Approach

Two PRs, released together in batch 59's version PR: **59a** the port (PR-FBX-904), **59b** the export (PR-FBX-903).

1. **The `STORAGE_TARGET` port (ADR-0020; platform request for the IPB-01 row).** `describe()` (provider, region, classes
   allowed, write-once support), `verifyResidency()` (asks the provider for the bucket or host's region and refuses
   anything not `IN`, or not verifiable), `testWrite()` (a canary object written, read back by `head`, removed where the
   target allows), `put(stream, path, sha256, { writeOnce, retainUntil, dataClass })` (resumable where the provider is;
   a class the target does not allow is refused before upload; the SHA-256 is checked after), `head(path)`,
   `list(prefix)`, `retentionInfo(path?)`, `healthCheck()`. Adapters: **`sftp` (reference)**, built on the FILE_TRANSFER
   SFTP client's transport rules (pinned host key, Ed25519, IN allow-list); **`s3` (alternative)**, object lock
   (compliance mode) for write-once, kept green against MinIO in CI; `FakeStorageTarget` in `fakes`; contract cases in
   `testing`. All adapters off (`int.storage_target.<adapter>.enabled` false) and unproven. Azure Blob, GCS,
   SharePoint/OneDrive, Google Drive and the outbound agent wait until a product names a tenant that needs one (#258).
2. **Targets a tenant registers (`export.storage_target`, migration `export` 0006).** A target holds the adapter, its
   non-secret settings and a SECRETS reference for the credential (never the credential), its `purpose`
   (`TENANT_ARCHIVE` or `REGULATORY_SUBMISSION`), the classes it may receive, and the residency and canary results.
   Registration is an R3 request (ORG_OWNER checks) that runs `verifyResidency` and `testWrite` before the target is
   `ACTIVE` and emits `StorageTargetConnected`; residency is re-verified weekly and before every full-tenant export.
3. **Delivery.** `request` and `submit` take `destination: { targetId }` beside `download`. Download stays available for
   every archive. Delivery to a `TENANT_ARCHIVE` target follows the job's own approval. Delivery to a
   `REGULATORY_SUBMISSION` target is a separate R3 action, `export.delivery.regulatory`: started only by a signed-in
   person (an agent or a schedule is refused, `IPB-EXP-014`), approved by another person, never automatic. Every
   delivery is ledgered with the archive's SHA-256 and the target's `head` result.
4. **Folder profiles.** A `FolderProfile` registry in `export`: a profile names its folders in order and maps each dataset
   to one; `platform_reference_v1` stays the default. A product registers its own (`finbyx_tenant_v1`, folders 01 to 14
   of DP1.2) in code with its export map; the profile id is signed into the manifest. A tenant's own renames
   (`folder_policy`) wait until a product asks.
5. **Restricted folders (owner #257).** A profile may mark a folder `restricted` with a class (`hr`, `legal`,
   `collections`). A restricted folder is written as a separate inner ZIP with its own manifest, encrypted under
   AES-256-GCM with a fresh data key from `generateDataKey(tenantKey, { tenant_id, purpose: "export" })`; the outer
   archive holds only the ciphertext, the wrapped key, the inner manifest's SHA-256 and the class. Including one needs
   the requester to hold `export.restricted.<class>` and a second approver who is not the maker (`IPB-EXP-001` otherwise).
   **Releasing the key** is its own R3 action, `export.restricted.release_key`: another person approves; once executed,
   the requester receives the data key once (base64url), and the release is ledgered with the archive id, the class and
   the inner manifest's SHA-256. The offline verifier checks the outer archive without the key and opens the inner one
   with `--key`.
6. **Archive retention (tenant-set).** A TENANT setting `dat.export.archive_retention_days` (default 30, the current value),
   changed only through the settings engine's maker-checker by ORG_OWNER. Archives in the platform's storage are written
   with `putWithRetention` for that period; `sweep()` deletes them after it. Delivered copies follow the target's own
   lock (`retainUntil`), set from the archive's longest retention class.

## 4. Interfaces

```ts
// @infrabyx/contracts (minor)
type StorageTargetPurpose = "TENANT_ARCHIVE" | "REGULATORY_SUBMISSION";
interface StorageTargetPort {
  describe(): Promise<StorageTargetDescription>; // provider, region, classes, writeOnce
  verifyResidency(): Promise<{ ok: boolean; region: string | null; reason?: string }>;
  testWrite(): Promise<{ ok: boolean; path: string; sha256: string }>;
  put(
    body: AsyncIterable<Uint8Array> | Uint8Array,
    path: string,
    sha256: string,
    o: { writeOnce: boolean; retainUntil?: Date; dataClass: DataClass },
  ): Promise<StorageTargetObject>;
  head(path: string): Promise<StorageTargetObject | null>; // size, sha256, retainUntil
  list(prefix: string, o?: { limit?: number }): Promise<StorageTargetObject[]>;
  retentionInfo(
    path?: string,
  ): Promise<{ mode: "NONE" | "GOVERNANCE" | "COMPLIANCE"; retainUntil?: Date }>;
  healthCheck(): Promise<PortHealth>;
}
// KMS_PURPOSES gains "export".  IPB-EXP-013 (target not active or residency unverified), IPB-EXP-014 (regulatory
// delivery not started by a person), IPB-EXP-015 (restricted key release refused).

// @infrabyx/export (minor)
interface FolderProfile {
  id: string;
  folders: { name: string; restricted?: "hr" | "legal" | "collections" }[];
}
interface ExportRequest {
  /* as today */ restricted?: readonly string[];
  destination?: "download" | { targetId: string };
}
class ExportService {
  registerTarget(ctx, t): Promise<{ approvalId: string }>;
  deliver(ctx, archiveId, targetId): Promise<{ approvalId?: string; deliveryId?: string }>;
  requestKeyRelease(ctx, archiveId, folder): Promise<{ approvalId: string }>;
  releasedKey(ctx, approvalId): Promise<{ key: string }>; // once
}
```

Migration `export` 0006 (additive): `storage_target`, `delivery`, `restricted_folder` (archive, class, wrapped key, key id,
inner SHA-256), `key_release`; all tenant-scoped with forced RLS. `connectors`, `fakes`, `testing`, `config` minors for
the port.

## 5. Tests (IPB-09 required checks)

- `STORAGE_TARGET` contract cases against the fake, the SFTP adapter (against a local SFTP server in CI) and S3 (MinIO):
  residency refusal, canary, write-once, class refusal before upload, SHA-256 mismatch, resumable put.
- `export` integration: a product profile's folders; a restricted folder encrypted, the outer archive verifiable without
  the key, the inner one only with it; inclusion and key release each refused to the maker and to an agent; delivery to
  a fake target, the regulatory purpose refused without a person; retention setting honoured by `sweep()`.
- Golden archive `REF-EXPORT-1.9` with one restricted folder.

## 6. Owner decisions needed (defaults proposed; each reversible in a minor)

1. **Spec difference (cryptography, locked list):** Ecosystem Spec §12.1 has restricted archives under a per-archive
   password delivered out of band; #257 chose a per-tenant KMS data key. **Proposed:** follow #257 (a fresh data key per
   inner archive, wrapped by the tenant's KMS key, purpose `export`) and raise the spec change as a platform request.
2. **Who approves restricted folders (approval policy, locked list):** the spec names HR head or General Counsel plus the
   DPO. **Proposed:** the requester holds `export.restricted.<class>`; one checker who holds the same permission or is
   ORG_OWNER, never the maker, approves inclusion; key release is a second, separate R3 approval by another person. A
   product can require a named function (`checkerFunctions`) per class.
3. **How the key is released (cryptography):** **Proposed:** once, as the raw 32-byte data key in base64url to the
   requester's signed-in session, never stored after; the release and its SHA-256 fingerprint are ledgered.
4. **Archive retention (data retention, locked list):** **Proposed:** a TENANT setting, 30 days by default, between 7 and
   3,650 days, changed by ORG_OWNER under maker-checker; shortening applies only to archives created afterwards.
5. **Regulatory delivery (locked list):** **Proposed:** a target's purpose is set at registration and cannot change;
   delivery to a `REGULATORY_SUBMISSION` target is always a person's R3 request with a second person's approval; no
   schedule, retry or agent may start one.
6. **Adapters now:** **Proposed:** SFTP (reference) and S3 (alternative) only, both off and unproven; the others wait
   for a named tenant need.

## 7. Release and docs

ADR-0020; a platform request for the IPB-01 `STORAGE_TARGET` row and the §12.1 change; threat model sections for the
port and for restricted archives; guide sections; decision fragment; batch 59's version PR after both PRs.

## 8. Exit

Both PRs green on every required check, the `STORAGE_TARGET` legs included; released in one version PR.
