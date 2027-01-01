---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
---

PR-OH-58 (Keycloak, off until the realm's specification asks for it): `passkeyProof` makes the token say `hwk` after a sign-in with a passkey alone; `accountsWithoutEmail` and `provisionNamedUser` for people without a mail address; the list of known passwords is in `policy/keycloak/`. Repaired for every realm at the next `applyRealm`: a browser is asked for a passkey that it can find again (`required`, where `Yes` was sent). R1-D-830; guide §7ro.
