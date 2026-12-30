---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/config": minor
"@infrabyx/testing": minor
---

Bank payouts through Cashfree, step 1: `CashfreePayouts` of `@infrabyx/connectors/payouts`, off (`int.payouts.cashfree.enabled`) and never tried. New: `PAYOUT_ACTION`, `payoutApprovalPayload`, `PgPayoutRecordStore`, `startCashfreePayoutsStub`. `PAYOUTS` is REGULATED by default. Migration `connectors/0032`. R1-D-782; guide §7qg.
