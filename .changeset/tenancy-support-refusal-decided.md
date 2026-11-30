---
"@infrabyx/tenancy": minor
---

`SupportAccess.refuse(ctx, id, reason?)` keeps the tenant's reason (1 to 500 characters on one line) on the grant as `refusalReason` and in the `security.support_access.refuse` entry, and `BreakGlassTenantApproval.decided(ctx, { limit? })` lists the scoped grants the tenant has decided on (approved, expired, refused, revoked), newest first; migration tenancy/0034 (PR-FBX-73; R1-D-355).
