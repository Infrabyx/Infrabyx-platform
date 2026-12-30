# @infrabyx/returns-kernel

## 1.4.0

### Minor Changes

- d861926: The calculation of returns, once for the group (PR-OH-53 with PR-LDC-64): which return applies, due dates and statuses, events, the late report, the import of source data into segments, the DNBS-02 working, the NIL DNBS-13, DNBS-08 and DNBS-09, and the pre-check of the consumer form. The rules are two desk packs with source and date. Every part is `unproven`. No file that the packages wrote before changes. R1-D-788; guide §7qm.

### Patch Changes

- Updated dependencies [d861926]
  - @infrabyx/returns-packs@1.4.0

## 1.3.0

### Minor Changes

- 6c58b87: Reads the commercial packs' code lists (`pack.codes`, type `CommercialCodeList`) and adds `isCommercialCode(list, value)` and `checkCommercialCodes(lines, { pack })`, which reports each non-blank coded field outside its list as `code_unknown` (line, segment and field, never the value). `checkCommercialFile` is unchanged and keeps the oracle's checks (PR-FBX-101, R1-D-522). Needs `@infrabyx/returns-packs` 1.3.0; an older kernel refuses the new packs.

### Patch Changes

- Updated dependencies [6c58b87]
  - @infrabyx/returns-packs@1.3.0

## 1.2.0

### Minor Changes

- c705b32: The owner's additions to the WD/LD files (R1-D-472, owner answer #295): Annex I records carry `thresholdAmountPaise` (para 11(2): the outstanding plus unapplied interest, or the suit amount), supplied by the product and compared unrounded with ₹1 crore before field 9 is rounded; it is required in Annex I and refused in Annex II, so **add it to every Annex I record**. A blank Government-undertaking name is `required_missing`; the legend is `Govt. of <name> undertaking` (e.g. `Govt. of India undertaking`). Pack `rbi-wdld-358` 1.1.0 records the readings (field 11 by file, `SUBST` over field 12's `SUBSTD`, PANs exactly 10 characters, Annex II gated by layer in the product, no SFTP transport). Still `unproven` until a CIC accepts a test file.

### Patch Changes

- Updated dependencies [c705b32]
  - @infrabyx/returns-packs@1.2.0

## 1.1.0

### Minor Changes

- abf4d83: The WD/LD monthly files of RBI's direction RBI/DOR/2025-26/358 (PR-FBX-14c-WDLD, R1-D-469): the pack `rbi-wdld-358` transcribes Annex I (large defaulters) and Annex II (wilful defaulters) from the annex PDFs, cited by their SHA-256; the kernel's new pack kind `wdld` and `wdldFile`, `wdldFanOut` and `wdldCycle` write a suit-filed or non-suit-filed file per CIC, with findings that never carry a value. The layout is the platform's reading of fields RBI gives without a file format: `unproven` until a CIC accepts a test file.

### Patch Changes

- Updated dependencies [abf4d83]
  - @infrabyx/returns-packs@1.1.0

## 1.0.2

### Patch Changes

- Updated dependencies [574c0cc]
  - @infrabyx/returns-packs@1.0.1

## 1.0.1

### Patch Changes

- ad45b7a: The consumer (TUDF) writer tests "CREDIT CARD" first when it maps a product's text to the account type, so "Credit Card" (and "Gold Credit Card", "Personal Credit Card") is written as 10, never as 01 (auto loan) as the Returns Desk tools as filed do; a card row is then also exempt from the overdue-without-DPD rule, as it should be. Owner question #256 (b), R1-D-408; guide §7ha. Every other product text maps as before; the golden fixtures are regenerated from the oracle copy with the same order.

## 1.0.0

### Major Changes

- fa0d467: First release (LawDocsComply PR-LDC-64, widened to Finbyx and Udofin; ADR-0018; plan `docs/phases/R1-returns-kernel-plan.md`; owner approval R1-D-401; R1-D-403 to R1-D-406): pure writers and checkers for the CIC files, byte-identical to the Returns Desk tools on their golden inputs, amounts rounded half-up to the whole rupee. Commercial: `commercialFile`, `commercialFanOut` (the four CICs), `commercialIncremental` and `incrementalReasonsCsv` (W1 to W3, para 10(2)(iii)), `checkCommercialFile`, and the named-fields level `commercialRecordFromFields`. Consumer (TUDF): `consumerFile`, `consumerFanOut` and `checkConsumerFile`, marked `liveUse: "unproven"` until each CIC accepts a test upload. A borrower without a facility stays in the commercial file with a `borrower_segment_missing` error (R1-D-405). Findings never carry a value. Runtime dependencies: `@infrabyx/returns-packs`, `decimal.js` 10.6.0 and `zod`.

### Patch Changes

- Updated dependencies [fa0d467]
  - @infrabyx/returns-packs@1.0.0
