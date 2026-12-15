# @infrabyx/returns-packs

## 1.1.0

### Minor Changes

- abf4d83: The WD/LD monthly files of RBI's direction RBI/DOR/2025-26/358 (PR-FBX-14c-WDLD, R1-D-469): the pack `rbi-wdld-358` transcribes Annex I (large defaulters) and Annex II (wilful defaulters) from the annex PDFs, cited by their SHA-256; the kernel's new pack kind `wdld` and `wdldFile`, `wdldFanOut` and `wdldCycle` write a suit-filed or non-suit-filed file per CIC, with findings that never carry a value. The layout is the platform's reading of fields RBI gives without a file format: `unproven` until a CIC accepts a test file.

## 1.0.1

### Patch Changes

- 574c0cc: Add the Consumer UCRF 3.74 pack (`ucrf-consumer-3.74`), in force at every CIC until 28 February 2027: the 3.75 pack with the catalogue changes the 3.75 guide's Document History lists for version 3.75 reversed (account types 40 to 43 and ownership indicator 2 restored; account type 83, ownership indicators 6 and 7 and credit facility statuses 18 and 19 removed). `[VERIFY: an original 3.74 guide]` (R1-D-409; guide §7hb).

## 1.0.0

### Major Changes

- fa0d467: First release (ADR-0018; R1-D-401, R1-D-403): the effective-dated format packs Commercial 3.10 and 3.11 and Consumer 3.75, with their per-CIC dates (3.11 from 1 March 2027 `[VERIFY]`), field lists, lengths and code lists, and a SHA-256 manifest checked by `@infrabyx/returns-kernel`'s loader. Consumer 3.74 follows as a patch once its field table is supplied.
