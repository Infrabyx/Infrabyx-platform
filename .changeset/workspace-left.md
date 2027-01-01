---
"@infrabyx/tenancy": minor
"@infrabyx/contracts": minor
---

PR-UDF-180, off: (a) people of the product's own staff ask for and approve the erasure of a workspace that has left (`Erasures` option `leftWorkspace`, `left` in the request, `tenancy.erasure_names_left_role`), only with the client's written yes and a complete exit; (b) who approved comes into the closed workspace for the start alone (`Erasures.letIn`, `Erasures.visit`). New stop `exit` and new notice `checker_signed_in`. `LegalHolds.placeByStaff` and `listByStaff`: the platform's staff records a legal hold in a workspace whose people are gone; `LegalHold` has `placedVia`. `lockErasures(tx, tenantId)` takes the lock of another workspace, from the platform alone. Migrations `tenancy/0068` and `tenancy/0069`. R1-D-822; guide §7ri.
