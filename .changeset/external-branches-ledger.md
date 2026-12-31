---
"@infrabyx/tenancy": minor
"@infrabyx/audit": minor
---

PR-FBX-2004: an outside reader (`app_external`) may run `tenancy.branch_allowed`, and the kernel takes the branches from the grant. A grant can open the audit ledger for its period and branches (`auditTrail`, off). New kinds `co_lender_or_investor_auditor` and `provider_assurance`. Migrations `tenancy/0069`, `audit/0017`: take both packages together. R1-D-823; guide §7rj.
