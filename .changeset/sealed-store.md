---
"@infrabyx/contracts": minor
"@infrabyx/crypto": minor
"@infrabyx/connectors": minor
"@infrabyx/tenancy": minor
---

A sealed store (PR-EQ-027): `SealedStore`, a product schema that only its own database role and pool reach, with every read and write logged by purpose; `SealedFieldCrypto` and `sealedStoreKeyId`, the tenant's own key for it, with no fall-back; `KmsPort.createSealedStoreKey?` on AWS KMS, Vault Transit and `LocalKms`; `tenancy.register_sealed_store` (migration 0042); the `sealed-store` rule in the RLS lint. Opt-in. R1-D-559; guide §7kq.
