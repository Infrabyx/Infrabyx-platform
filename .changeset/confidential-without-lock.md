---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
---

Only `AUDIT` and `REGULATED` need a bucket with a lock. `health()` of the S3 adapter no longer asks for one on the other classes, a write with a retention date to a bucket without a lock is refused with `IPB-STOR-004`, and a web snapshot with `retainUntil` goes to `REGULATED` when no class is named (PR-085, R1-D-694).
