---
"@infrabyx/config": minor
---

PRODUCT, BRANCH and ROLE setting levels (PR-FBX-15 part (1), owner answer #320; R1-D-525). Migration `config/0009` (expand-only) admits them in the value, change and version tables. A key opts in with `product_override`, `branch_override` or `role_override`, and a read names its product, branch and roles: `get(ctx, key, { productCode, branchId, roleIds })`, where the branch defaults to `ctx.branchId` and roles are given in the product's order. For a tighten-only key the strictest role wins. `explain()` adds `fromScopeId` and `consulted`. A BRANCH value is written only for the caller's `branchIds`. No existing key changes meaning.
