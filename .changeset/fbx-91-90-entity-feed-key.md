---
"@infrabyx/contracts": minor
"@infrabyx/crypto": minor
"@infrabyx/connectors": minor
"@infrabyx/testing": minor
"@infrabyx/tenancy": minor
"@infrabyx/workflow": minor
---

Batch 63 (PR-FBX-91, PR-FBX-90; R1-D-436). `workflow`: checklists and obligations scoped by legal entity
(`legal_entity_id`, `tenancy.entity_allowed` RLS) and an idempotent `ChecklistService.start`; migration 0009.
`tenancy`: `tenancy.entity_allowed` (0037), the feed key's epochs (0038) and `FeedPseudonyms`
(`ps_<epoch>_<HMAC>` pseudonyms under a KMS-held key, R3 rotation and BYOK). `contracts`: optional `KmsPort.mac` and
`createTenantMacKey`, `KMS_MAC_MAX_BYTES`. `connectors`, `crypto`: the MAC operations on AWS KMS, Vault Transit and
LocalKms. `testing`: `kmsMacContractCases`.
