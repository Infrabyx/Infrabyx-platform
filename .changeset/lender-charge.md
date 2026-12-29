---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

`LoanTransferred` and `ServicerChanged` are signed messages, and the new `ChargePosted` tells the LSP of a charge that the lender posts later (PR-073, question #379; R1-D-701; guide §7ww). **Finbyx and Udofin change on the same day:** `isRegulatedMessage` now answers true for the two transfer messages, so an unsigned one is refused. `ChargePosted` is signed, has the key (`charge_id`, `version`), and moves no money; nothing sends it until a lender uses it. `LoanCharge` has an optional `charge_id`. The mock lender sends the new message when a test asks, and the lender's contract cases check it.
