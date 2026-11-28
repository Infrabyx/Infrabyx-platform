---
"@infrabyx/contracts": minor
---

`contracts/events` (PR-UDF-090, R1-D-332): `KFSIssued` takes an optional, strict `loan_terms` (`annual_rate_bp`, `rate_type` `FIXED` or `FLOATING`, `frequency` from `@infrabyx/regcalc`'s `FREQUENCIES`, `instalment_count` up to 1,200, `disbursal_date`), additive under Ecosystem §3.4: every older producer's payload validates unchanged. New exports `KfsLoanTerms`, `KFS_RATE_TYPES`, `KFS_LOAN_TERM_FREQUENCIES` and `KFS_MAX_INSTALMENTS`. Producers that send it should give each `charges[]` entry its `recurrence`.
