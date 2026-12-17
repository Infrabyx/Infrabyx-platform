---
"@infrabyx/ui": minor
---

Whole-block cards, tiles and rows, R2a of PR-FBX-988 (R1-D-483; product guide §7ip). Nothing changes until a product uses them.

**FinbyxCl, to switch it on** (every other product: nothing to do):

1. Install `@infrabyx/ui` 1.8.0 (and `@infrabyx/testing` for the lint rules). Keep `workbench.css` and `data-ibx-style="workbench"` from 1.7.0: the new components take the workbench look from them.
2. Build cards, KPI and queue tiles and list rows with `ClickableCard`, `Tile` and `ListRow` inside a `BlockList`: give each one target (`href`, or `action` for a form post) and put secondary controls in `actions`.
3. Use `OptionCardGroup` for a choice among a few options, `FilterChips` with `filterChipsFromQuery` for filters in the URL, `Drawer` (rendered by the list's route when the URL names a record) for record details, `StickyActionBar` at the end of long forms, `StatusChip` for statuses, and `DateDisplay` / `formatDateDisplay` (DD-MM-YYYY) and `formatAmountShortInr` (lakh/crore) on screens.
4. Turn on the three lint rules (`ipb/no-click-handler-on-static`, `ipb/no-nested-interactive`, `ipb/block-needs-target`) in your ESLint config. Guide §7ip has the details.

Also: `EmptyState` takes a decorative `icon`. No setting, migration or environment variable.
