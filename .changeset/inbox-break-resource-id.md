---
"@infrabyx/tenancy": patch
---

`EcosystemInbox` ledgers a subject's break and repositioning under `inboxSubjectResourceId(source, subject)` (`sha256:` and the SHA-256 of the JSON array `[source, subject]`), which the audit ledger's `resource_id` CHECK accepts; the old `${source}#${subject}` was refused, so `sweep` threw and no gap became a reconciliation break (Udofin PR-UDF-131; guide §7gw).
