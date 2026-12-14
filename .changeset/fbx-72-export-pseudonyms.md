---
"@infrabyx/contracts": minor
"@infrabyx/export": minor
"@infrabyx/crypto": minor
---

PR-FBX-72 (C-33): a register column may say it `identifies` a person or a party, and `registerExportExternal` writes a keyed pseudonym (HMAC-SHA-256 through `KmsPort.mac` under the tenant's MAC key, 128 bits) in its place for a file that leaves the tenant; a REGULATED column without `identifies` is refused (IPB-EXP-004, `export_unmasked`). The crypto registry records the new use.
