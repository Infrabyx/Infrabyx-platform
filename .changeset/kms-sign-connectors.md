---
"@infrabyx/connectors": minor
---

KMS signing (OWNER-KMS-SIGN-01; R1-D-427): `AwsKms` and `VaultTransit` gain `pinSigningKey`, refuse a message over 1 MiB, and fail closed with `IPB-PORT-001` and `meta.reason` `key_unknown`, `not_a_signing_key` or `key_version_unknown` (or `IPB-KMS-001` when the KMS will not use the key now). `VaultTransit` signs, verifies and answers the public key of a pinned `<name>:v<n>` only, so a signature made before a rotation still verifies. Both run the new `kmsSigningContractCases` (LocalStack, OpenBao).
