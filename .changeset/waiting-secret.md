---
"@infrabyx/notify": minor
"@infrabyx/connectors": patch
"@infrabyx/contracts": patch
---

LDC-97: an error of an identity adapter never holds the query of a call, nor the sentence of Zitadel's answer. New `NotifyService.enqueueSecretTo` with the option `fieldCrypto`: a letter with a secret in the caller's transaction, sealed until it is settled. Migration `notify/0016`. R1-D-799; guide §7qt.
