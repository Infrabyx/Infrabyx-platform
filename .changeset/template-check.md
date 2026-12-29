---
"@infrabyx/connectors": patch
---

Security: the check of a Word template (`validateTemplate`, and before every render) reads the whole file with a strict XML reader and also checks the filled document. Run `validateTemplate` over your stored templates once after the update (guide §7fi; R1-D-766).
