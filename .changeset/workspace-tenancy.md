---
"@infrabyx/tenancy": minor
---

`workspaceTables`, `erasure_covers` and the closing of a workspace, for `Erasures`. Off until the owner's yes. **Run the migrations before the new version starts:** the kernel asks in every transaction whether the workspace is closed. `TenantSweep` has `includeClosed`. Migration `tenancy/0054` (PR-LD-20, R1-D-674).
