# ADR-0020 — Register the STORAGE_TARGET port

- **Status:** Accepted — Finbyx PR-FBX-904, planned in `docs/phases/R1-fbx-903-904-plan.md` (R1-D-437) and approved by the owner on 13 Dec 2026 with all its defaults (owner question #269, R1-D-441), after owner answer #258 (10 Dec 2026, R1-D-422: SFTP the reference, S3 the alternative); built in R1-D-442; no tenant target used, no account opened
- **Date:** 2026-12-14
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-01 §01.4.4.0 (port registration), §01.4.4.1 (common conventions), §01.4.13 (exit), IPB-01-15, IPB-01-16, IPB-02-19 (data classes), IPB-02-43 (egress); Ecosystem Specification §12.2 (`StorageTarget`), §12.1 (archive standard); ADR-0014 (FILE_TRANSFER) for the SFTP transport

## Context

A tenant's export archive (IPB-EXP-002; Ecosystem Specification Part 12) is offered for download only. FinbyxCl asked that an archive also be delivered to storage the tenant owns (PR-FBX-903), behind a port with residency and canary checks (PR-FBX-904, §12.2 `StorageTarget`). IPB-01 has STORAGE (the platform's own buckets) and FILE_TRANSFER (a counterparty's SFTP server), but no port for a tenant's own target with residency checked before use, write-once delivery and the provider's lock. The owner chose SFTP as the reference (credit bureaus take files over SFTP) and object storage as the alternative, both tested against local servers, with no account opened (#258), and limited the build to those two (#269 (6)).

## Decision

| §01.4.4.0 item         | STORAGE_TARGET                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Interface              | `StorageTargetPort` (`describe`, `verifyResidency`, `testWrite`, `put(path, bytes, sha256, { writeOnce, retainUntil?, dataClass })`, `head`, `list`, `retentionInfo`, `health`) in `contracts/src/ports/storage-target.ts`; `prepareStorageTargetPut` holds the checks every adapter makes before anything is sent |
| Contract suite         | `storageTargetContractCases` in `testing/src/ports/storage-target.ts`                                                                                                                                                                                                                                              |
| Catalogue row          | tier 2, `int.storage_target.`; IPB-01 §01.4.4.3 row requested as PR-063                                                                                                                                                                                                                                            |
| Reference adapter      | `target-sftp`: a directory on the tenant's SFTP server through the FILE_TRANSFER `sftp` client (its own allow-list `int.storage_target.sftp.allow_hosts`), off, unproven                                                                                                                                           |
| Alternatives           | `target-s3`: the tenant's bucket in `ap-south-1` or `ap-south-2` (off, unproven; CI-green against moto); `FakeStorageTarget` (CI-green)                                                                                                                                                                            |
| Config keys            | `int.storage_target.sftp.enabled` (false), `int.storage_target.sftp.allow_hosts` (`[]`), `int.storage_target.s3.enabled` (false); each tenant's target (host, user, pins, root; or bucket, region, prefix) and the SECRETS reference of its credential are held by the export's target registration                |
| Residency / data class | `IN` only; a target receives the classes it is registered for (default CONFIDENTIAL and REGULATED), never SECRET                                                                                                                                                                                                   |

The rules every adapter keeps: the SHA-256 named with a `put` is checked against the bytes before anything is sent and against the object after (`hash_mismatch`, IPB-STOR-005); a class the target is not registered for, or SECRET, is refused before anything is sent (`data_class`, IPB-PORT-003); a write-once put never replaces an object (`exists`, IPB-STOR-003), and a target that cannot refuse an overwrite refuses write-once; `retainUntil` is honoured only by a target that locks in COMPLIANCE mode (`retention_unsupported`, IPB-STOR-004, otherwise); paths are FILE_TRANSFER's safe segments under the target's root; refusals carry fixed labels and never a host, an address, a bucket, a key or the provider's message.

Residency: `verifyResidency` answers `basis: "provider"` where the provider can say (S3's bucket location, which must be the configured Indian region) and `basis: "declared"` where it cannot (an SFTP server cannot name its country: the allow-list entry must declare `IN`, the operator's record of the tenant's signed attestation, Ecosystem Spec §12.2, and the pinned host must answer). `ok: false` (`not_in` or `unverifiable`) keeps the target unusable; the caller (`export`) checks it at registration, weekly and before every full-tenant delivery.

Write-once: SFTP's exclusive create (`EXCLUSIVE_CREATE`; SFTP never replaces a file, whatever the call asks); S3's `If-None-Match: *`, and on a bucket with Object Lock (`LOCK`) the COMPLIANCE-mode lock until `retainUntil`. The platform cannot delete on SFTP (FILE_TRANSFER has no delete), so the SFTP canary stays; the S3 canary is removed.

No new cryptography: SHA-256 (existing) and the FILE_TRANSFER SSH transport (C-29) are reused; the tenant's S3 access key is read from SECRETS by the caller and given to the adapter per call.

## Verification

`contracts` and `connectors` unit tests; the contract suite on the fake (`testing`) and, in the `port-contract` leg, on `target-sftp` against the pinned OpenSSH container and on `target-s3` against moto 5.2.4 (a bucket with Object Lock, one without and one outside India) (`pnpm --filter @infrabyx/connectors test:contract -- --port STORAGE_TARGET`); `PORT_EXIT` and the exit runbook (`target-sftp` → `target-s3`).

## Consequences

- `export` registers a tenant's target (purpose fixed at registration: `TENANT_ARCHIVE` or `REGULATORY_SUBMISSION`), checks it with `verifyResidency` and `testWrite`, and delivers archives through this port (PR-FBX-903, batch 59b).
- Azure Blob, GCS, SharePoint or OneDrive, Google Drive and an outbound-only agent are each another adapter, built when a product names a tenant that needs one (#258, #269 (6)).
- A `put` carries at most 256 MiB, as FILE_TRANSFER's; a larger archive needs a streaming put (S3 multipart), added when an archive passes it.
- When a tenant's SFTP server or bucket is first used, that adapter's `sandbox-status.json` entry changes and its flag can be turned on per environment.
