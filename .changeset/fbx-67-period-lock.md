---
"@infrabyx/registers": minor
"@infrabyx/contracts": minor
---

Batch 4b (PR-FBX-67, PR-UDF-097; R1-D-440): the period lock and checker levels on a register change. `contracts`:
`RegisterSheet.periodColumn` (a required, given, unsealed `date` column). `registers`: migration `0003_period_lock.sql`
(`registers.period_lock`, which only moves later, and `row_version.post_close`); `closePeriod`, `closedUntil`,
`periodApprovalPolicy`, `REGISTER_PERIOD_ACTION`, `RegisterPeriodClosed` and `RegisterStoreOptions.periodLock`. A
write into a closed period needs an approval of at least R3 and is flagged `postClose`. `RowChangeInput.approval.levels`
passes checker levels to the approvals engine.
