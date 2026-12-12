---
"@infrabyx/testing": minor
"@infrabyx/connectors": patch
---

Batch 58 (PR-FBX-901; R1-D-438). `testing`: `KeycloakLoginDriver`, which drives Keycloak's login pages as a browser
would (authorisation code flow with PKCE S256, password, forced password change, TOTP enrolment, OTP login) and returns
the code and its verifier, with `totp` (RFC 6238), `keycloakPageKind` and `keycloakTotpSecret`. Tests only.
`connectors`: the IDENTITY contract leg uses it from `@infrabyx/testing` instead of its own copy.
