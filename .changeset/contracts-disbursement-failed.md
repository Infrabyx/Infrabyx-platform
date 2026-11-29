---
"@infrabyx/contracts": minor
---

`DisbursementFailedData` and `ORIGINATION_EVENTS.DisbursementFailed` (`in.infrabyx.servicing.DisbursementFailed.v1`, lender → LSP, keyed `(loan_id, attempt)`, subject `loan_id`): the Specification's attempt, reason and next step, the time, and `LoanDisbursed`'s application references (at least one); strict; the lender's words plain, with no link and no account-like number. Unsigned until §3.6 lists it (proposal PR-053; PR-UDF-092, R1-D-344).
