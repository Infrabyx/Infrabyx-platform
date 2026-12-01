---
"@infrabyx/connectors": minor
---

IDENTITY: the `uid` claim. Keycloak maps the admin-only `user_id` attribute to `uid` (`KEYCLOAK_UID_CLAIM_MAPPER`, added by `applyRealm` to existing realms) and `provisionUser({ userId })` sets it; Zitadel reads `user_id` metadata (PR-EQ-010; R1-D-378; guide §7gr).
