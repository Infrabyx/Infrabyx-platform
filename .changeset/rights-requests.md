---
"@infrabyx/consent": minor
"@infrabyx/contracts": minor
"@infrabyx/config": minor
"@infrabyx/hlp": minor
"@infrabyx/workflow": patch
---

One register of what people ask about their own data (`RightsRequests`): access, correction, erasure, nomination and grievance, with two dates, a desk, reminders and a summary. It never deletes or sends anything. Off until a product builds it. Migration `consent` 0009; settings `priv.requests.answer_days` and `priv.requests.outer_days`; events `RightsRequestReceived` and `RightsRequestClosed`. PR-EQ-026 (1); R1-D-587; guide §7lh.

`WorkflowTimers`: a timer that is set again while it fires keeps its new time; before, it could be marked as fired and never run.
