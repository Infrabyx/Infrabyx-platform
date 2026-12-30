# @infrabyx/returns-packs

## 1.4.0

### Minor Changes

- d861926: The calculation of returns, once for the group (PR-OH-53 with PR-LDC-64): which return applies, due dates and statuses, events, the late report, the import of source data into segments, the DNBS-02 working, the NIL DNBS-13, DNBS-08 and DNBS-09, and the pre-check of the consumer form. The rules are two desk packs with source and date. Every part is `unproven`. No file that the packages wrote before changes. R1-D-788; guide §7qm.

## 1.3.0

### Minor Changes

- 6c58b87: The commercial packs (pack version 1.1.0) carry the guide's code lists: the 20 catalogues of section 8 and GS field 3's Guarantor Type, each with its section, the fields that take it and its values, read from the Commercial 3.11 guide as the CICs publish it (SHA-256 `b17d7778…e648`). Commercial 3.10's lists are 3.11's with the 3.11 revision list's catalogue changes reversed, `[VERIFY: the 3.10 guide]`. Class of Activity (RBI's BSR codes) is not carried yet (PR-FBX-101, R1-D-522).

## 1.2.0

### Minor Changes

- c705b32: The owner's additions to the WD/LD files (R1-D-472, owner answer #295): Annex I records carry `thresholdAmountPaise` (para 11(2): the outstanding plus unapplied interest, or the suit amount), supplied by the product and compared unrounded with ₹1 crore before field 9 is rounded; it is required in Annex I and refused in Annex II, so **add it to every Annex I record**. A blank Government-undertaking name is `required_missing`; the legend is `Govt. of <name> undertaking` (e.g. `Govt. of India undertaking`). Pack `rbi-wdld-358` 1.1.0 records the readings (field 11 by file, `SUBST` over field 12's `SUBSTD`, PANs exactly 10 characters, Annex II gated by layer in the product, no SFTP transport). Still `unproven` until a CIC accepts a test file.

## 1.1.0

### Minor Changes

- abf4d83: The WD/LD monthly files of RBI's direction RBI/DOR/2025-26/358 (PR-FBX-14c-WDLD, R1-D-469): the pack `rbi-wdld-358` transcribes Annex I (large defaulters) and Annex II (wilful defaulters) from the annex PDFs, cited by their SHA-256; the kernel's new pack kind `wdld` and `wdldFile`, `wdldFanOut` and `wdldCycle` write a suit-filed or non-suit-filed file per CIC, with findings that never carry a value. The layout is the platform's reading of fields RBI gives without a file format: `unproven` until a CIC accepts a test file.

## 1.0.1

### Patch Changes

- 574c0cc: Add the Consumer UCRF 3.74 pack (`ucrf-consumer-3.74`), in force at every CIC until 28 February 2027: the 3.75 pack with the catalogue changes the 3.75 guide's Document History lists for version 3.75 reversed (account types 40 to 43 and ownership indicator 2 restored; account type 83, ownership indicators 6 and 7 and credit facility statuses 18 and 19 removed). `[VERIFY: an original 3.74 guide]` (R1-D-409; guide §7hb).

## 1.0.0

### Major Changes

- fa0d467: First release (ADR-0018; R1-D-401, R1-D-403): the effective-dated format packs Commercial 3.10 and 3.11 and Consumer 3.75, with their per-CIC dates (3.11 from 1 March 2027 `[VERIFY]`), field lists, lengths and code lists, and a SHA-256 manifest checked by `@infrabyx/returns-kernel`'s loader. Consumer 3.74 follows as a patch once its field table is supplied.
