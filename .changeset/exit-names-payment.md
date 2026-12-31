---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

PR-FBX-2011: `CoolingOffExitRequested` and `CoolingOffExitAnswered` take an optional `disbursement_utr`, the payment the borrower exits from. With it the request's key is `(loan_id, disbursement_utr)`; without it nothing changes. `originationIdempotencyKey` counts it. `FakeLender` answers a request after a returned payout and a new payment once more, and the lender contract has a case for it. R1-D-813; guide §7rb.
