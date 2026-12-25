---
"@infrabyx/tenancy": minor
---

Security (PR-LD-33): an approval request whose payload was altered in the database is neither approved nor run. The payload is compared with `payload_digest` when it is approved and again before the executor, also when it is not sealed; the refusal is `ApprovalAlteredError` (409) with a ledger entry. Migration `tenancy` 0049 keeps what was asked, by whom, the checkers and the delay as they were made. Nothing to change in a product, unless it updates these columns itself. R1-D-625; guide §7mk.
