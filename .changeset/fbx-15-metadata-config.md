---
"@infrabyx/config": minor
---

PR-FBX-15 parts (3) and (4) (R1-D-509): `SettingDef` (and `settings-tree.yaml`) gains `class` (`REGULATORY_FLOOR`, `COMMERCIAL`, `FIXED`), `citation`, `floor`, `owner`, `checkerRole`, `uiGroup`, `levelsAllowed`, `stepUp` and `required`, checked when a registry is built. A `REGULATORY_FLOOR` value past its floor is refused at every tier with `IPB-UX-015` and the citation, and ignored on read; a `FIXED` key is written by the pipeline only; `checkerRole` becomes the change request's first approval level; a `stepUp` key needs `{ stepUp: { mfa, iat } }` within 300 seconds on `set`, `setIn`, `propose`, `submit` and `withdraw`. New: `SettingsService.attention(ctx, { withinDays })` (pending per section with their checkers, the caller's drafts, changes due soon, required keys unset at TENANT; no values) and the version stores' `openWork`. See guide §7jh.
