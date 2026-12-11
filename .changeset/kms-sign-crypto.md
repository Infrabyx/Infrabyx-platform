---
"@infrabyx/crypto": minor
---

KMS signing for regulated messages (OWNER-KMS-SIGN-01; R1-D-427): `kmsRegulatedSigner`, `kmsVerifyKey`, `pinnedSigningKeyId` and `assertSigningKey` (a boot check that the key exists, is P-256 and round-trips a fixed message, else `IPB-KMS-001` with `signing_key_missing`, `signing_key_not_p256` or `signing_key_round_trip_failed`). `LocalKms` refuses a message over 1 MiB and a key that cannot sign, and gains `pinSigningKey`.
