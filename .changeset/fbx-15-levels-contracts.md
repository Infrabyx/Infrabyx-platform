---
"@infrabyx/contracts": minor
---

`SettingTier` gains `PRODUCT`, `BRANCH` and `ROLE`, between `ENTITY` and `UNIT` (PR-FBX-15 part (1), owner answer #320; R1-D-525). **A product with an exhaustive `switch` over `SettingTier` must handle the three** (a compile error, not a runtime change); `SettingChanged` events may carry them. `displayTier` shows them as `ORG`. New: `TENANT_SCOPED_TIERS` and `isTenantScopedTier`.
