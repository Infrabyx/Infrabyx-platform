# R2 plan: whole-block components and the core set, to the modern UI/UX standard (PR-FBX-988 R2)

Status: drafted 17 Dec 2026 (sixty-fifth session) from the owner's message of 17 Dec 2026, 14:00 IST. Package: `ui`
minors, `testing` minor (the lint rules). Decisions R1-D-483 (R2 defaults), R1-D-484 (libraries); owner question
#300. Follows `docs/phases/R1-design-style-plan.md` (R1, `ui` 1.7.0); its binding rules (tokens only, white-label
locks, WCAG 2.2 AA in four themes, no horizontal scroll at 1280/1440/390 px, the default style unchanged, the size
check, nothing of a product's brand here) still hold.

## 1. What is asked

The owner made the product's **Modern UI/UX Standard v1.0** binding for R2 to R4 (owner, 17 Dec 2026; the product's
`docs/design/FBX-modern-ui-ux-standard-v1.md`, private, on the product's default branch since 17 Dec 2026). Its core for the platform:

- **Whole-block click (§2.1–2.5).** Every block that opens or selects one thing (cards, KPI and queue tiles, list
  rows, inbox and search results, table rows that open a record, option cards, drop zones, navigation rows, tabs,
  menu items) is **one** click target over its whole area: one real `<a>` or `<button>` whose hit area is stretched
  over the block (the link's `::after` covers the positioned block). Secondary actions are separate, smaller controls
  stacked above that layer; nothing interactive is nested inside the primary link. Hover, pressed, focus-visible (a
  2 px ring around the **whole** block at 3:1), selected and disabled states apply to the whole block. 44 px on touch,
  36 px on desktop.
- **Underlines (§2.6)** only in running prose and in table cells holding a record reference where the row is not
  itself the link.
- **Patterns (§3–§8):** right-side drawers (480–640 px) for record details, skeletons, empty and error states with a
  next action, option cards, sticky action bars, inline validation with an error summary, filter chips whose state is
  in the URL, saved views, Ctrl/Cmd+K search, a mobile bottom tab bar and sheets; the staff sidebar becomes a drawer
  below 48rem.
- **Dates (§10)** on screens as DD-MM-YYYY in tabular figures; written out inside sentences.
- **Enforcement (§13):** a lint rule that fails on `<div onClick>`/`<span onClick>` without a role, on nested
  interactive elements inside a stretched link, and on a card component used without its link or button; browser
  tests per component (whole-block click, keyboard, focus ring, axe in four themes).

## 2. How it is built (R1-D-483)

1. **Server first.** As every `ui` component today: server-rendered, no script unless the widget needs one. The
   whole-block click is CSS only (`.ibx-block` positioned, its primary `.ibx-block__link::after` inset 0; secondary
   controls `position: relative; z-index: 1`). Drawers, filter chips and saved views are links that change the URL;
   the product's route renders the open drawer. Option cards are native radio and checkbox inputs, so arrow keys,
   Space and form posts work without script.
2. **Opt-in, as R1.** Structure and accessibility are in `styles.css` (every product gets correct markup); the
   workbench look (tints, radius, elevation, the 2 px accent bar) is in `workbench.css` under
   `data-ibx-style="workbench"`. Existing components keep their markup unless a new prop is passed.
3. **Client widgets in their own subpaths.** A widget that needs a library (the business-date picker; later the
   combobox, dialog, toast) is exported from its own subpath (`@infrabyx/ui/date-picker`, …), never from the root,
   so the root client graph and its R1-D-476 baseline do not move. Each subpath gets its own baseline in
   `client-size.json`, and the "nothing outside `ui`'s dist" rule is kept for the root and widened, per subpath, only
   to the libraries approved in R1-D-484.
4. **Release in parts.** R2 is large; it ships as consecutive minors, each with its own version PR, verified, and
   release notes saying what to switch on: **R2a** whole-block primitives and the lint rules; **R2b** form controls
   (buttons, fields, amount input in words, business-date picker, inline validation and error summary); **R2c** `DataTable` (whole-row link, row actions, selection and bulk bar, column chooser, density, sticky
   header and first column, saved views) and the mobile shell (sidebar drawer, bottom tab bar, sheet).

## 3. Components

| Part | Component                                                                                                                                                   | Built as                                                                                                                                                                                                                                                                   |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R2a  | `ClickableCard`                                                                                                                                             | `<article class="ibx-block">` with a heading whose link or button is the stretched target; `actions` slot above the layer; `selected`, `disabled` (with reason)                                                                                                            |
| R2a  | `Tile` (KPI and queue tiles)                                                                                                                                | a `ClickableCard` with label, value (tabular figures, INR in lakh/crore via `formatAmountInr`), context line, optional info popover as a secondary control                                                                                                                 |
| R2a  | `ListRow` / `CardRow`                                                                                                                                       | `<li class="ibx-block">` with leading icon, title link, key facts, status chip, age; group headers; whole row the target                                                                                                                                                   |
| R2a  | `OptionCardGroup`                                                                                                                                           | `<fieldset>` of native radio or checkbox inputs whose label is the whole card; arrow keys and Space native                                                                                                                                                                 |
| R2a  | `StatusChip`                                                                                                                                                | colour + icon + text, never colour alone; the locked status tokens                                                                                                                                                                                                         |
| R2a  | `FilterChips`                                                                                                                                               | each chip a link removing its own parameter; "Clear all"; the product's URL is the state                                                                                                                                                                                   |
| R2a  | `Drawer`                                                                                                                                                    | a `<section>` region named by its heading, a close link back to the list URL, 480 or 640 px on wide screens, full width below 48rem; the product renders it when the URL names a record. Esc and focus return come in R2c with the sheet, which needs the same client code |
| R2a  | `StickyActionBar`                                                                                                                                           | a `position: sticky` footer of one primary and its secondary actions                                                                                                                                                                                                       |
| R2a  | `EmptyState`, `ErrorState`, `Skeleton`                                                                                                                      | existing; workbench look added (icon, one sentence, next action)                                                                                                                                                                                                           |
| R2a  | `formatDateDisplay`, `DateDisplay`                                                                                                                          | DD-MM-YYYY in tabular figures for screens (`<time>` with the ISO date); `formatDate` stays for sentences                                                                                                                                                                   |
| R2a  | `formatAmountShortInr`                                                                                                                                      | ₹ in lakh or crore with two places for tiles ("₹12.35 lakh"), integer arithmetic, display only                                                                                                                                                                             |
| R2a  | `BlockList`                                                                                                                                                 | a `<section>` with an optional group heading and count, and a `<ul>` giving each block its own `<li>`; rows, cards or tiles layout                                                                                                                                         |
| R2b  | `Button` variants, `Field`, `AmountField`, `BusinessDatePicker`, `ErrorSummary` with inline validation, `Banner`, `InfoPopover` with a regulatory reference | the components sheet                                                                                                                                                                                                                                                       |
| R2c  | `DataTable` additions, `TabBar` (mobile), `Sheet`, the sidebar drawer                                                                                       | the components sheet; the standard §4, §8                                                                                                                                                                                                                                  |

## 4. Enforcement (R1-D-483 (5))

Three rules in `@infrabyx/testing/eslint`, which the platform and every product already load:

- `ipb/no-click-handler-on-static` — any element other than `a`, `button`, `input`, `select`, `textarea`, `summary`
  and `label` with `onClick`, `onMouseDown` or `onMouseUp` and no widget `role` (a computed role is left alone).
- `ipb/no-nested-interactive` — an interactive descendant (a link with `href`, a button, a form control, a target
  role, a click handler, the stretched-link class or a `ui` interactive component) inside an interactive element;
  props such as `actions={…}` are a separate slot and are not inside it.
- `ipb/block-needs-target` — `ClickableCard`, `Tile` or `ListRow` used without `href`, `action` or `onClick` (or
  `disabledReason`, which says why it has none); a spread is left alone.

Products inherit them through the shared config; the platform turns them on for every package and app here, where
they find nothing today.

## 5. Tests and exit gate (each part)

Unit tests (markup, names, states); browser tests per component in Chromium: a click anywhere on the block follows
the primary target, a click on a secondary action does not; Tab reaches each block once, Enter opens, Space toggles
an option card, arrow keys move within a group; the 2 px focus ring surrounds the whole block at 3:1 in the four
themes; axe clean in the four themes; no horizontal scroll at 1280, 1440 and 390 px. The lint rules' own tests.
`ipb:check`, the size check, and the dependants' tests. A comparison page (private) with the components sheet's
pattern beside the render.

## 6. Libraries (R1-D-484)

Pre-approved by the owner within bounds (MIT, Apache-2.0 or ISC; exact pins; the 7-day rule PL2-D-32; no full UI
kit; nothing that bypasses the tokens). Chosen: **React Aria Components** (Apache-2.0; with `@internationalized/date`)
for the date picker in R2b and, later, combobox, dialog, popover, toast and tabs where a native or existing APG
implementation does not suffice; **lucide-react** (ISC) for generic icons, imported per icon in server components
(no client cost); **TanStack Table** and **TanStack Virtual** (MIT) for `DataTable` sorting, selection and virtual
scroll above 200 rows in R2c. The chart library (visx or Recharts) is chosen in R4. Each is added in the part that
first uses it, at the newest version at least 7 days old, with its licence, provenance and size recorded.

## 7. Owner decisions needed

#300: the defaults above (server first; client widgets in subpaths with their own baselines; R2 in three minors;
the three lint rules and their names). Recommended: accept.

