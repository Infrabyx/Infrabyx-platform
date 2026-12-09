# @infrabyx/returns-kernel

## 1.0.0

### Major Changes

- fa0d467: First release (LawDocsComply PR-LDC-64, widened to Finbyx and Udofin; ADR-0018; plan `docs/phases/R1-returns-kernel-plan.md`; owner approval R1-D-401; R1-D-403 to R1-D-406): pure writers and checkers for the CIC files, byte-identical to the Returns Desk tools on their golden inputs, amounts rounded half-up to the whole rupee. Commercial: `commercialFile`, `commercialFanOut` (the four CICs), `commercialIncremental` and `incrementalReasonsCsv` (W1 to W3, para 10(2)(iii)), `checkCommercialFile`, and the named-fields level `commercialRecordFromFields`. Consumer (TUDF): `consumerFile`, `consumerFanOut` and `checkConsumerFile`, marked `liveUse: "unproven"` until each CIC accepts a test upload. A borrower without a facility stays in the commercial file with a `borrower_segment_missing` error (R1-D-405). Findings never carry a value. Runtime dependencies: `@infrabyx/returns-packs`, `decimal.js` 10.6.0 and `zod`.

### Patch Changes

- Updated dependencies [fa0d467]
  - @infrabyx/returns-packs@1.0.0
