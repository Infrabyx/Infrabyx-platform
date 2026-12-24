---
"@infrabyx/testing": patch
---

`startPostgres().end()` waits up to two seconds for connections that are still closing before it drops the database. A pool of the test's own says it has ended a moment too early, and the forced drop then failed a run whose tests had all passed ("terminating connection due to administrator command"). A connection that a test forgot is still cut, after those two seconds.
