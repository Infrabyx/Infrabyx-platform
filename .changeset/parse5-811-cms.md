---
"@infrabyx/cms": patch
---

`parse5` 8.0.1 to 8.1.1 (with `entities` 9.0.0) for `htmlToPortableText`: 8.1.1 fixes GHSA-wp8c-jm64-5g84 (HIGH, denial of service through incorrect low-surrogate pairing in crafted HTML). Asked for by FinbyxCl as PR-FBX-1003, which had overridden the pin; products can drop that override after this release (R1-D-520).
