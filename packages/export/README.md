# @infrabyx/export

Tenant exports to the Ecosystem §12.1 archive standard (`archive_standard_version` 1.1 since PR-FBX-913, 1.0 still verified), export maps, and the `export-map-gate` and `golden-archive-diff` checks (IPB-09-34 to 09-37; PL3 plan §7; PL3-D-22).

**Specified by:** IPB-09 §09.4.7, rows 09-34 to 09-38, `@IPB-09-AT-14` and `@IPB-09-AT-15`; Ecosystem spec §12.1. Migrations `export/0001_init.sql` to `0005_dp2_parts_links.sql` are applied by `infrabyx-migrate` when the package is installed.

## What it does

- **Export maps** (`maps/REF-EXPORT-1.1.json`, with 1.0 kept for the dual run; `ExportMapRegistry`). Each product ships its own `<PRODUCT>-EXPORT-x.y` map and registers it. Changing `files` or `fields` bumps the map version: minor for an addition, major for a removal or rename. Changing `views` never does. The previous map is emitted for the 90-day dual run.
- **Archive writer** (`buildArchive`). It is deterministic, so the same rows always give the same bytes:
  - `00 Start Here/` holds the README (TXT and Markdown), `export-manifest.csv`, `manifest.json`, `manifest.json.jws`, the data dictionary, relationships, code tables, JSON Schema 2020-12 per dataset, and `verify/` (an Apache-2.0 offline verifier with the public key);
  - `01 Data/` holds one CSV (RFC 4180, UTF-8 with BOM) and one JSONL per dataset;
  - `02 Audit Trail/` holds `audit-events-YYYY-MM.jsonl`, with the hash chain the verifier recomputes.
