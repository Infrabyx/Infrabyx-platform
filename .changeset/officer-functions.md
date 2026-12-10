---
"@infrabyx/contracts": minor
"@infrabyx/tenancy": minor
---

Officer functions (PR-FBX-77, 78, 79; R1-D-413). `PLATFORM_FUNCTIONS` adds `FN:WHOLE_TIME_DIRECTOR` and `FN:MD_CEO`, which `TenantFunctions` holds under `OFFICER_POLICY` unless the product passes its own policy. `TenantFunctions.assignIn` and `revokeIn` assign and end a function inside a product's own approved maker-checker executor, with the same checks and ledger entries, and with backfill dates. Migration 0035 allows one active assignment per person, function **and entity**, so one person may hold a per-entity function for two legal entities.
