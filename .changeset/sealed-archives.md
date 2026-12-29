---
"@infrabyx/crypto": minor
"@infrabyx/export": minor
---

An archive can be delivered so that only the lender opens it (PR-UDF-166 (3), question #384; R1-D-700; guide §7vv). `registerTarget` takes `sealCertificate`; a second ORG_OWNER approves its fingerprint; `activateTarget` writes a sealed test file; and `confirmSealedTarget` takes the code from it and makes the target ACTIVE. Archives then arrive as `<archive>.<16 characters of the fingerprint>.zip.cms`, which OpenSSL 3 opens; after a lost key they can be sent again for a new certificate. **A lost private key makes the delivered archives unreadable for everybody.** New in `crypto`: `readSealCertificate`, `sealForCertificate`. New fields: `StorageTargetRecord.seal`, `ExportDelivery.sealedSha256`. Migration `export/0009` (expand-only). Nothing changes for a target without a certificate.
