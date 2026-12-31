---
"@infrabyx/contracts": minor
"@infrabyx/config": minor
"@infrabyx/tenancy": minor
"@infrabyx/notify": minor
---

PR-UDF-179: a daily job deletes messages (`MessageCleanup`) and sent envelopes of every outbox (`OutboxCleanup`) that are older than the product's days. Off: it needs the setting `trust.cleanup.decisions` and the same decision in code. A year at least; the first run counts only; the product names what has to stay. `LEGAL_HOLD_RESOURCES` has two more: `notify.notification` and `outbox`. Migrations `tenancy/0066`, `notify/0017` and `notify/0018`. R1-D-806; guide §7qz.
