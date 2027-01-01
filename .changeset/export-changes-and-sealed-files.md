---
"@infrabyx/contracts": minor
"@infrabyx/export": minor
---

LDC-1001, LDC-1002, LDC-1004 (LawDocsComply). A dataset in a restricted folder may have `attach`: its files and the list of those left out are inside the sealed folder only, never in a numbered part. `standsFor` names the table that a view stands for, so that `relationships.csv` has its lines. `changedAt` names the column that says when a row was last changed: an incremental then carries the changed rows and `changes/<dataset>-ids.csv`, the ids of all rows there are, and the archive has a further script, `verify-changes.mjs`. A map without these fields makes the same archives as before. `ExportFilesCheck` has `sealedMaxBytes`. No migration. R1-D-838; guide §7rx.
