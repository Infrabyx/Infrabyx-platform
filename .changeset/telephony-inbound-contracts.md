---
"@infrabyx/contracts": minor
---

TELEPHONY inbound calls and keep-until dates (PR-FBX-74; guide §7go). `CallRecording` accepts `retainUntil` (a date) as an alternative to `retentionDays`, with an optional `minRetentionDays` floor; `retentionDays` is now optional in the type (exactly one of the two). New: `RECORDING_MAX_DAYS`, `recordingLock`, `InboundLineConfig`, `InboundDelivery`, `InboundCall`, the optional `TelephonyPort.receiveInbound`, and `StoredRecording.retainUntil`.
