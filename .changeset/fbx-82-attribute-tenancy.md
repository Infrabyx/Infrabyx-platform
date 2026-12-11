---
"@infrabyx/tenancy": minor
---

A declared attribute on a function assignment (PR-FBX-82; R1-D-421; migration 0036): `FunctionPolicy.attributes` declares the attributes a function's assignment may carry (for example `HEAD` on `FN:ALCO_MEMBER`), each optionally `unique` per tenant or entity; `requestAssign` and `assignIn` take `attribute`; `FunctionAssignment.attribute`; and `holdersIn(tx, fn, entityRef?)` reads a function's active holders in the caller's transaction. Migration 0036 adds `attribute` and `attribute_unique` (written once) and a partial unique index.
