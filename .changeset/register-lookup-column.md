---
"@infrabyx/contracts": minor
---

`contracts/registers`: `RegisterColumn.lookup` (optional, `true` only), allowed on a REGULATED `text` or `integer` column, so `@infrabyx/registers` keeps a blind index of it (PL1-C-05) and a list can filter on it by exact value (R1-D-330).
