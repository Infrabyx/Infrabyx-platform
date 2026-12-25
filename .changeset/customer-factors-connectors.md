---
"@infrabyx/connectors": minor
---

A second factor and passkeys for customers on Keycloak (PR-LD-12, PR-LD-28), off by default: `factors` in `applyCustomerRealm`, `factorSite`, `factors`, `mayConfirmFactorReset` and `secondLoginOf` on the adapter, migrations `0022` and `0023`. `assertCustomerStepUp` also accepts a fresh factor. `mfa` in the customer claims is the platform's own: what the identity provider writes there no longer passes through. `applyCustomerRealm` switches Keycloak's own `account` and `account-console` clients off in every customer realm. The in-memory store returns the newest session of a key, as PostgreSQL does. Guide §7mt.
