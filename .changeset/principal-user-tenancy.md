---
"@infrabyx/tenancy": minor
---

`contextFromClaims` makes `principal.id` the token's `uid` (the `tenancy.user` id) when present and keeps `sub` in `principal.subject`; new `principalUserId(tx)` finds the caller's user by IdP subject for tokens without `uid` (PR-EQ-010; R1-D-378; guide §7gr).
