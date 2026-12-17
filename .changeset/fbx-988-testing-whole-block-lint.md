---
"@infrabyx/testing": minor
---

Three lint rules in `@infrabyx/testing/eslint` for the whole-block pattern (PR-FBX-988 R2a; R1-D-483; product guide §7ip): `ipb/no-click-handler-on-static` (a click handler on an element that is not a control and has no widget role), `ipb/no-nested-interactive` (a link, button, control or click handler nested inside another) and `ipb/block-needs-target` (a `ClickableCard`, `Tile` or `ListRow` without `href`, `action`, `onClick` or `disabledReason`). Products turn them on in their ESLint config; nothing changes until they do.
