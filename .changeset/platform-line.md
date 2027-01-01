---
"@infrabyx/tenancy": minor
---

PR-OH-61: `TenantBootstrap.ensurePlatform` writes the line of `tnt_platform` once, with its ledger entry, in every environment. Only the seeds wrote it, and they never run in production, so a membership of the platform's staff and every approval there failed on a foreign key. Safe at each start; gives nobody a role. No migration. R1-D-834; guide §7rt.
