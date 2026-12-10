---
"@infrabyx/contracts": minor
---

Data schemas for three Ecosystem domains (PR-FBX-86, 88, 902, 905; R1-D-414). `risk` (§6.22): `LimitBreachedData` and `CapitalRatioComputedData`, regulated, with the risk-feed rules (`legal_entity_id`, `ps_` pseudonyms, no raw PII; `riskPersonalDataProblems`). `grievance` (§6.12): the six grievance events. `portability` (§6.26): `StorageTargetConnectedData`, `BackupCompletedData`, `RestoreTestedData`. Each domain has a registry (`RISK_EVENTS`, `GRIEVANCE_EVENTS`, `PORTABILITY_EVENTS`) with the Specification's idempotency keys and an idempotency-key helper.
