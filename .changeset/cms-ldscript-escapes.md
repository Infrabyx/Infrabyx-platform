---
"@infrabyx/cms": patch
---

`ldScript` now writes `<`, `>`, `&`, U+2028 and U+2029 in its JSON-LD as `\u` escapes, not only `<` (IPB-02, XSS; PR-EQ-005; R1-D-377). `JSON.parse` reads the same object back, so search engines see no change; a product's own serializer kept for this can be retired (guide §7gq).
