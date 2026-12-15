---
"@infrabyx/tenancy": minor
---

PR-FBX-920 (R1-D-459): `EntityEcosystemIds` keeps a legal entity's ecosystem id (`re_` + ULID, or `lnd_` + ULID with `lender_type` NON_RE_SOCIETY; Ecosystem Spec §3.2, §6.24) for a CloudEvent's `reid`. It is set by an R3 `tenancy.entity_reid.set` request and executed when a different ORG_OWNER or ORG_ADMIN approves. A correction supersedes the current row, and rows are never deleted. Read it with `of`, `reidOf`, `all` and `ofIn`. Migration `tenancy/0039` (expand-only: one table).
