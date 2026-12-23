---
"@infrabyx/notify": minor
"@infrabyx/tenancy": minor
---

Queue and approval defects from OperationsHub (PR-OH-16 and PR-OH-22 (2), (4) of 23 Dec; R1-D-543; guide §7kc). **Two migrations: `tenancy/0040`, `notify/0009`. Run them before the new code.**

- `notify`: a worker claims a delivery before it sends it, so two workers never send one message twice; an in-app message is stored once per delivery; each digest entry goes into one digest. The ledger has a new action, `notify.delivery.claim`.
- `notify`: `setPreferences` no longer counts a channel that is switched off (`kill.msg.<channel>`) as one that still reaches the person for a mandatory class.
- `tenancy`: a request with levels can need up to 15 checkers (five levels of three), as the engine already allowed; the table's check stopped at 3.
