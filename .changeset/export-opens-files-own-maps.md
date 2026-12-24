---
"@infrabyx/contracts": minor
"@infrabyx/export": minor
---

Exports can open values a product keeps encrypted, carry the files its records keep, and run under a map of the product's own with its own askers and approvers (Operations Hub PR-OH-35, LawDocs PR-LD-25 and PR-LD-27).

Run migration `export` 0007 before the new version starts. A map that uses none of this gives the same archive as before. An export that opens a sealed value needs a second person with a fresh second factor.
