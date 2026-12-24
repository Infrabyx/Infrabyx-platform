---
"@infrabyx/rules": minor
"@infrabyx/contracts": minor
---

`RulesService` takes `publishCheck` (the product's own check inside the publishing transaction) and `publishPlatformCheckerRoles`. Several published versions of a rule set or a parameter schedule may wait for their dates; `listRuleSets` and `listSchedules` give them in `scheduled`, and `scheduledVersion` is the next one. `simulate(..., { answers: true })` returns the version's full answer to every input. No migration. PR-EQ-043; R1-D-591; guide §7ll.
