---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/ui": minor
---

The signed-in person's display name for the account menu (FinbyxCl PR-FBX-989; R1-D-492). The IDENTITY port gains
an optional `displayNameOf({ sub, tid })`: given the request's own verified claims, it reads the user's display
name and nothing else, and refuses with IPB-IDN-001 (`tenant_mismatch`) when the user is not in the session's
tenant. Keycloak reads the user once; Zitadel reads the profile and the tenant metadata; both are in the adapters'
contract tests. `@infrabyx/ui` adds `initialsOf(name)` ("Asha Kumar" → "AK", whole graphemes for Devanagari) in
`@infrabyx/ui/i18n`, and `AccountMenu`'s `initials` now defaults to the initials of `name`.

What to change: in your `/auth/me` (or the shell's loader), call `identity.displayNameOf?.(req.verifiedClaims)`
and pass the name to `AccountMenu`; drop the person-icon fallback once it is there. No migration, setting or
environment variable.