## 8. R2a exit gate (`ui` 1.8.0, `testing` minor)

- [x] `ClickableCard`, `Tile`, `ListRow`, `BlockList`, `OptionCardGroup`, `StatusChip`, `FilterChips` with
      `filterChipsFromQuery`, `Drawer`, `StickyActionBar`, `DateDisplay`, `formatDateDisplay`, `formatAmountShortInr`;
      `EmptyState` takes an `icon`; the workbench look for blocks, states and skeletons.
- [x] Base stylesheet: base tokens only (the derived tints stay in `workbench.css`, as R1).
- [x] Unit tests (`blocks.test.tsx`); browser tests (`__tests__/blocks.browser.test.ts`): whole-block click from a
      corner, a fact and a date; secondary actions apart; one Tab stop per block then its actions; Enter; arrow keys
      and Space on option cards; the 2 px ring around the whole block at 3:1 in four themes and both styles; axe clean
      in four themes, two products, both styles, drawer open and closed; no sideways scroll at 1280, 1440 and 390 px;
      drawer 480/640 px, full width at 390 px.
- [x] The three lint rules with their tests; the repository lints clean with them on.
- [x] Size check unchanged: no new client module (every R2a component is a server component).
- [x] Owner question #300 answered: accepted, (1) to (7), with the libraries of R1-D-484 (18 Dec 2026; R1-D-486).

