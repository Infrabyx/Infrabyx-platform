---
"@infrabyx/ui": minor
---

An opt-in shell style, R1 of PR-FBX-988 (R1-D-480; product guide §7in). Nothing changes unless a product opts in.

**FinbyxCl, to switch it on** (every other product: nothing to do):

1. Install `@infrabyx/ui` 1.7.0.
2. In each app's root layout, import `@infrabyx/ui/workbench.css` after `@infrabyx/ui/styles.css` and
   `@infrabyx/ui/tokens/fbx.css`, and set `data-ibx-style="workbench"` on `<html>` (`WORKBENCH_STYLE` and
   `WORKBENCH_CSS` are exported for inlined CSS).
3. Pass your icons and counts to the navigation (`icon`, `count`), fill `Header`'s new slots, wrap the sidebar in
   `SidebarFrame` and put `PageHeader` in `AppShell`'s `head`. Guide §7in has the details.

Below 48rem the sidebar stacks above the page; its drawer comes in R2 (owner, 17 Dec 2026).

- Sidebar rows are whole-row links with an icon and a count pill, 36 or 44 px by density, with hover and pressed
  states; the current row is tinted with a 2px bar and keeps `aria-current`. `NavPage` and `NavGroup` take `icon`, and
  `NavPage` takes `count`; `GroupedNav sections="modules"` lists a group's modules as sections.
- The tab bar shows a 2px indicator under the selected tab and counts as "· 38", and never wraps: it scrolls inside
  itself with shaded edges.
- `Header` gains `businessDate`, `create`, `utilities` and `account` slots (`brand` is now optional), filled with the
  new `BusinessDateChip`, `TopSearch` (POST, with a shortcut hint), `CreateMenu`, `IconButton` (accessible name and
  badge) and `AccountMenu`. `LinkMenu` is the shared menu button of links.
- `PageHeader` (breadcrumb, title, subtitle, primary action) goes in `AppShell`'s new `head`, above the tabs;
  `SidebarFrame` holds the workspace switcher, module switcher, navigation and footer; `WorkspaceSwitcher` takes a
  `mark` and a workspace `description`.
- Three derived colour tokens, `--colour-primary-tint`, `--colour-hover` and `--colour-pressed`, computed per product,
  theme and brand pack with their contrast pairs checked; the surface itself in the high-contrast themes.
