---
"@infrabyx/cms": minor
---

Owner answer #230 (R1-D-339): every library template's filled copies need a reviewer's approval unless the owner has marked the template exempt. `publish` takes `approvalRequired` as optional (default `true`) and refuses `false` (`approval_exemption_refused`) unless the code is in `TEMPLATE_APPROVAL_EXEMPT`, the owner's list (empty). A version stored without approval under 1.2.0 is read as needing it. New exports: `TEMPLATE_APPROVAL_EXEMPT` and `templateApprovalExempt`.
