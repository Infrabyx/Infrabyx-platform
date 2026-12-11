---
"@infrabyx/contracts": minor
---

`KmsPort` signing (OWNER-KMS-SIGN-01; R1-D-426, R1-D-427): `KMS_SIGN_MAX_BYTES` (1 MiB); `sign` promises any message up to it and refuses a longer one with `IPB-PORT-003` `message_too_large`; the new optional `pinSigningKey(keyId)` answers a version-pinned key id (AWS the key ARN, Vault `<name>:v<n>`) to use as the JWS `kid`, and refuses a key that cannot sign with `IPB-PORT-001` `not_a_signing_key`.
