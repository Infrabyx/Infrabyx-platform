---
"@infrabyx/regcalc": minor
"@infrabyx/registers": minor
"@infrabyx/contracts": minor
"@infrabyx/export": minor
---

Batch 4a (PR-FBX-65; R1-D-439): derived register columns. `regcalc`: cell expressions (`parseCellExpr`,
`evalCellExpr`, `cellExprRefs`, `CellDate`, `CellError`, `CELL_FUNCTIONS`), the filed templates' own subset of Excel
with blanks, dates and Excel's errors. `contracts`: `RegisterColumn.derived` and the `derived_given`, `derived_error` and
`derived_invalid` row problems. `registers`: `deriveRow`, `checkDerived`, `registerDeriver`, `dateIn`, and
`RegisterStoreOptions.derive` (calendar, constants, time zone); `create` and `correct` compute every derived column and
refuse a given one. `export`: `registerExport`'s `derive` option, so an export recomputes each row.
