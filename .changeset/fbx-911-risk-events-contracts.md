---
"@infrabyx/contracts": minor
---

The four unsigned §6.22 risk events (PR-FBX-911; R1-D-430, R1-D-431): `KriBreachedData`, `LossEventRecordedData`, `StressTestCompletedData` and `RiskSnapshotPublishedData`, registered in `RISK_EVENTS` with §6.22's idempotency keys (`riskIdempotencyKey` covers them), with `KRI_RAG`, `LOSS_EVENT_KINDS`, `BASEL_EVENT_TYPES`, `LOSS_AMOUNT_BANDS`, `RISK_SNAPSHOT_PRODUCERS`, `RISK_SNAPSHOT_SCOPES`, `RISK_SNAPSHOT_GRAINS`, `RISK_CERTIFICATION_STATES`, `RISK_SNAPSHOT_MAX_METRICS` and the four type constants. None is a regulated message. Every string is read for raw personal data, as for `LimitBreached`; an individual borrower's loss is banded, never an amount.
