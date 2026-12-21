---
"@infrabyx/workflow": minor
---

`ApprovalWorkflow` calls the notifier's optional `decided(tx, record, "approved" | "rejected")` when a request is finally approved or rejected, so `approval.decided` reaches the maker (R1-D-511). See guide §7ji.
