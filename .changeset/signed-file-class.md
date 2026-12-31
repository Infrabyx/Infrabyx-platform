---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": patch
---

PR-LD-74: `LeegalityEsign`, `DigioEsign` and `FakeEsign` take `signedFileClass`, the STORAGE class of the signed files and their certificates: `REGULATED` (as before, when it is not given) or `CONFIDENTIAL`. No lock and no period is set by the adapter. New in `contracts`: `SIGNED_FILE_CLASSES`, `SignedFileClass`, `signedFileClass`. R1-D-801; guide §7qv.
