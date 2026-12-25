---
"@infrabyx/workflow": minor
"@infrabyx/config": minor
---

Security (PR-EQ-054 (2)): the approval policy tells "nobody set it" from "it could not be read". A tenant's `mc.*` setting that cannot be read, or whose stored value is not usable, now refuses the request, the decision or the run; before, the platform's own rule was used and an organisation's stricter one dropped. One failing timer no longer keeps the others waiting. `explain` of `@infrabyx/config` marks a stored value that was left out only because it is looser. R1-D-627; guide §7mm.
