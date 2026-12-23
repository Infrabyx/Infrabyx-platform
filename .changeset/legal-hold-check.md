---
"@infrabyx/contracts": minor
"@infrabyx/consent": minor
"@infrabyx/cms": minor
"@infrabyx/feedback": minor
"@infrabyx/trust": minor
"@infrabyx/ai": minor
"@infrabyx/export": minor
"@infrabyx/testing": minor
---

The clean-up jobs skip records your product holds (OperationsHub PR-OH-24 of 23 Dec, second part; R1-D-547; guide §7kf).

- New optional `legalHoldCheck` on `ConsentPurge`, `CmsPurge`, `FeedbackSweep`, `TrustSweep`, `RunRetention` and `ExportService`. The job asks it just before each delete, in the same transaction, and keeps what it names. If it fails, nothing of that batch is deleted and the job fails.
- `@infrabyx/contracts/legal-hold`: the `LegalHoldCheck` type and the list of record kinds.
- `legalHoldCheckContractCases` in `testing`: run them against your own function.
- Without the function every job deletes what it did before. No migration or setting. (`CmsPurge` no longer fails when another sweep has just taken everything that was due.)
