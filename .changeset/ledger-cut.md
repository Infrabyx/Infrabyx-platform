---
"@infrabyx/audit": minor
"@infrabyx/contracts": patch
"@infrabyx/config": patch
"@infrabyx/tenancy": patch
"@infrabyx/testing": patch
---

PR-UDF-178: `LedgerCuts` ends the oldest part of the audit ledger, off. Whole days go up to a signed anchor, after eight years at least; two people of the platform's staff decide, and any legal hold stops it, also in PostgreSQL. `verify` compares what went with what the ledger says. `AuditService.verify`, the anchors and the restore drill begin at the last cut; `verifyAgainstAnchor` takes the anchor to begin from. `beginsAfter` says where the ledger begins. `retiredAnchorKeyIds` names the anchor keys of before. `@infrabyx/audit` now depends on `@infrabyx/tenancy`. Migration `audit/0018`. R1-D-826; guide §7rl.
