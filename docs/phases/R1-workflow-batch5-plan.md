# R1 batch 5 plan: workflow and contracts (PR-FBX-68 with PR-UDF-096, PR-UDF-095, PR-FBX-69, PR-FBX-70, PR-UDF-093)

Status: **approved by the owner with its three defaults, 15 Dec 2026 (question #277, R1-D-447); PR-064 approved, so
(d) is built with the rest.** Proposed 14 Dec 2026 (fifty-ninth session, R1-D-446). The owner accepted these requests
(R1-D-342 (5), order 7) and placed them as batch 5 (R1-D-410).

Spec: IPB-01 (shared capabilities, ports), IPB-02 §02.4.6.1 (maker-checker), IPB-02-19 (data classes), IPB-02-44
(served downloads), IPB-09-28 (expand-only migrations), IPB-10 (errors, events); Ecosystem Spec §3.4
(`EvidenceSubmitted`) and §6.13 (`DocumentShared`). Base: `@infrabyx/workflow` (`ChecklistService`,
`DocumentIssuer`), `@infrabyx/cms` (`TemplateLibrary`, 1.3.0's approval record), `@infrabyx/notify`
(`NotifyService`), `@infrabyx/export` (`readZip`), `@infrabyx/contracts` (`events/documents`, `spec-events`).

Every part is additive: optional fields, new functions and methods, and one expand-only migration. Minors of
`contracts`, `workflow` and (for (a)) `export`; no major. Two PRs: (a) to (c) and (e) in one; (d) on its own once §6
(1) is answered.

## 1. Interfaces

### (a) PR-FBX-68 with PR-UDF-096: checklist definitions drafted from a filed `.docx`

- `draftChecklistFromDocx(bytes, { code, title, version, name? })` in `@infrabyx/workflow` returns
  `{ draft: ChecklistDefinition, source: { sha256, name? }, skipped: number }`. It reads the file through the bounded
  ZIP reader (`@infrabyx/export` `readZip`; at most 20 MiB, the reader's own entry and ratio limits), then
  `word/document.xml`. It takes the first table whose header row is `Sr.` | `Check` | `Done (Y/N)` | `Remarks` (case,
  spacing and a trailing full stop ignored). Each row becomes an item: its id from `Sr.` (`I-<n>`), its text from
  `Check`. Blank or merged rows are counted in `skipped`.
- It is a **draft**: the product shows it to a person, who corrects it and registers it as today. Nothing is stored.
- `ChecklistDefinition.source?: { sha256, name? }` keeps the filed file's SHA-256 (and its name) on the registered
  definition, so a run shows which filing it follows.
- Untrusted input (threat model): no DTD or entity is expanded (the XML is read by a tokenizer that refuses
  `<!DOCTYPE`); at most 2,000 rows and 10,000 characters per cell; an unreadable file is `IPB-VAL-001` with a reason,
  never a partial draft.
- `workflow` gains `@infrabyx/export` as a dependency (export does not depend on workflow, so there is no cycle).
  The alternative, moving `readZip` into `crypto` or a new package, is a larger change for one caller.

### (b) PR-UDF-095: which filed template and which text approval a document came from

- `DocumentTemplatePolicy.template?: { code, version, approvalId }`: the `TemplateLibrary` submission whose approval
  passed the template's text (cms 1.3.0's approval record). On registration the issuer checks, through an injected
  `templateApproval(ctx, approvalId)` reader, that the approval is `approved` and names that code and version.
  Otherwise the registration is refused (`template_unapproved`).
- Each `DocumentIssue` records `templateCode`, `templateVersion` and `templateApprovalId` from the policy in force when
  it was rendered. The issue then proves its own source without a join.
- Migration `workflow/0010_document_template_source.sql`: three nullable columns on `workflow.document_issue`
  (INTERNAL), immutable once set (the issue guard).

### (c) PR-FBX-69: delivery after archive, through NOTIFY by deep link

**Answered 15 Dec 2026, option (i) (owner question #280, R1-D-452); built as R1-D-453.** The first design put a
presigned link in the NOTIFY message; it was parked (R1-D-450) because that would weaken IPB-02-15 and the NOTIFY
contract (`vars` INTERNAL only; content above INTERNAL by deep link). As built:

- `DocumentIssuer.deliver(ctx, id, { classId, to, deepLink, vars?, locale?, idempotencyKey })` on an `archived` issue
  sends a NOTIFY message whose deep link is the product's signed-in route with the delivery id in place of
  `:deliveryId`. No URL of the store is made at send. The delivery row (`pending`) is written before NOTIFY is called
  and marked `sent` with NOTIFY's message id and channels after; NOTIFY's idempotency key is the delivery id.
- `openDelivery(ctx, deliveryId)`, called by the product's route after sign-in: the person must be a named recipient or
  admitted by the product's `deliveryAccess` (404 otherwise, IPB-02-14; an agent refused); the archived copy is proved
  immutable and its SHA-256 compared; then a presigned GET for the template's `deliveryTtlSeconds` (1 to 300, default
  300; IPB-02-15), an attachment with no-cache (IPB-02-44; PR-UDF-060). Each presign's expiry and who asked are
  recorded with a ledger entry; the URL is returned once and never stored.
- `deliveries(ctx, issueId)` lists the deliveries with each presign's expiry.
- An agent may call `deliver` only where the product's policy allows NOTIFY for agents; nothing here widens it.

### (d) PR-FBX-70: an optional register block on `EvidenceSubmitted`

- Asked: `register?: { code, sheet, period: { from, to }, row_count, definition_version, export_sha256 }` on
  `EvidenceSubmittedData`, so LawDocsComply reads a register's evidence without its rows.
- `EvidenceSubmittedData` is strict and the event is the Ecosystem Spec's (§3.4). A consumer on today's schema would
  refuse an event that carries the block. Adding it is a change to the Spec of record, which prevails for events. It
  is raised as platform request **PR-064** (Ecosystem §3.4) for the owner to file, and built only as §6 (1) decides.

### (e) PR-UDF-093: shared spellings for the RE's other customer documents

- `RE_CUSTOMER_DOCUMENT_TYPES` in `@infrabyx/contracts/events/documents` holds the codes Udofin's request lists,
  each an `UPPER_SNAKE` constant beside `SHARED_DOCUMENT_TYPES`. `DocumentShared.type` stays an open code: a code
  missing from the list is not refused. The list is taken verbatim from Udofin's request (read only) at build time.

## 2. Data model and migrations

- `workflow/0010_document_template_source.sql` (expand-only, shipped in 1.10.0): `document_issue` gains
  `template_code`, `template_version` and `template_approval_id`, all nullable and INTERNAL.
- `workflow/0011_document_delivery.sql` (expand-only; R1-D-453): new tables `workflow.document_delivery` (class,
  recipients' principal references, the document's SHA-256, NOTIFY's message id and channels, `pending` then `sent`)
  and `workflow.document_delivery_presign` (each presign's TTL, expiry and who asked), with RLS enabled and forced,
  every column tagged, and `lock_timeout` set. Triggers refuse delete and truncate, and any update but the one move
  from `pending` to `sent`; no column holds a URL.
- No other migration. Nothing moves, and no backfill is needed (older issues keep nulls).

## 3. Tests by IPB ID

- `@IPB-09-AT-..` (untrusted input):
  - the `.docx` reader on a filed sample and its golden draft;
  - hostile files: a DOCTYPE with entities, a ZIP bomb, 2,001 rows, a missing table;
  - the SHA-256 of the source.
- `@IPB-02-AT-..` maker-checker: a policy naming an approval that is pending, rejected, or for another template or
  version is refused; an issue carries the policy's template source.
- `@IPB-02-44`, the delivery:
  - a link of at most 900 s, an attachment, no-cache;
  - a bucket outside `IN` refused;
  - the delivery row written in the same transaction as the ledger entry;
  - the link never stored;
  - a repeat makes a second row.
- `@IPB-09-28`: migration-lint and `rls-lint` on `0010`.
- Contracts: `RE_CUSTOMER_DOCUMENT_TYPES` codes match the code pattern; `DocumentShared` still accepts any code.

## 4. Stubs and what stays with the products

- The products keep their own checklist drafts and NOTIFY delivery until they adopt.
- LawDocsComply keeps reading register evidence through its own path until (d) lands.
- No product data moves.

## 5. Exit gate

The IPB-09 required checks green on each PR; the tests above; threat model entries for the `.docx` reader and the
delivery link; guide sections; changesets (`workflow`, `contracts`, `export` minors). Each PR is merged under the
standing authority and released in its own version PR.

## 6. Owner decisions needed

1. **PR-FBX-70 (Ecosystem §3.4).**
   - Option (a), recommended: file PR-064 to add the optional `register` block to the Spec's `EvidenceSubmitted`,
     then build it as a `contracts` minor.
   - Option (b): build it now as a separate platform event (`in.ldc.registers.RegisterEvidence.v1`) that
     LawDocsComply reads, leaving `EvidenceSubmitted` as the Spec has it.
   - Default if no answer: (a); (d) waits.
2. **What a delivery leaves behind (PR-FBX-69).** Default: the link is never stored. The record keeps its expiry,
   NOTIFY's message id and the document's SHA-256, so a person can prove what was sent and when, but nobody can use
   the link again from the record. Impact if changed (store the link): a usable URL to a CONFIDENTIAL document would
   sit in the database for up to 15 minutes, and in backups for longer.
3. **The 900-second ceiling** is the request's own "at most 15 minutes". Default: exactly that, with a per-template
   shorter value allowed and a longer one refused.

On the owner's approval, (a) to (c) and (e) are built and released; (d) follows as (1) decides.
