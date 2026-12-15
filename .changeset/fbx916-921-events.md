---
"@infrabyx/contracts": minor
---

`NOCIssued` (Ecosystem Spec §6.3; PR-FBX-916): `NOCIssuedData`, `SERVICING_EVENTS` and `servicingIdempotencyKey` (key `loan_id`). `ReconciliationBreakRaised` (§6.16; PR-FBX-921): `ReconciliationBreakRaisedData`, `RECONCILIATION_EVENTS`, `RECONCILIATION_BREAK_TYPES` and `reconciliationIdempotencyKey` (key `recon_run_id`, `break_id`). Neither is a regulated message; neither carries personal data.
