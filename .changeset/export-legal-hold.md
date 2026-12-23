---
"@infrabyx/export": minor
---

**Defect:** every archive stated "No record in this archive is under legal hold", whatever holds the product had (OperationsHub PR-OH-24 of 23 Dec; R1-D-546; guide §7ke).

- An archive says so only when the product confirmed it. New option `legalHolds` on `ExportService`: it is asked once per archive which of its datasets hold a record under legal hold.
- Without it, the README says that nothing was confirmed, and `legal_hold` in `export-manifest.csv` is blank instead of `N`.
- When it throws, no archive is made and the step is retried.

export_map: REF-EXPORT-1.11
