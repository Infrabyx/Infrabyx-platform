---
"@infrabyx/tenancy": minor
---

The digest of a sealed approval payload is taken with a random part that is sealed with it, so a value in it cannot be found by trying. New: `ApprovalsEngine.covers(ctx, id, payload)`. Upgrade `cms`, `registers`, `workflow` and `connectors` with it (PR-FBX-1015, R1-D-678).
