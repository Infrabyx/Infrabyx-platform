---
"@infrabyx/contracts": minor
---

`DisbursementFailed` is a regulated message (PR-053 §1, owner-approved): it joins `REGULATED_MESSAGE_EVENTS`. `DisbursementFailedData` takes optional `returned_utr` and `returned_at`, both or neither, for a payout returned after `LoanDisbursed` (§3, option a). Consumers move before a lender sends them (R1-D-350).
