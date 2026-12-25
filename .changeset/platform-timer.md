---
"@infrabyx/tenancy": minor
"@infrabyx/workflow": minor
---

PR-EQ-056: a delayed action of the platform's own tenant is carried out by the timer. An action that was approved in platform scope runs in platform scope, for that one run; the timer itself gets no scope and no role. `ApprovalsEngine.executeDue` is new. Migration `tenancy` 0050 records the scope of each decision; an action approved before it is run by a person, as until now. R1-D-628; guide §7mn.