## 9. R2b exit gate (`ui` 1.9.0; R1-D-487, owner question #301)

- [x] `Button`: `loading` (spinner, busy, posts nothing), `disabledReason` (focusable, inert, the reason as text under
      it), `icon`; `ButtonLink` `icon`. Markup without the new props unchanged.
- [x] `Field`: `validation` (messages in `data-msg-*`), `pattern`, `minLength`, `inputMode`, `readOnly` with a reason;
      `FieldError`; `fieldMessageAttributes`.
- [x] `@infrabyx/ui/form`: `ValidatedForm` (a changed field checked on blur, the summary on submit with links and
      focus, the server's summary focused on load) and `AmountField` (₹, Indian grouping on blur, words in English and
      Hindi); `parseAmountInr`, `formatAmountInput` and `amountInWordsInr` in `@infrabyx/ui/i18n`.
- [x] `@infrabyx/ui/date-picker`: `BusinessDatePicker` on React Aria Components 1.23.0 and `@internationalized/date`
      3.12.4 (DD-MM-YYYY segments, ISO post, Monday weeks, business date marked, holidays and weekly offs struck and
      refused, min and max).
- [x] `Banner` (four tones, name first, one action, print watermark), `RegulatoryReference`, `InfoPopover` (native
      popover, phrasing only).
