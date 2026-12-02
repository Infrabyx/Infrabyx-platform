---
"@infrabyx/connectors": patch
---

`assertMfaForRoles` and the Keycloak enrolment action read SMS exclusion through `smsExcludedBy`, so `mfaFloor({ smsExcludeOps: true })` applies to every `OPS_*` role (PR-OH-20).
