---
"@infrabyx/returns-kernel": minor
---

Reads the commercial packs' code lists (`pack.codes`, type `CommercialCodeList`) and adds `isCommercialCode(list, value)` and `checkCommercialCodes(lines, { pack })`, which reports each non-blank coded field outside its list as `code_unknown` (line, segment and field, never the value). `checkCommercialFile` is unchanged and keeps the oracle's checks (PR-FBX-101, R1-D-522). Needs `@infrabyx/returns-packs` 1.3.0; an older kernel refuses the new packs.
