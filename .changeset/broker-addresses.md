---
"@infrabyx/connectors": minor
"@infrabyx/contracts": minor
---

Security: tenant sign-in providers (EquatorCl PR-EQ-025, PR-EQ-027 (4); R1-D-544; guide §7ka).

- `upsertIdentityProvider` (Keycloak) hides the provider on the realm's own sign-in page, which named every tenant's provider to any visitor. **Save each existing provider once more to hide it.** `kc_idp_hint` works as before.
- Both adapters refuse a provider address that is not a public host, or that resolves to a private address, before the identity service reads it. The Keycloak adapter checks the addresses inside the imported document too.
- `VerifiedClaims.auth_time`: when the person signed in. Count a step-up's age from it, not from `iat`, which a silent renewal also refreshes.
