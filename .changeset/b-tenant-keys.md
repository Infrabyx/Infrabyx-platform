---
"@infrabyx/contracts": minor
"@infrabyx/tenancy": minor
"@infrabyx/connectors": minor
"@infrabyx/crypto": minor
"@infrabyx/config": minor
"@infrabyx/consent": minor
---

A tenant's own encryption key for its sealed fields, off: `TenantKeys`, and `tenantKeyStatus`, `startKeyImport` and `finishKeyImport` in the KMS port; `RightsRequests` takes the tenant's key as `cryptoIn`. Migration `tenancy/0060` (PR-FBX-917, R1-D-754; guide §7pl).
