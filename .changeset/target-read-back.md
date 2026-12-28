---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/crypto": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

A storage target can read a file back, checked (`openRead`, `readStorageTarget`), and the S3 target takes a file larger than 256 MB in parts (`putParts`, `describe().maxPartsBytes`). Its `credentials` may have an end. `crypto` has `Sha256Stream`. The new port methods are optional (PR-UDF-166, R1-D-693).
