---
"@infrabyx/tenancy": minor
---

`idempotent()` takes `hasher` and then stores the request's hash under the tenant's key (PR-OH-44, R1-D-656). Rows from before still answer their replays.
