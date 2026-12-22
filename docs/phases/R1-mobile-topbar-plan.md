# R1 — the compact top bar and `ipb/no-native-date-input` (owner addendum, 22 Dec 2026; R1-D-530)

Source: the owner's review of FinbyxCl's screens, 22 Dec 2026, 16:50 IST, ahead of the PR-FBX survey items. One
`ui` and `testing` minor, a verified release, a post on FinbyxCl #375.

## 1. The compact top bar (`ui` minor)

Today, at 390 px, the date, the search and the toolbar take three rows (about 260 px) before any content.

- **Interface.** `HeaderProps.compact?: boolean`, `HeaderProps.narrowUtilities?: ReactNode`,
  `AppShellProps.menuExtras?: ReactNode`, `SEARCH_SHEET_ID`, client `SheetFocus`. No new message keys (the search
  button's name is `ui.search.label`, the drawer region's `ui.sidebar.menu`).
- **Below 48rem.** One row, at least 56 px: menu button, brand (ellipsis when long), search button, the narrow
  utilities (the inbox with its badge), the account menu. The search is a native popover sheet at the top; focus
  moves to the field when it opens. The switcher, the business date and Create are hidden only when the drawer
  carries `menuExtras` (`body:has(...)`), so nothing is lost when a product leaves it out.
- **From 48rem.** Unchanged: `display: contents` wrappers keep the full bar's layout.
- **Create:** in the drawer, not a floating button (the owner allowed either; one place, no button over content).
- **Opt-in** (`compact`), so the five other products' bars do not change until they pass `menuExtras` (owner
  question #327).
- **Tests.** Markup (`workbench.test.tsx`); browser at 360 and 390 px and at 1280, both styles, Chromium and WebKit
  when installed (`topbar.browser.test.ts`): one row of 52 to 60 px, every part inside the screen, no sideways
  scroll, the sheet's focus and Esc, the drawer's date and Create, axe clean in each state.

## 2. `ipb/no-native-date-input` (`testing` minor)

- Refuses `<input type="date">` and `type="datetime-local"` (literal, any case) and a `Field` of those types
  (option `components`). Computed types are not checked. Rule tests in `eslint/rules.test.mjs`.
- **Opt-in now; on by default from the next minor**: the guide's product config lists it, and the platform's own
  studio forms (`studio/content.tsx`, `policies.tsx`, `claims.tsx`) move to `BusinessDatePicker` first.

## 3. Exit gate

IPB-09 required checks green; the release run, BOM signature, attestations and registry checksums recorded in
STATUS; the post on FinbyxCl #375.

## 4. Owner decisions

- #327: make `compact` the default in the next `ui` minor? Default taken: opt-in.
