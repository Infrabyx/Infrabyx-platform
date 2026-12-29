---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/notify": minor
---

A notice to a customer account whose person is signed out, by the account's id (PR-LD-56; R1-D-708). `customerContacts({ identity, accountOf? })` is the `contacts` of a `NotifyService`: the login of the account, or the email it verified, goes to the channel and is never given to the product. Nothing for an account that is closed, switched off, being erased or another tenant's. New: `SealedAddress`, `SealedContactResolver`, `NotifyContacts`; `ContactResolver.resolve` also gets the tenant of the notification. `accountLogin` answers nothing, and no error, for an account that Keycloak no longer has.
