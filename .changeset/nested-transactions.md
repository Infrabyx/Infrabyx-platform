---
"@infrabyx/contracts": minor
"@infrabyx/tenancy": minor
"@infrabyx/testing": minor
"@infrabyx/audit": patch
"@infrabyx/connectors": minor
---

A transaction opened inside another no longer waits for the same pool (LDC-84). Guide §7mb; R1-D-609. No migration.

Before, as many simultaneous requests as the pool is wide, each reading a setting inside its own transaction, waited for each other for ever and froze the process. `PgKernel` now takes nested connections from a bounded reserve (`connections: { nestedMax, connectTimeoutMs }`). No service changes.

A wait for a connection ends after 30 seconds, or the pool's own limit, with `IPB-DB-003`, the metric `db_pool_problem_total` and a log line. New: `@infrabyx/contracts/db-pool` and `nestedTransactionContractCases` in `@infrabyx/testing`.
