---
"@infrabyx/fakes": minor
---

`FakeLender.failDisbursement(applicationId)`: a payout that fails before it settles is told by `DisbursementFailed` (attempts from 1, the loan's id fixed by the first); the application stays accepted and `disburse` pays out the same loan (PR-UDF-092, R1-D-344).
