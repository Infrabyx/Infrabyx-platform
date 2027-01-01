---
"@infrabyx/contracts": minor
"@infrabyx/crypto": minor
"@infrabyx/tenancy": minor
---

PR-OH-57: `EntitlementChanged` takes an optional, signed `state: "OVER"`: the licence is over from that version on, without an end date. `HubLicences` answers `REVOKED` for it, and `HubLicence` has `over`. New option `leftOutMeter: "zero"`, and `tenancy.entitlement_limit_kept` in SQL: a meter that a newer version leaves out counts as 0. Without either nothing changes. Migration `tenancy/0067`. R1-D-819; guide §7rf.
