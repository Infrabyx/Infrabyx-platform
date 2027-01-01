---
"@infrabyx/contracts": minor
---

PR-UDF-1007: `LATER_LOAN_EVENTS`, five messages for loans with a property, a vehicle, a business, a course, an invoice, gold or a household behind them: `LoanDetailsProvided`, `LoanStepRecorded`, `PayeeConfirmationRequested` and `PayeeConfirmationAnswered` (both signed), `MetalPricePublished`. `CollateralPledgeCreated` takes an optional `application_id`, `CollateralReleased` an optional `application_id` and `loan_id`. The names are those of version 1.9 of the Specification (PR-131). Schemas only: nothing is sent. R1-D-831; guide §7rp.
