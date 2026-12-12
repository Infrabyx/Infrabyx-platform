---
"@infrabyx/export": minor
"@infrabyx/contracts": minor
---

PR-FBX-913 (R1-D-435): export jobs as of an instant, daily and weekly incremental archives with
`changes/` and `reversals/` and a chain check (`verify.mjs --chain`, `infrabyx-export verify --chain`),
resumable job states with per-part retries, a second ORG_OWNER with an MFA step-up for every
full-tenant export, and single-use download links. Archive standard 1.1; error codes `IPB-EXP-007`
to `IPB-EXP-012`; migrations `export` 0004 and 0005.

export_map: REF-EXPORT-1.8

Customer note: archives now state the instant they are as of (`as_of`) beside the time they were
taken (`snapshot_at`), and may be daily or weekly incrementals that list what changed since the
previous archive. Every archive still opens with the same folders and verifies offline; a full
export of your whole organisation now needs a second owner's approval.
