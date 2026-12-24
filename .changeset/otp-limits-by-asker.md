---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
---

Customer sign-in codes: the limits per account are divided by who asks. A part is kept for a device that signed in to the account before, and `startChallenge` takes `source` (from `clientLimitKey`), so that one source can use only a part of the rest. The account's totals stay those of IPB-02; a device the account does not know now locks after seven wrong codes instead of ten. No migration (PR-LD-18, R1-D-598; guide §7lr).
