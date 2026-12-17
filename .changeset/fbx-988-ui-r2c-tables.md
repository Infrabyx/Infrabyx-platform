---
"@infrabyx/ui": minor
---

R2c of the opt-in design style: the full DataTable and small screens (PR-FBX-988; R1-D-488, owner question #302;
guide §7is).

- `DataTable`: `rowHref` (the whole row opens its record), `rowId`, `rowActions`, `selection` (checkboxes posting
  with a bulk form), `Column.sortHref` with `aria-sort`, `stickyHeader`, `stickyFirstColumn`, `empty`, `t`. Markup
  without the new props is unchanged.
- `TableToolbar`, `DensityToggle`; the workbench look for tables, the column chooser and saved views.
- New subpath `@infrabyx/ui/table`: `BulkActionBar` (count, select all, clear; nothing posted with none selected).
- New subpath `@infrabyx/ui/virtual-table`: `VirtualTable` for lists longer than about 200 rows (TanStack Table and
  TanStack Virtual).
- `TabBar` (at most five, below 48rem), `Sheet` (bottom sheet), `SidebarMenuButton`, `AppShell` `sidebarDrawer`
  (the sidebar as a drawer below 48rem), `Header` `start`.
- `Drawer`: focus on its title when opened, Esc closes it, `returnFocusId` returns focus to the row that opened it;
  the drawer now always has an id.

**What FinbyxCl switches or changes:** give record lists `id`, `rowId` and `rowHref` and move cell links into
`rowActions`; add `selection` with a `BulkActionBar` after the table (check each posted id on the server); turn
header sorting into `sortHref` links; set `stickyHeader` on long tables and `stickyFirstColumn` on wide ones; put
filter chips, saved views, the column chooser and `DensityToggle` in a `TableToolbar`; use `VirtualTable` only for
lists over about 200 rows; pass `returnFocusId` to drawers; set `sidebarDrawer` with `SidebarMenuButton` in the
header; use `TabBar` and `Sheet` in the portal and field app. No setting, migration or environment variable.
