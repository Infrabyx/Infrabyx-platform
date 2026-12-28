---
"@infrabyx/connectors": patch
---

Security: a directory update that changes roles and switches a person off no longer leaves the Keycloak account on. Zitadel's lists of users, roles and sessions are brought up to date before they decide anything (R1-D-695).
