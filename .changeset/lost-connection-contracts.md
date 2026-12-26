---
"@infrabyx/contracts": minor
---

A database connection that is lost no longer stops the process (PR-LD-44, PR-UDF-159, R1-D-657). `leaseConnection` listens while a connection is lent, and to the pool. `PoolProblem` has the kind `lent_error` and a `code`.
