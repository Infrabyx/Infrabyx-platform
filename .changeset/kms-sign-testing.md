---
"@infrabyx/testing": minor
---

`kmsSigningContractCases` (OWNER-KMS-SIGN-01; R1-D-427): six cases for a KMS adapter that signs regulated messages: the round trip under the pinned `kid`, tamper, another key, an unknown key and replay, the 1 MiB bound, an approval record through `signRecord`, rotation, and failing closed with `assertSigningKey`; with the synthetic `capitalRatioComputedEvent` and `limitBreachedEvent`.