- [x] Base and workbench CSS; strings in English and Hindi (catalogue parity test).
- [x] Unit tests (`components/controls.test.tsx`, 22); browser tests (`__tests__/controls.browser.test.ts`, 19):
      hydration without errors under React's development build; axe clean in four themes, two products, both styles,
      with errors, calendar and popover open; blur and submit validation; server summary focus; amount words and
      formatting; typed date, ISO value, a holiday refused, the calendar's struck days, Esc and focus return; the
      popover's Esc and focus return; the disabled-reason button posts nothing; the picker under a CSP without inline
      style attributes; no sideways scroll at 1280, 1440 and 390 px.
- [x] Size check: root client graph 13,611 B; `form` 3,501 B and `date-picker` 78,693 B, each with its approved
      packages.
- [x] Licences (Apache-2.0, MIT), the 7-day rule, the dependants' tests (brand, cms, consent, feedback, testing).
- [ ] Owner question #301 answered (the defaults stay in force until then; each is reversible in a minor).

## 10. R2c exit gate (`ui` 1.10.0; R1-D-488, owner question #302)

- [x] `DataTable`: `rowHref` (whole-row link, row ids for focus return, whole-row clicks with script), `rowActions`,
      `selection` (checkboxes posting with the bulk form), `Column.sortHref` with `aria-sort`, `stickyHeader`,
      `stickyFirstColumn`, `empty`. Markup without the new props unchanged.
- [x] `TableToolbar`, `DensityToggle`; the workbench look for tables, the column chooser and saved views.
- [x] `@infrabyx/ui/table`: `BulkActionBar` (count, select all, clear, nothing posted with none selected).
- [x] `@infrabyx/ui/virtual-table`: `VirtualTable` on TanStack Table 9.3.1 and TanStack Virtual 3.14.34.
- [x] `TabBar`, `Sheet`, `SidebarMenuButton` and `AppShell` `sidebarDrawer`, `Header` `start`.
- [x] `Drawer`: focus on the title, Esc, `returnFocusId`.
- [x] Unit tests (`components/tables.test.tsx`, 15); browser tests (`__tests__/tables.browser.test.ts`, 21):
      hydration; axe clean in four themes, two products, both styles, on the list, with the drawer, the virtual table,
      and at 390 px with the sheet and the sidebar drawer open; whole-row clicks, actions and checkboxes apart; the bulk
      bar; sort links; the pinned first column; the virtual table's size, last row, sorting and header; its selection
      out of view; drawer and sheet focus, Esc and focus return; the sidebar drawer; the tab bar; strict CSP; no
      sideways scroll at 1280, 1440 and 390 px.
- [x] Size check: root client graph 14,520 B, root import 6,826 B; `table` 1,024 B and `virtual-table` 28,013 B with
      their approved packages.
- [x] Licences (MIT), provenance, the 7-day rule, the dependants' tests (brand, cms, consent, feedback, testing).
- [ ] Owner question #302 answered (the defaults stay in force until then; each is reversible in a minor).

## 11. R3 exit gate (`ui` 1.11.0; R1-D-489, owner question #303)

R3 is "the rest of the components sheet" (PR-FBX-988): the patterns of the standard §4 to §6 not built in R2. Server
first, as R2; no new dependency.

- [x] `ConfirmDialog` (route-rendered native `<dialog>`, modal with script, focus on Cancel when destructive, Esc,
      focus return), `ToastRegion` and `Toast` (status or alert, success closes itself unless hovered or focused,
      dismissible, announced after hydration), `AutosaveChip`, `Stepper`.
