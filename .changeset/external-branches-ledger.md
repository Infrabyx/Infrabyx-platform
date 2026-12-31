---
"@infrabyx/tenancy": minor
"@infrabyx/audit": minor
---

PR-FBX-2004: an outside reader (`app_external`) may run `tenancy.branch_allowed`, and the kernel takes the branches from the grant. A grant can open the audit ledger for its period and branches (`auditTrail`, off). New kinds `co_lender_or_investor_auditor` and `provider_assurance`. An empty list of branches is refused now, and what a grant covers cannot be changed after the request. Migrations `tenancy/0070`, `tenancy/0071`, `audit/0017`: take both packages together. R1-D-823; guide §7rj.
