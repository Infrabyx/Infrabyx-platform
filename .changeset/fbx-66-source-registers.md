---
"@infrabyx/registers": minor
"@infrabyx/contracts": minor
---

PR-FBX-66: registers fed from a product's own records. `store.source({ code, sheet, idColumn, rows })` reads them in the caller's transaction; `listAsOf` and `exportRows` merge them with the manual rows, orphans kept apart. Migrations `registers/0004` (`source_id`) and `registers/0005` (one current row per record). A manual write of a `source` column is refused (`row_invalid`, the new reason `source_column`).
