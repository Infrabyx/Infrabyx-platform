---
"@infrabyx/ui": minor
---

DataTable cards below 48rem, the drawer's focus-out close and the switcher's descriptions (FinbyxCl PR-FBX-994,
P14-B093, PR-FBX-993; R1-D-495). `DataTable` takes `card={{ columns, status? }}`: below 48rem each row becomes a
card with the row header as its link, two to four chosen columns as label and value, and an optional status column
on the header line. The cards are still the table's rows: every element states its role (`table`, `row`,
`rowheader`, `cell`), so Safari keeps the table for screen readers after the CSS change; the column headers are
visually hidden, never removed. Without `card` the markup is unchanged. The sidebar drawer (`sidebarDrawer`) now
closes when keyboard focus leaves it (Tab past the last row, Shift+Tab before the first) and returns focus to the
menu button; there is no focus trap. `WorkspaceSwitcher` shows each workspace's description under its label in the
menu, as it did in the summary.
