---
"@infrabyx/returns-packs": minor
"@infrabyx/returns-kernel": minor
---

The WD/LD monthly files of RBI's direction RBI/DOR/2025-26/358 (PR-FBX-14c-WDLD, R1-D-469): the pack `rbi-wdld-358` transcribes Annex I (large defaulters) and Annex II (wilful defaulters) from the annex PDFs, cited by their SHA-256; the kernel's new pack kind `wdld` and `wdldFile`, `wdldFanOut` and `wdldCycle` write a suit-filed or non-suit-filed file per CIC, with findings that never carry a value. The layout is the platform's reading of fields RBI gives without a file format: `unproven` until a CIC accepts a test file.
