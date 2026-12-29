---
"@infrabyx/tenancy": patch
"@infrabyx/ui": patch
---

The masking rules are a module, so an app that bundles `@infrabyx/tenancy` finds them in an image too (PR-LD-72). The kit's stylesheet carries every rule that React Aria writes into the page for the date pickers; a strict policy needs no exception (LDC-96; guide §7ir; R1-D-768).
