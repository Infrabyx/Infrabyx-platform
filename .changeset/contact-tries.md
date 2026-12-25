---
"@infrabyx/connectors": minor
---

Security (PR-LD-30): a try at a one-time code counts as a wrong one in the transaction that admits it, so that many tries at the same moment no longer all pass the back-off. It holds for contact verification and for every code of customer sign-in (sign-in, step-up, login change, second login, e-mail). A right code takes the count back, and so does an identity provider that does not answer (new optional `CustomerAuthStore.unanswered`).

`ContactVerification` also counts the codes to one address over all workspaces, in the platform's own tenant: the `context` function you give `PgCustomerAuthStore` is now called with `PLATFORM_TENANT_ID` too and must answer for the tenant it is given. No migration. R1-D-626; guide §7ml.
