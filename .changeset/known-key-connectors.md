---
"@infrabyx/connectors": minor
---

`signOut(claims)` ends one session and keeps only the thumbprint of its key for up to 30 days, so that the next code to the same browser is not counted among strangers (PR-OH-40, R1-D-637). Migration `connectors/0024`. Removing a device, signing out everywhere, closing the account and a security revocation forget it at once. `CustomerSignInRetention` deletes what is due and answers one number more, `keys`.
