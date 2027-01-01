---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

PR-UDF-183: `ApplicationStatusChanged` has the optional field `lsp_application_ref` (version 1.9 of the Specification, PR-133), so that a service provider can tell which of its applications the lender's number belongs to. `FakeLender` sends it, and the lender contract asks for it in the first status of an application: that case is red for a lender until it sends the field. No migration. R1-D-835; guide §7ru.
