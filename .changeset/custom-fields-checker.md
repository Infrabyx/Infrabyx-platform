---
"@infrabyx/contracts": minor
"@infrabyx/config": minor
---

A tenant's own field needs a checker only when it holds personal data (owner answer #353). A field that looks like personal data cannot be classed `none`; a field for an Aadhaar number, a password, a PIN or a one-time code is refused. Migration `config/0014`, then `infrabyx-migrate --settings`. Guide §7mg; R1-D-619.
