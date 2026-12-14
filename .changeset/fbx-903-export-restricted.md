---
"@infrabyx/export": minor
"@infrabyx/contracts": minor
"@infrabyx/config": minor
---

Folder profiles, restricted folders, delivery to a tenant's storage and archive retention (PR-FBX-903; R1-D-441, R1-D-443). `export`: `defineFolderProfile` and `PLATFORM_REFERENCE_V1`; restricted folders (`hr`, `legal`, `collections`) asked through `submit` by a holder of `FN:EXPORT_RESTRICTED_<CLASS>`, approved by another holder or an ORG_OWNER, sealed with AES-256-GCM under a fresh data key wrapped by the tenant's KMS key; `requestKeyRelease`, `decideKeyRelease` and `releaseKey` (once, to the requester); `registerTarget`, `decideTarget`, `activateTarget`, `disableTarget`, `listTargets`; `destination: { targetId }`, `deliverArchive`, `decideDelivery`, `completeDelivery`, `getDelivery`; options `profile`, `kms`, `restrictedKeyId`, `storageTargets`, `archiveRetentionDays`; map `REF-EXPORT-1.9`, whose verifier opens a restricted folder with `--key` and `--out`; migration `0006_targets_restricted.sql`. `contracts`: KMS purpose `export`; `RESTRICTED_FOLDER_CLASSES` and `restricted_folders` in the archive manifest; `IPB-EXP-013` to `IPB-EXP-015`. `config`: `dat.export.archive_retention_days` (TENANT, 7 to 3,650, default 30).

export_map: REF-EXPORT-1.9

Customer note: an archive may now hold restricted folders (HR, legal, collections), each sealed so that only the person
who asked for it can open it, with a key released once after another person approves. The offline verifier opens one
with `--key` and `--out`. Archives can also be delivered to your own storage once it is registered and approved.
