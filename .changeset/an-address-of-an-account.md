---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
---

Two optional calls about the address of an account (PR-LDC-93; R1-D-707). `IdentityPort.changeEmail(user, email)` moves an account to an address that the person proved; refused for another tenant, an address in use and an account that a linked provider or a directory keeps. It needs `emailAsUsername: true` in the realm. `IdentityPort.tenantOf(email)` names the tenant of an address, for the server alone. Keycloak has both, Zitadel `tenantOf`.