- **Signing (C-22).** The manifest is signed with a detached JWS (RFC 7515 Appendix F, ES256), made by KMS `sign` with the platform export-signing key (`kmsArchiveSigner`). The signed `ExportCompleted` is a detached JWS over the JCS form of the event.
- **Jobs** (`ExportService`):
  - `request` is R0 for `ORG_OWNER` and limited to 5 concurrent and 20 a day per principal (`IPB-SEC-019`); it takes `asOf` (every dataset cut at that instant; `IPB-EXP-007` in the future, before the first audit event or over a dataset with no `asOf` column) and `kind` (`FULL`, or `DAILY`/`WEEKLY` after the scope's latest archive, `IPB-EXP-008` without one). It refuses `FULL_TENANT` (`IPB-EXP-010`);
  - `submit` is for `ORG_ADMIN` (any scope) and for `ORG_OWNER` (`FULL_TENANT`): an R2 approval that only an `ORG_OWNER` may check; the job is recorded at once as `requested`. No other role exports (PL3-D-25);
  - `decide` approves or rejects. The maker never decides (`IPB-EXP-011`); a full-tenant approver passes the MFA step-up of their verified token, at most 300 s old (`IPB-EXP-010`), which the approval's executor checks again (PR-FBX-913, decision 4);
  - `run` goes through `snapshot`, `render`, `package`, `sign` and `deliver`, each per dataset part (`export.job_part`, staged in STORAGE and deleted at the end) and ledgered, so a re-run resumes; three failures of a part end the job `IPB-EXP-009` with the dataset and step. The snapshot is one REPEATABLE READ transaction, reconciled against its control totals (`IPB-EXP-003`); the ZIP goes to STORAGE (`CONFIDENTIAL`) and `export.archive`;
  - `cancel` before the snapshot (the requester or an `ORG_OWNER`); `download` returns a presigned URL and ledgers `<archive id>:<sha256>` (the requester's first download sets the job `confirmed`); an ORG_ADMIN downloads only the archive of their own approved job;
  - `createLink` and `redeem`: a single-use token, 7 days and never past the archive, stored as its SHA-256 (`IPB-EXP-012` when used or expired);
  - `sweep` enqueues approved jobs and jobs whose worker's 600 s lease lapsed (a taken-over worker's late writes are refused by its lease token), expires approved jobs not started in 24 hours, deletes staged parts a crash left behind, and deletes archives when their retention ends (30 days unless the tenant sets `dat.export.archive_retention_days`), ledgering each deletion (`export.archive.delete`); after that a download is refused (`IPB-EXP-006`).
- **Incremental archives** (standard 1.1): rows in the window under `changes/<dataset>.jsonl`, reversal entries (`reversalOf`) under `reversals/<dataset>.jsonl`, datasets without an `asOf` column whole under `01 Data/`, and the audit entries after the predecessor's per-lane heads. The manifest states `kind`, `since`, `snapshot_at`, `chain_seq`, the predecessor's id and pack SHA-256, and the 600 s overlap.
- **Spreadsheets and documents** (PR-LDC-28). `toXlsx(sheets, options)` writes an XLSX workbook (typed columns, inline strings, a bold frozen header, dates as Excel serials in UTC) and `toDocx({ title, blocks }, options)` a DOCX document (headings 1 to 6, paragraphs with bold, italic, underline and https links, bullet and numbered lists with one nested level, plain-text tables, page breaks). Both are Office Open XML over this package's ZIP writer, deterministic for a fixed `created` time, XML-escaped, and capped (Excel's grid, 32 767 characters a cell, 64 MiB uncompressed by default; `OfficeExportError` past them). Text starting with `=`, `+`, `-`, `@`, tab or CR gets a leading apostrophe (`neutraliseFormula`), so no text cell is ever a formula; `toCsv(columns, rows, { neutraliseFormulas: true })` does the same for a CSV meant for a spreadsheet. Layout (PR-LDC-52): `freezeColumns`, `autoFilter`, row outline levels and fills (`rowLayout`, `outlineSummary`), column and header fills, `page` (paper, orientation, fit to width, repeated header, print area) and typed `conditionalFormats` whose expressions the writer builds. A formula cell is only an `xlsxFormula(formula, { result })` value, recognised by identity, never by shape; external references, DDE and `XLSX_BLOCKED_FUNCTIONS` are refused.
- **Times.** Every time in the data is UTC in ISO 8601 with its offset; the README also gives the export time in IST.
- **Folder profiles, restricted folders, targets and retention** (PR-FBX-903; guide §7hv):
  - `profile` (`defineFolderProfile`) places the datasets in folders; without one, archives are as before (`platform_reference_v1`);
  - a restricted folder (`hr`, `legal`, `collections`) is included only through `submit`, by a holder of `FN:EXPORT_RESTRICTED_<CLASS>`, approved (R3) by another holder or an `ORG_OWNER` (`IPB-EXP-001`); it is a separate inner ZIP sealed with AES-256-GCM under a fresh data key that the tenant's KMS key wraps (purpose `export`). `requestKeyRelease`, `decideKeyRelease` and `releaseKey` give the key once to the requester after another person approves (`IPB-EXP-015`); `verify.mjs --key <key> --out <folder>` opens the folder;
  - `registerTarget`, `decideTarget` and `activateTarget` (residency in India and a canary write) make a `STORAGE_TARGET` target ACTIVE (`IPB-EXP-013`); a job's `destination: { targetId }` or `deliverArchive` delivers to a tenant-archive target, and to a regulatory target only a person's request approved by another ORG_OWNER and then sent with `completeDelivery` (`IPB-EXP-014`);
  - archives stay `dat.export.archive_retention_days` (7 to 3,650, default 30) before `sweep` deletes them.
- **Refused:** other destinations (`IPB-EXP-002`); secret, sealed, Aadhaar and card fields (`IPB-EXP-004`).

## For products

1. Ship `maps/<PRODUCT>-EXPORT-1.0.json` and build `ExportService` with that map, STORAGE, the KMS export-signing key, the pseudonym key, your `ecosystemEvent` builder (D-13) and the workflow `approvals` engine (for ORG_ADMIN requests).
2. Enqueue `{ tenantId, jobId }` on QUEUE (`enqueue`), call `run` from a worker, and call `sweep()` from one worker every few minutes.
3. In CI:
   - run `infrabyx-export map-gate --base origin/<base> --maps maps --export-dir <dir>` (add `--unchanged-label` when the PR carries `export:unchanged`);
   - keep a golden archive of your demo tenant (`goldenArchive`) and diff each PR against it with `infrabyx-export diff <archive> --golden <folder>`.
4. `infrabyx-export verify <archive.zip>` runs an archive's own verifier; `infrabyx-export verify --chain <full.zip> <daily.zip>…` checks a chain, oldest first (`export_chain_broken`).
