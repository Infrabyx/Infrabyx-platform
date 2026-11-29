---
"@infrabyx/fakes": minor
---

`FakeLender` signs `DisbursementFailed`, and `returnDisbursement(applicationId)` returns a settled payout (`returned_utr`, `returned_at`); `disburse` then pays the loan out again with a new UTR and its own cooling-off end (PR-053; R1-D-350).
