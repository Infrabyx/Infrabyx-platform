---
"@infrabyx/connectors": minor
"@infrabyx/contracts": minor
"@infrabyx/notify": minor
---

One message with a secret of the product's own, such as the link of a letter to sign, to an account by its id: `NotifyService.sendSecretTo` keeps neither the secret nor the address. `ContactVerification.startForAccount` and `confirmForAccount` send a code to the same account (PR-LD-65, R1-D-743; guide §7pa).
