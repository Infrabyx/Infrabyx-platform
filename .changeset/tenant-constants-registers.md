---
"@infrabyx/registers": minor
---

`derive.tenantConstants`: constants of each tenant for derived columns, read in the row's own transaction and kept with the version (`version.constants`); `deriveOptionsFor(ctx, code, at)` for exports (PR-LDC-75, R1-D-641). Migration `registers/0006`.
