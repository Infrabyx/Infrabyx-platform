---
"@infrabyx/contracts": minor
"@infrabyx/rules": minor
---

Database functions `rules.rows_reviewed` and `rules.rows_held` say whether named rows of a rule set are reviewed and released until a day, for a product's own triggers; an answer that is held back names every row it found and why it does not count (`Decision.rowsFound`) (PR-LD-66, R1-D-742; guide §7oz). Migration `rules/0008`.
