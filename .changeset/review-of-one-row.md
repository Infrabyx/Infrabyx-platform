---
"@infrabyx/contracts": minor
"@infrabyx/rules": minor
---

A row of a decision table with `review: true` answers only while a released review stands for exactly that row (PR-LD-58, R1-D-710). `enterRowReview`, `endRowReview` and `rowReviews` of `RulesService`; the release is an R4 approval of `rules.ruleset.publish` by another person. A changed row, or a review past its last day, gives `UNDETERMINED` with the reason `row_not_reviewed`, and every other row answers as before. `rowReviewMaxDays` sets a shorter life than 366 days. Migration `rules/0007`, two new tables. A table without `review` is as it was.
