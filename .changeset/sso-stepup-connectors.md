---
"@infrabyx/connectors": minor
---

A step-up through a customer's own provider (PR-LDC-86), all off by default: `freshSignIn` on a connection, `brokerSecondFactor` (the realm's own code or passkey after the provider, by level) and `apiClient.requirePushedRequests` in `applyRealm`. Zitadel refuses `freshSignIn`. Guide §7ms.