- [x] `SettingsRow` with `SettingClassBadge`, `ChangeReview` (before and after in text, consequences, maker and
      checker, Approve and Return with a required comment, the maker's Approve unavailable with the reason),
      `EffectiveDatedHistory`, `ActivityTimeline`.
- [x] `VidhiPanel` (complementary region; AI label, data class and autonomy always shown; sources, why, a proposal
      approved by a person; Esc and focus return).
- [x] `FileDrop` (the native input over the whole zone; scan state per file as a polite live region).
- [x] Base and workbench CSS (base tokens only in the base sheet); strings in English and Hindi.
- [x] Unit tests (`components/r3.test.tsx`, 13); browser tests (`__tests__/r3.browser.test.ts`, 16): hydration;
      axe clean in four themes, two products, both styles, on the page, with the dialog open and as the maker; the
      whole settings row; the dialog modal with focus on Cancel, Esc and the post; Return needs a comment, the maker's
      Approve posts nothing; toasts close themselves unless hovered, errors stay, both dismissible; the Vidhi panel's
      Esc and approval; the drop zone's chooser and focus ring; no sideways scroll at 1280, 1440 and 390 px.
- [x] Size check: root client graph 16,276 B, root import 8,045 B; no new subpath or package.
- [x] The dependants' tests (brand, cms, consent, feedback, testing).
- [ ] Owner question #303 answered (the defaults stay in force until then; each is reversible in a minor).

## 12. R4 exit gate (`ui` 1.14.0; R1-D-494, owner question #304)

R4 is the data-visualisation sheet (the product's `FBX_dataviz_sheet_all_light-dark_en_v1.html`) and the domain icon
set v1.0.0 (24 px, 1.75 px stroke), both read read-only on the product's default branch on 18 Dec 2026 and checked
against the handoff's SHA-256 sums. The owner asked for every chart to offer "View as table" and clickable segments
(owner, 18 Dec 2026, 10:55 IST).

- [x] **No chart library** (R1-D-494 (1)): the sheet draws every chart as plain SVG, so `@infrabyx/ui/charts` does
      the same as server components, like the existing `BarChart`. Neither visx nor Recharts is added: nothing in the
      client bundle, the same markup in a PDF, no animation. R1-D-484's choice is "none", within its bounds.
- [x] `ColumnChart`, `HorizontalBarChart`, `LineChart`, `AreaChart`, `StackedColumnChart` (the ramp, NPA hatched, a
      table-only remainder), `DonutChart` (four categories at most, total in the centre), `GaugeChart` (with a limit),
      `Sparkline`; a shared frame: title and unit, a Chart / Table switch (native radios, CSS `:has()`, no script),
      the legend when more than one series, "Source" and "As of"; the sheet's limits enforced (a fifth series, a
      fifth donut category or a two-series area throws).
- [x] **Clickable segments:** a segment with `href` is an SVG link named with its category, series and exact
      figure; Tab reaches it, Enter follows it; its tooltip shows on hover and on keyboard focus (CSS), with a focus
      ring in the focus colour. Without links the chart is one image with each mark titled.
- [x] Figures: amounts in paise; axes in ₹ lakh or ₹ crore with the unit stated; exact rupees and paise in names,
      tooltips and tables; endpoint labels only.
- [x] **Tokens** (R1-D-494 (2)): `chart-1` to `chart-4`, `chart-other`, `chart-seq-1` to `chart-seq-5`,
      `chart-grid`; one palette per theme for every product and tenant (a locked item); the sheet's values, a series
      colour short of 3:1 against a surface moved (light series 3, `#6F9BEF` to `#5D8EED`); declared pairs for the
      series, "Other" and steps 3 to 5 on the surface and the raised surface.
- [x] `@infrabyx/ui/charts.css` (linked after `styles.css`); print and PDF light, table shown, switch hidden.
- [x] **Domain icons** (R1-D-494 (3)): `@infrabyx/ui/icons`, `DomainIcon` and 23 names without the product's
      prefix (generic lending concepts: DPD, SMA, NPA, EMI, KFS, sanction, …); decorative unless labelled; Lucide's
      ISC notice in `NOTICE` for the reused shapes.
- [x] Strings in English and Hindi (the Hindi draft, on the translation-review list).
- [x] Unit tests (`charts/charts.test.tsx`, 18); browser tests (`__tests__/r4.browser.test.ts`, 14): axe clean in
      four themes, two products, both styles, chart and table views; the switch by click and arrow keys with no
      script on the page; clicks on segments of four chart kinds; tooltips on hover and focus; the focus ring; print;
      no sideways scroll at 1280, 1440 and 390 px.
- [x] Size check: no client module added; the new strings stay within the allowance, baselines unchanged.
- [ ] Owner question #304 answered (the defaults stay in force until then; each is reversible in a minor).
