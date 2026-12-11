# R1 plan: PR-FBX-913, DP2 export jobs: an as-of instant, incremental archives and their chain, job states, the full-tenant second approver and single-use links (batch 62)

Status: **approved by the owner on 12 Dec 2026 with all its defaults** (R1-D-430; owner question #266, with the plans for batches 60, 61 and 63). Queued by the
owner on 11 Dec 2026 (R1-D-424; placement R1-D-426). **Locked list: approval policy** (decision 4, a second approver
with MFA for a full-tenant export). The owner approved it on 12 Dec 2026, so it is built in its batch PR.

## 1. The request

**PR-FBX-913** (11 Dec, 15b WP3 P14-963; IPB-EXP-003; IPB-09-34 to 09-37; master prompt Part 7J DP2, Annex G.4).
`@infrabyx/export` 1.14.1 runs one full REPEATABLE READ snapshot when the job starts and records the latest archive of
the same scope as `predecessor_archive_id`. Asked:

1. an **as-of instant** the requester names, every dataset's rows cut at it, stated in the manifest;
2. **incremental archives**, daily and weekly, holding `changes/` and `reversals/` since the predecessor's as-of, and
   a **chain check** in `verify.mjs` and the CLI that fails when an incremental is missing or out of order;
3. the **job states** `APPROVED`, `SNAPSHOT`, `RENDER`, `PACKAGE`, `SIGN`, `DELIVER`, `CONFIRMED`, `REJECTED`,
   `CANCELLED` (before `SNAPSHOT`), `EXPIRED`, each step idempotent per dataset part, three failures on a part ending
   `FAILED` with the dataset named;
4. **full-tenant scope** needing a second approver with MFA (`export_second_approver_required`, `export_self_approval`);
5. **single-use download links** valid 7 days (`link_expired`);
6. the error codes of 1 to 5 and `export_control_total_mismatch` in the catalogue.

Meanwhile FinbyxCl keeps each archive's place in its chain itself and makes full exports only, as of the snapshot time.

## 2. What exists

Jobs are `requested`, `running`, `completed`, `failed` (`0001_init.sql`); an ORG_OWNER exports at once, an ORG_ADMIN
through an R2 maker-checker request (`export.job.request`, checked by ORG_OWNER); there is no MFA check on the export
path. The archive is one snapshot (`as_of` is `now()` in the snapshot transaction); the manifest
(`ArchiveManifestV1`, standard 1.0) holds `as_of`, `control_totals` and `predecessor_archive_id`. The verifier checks
files, `pack_sha256`, the ES256 JWS, CSV counts against `control_totals` and the audit chains, and prints free-text
failures. `download` returns a 300-second presigned URL, any number of times, while the archive is kept (30 days).

## 3. Approach

1. **As-of instant.** `request` and `submit` take `asOf` (default: the snapshot time), not in the future and not
   before the tenant's earliest retained audit event. Each dataset of the export map declares how it is cut
   (`asOf: { column }` for an append-only or effective-dated table, whose rows after the instant are left out); a
   dataset whose rows change in place and that has no such column cannot be cut at a past instant, and a past `asOf`
   over it is refused with the dataset named (decision 1). The snapshot still runs in one REPEATABLE READ
   transaction; the manifest's `as_of` is the instant asked and a new `snapshot_at` the transaction's time.
2. **Incremental archives.** `kind`: `FULL`, `DAILY` or `WEEKLY`. An incremental needs a predecessor of the same scope
   (a full archive or an incremental) and covers `(predecessor.as_of, as_of]`: `changes/<dataset>.jsonl` holds the rows
   whose change column falls in the window, `reversals/<dataset>.jsonl` the reversal entries (a dataset declares its
   `reversalOf` column; a ledger posting is reversed by a new entry, never deleted). The manifest gains `kind`,
   `since` (the predecessor's `as_of`), `chain_seq` and `predecessor_pack_sha256`; the archive standard becomes 1.1
   (additive: a 1.0 reader ignores the new fields). `verify.mjs --chain <archive> …` and `infrabyx-export verify
--chain` check, oldest first: each `since` equals its predecessor's `as_of`, each `predecessor_pack_sha256` its
   predecessor's `pack_sha256`, `chain_seq` without a gap, and the chain starting from a `FULL` archive.
3. **Job states.** A migration (`0004_dp2_jobs.sql`, expand-only) widens the job state check with `approved`,
   `snapshot`, `render`, `package`, `sign`, `deliver`, `confirmed`, `rejected`, `cancelled`, `expired` (the four
   existing states stay valid for existing rows) and adds `export.job_part` (job, dataset, step, attempts, state,
   last error), forced RLS by tenant. The worker runs the steps in order; each step is idempotent per part (a re-run
   skips a finished part); a part's third failure ends the job `failed` with the dataset and step named. `cancel` is
   allowed until `snapshot` starts; an approved job not started within its approval's expiry ends `expired`;
   `confirmed` is set when the requester's first download is recorded (decision 3).
4. **Full-tenant scope.** A `FULL_TENANT` export is always a request (an ORG_OWNER no longer exports it at once): a
   second ORG_OWNER approves it, not the maker (`export_self_approval`), with a step-up of MFA within the last
   300 seconds (the caller passes `{ mfa, iat }` from the verified session token, as for `ChecklistService.signOff`). A
   request approved by one person alone is refused (`export_second_approver_required`). Other scopes keep today's
   rules (decision 4).
5. **Single-use links.** `createLink(ctx, archiveId)` stores the SHA-256 of a 256-bit token with `expires_at` (7 days,
   capped at the archive's own expiry) in `export.download_link` (forced RLS) and answers the token once. `redeem(token)`
   marks it used in the same transaction and answers today's 300-second presigned URL; a used link is refused
   (`link_used`), an expired one `link_expired` (410). Each step is in the ledger. The archive's 30-day keeping and its
   deletion do not change.
6. **Error codes.** New catalogue codes `IPB-EXP-007` to `IPB-EXP-012` (as-of refused, chain broken, part failed,
   second approver required, self-approval, link expired or used), each with FinbyxCl's names as `meta.reason`
   (`export_second_approver_required`, `export_self_approval`, `link_expired`, …); `IPB-EXP-003` (control totals)
   gains `meta.reason: export_control_total_mismatch`, and the verifier's failures print the same reasons (decision 6).

## 4. Interfaces

```ts
// @infrabyx/contracts (minor): ArchiveManifestV1 gains optional kind, since, snapshot_at, chain_seq,
// predecessor_pack_sha256; ARCHIVE_STANDARD_VERSION "1.1"; IPB-EXP-007..012.
// @infrabyx/export (minor)
interface ExportRequest {
  scope;
  asOf?: Date;
  kind?: "FULL" | "DAILY" | "WEEKLY";
}
type ExportJobState =
  | /* the four existing */ "approved"
  | "snapshot"
  | "render"
  | "package"
  | "sign"
  | "deliver"
  | "confirmed"
  | "rejected"
  | "cancelled"
  | "expired";
class ExportService {
  cancel(ctx, jobId): Promise<ExportJob>;
  createLink(ctx, archiveId): Promise<{ token: string; expiresAt: string }>;
  redeem(ctx, token): Promise<{ url: string }>;
}
// export map: dataset.asOf?: { column }, dataset.reversalOf?: { column }
// verify.mjs --chain; infrabyx-export verify --chain
```

## 5. Tests (IPB-09 required checks)

- `export` integration (PostgreSQL): a posting one second after `asOf` is absent from a full archive at `asOf`; a past
  `asOf` over a dataset without a cut column is refused; a daily incremental holds exactly the window's changes and a
  reversal under `reversals/`; three incrementals verify as a chain, and one removed, reordered or re-signed fails it.
- Job states: each step re-run after a crash skips finished parts; a part failing three times ends `failed` naming it;
  `cancel` before and after `snapshot`; an approved job past its expiry ends `expired`; the first download confirms.
- Full tenant: the maker approving is refused; a second ORG_OWNER without a recent MFA step-up is refused; with it, the
  job runs; an ORG_ADMIN's request still needs an ORG_OWNER.
- Links: a link works once; a second use, an expired link and another tenant's token are refused; each is ledgered.
- The golden archive gate gains a 1.1 golden (a full archive and two incrementals); the 1.0 goldens still verify.

## 6. Owner decisions needed (defaults proposed; each reversible in a minor)

1. **A past as-of over a table that changes in place:** refused with the dataset named, unless the export map gives it a
   cut column. **Proposed:** as stated; the alternative (rebuilding past states from the audit ledger) is a larger
   piece of work FinbyxCl has not asked for.
2. **Manifest 1.1:** additive fields, so 1.0 readers and goldens keep working. **Proposed:** as stated.
3. **`CONFIRMED`:** set when the requester's first download is recorded (DP2 does not say who confirms). **Proposed:** as
   stated; the alternative is an explicit `confirm` call by the requester.
4. **Locked list, approval policy:** a `FULL_TENANT` export always needs a second ORG_OWNER who is not the maker, with
   MFA within 300 seconds; today one ORG_OWNER exports it at once. **Proposed:** as stated, for every product (a
   tightening). A tenant with a single ORG_OWNER cannot make a full-tenant export until it names a second; the
   alternative is to apply this only where the product sets `export.full_tenant.second_approver = true`.
5. **Links:** 7 days, single use, never beyond the archive's 30 days; the presigned URL behind it stays 300 seconds.
   **Proposed:** as stated. No retention changes.
6. **Error codes:** catalogue codes `IPB-EXP-007` to `012` with FinbyxCl's names as `meta.reason`, rather than
   FinbyxCl's names as codes. **Proposed:** as stated (the catalogue's form).

## 7. Release and docs

- One PR: `contracts` and `export` minors; migration `export` 0004; a 1.1 golden archive; decision fragment; product
  guide §7ho; threat model: the export section updated (single-use tokens stored hashed; the second approver; the
  chain); platform request PR-FBX-913 updated; released through the version PR.
- Products: migration 0004; the export map may declare `asOf` and `reversalOf` per dataset; a full-tenant export now
  needs a second ORG_OWNER (decision 4).

## 8. Exit

The tests above pass; every IPB-09 required check is green, the golden gate included; released and attested as for
run 525.
