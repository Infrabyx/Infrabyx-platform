---
"@infrabyx/ui": minor
---

A product passes its own look, a `ProductLook`, to `buildTheme` and `themeCss`: its colours in four themes, its own named colours and their pairs, fonts and shape, all checked for contrast (PR-LDC-76). Every sheet has `--color-tint`, `--color-panel-current` and `--color-panel-line` (PR-LDC-77). `AppShell` takes `sidebarTone`, and `data-ibx-chips="pattern"` gives each status a pattern (PR-LDC-78). A primary derived for a dark theme passes on every surface (PR-LDC-80). `PageTabs` takes `shown` for one line with the rest under "More" (PR-LDC-85). Without these a product looks as before. Guide §7mr.
