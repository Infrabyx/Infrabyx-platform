# @infrabyx/ui

## 1.39.1

### Patch Changes

- Updated dependencies [27af0f4]
- Updated dependencies [d1bd336]
- Updated dependencies [65b0e32]
- Updated dependencies [a158c8f]
- Updated dependencies [c35652a]
- Updated dependencies [a158c8f]
- Updated dependencies [368f6a6]
- Updated dependencies [7d499ec]
- Updated dependencies [1891651]
- Updated dependencies [27af0f4]
- Updated dependencies [c637577]
- Updated dependencies [acedfdc]
- Updated dependencies [368f6a6]
- Updated dependencies [667fd17]
  - @infrabyx/contracts@1.126.0
  - @infrabyx/crypto@1.33.0

## 1.39.0

### Minor Changes

- c1de2fb: Bank payouts, step 4, off: the screens for the list, the approval, the stop and the differences with the bank's statement. R1-D-785; guide §7qj.

### Patch Changes

- Updated dependencies [ec2d968]
- Updated dependencies [e2fa310]
- Updated dependencies [9d0fc4d]
- Updated dependencies [30d4421]
- Updated dependencies [bb31c37]
- Updated dependencies [bdb4928]
- Updated dependencies [755a3a6]
- Updated dependencies [c9d80cc]
- Updated dependencies [1087435]
  - @infrabyx/contracts@1.125.0
  - @infrabyx/crypto@1.32.1

## 1.38.0

### Minor Changes

- 67e0c35: `HorizontalBarChart` takes the words at the end of a bar (PR-FBX-1007). A token set has typefaces for a language and a corner for buttons, and the header a second logo for dark themes (PR-UDF-148). R1-D-791; guide §7qp.

### Patch Changes

- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/crypto@1.32.0

## 1.37.4

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/crypto@1.31.2

## 1.37.3

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/crypto@1.31.1

## 1.37.2

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0

## 1.37.1

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/crypto@1.30.2

## 1.37.0

### Minor Changes

- 4c007b3: The vendor of a service chosen in the settings (`int.connections.<service>`, two people), `@infrabyx/connectors/connections`, and the page "Connections" (R1-D-760, R1-D-761; guide §7pq). While nobody has chosen, nothing is different.

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/contracts@1.119.0
  - @infrabyx/crypto@1.30.1

## 1.36.0

### Minor Changes

- f52f546: `FieldRows`, rows of fields that a person adds and removes, with `readFieldRows`; `FileFingerprint`, a file's SHA-256 in place of the file, with `@infrabyx/crypto/fingerprint-browser` (PR-FBX-943, PR-FBX-944, R1-D-752; guide §7pj).

### Patch Changes

- 0f013ab: The masking rules are a module, so an app that bundles `@infrabyx/tenancy` finds them in an image too (PR-LD-72). The kit's stylesheet carries every rule that React Aria writes into the page for the date pickers; a strict policy needs no exception (LDC-96; guide §7ir; R1-D-768).
- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
  - @infrabyx/contracts@1.118.0
  - @infrabyx/crypto@1.30.0

## 1.35.5

### Patch Changes

- Updated dependencies [464c90e]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
  - @infrabyx/contracts@1.117.0

## 1.35.4

### Patch Changes

- Updated dependencies [e9049b0]
- Updated dependencies [3eb1631]
- Updated dependencies [e9049b0]
- Updated dependencies [e20f497]
- Updated dependencies [e9049b0]
  - @infrabyx/contracts@1.116.0

## 1.35.3

### Patch Changes

- a00a144: `<PageTabs shown={n}>`: on a phone the open tab no longer lies over the tab beside it. The line opens at the open tab, and brings it into sight again when its letters grow (PR-LDC-94; R1-D-715; guide §7oe). Nothing reads `--pagetabs-ground` any more.
- Updated dependencies [a00a144]
- Updated dependencies [62cef3b]
- Updated dependencies [a00a144]
- Updated dependencies [f0e17b9]
- Updated dependencies [62cef3b]
  - @infrabyx/contracts@1.115.0

## 1.35.2

### Patch Changes

- Updated dependencies [5bab80e]
- Updated dependencies [5bab80e]
- Updated dependencies [bf37f1e]
- Updated dependencies [282f5f2]
  - @infrabyx/contracts@1.114.0

## 1.35.1

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0

## 1.35.0

### Minor Changes

- c9c43f9: `SiteFooter` takes `notes`, paragraphs with links under the columns; `contact.phone` may be absent, and `contact.phoneLink: false` shows it as plain text (PR-UDF-167, R1-D-692).

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0

## 1.34.2

### Patch Changes

- Updated dependencies [e302f37]
  - @infrabyx/contracts@1.111.0

## 1.34.1

### Patch Changes

- Updated dependencies [33512bd]
- Updated dependencies [cb115e1]
- Updated dependencies [2db5ac6]
- Updated dependencies [f52be71]
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0

## 1.34.0

### Minor Changes

- 4333eb1: Open panels close on Esc and on a press outside (`DisclosureKeys`; PR-EQ-058, PR-UDF-150). A menu entry can post a form, such as "Sign out" (PR-LD-35). `TabBar` has counts and a mark on "More" (PR-LD-36). The press area and the mark of an entry cover its second line (PR-LD-37). `SiteHeader` and `SiteFooter`, and `menu` on `Header`, for a website (PR-LD-38, PR-UDF-157). `TopBarPanel`, `EmptyState`, `SettingsHome` and `SettingsCustomisePage` take what Equator's own parts had. A look can keep its side panel under a customer's primary: `keeps` (PR-LD-46). `FileDrop` writes "(required)" (PR-LD-41). The studio's section list folds on a phone (PR-UDF-155). The browser part grows by 1.3 kB. Guide §7nd.

### Patch Changes

- Updated dependencies [807403f]
- Updated dependencies [b4b7170]
  - @infrabyx/contracts@1.109.0

## 1.33.0

### Minor Changes

- 5d59a4a: `CustomerFactorResetsPage` and `CustomerFactorResetPage`, for the platform's console (R1-D-661).

### Patch Changes

- e51ce78: `DataTable` with `rowHref`: a link, button or field in any cell can be pressed (PR-EQ-062, R1-D-657).
- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0

## 1.32.0

### Minor Changes

- 2bb7ef2: The screens of an incident at the provider, for its own people and for the affected tenant (PR-FBX-111, R1-D-653). A long value in a record's facts now breaks instead of covering the next one, and two review boxes have a space between them.

### Patch Changes

- b7c5246: The root only re-exports, and names what it takes from a client component, so that Next.js can leave out what a page does not use (PR-FBX-1010).
- Updated dependencies [2bb7ef2]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0

## 1.31.0

### Minor Changes

- 7d4254e: `SearchGuard` and `searchGuardText` are exported; `minLength` on `SearchGuard`, `TopSearch`, `CommandPalette` and `globalSearch` (PR-LD-32, R1-D-639). New words for a GSTIN with a person's PAN. The settings page searches from two letters.
  The size baseline of a root import grows from 10,433 to 11,572 bytes, for the words of the message catalogue.

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
  - @infrabyx/contracts@1.106.0

## 1.30.1

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
  - @infrabyx/contracts@1.105.0

## 1.30.0

### Minor Changes

- af5e240: A product passes its own look, a `ProductLook`, to `buildTheme` and `themeCss`: its colours in four themes, its own named colours and their pairs, fonts and shape, all checked for contrast (PR-LDC-76). Every sheet has `--color-tint`, `--color-panel-current` and `--color-panel-line` (PR-LDC-77). `AppShell` takes `sidebarTone`, and `data-ibx-chips="pattern"` gives each status a pattern (PR-LDC-78). A primary derived for a dark theme passes on every surface (PR-LDC-80). `PageTabs` takes `shown` for one line with the rest under "More" (PR-LDC-85). Without these a product looks as before. Guide §7mr.

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/contracts@1.104.0

## 1.29.2

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0

## 1.29.1

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/contracts@1.102.1

## 1.29.0

### Minor Changes

- a3b7c0c: Fields that a tenant adds to a record type (PR-LD-07): `@infrabyx/contracts/custom-fields` checks definitions, changes and values; the settings service refuses a wrong definition of `cst.custom_fields.<record_type>` and the removal of a field in use; `@infrabyx/ui/form` draws them (`CustomFields`, `customFieldSummary`). `Field` takes `min` and `max`. No migration. Guide §7mg; R1-D-614.

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0

## 1.28.0

### Minor Changes

- f83bfb0: `BusinessDateTimePicker` (PR-FBX-1008): a typed DD-MM-YYYY date with the calendar and a typed 24-hour time in IST, posted as `YYYY-MM-DDTHH:MM`. Guide §7mc; R1-D-610. The client graph's size baseline is 22,811 B (strings in English and Hindi).

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/contracts@1.101.0

## 1.27.0

### Minor Changes

- e759552: New entry point `@infrabyx/ui/board`: `StageBoard` shows records as cards in a column per stage. Cards move by a menu, by keyboard and by dragging, each time as an ordinary form post; on a phone the stages stand one after another (Operations Hub PR-OH-29).

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0

## 1.26.2

### Patch Changes

- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0

## 1.26.1

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0

## 1.26.0

### Minor Changes

- d6fc8e3: `ui`: a zero in a stacked column draws and links nothing, the end labels of a line chart no longer overlap, and `ValidatedForm` takes `encType` (PR-FBX-109, PR-OH-36). `tenancy`: field encryption takes the seeds' tenants on the `local` KMS adapter (PR-OH-28). `export`: `readXlsx` reports formulas and merged ranges (PR-OH-31). Guide §7lt.

## 1.25.1

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0

## 1.25.0

### Minor Changes

- f90e14a: `LegalEntities` adds and renames a tenant's legal entity with its ledger entry in the same transaction (PR-EQ-049). `EmptyState` takes a `title` (PR-EQ-050); `FileDrop` shows and announces the chosen file's name before it is sent (PR-EQ-051). The Keycloak customer image's theme: the language field's spoken name contains what it shows and the field is hidden with one language, one focus line around the box, no bar on the card, and `--kc-error-text` for a product that keeps red out of text (PR-EQ-052; rebuild the image). R1-D-595; guide §7lp.

## 1.24.1

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0

## 1.24.0

### Minor Changes

- 9be6b80: New parts for a product's frame, forms and settings, each unchanged for a product that does not use it. Frame: `TopBarPanel`, `TabBar`'s `more`, `AppShell`'s `drawerFrom="bottom"`, menus that stay on the screen in a compact header, and one scrim (`--scrim`) that is dark in every theme. Text size: `data-text-scale` (`TEXT_SCALES`, `textScaleFrom`, `textScaleAttribute`). Forms: `Button` takes `form` and `describedBy`, `OptionCardGroup` a `picture`, `SwitchField` and `SwitchForm`. Settings: an icon and a state in words on section cards, named matters in "Needs your attention", `SettingsCustomisePage`. Confirming: `ConfirmDialog`'s `typeWord` with `confirmWordMatches`, `BulkActionBar`'s `actions`, `DialogKeys` exported. Navigation: `newTab` on an entry for another website. PR-EQ-036, 037, 038, 042, 048; R1-D-589; guide §7lj.

## 1.23.1

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0

## 1.23.0

### Minor Changes

- 92f49a4: `BusinessDatePicker` stops the post of any form that would lose a date typed in part, not only `ValidatedForm`; new `checkFields(root)` in `@infrabyx/ui/form` checks one step of a form; what is in a disabled fieldset is left out (PR-EQ-035). The date picker's client baseline goes from 78693 to 79754 B for it. R1-D-584; guide §7le.
- 92f49a4: A third density, `spacious` (rows 56 px, controls 52 px, text unchanged), for a product that offers it with `withSpaciousDensity`, `spaciousHref` and `offerSpacious` (PR-EQ-032). Migration `config` 0013 lets a saved table layout hold it. R1-D-586; guide §7lg.

## 1.22.6

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0

## 1.22.5

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0

## 1.22.4

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/contracts@1.92.0

## 1.22.3

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1

## 1.22.2

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0

## 1.22.1

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/contracts@1.90.0

## 1.22.0

### Minor Changes

- 860c06b: A refused setting change is recorded (`settings.setting.refused`, `recordRefusal`; PR-UDF-143); `digestEntries` reads what an in-app digest carried (migration 0010; PR-FBX-1005 (b)); `NotificationPreferences` has a table layout with groups (PR-FBX-1006). R1-D-564; guide §7kv.

### Patch Changes

- Updated dependencies [ff3ad79]
- Updated dependencies [5908443]
- Updated dependencies [c6de14b]
- Updated dependencies [f04db8d]
- Updated dependencies [081e3ab]
- Updated dependencies [3b36958]
- Updated dependencies [e602cba]
- Updated dependencies [3b36958]
- Updated dependencies [ff3ad79]
- Updated dependencies [909c96f]
- Updated dependencies [551b4f4]
  - @infrabyx/contracts@1.89.0

## 1.21.3

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0

## 1.21.2

### Patch Changes

- 3904728: A submit button with `formNoValidate` posts a `ValidatedForm` without its check; `Button` takes the property (Operations Hub PR-OH-27; R1-D-550; guide §7ki).

## 1.21.1

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0

## 1.21.0

### Minor Changes

- 8dc439d: The Equator theme, a product's whole token set, and tokens for shape (EquatorCl PR-EQ-019; R1-D-545; guide §7kd).

  - **Equator only:** the `EQ` theme now carries the owner's colours of 30 November 2026 in all four themes, in place of teal, coral and green, with its shape (12 px corners, chip pills, no card shadow) and its own fourth chart series. No other product's page changes.
  - `themeCss` also takes a whole set of your own, one `TokenSet` per theme, started from `buildTheme`. It refuses a set below a contrast floor.
  - New optional tokens where the styles wrote a value themselves: `--radius-chip`, `--radius-dialog`, `--shadow-block`, `--shadow-block-hover`, `--pagetabs-edge`, `--nav-hover-line`, `--font-weight-heading`, `--main-width`, `--control-edge`. Unset, they give today's look.
  - `border` on `surface` is now declared as decoration, with no contrast floor. Use `border-control` or `border-strong` for the edge of a control. A `switch` over `PairKind` has one more value, `decorative`.

- 189d97c: Forms and shell defects from EquatorCl and OperationsHub (PR-EQ-020, PR-EQ-022 (2), PR-EQ-026 (2), and PR-OH-15, 17, 18, 20, 21, 22 (3) of 23 Dec; R1-D-542; guide §7kb).

  - `BusinessDatePicker`: a date typed in part is an error and `ValidatedForm` does not post it; an empty required date is found in the browser; the summary's link focuses the first part; the hint and error are on lines of their own; "Struck dates…" is left out when none can be struck; no inline `style` on its parts. New prop `validation`.
  - `ValidatedForm`: the first press on the submit button is no longer lost when an error goes away; it checks required radio card groups before the post.
  - `SelectField` and `OptionCardGroup` take `validation`, like `Field`.
  - `.ibx-disclosure` shows a marker that turns; `EmptyState`'s title is body size or, with `headingLevel`, a heading; "Skip to navigation" goes to the menu button when the navigation is in a closed drawer and is left out when there is none; a checkbox's label stays beside its box on a phone.
  - The `/form` client grows by 1.3 kB (gzipped) for the new checks.

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
  - @infrabyx/contracts@1.86.0

## 1.20.0

### Minor Changes

- a4ef7cd: Searching as the person types (FinbyxCl PR-FBX-1000 and PR-FBX-1002, R1-D-537). Additive and opt-in.

  - `FilterBar`: a list page's search field, then each filter as a row of chips ("All" and each value, the chosen one marked `aria-current`), with no drop-down and no "Show" button. The URL is the state, and it works without script. `FilterBarNavigate` makes it search after each pause through the product's own router.
  - `TypeAheadList`: a finder over rows the page already holds. Whole-block rows, the count announced politely, a plain GET without script.
  - `listQuery` (`@infrabyx/ui/search`) reads the search parameter on the server; `filterHref` builds a chip's link.
  - A protected identifier (Aadhaar, VID, PAN, card number) typed in either is cleared and never sent; text that may be part of one waits for Enter.
  - `searchRefusal` (`contracts`) also reads digits of the Indian scripts, so an identifier typed with them is refused in every search and saved view.
  - The client graph baseline rises from 20469 to 21705 B gzipped for the new field and its strings.

### Patch Changes

- a4ef7cd: Two defects from the products' request lists (R1-D-538).

  - `ui`: a required radio `OptionCardGroup` is now a `radiogroup`, so its `aria-required` is allowed and axe finds nothing (FinbyxCl PR-FBX-990). Turn `required` back on where you left it off.
  - `testing`: `nextProxyZstdContractCases` takes a proxy typed with `NextRequest`, from what `toRequest` returns (EquatorCl PR-EQ-002). `c.run(proxy)` type-checks as the guide shows; remove the wrapper. No behaviour change.

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1

## 1.19.0

### Minor Changes

- e576f2b: Tokens, a prefix on `Field`, and choice groups in `ValidatedForm` (FinbyxCl PR-FBX-983 and PR-FBX-1001, R1-D-536). Additive.

  - New colour tokens in the four themes, each pair checked for contrast: `--color-panel`, `--color-on-panel`, `--color-on-panel-muted`, `--color-primary-fill`, `--color-on-primary-fill` and `--color-border-control`. `--color-primary-tint` already ships.
  - `Field` takes `prefix` ("+91"): shown before the input, read with the label, never posted.
  - `ValidatedForm` treats a radio or checkbox group as one field: a server error named by the group's name, its fieldset's id or a wrapper's id clears from the cards and the summary as soon as a choice changes. `OptionCardGroup` takes `id`.
  - `BusinessDatePicker` keeps "DD-MM-YYYY, IST" on one line at narrow widths.

## 1.18.1

### Patch Changes

- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0

## 1.18.0

### Minor Changes

- c4c3bdb: Page tabs in labelled sections, and a visible workspace label (FinbyxCl PR-FBX-985, PR-FBX-986, R1-D-528). `NavPage.section` splits `PageTabs` into one list per run of pages, each named by its visible label; `pageSections()` gives the runs. `WorkspaceSwitcher`'s `labelVisible` shows "Workspace" beside the name, still read once. Both are off unless used.

## 1.17.0

### Minor Changes

- e9ff310: `Header` gains `compact` (R1-D-530): below 48rem the top bar is one row of 56 px (menu button, brand, a search
  button, the utilities, the account menu). The search button opens `search` as a sheet at the top of the screen, a
  native popover; focus moves to its field, and Esc returns focus to the button. `narrowUtilities` picks the icon
  buttons kept in the narrow bar. `AppShell` gains `menuExtras`, shown at the top of the sidebar drawer below 48rem
  (the business date, Create); the compact bar hides the switcher, the business date and Create only when the drawer
  carries them. From 48rem the bar is unchanged. Opt-in: a header without `compact` renders as before.

## 1.16.1

### Patch Changes

- d1f7fef: `HorizontalBarChart`'s label column sizes to its labels (from 96 up to 45% of the chart) and a longer label wraps, between words, to two balanced lines, so a label such as "SMA-0 (1–30 days), 1 account" is never cut; rows with two lines grow to hold them (FinbyxCl; R1-D-524).
- Updated dependencies [808c93e]
  - @infrabyx/contracts@1.84.0

## 1.16.0

### Minor Changes

- ae1f30e: `NotificationCentre` (a bell in the shell's top bar opening a panel of whole-row items, unread ones marked "New", "Mark all read" and an empty state) and `NotificationPreferences` (a fieldset per notification class with its channels; in-app locked on for action items; email shown off until a relay is live; quiet hours and digest time), server-rendered without script (R1-D-511). `Field` accepts `type="time"`; `CheckboxField` gains `disabledReason` and `postWhenDisabled`. Twenty `ui.notify.*` strings, with Hindi drafts. See guide §7ji. The root import's size baseline rises from 8045 to 9311 B gzipped, because Tooltip's view carries the base catalogue, which these strings grow.
- ae1f30e: The generated settings page (PR-FBX-15 part (5), in the owner's layout of plan §6.1; R1-D-514). New server components `SettingsHome` and `SettingsSectionView`, and their parts `SettingsSearch`, `SettingsAttentionBlock`, `SettingsSectionCards`, `SettingsSectionChip`, `SettingsLines`, `SettingsLineRow`, `SettingsFilterChips` and `SettingsCustomise`; the rules as plain functions (`settingsSectionStatus`, `filterSettingsLines`, `settingsFilterCounts`, `needsAction`, `matchesSettingsQuery`, `settingsFilterFrom`). Search filters as the person types, in the browser only; the section cards and setting rows are whole-box links; "Needs your attention" is absent when there is nothing; Customise pins, hides and orders sections through `customiseSections`. `SettingClassBadge` also takes `fixed`. 46 new strings in English and Hindi (Hindi drafts). Size baselines raised: client graph 18081 to 20469 B, root import 9311 to 10433 B (the live filter and the new strings). See guide §7jl.
- ae1f30e: `arrangeSections(sections, arrangement)` (pinned first, then the person's order, hidden apart) and `customiseSections(ids, arrangement, intent)` for a page's "Customise" (`pin:`, `unpin:`, `hide:`, `show:`, `up:`, `down:`, `reset`), to keep in `@infrabyx/config`'s `UiPreferences` (R1-D-512). See guide §7jj.

## 1.15.2

### Patch Changes

- c03d705: R1-D-508 (FinbyxCl's returns dashboard): charts with `measure={{ kind: "count" }}` show whole numbers without decimals in their direct labels, the stacked column's total and the table view ("3", not "3.00"). Amounts keep two places in ₹ lakh or ₹ crore and the exact rupees and paise; per cent is unchanged. `Sparkline`'s default figures drop the decimals when every value is a whole number. See guide §7jg.
- Updated dependencies [036ab54]
  - @infrabyx/contracts@1.83.0

## 1.15.1

### Patch Changes

- Updated dependencies [7184931]
  - @infrabyx/contracts@1.82.0

## 1.15.0

### Minor Changes

- b11dca8: PR-FBX-995 (b) and PR-FBX-996 (R1-D-499). `BusinessDatePicker`'s calendar button is at least 44 × 44 px in every style, density and theme (it was 44 × 40, and 36 px wide in the compact density); it covers the field's border, so a comfortable date field stays 44 px tall, level with the fields beside it. `TabBar` takes `height={64}` (default 56) for larger targets; the page's bottom padding and the toasts follow it. The current tab is marked in every style by a 3 px bar above it and its label in the accent colour (`--color-primary`, contrast-checked in every theme; `Highlight` in forced colours), and no label is underlined any more. Nothing to change unless you want the 64 px bar. See guide §7jc.

## 1.14.1

### Patch Changes

- 89cc2b5: PR-FBX-995 (a) (R1-D-498): the Next.js render test now renders every exported component of every subpath as a server component in an App Router page, checks that each page hydrates without an error, and fails when an export is rendered by no page. It found two faults, fixed here. `ClickToLoad` could not hydrate (React error #418: React does not hydrate a `<template>`'s children), so React threw the page's tree away and rendered it again in the browser; the provider's iframe is now the template's markup, every value attribute-escaped, and the consent controller clones it as before. `Tooltip` threw under `next dev` when its child came from a server component (a lazy reference, not an element); it now renders such a child as it is and links the description once mounted. Nothing to change in a product. See guide §7jb.
- 20f2e10: PR-FBX-997 (R1-D-497): `TopSearch` and `CommandPalette` check the query in the browser before it is sent. A protected identifier (Aadhaar, VID, PAN, card number) is cleared from the field and never sent, and the field's alert says "Search by name or reference instead."; a query too short or too long is not sent and stays for correction. Without script the form posts as before and `globalSearch` still refuses first. New markup: each field has an alert element (`#<id>-error`, `#palette-refusal` always present) named by the input's `aria-describedby`, and the top-bar form has `id="<id>-form"`. Nothing to change in a product; remove any local pre-submit check you added. The browser bundle grows by about 1.8 kB gzipped (the identifier patterns). See guide §7ja.

## 1.14.0

### Minor Changes

- cedef00: R4 of the opt-in style (PR-FBX-988; R1-D-494): the data-visualisation sheet's charts and the domain icons.

  - `@infrabyx/ui/charts`: `ColumnChart`, `HorizontalBarChart`, `LineChart`, `AreaChart`, `StackedColumnChart`,
    `DonutChart`, `GaugeChart` and `Sparkline`, server-rendered SVG with no chart library and no script. Every chart
    has a Chart / Table switch, "Source" and "As of" lines, a legend when it has more than one series, and clickable
    segments: a datum with `href` is a link, with its tooltip on hover and keyboard focus. Amounts in paise, axes in
    ₹ lakh or ₹ crore, exact rupees and paise in tooltips and tables. Printed output is light with the table shown.
  - `@infrabyx/ui/charts.css`: link it after `styles.css` to use the charts.
  - Eleven chart tokens in every token stylesheet (`--color-chart-1` to `-4`, `-other`, `-seq-1` to `-5`, `-grid`),
    the same for every product and tenant.
  - `@infrabyx/ui/icons`: `DomainIcon` and the 23 lending domain icons at 1.75 px stroke.

  Nothing changes for a product that does not import the new subpaths; no client code is added. See guide §7iz.

## 1.13.0

### Minor Changes

- 85f75dc: DataTable cards below 48rem, the drawer's focus-out close and the switcher's descriptions (FinbyxCl PR-FBX-994,
  P14-B093, PR-FBX-993; R1-D-495). `DataTable` takes `card={{ columns, status? }}`: below 48rem each row becomes a
  card with the row header as its link, two to four chosen columns as label and value, and an optional status column
  on the header line. The cards are still the table's rows: every element states its role (`table`, `row`,
  `rowheader`, `cell`), so Safari keeps the table for screen readers after the CSS change; the column headers are
  visually hidden, never removed. Without `card` the markup is unchanged. The sidebar drawer (`sidebarDrawer`) now
  closes when keyboard focus leaves it (Tab past the last row, Shift+Tab before the first) and returns focus to the
  menu button; there is no focus trap. `WorkspaceSwitcher` shows each workspace's description under its label in the
  menu, as it did in the summary.

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0

## 1.12.0

### Minor Changes

- a0cdf6d: The signed-in person's display name for the account menu (FinbyxCl PR-FBX-989; R1-D-492). The IDENTITY port gains
  an optional `displayNameOf({ sub, tid })`: given the request's own verified claims, it reads the user's display
  name and nothing else, and refuses with IPB-IDN-001 (`tenant_mismatch`) when the user is not in the session's
  tenant. Keycloak reads the user once; Zitadel reads the profile and the tenant metadata; both are in the adapters'
  contract tests. `@infrabyx/ui` adds `initialsOf(name)` ("Asha Kumar" → "AK", whole graphemes for Devanagari) in
  `@infrabyx/ui/i18n`, and `AccountMenu`'s `initials` now defaults to the initials of `name`.

  What to change: in your `/auth/me` (or the shell's loader), call `identity.displayNameOf?.(req.verifiedClaims)`
  and pass the name to `AccountMenu`; drop the person-icon fallback once it is there. No migration, setting or
  environment variable.

- 1ffae99: Draft translations are marked (owner, 18 Dec 2026; R1-D-490 (b), R1-D-493). The 79 Hindi strings drafted in R2b, R2c
  and R3 (1.9.0 to 1.11.0) are listed in `DRAFT_TRANSLATIONS` with `isDraftTranslation(locale, key)` in
  `@infrabyx/ui/i18n` until the owner's translation review (`docs/translation-review.md`) clears them; they still ship,
  so a Hindi screen is never half English. The list is not in the browser bundle. The guide (§7iw) shows how to keep
  only React Aria's `en-US` strings in the date picker's bundle (78.7 kB to 63.3 kB gzipped). Nothing to change.

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0

## 1.11.1

### Patch Changes

- fc56ef7: Signed-in staff pages render in Next.js again (FinbyxCl PR-FBX-991; R1-D-491). Since 1.8.0 the top bar's
  `CreateMenu` and `AccountMenu` handed the translator, an object with a function, to the client menu, and Next.js
  refuses a function from a server component, so every page with either menu answered 500. They, and
  `ModuleSwitcher`, now send the catalogue's templates as data (`messagesData`, `messagesFrom` in
  `@infrabyx/ui/i18n`). `BusinessDatePicker` called `displayIso` from a client module on the server, which also
  answered 500; `displayIso`, `checkAmount`, `wordsFor` and `messageFor` now live in plain modules, so a server may
  call them. A new test builds a Next.js app with every server wrapper that hands work to a client component and
  renders it as a server component and in Chromium; another refuses a value export from a `"use client"` module.

  What to change: install 1.11.1 and remove the local wrapper around the Create and account menus. No API change, no
  migration, setting or environment variable. `LinkMenu` and `ModuleSwitcherMenu` take `strings` from a server
  component; `t` still works from a client component.

## 1.11.0

### Minor Changes

- 0968979: R3 of the opt-in design style: the rest of the components sheet (PR-FBX-988; R1-D-489, owner question #303; guide
  §7it). All server components; no new dependency or subpath.

  - `ConfirmDialog`: a route-rendered confirmation for irreversible or regulated acts; works without script, modal with
    it, focus on Cancel for a destructive act, Esc cancels, focus returns to the opener.
  - `ToastRegion` and `Toast`: success as a status that closes itself after 6 s unless hovered or focused; failure as an
    alert that stays; both dismissible; announced after hydration.
  - `AutosaveChip`, `Stepper`.
  - `SettingsRow` with `SettingClassBadge` (regulatory floor or commercial, as icon and word), `ChangeReview` (the
    maker-checker diff: before and after in text, consequences, maker and checker, Approve and Return with a required
    comment; `viewerIsMaker` shows why Approve is unavailable), `EffectiveDatedHistory`, `ActivityTimeline`.
  - `VidhiPanel`: Vidhi's side panel, with the AI label, data class and autonomy always shown, sources, "Why this
    answer?" and a proposed action a person approves or dismisses.
  - `FileDrop`: a file field whose whole zone takes a click or a drop, with each uploaded file's scan state.

  **What FinbyxCl switches or changes:** render `ConfirmDialog` when the URL asks for a confirmation (write-off,
  regulated submissions) instead of a hand-made modal; flash outcomes after the redirect as `Toast` inside one
  `ToastRegion` in the shell, and keep showing errors where they happened; use `SettingsRow`, `ChangeReview` and
  `EffectiveDatedHistory` for the settings screens and the checker's review (keep the maker-is-not-checker rule on the
  server); `ActivityTimeline` on record pages; `VidhiPanel` for Vidhi beside the page, passing the AI label from
  `@infrabyx/vidhi`; `FileDrop` for uploads, re-rendering the scan state; `Stepper` and `AutosaveChip` for long flows.
  No setting, migration or environment variable.

## 1.10.0

### Minor Changes

- 31b3fe5: R2c of the opt-in design style: the full DataTable and small screens (PR-FBX-988; R1-D-488, owner question #302;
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

## 1.9.0

### Minor Changes

- d405f14: R2b of the opt-in design style: form controls (PR-FBX-988; R1-D-487, owner question #301; guide §7ir).

  - `Button`: `loading` (spinner, busy, posts nothing), `disabledReason` (focusable, posts nothing, the reason shown
    under it), `icon`; `ButtonLink`: `icon`. Markup without the new props is unchanged.
  - `Field`: `validation` messages, `pattern`, `minLength`, `inputMode`, `readOnly` with a reason; `FieldError`,
    `fieldMessageAttributes`.
  - New subpath `@infrabyx/ui/form`: `ValidatedForm` (a changed field checked on blur; on submit with errors nothing is
    posted and a summary of links takes focus; the server's summary is focused on load) and `AmountField` (₹, lakh and
    crore grouping on blur, the amount in words in English and Hindi).
  - New subpath `@infrabyx/ui/date-picker`: `BusinessDatePicker` on React Aria Components (DD-MM-YYYY typed entry, ISO
    post, Monday weeks, the business date marked, holidays and weekly offs struck and refused).
  - `Banner`, `RegulatoryReference`, `InfoPopover` (native popover with a regulatory reference).
  - `@infrabyx/ui/i18n`: `parseAmountInr`, `AmountParseError`, `formatAmountInput`, `amountInWordsInr`.

  **What FinbyxCl switches or changes:** wrap forms in `ValidatedForm` instead of a hand-written summary; use
  `AmountField` for every rupee input and parse the post with `parseAmountInr`; use `BusinessDatePicker` with the
  tenant's business date, weekly offs and holidays for business dates; replace `disabled` with `disabledReason` where a
  reason exists; put page-level conditions in `Banner` and regulatory explanations in `InfoPopover`. Keep validating
  on the server. Optionally strip React Aria's locales to en-IN and hi-IN in the bundler. No setting, migration or
  environment variable.

## 1.8.0

### Minor Changes

- 6694cc3: Whole-block cards, tiles and rows, R2a of PR-FBX-988 (R1-D-483; product guide §7ip). Nothing changes until a product uses them.

  **FinbyxCl, to switch it on** (every other product: nothing to do):

  1. Install `@infrabyx/ui` 1.8.0 (and `@infrabyx/testing` for the lint rules). Keep `workbench.css` and `data-ibx-style="workbench"` from 1.7.0: the new components take the workbench look from them.
  2. Build cards, KPI and queue tiles and list rows with `ClickableCard`, `Tile` and `ListRow` inside a `BlockList`: give each one target (`href`, or `action` for a form post) and put secondary controls in `actions`.
  3. Use `OptionCardGroup` for a choice among a few options, `FilterChips` with `filterChipsFromQuery` for filters in the URL, `Drawer` (rendered by the list's route when the URL names a record) for record details, `StickyActionBar` at the end of long forms, `StatusChip` for statuses, and `DateDisplay` / `formatDateDisplay` (DD-MM-YYYY) and `formatAmountShortInr` (lakh/crore) on screens.
  4. Turn on the three lint rules (`ipb/no-click-handler-on-static`, `ipb/no-nested-interactive`, `ipb/block-needs-target`) in your ESLint config. Guide §7ip has the details.

  Also: `EmptyState` takes a decorative `icon`. No setting, migration or environment variable.

## 1.7.0

### Minor Changes

- b56fab4: An opt-in shell style, R1 of PR-FBX-988 (R1-D-480; product guide §7in). Nothing changes unless a product opts in.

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

## 1.6.2

### Patch Changes

- a33c0e8: PR-FBX-96 (R1-D-476): `ui` no longer ships `@infrabyx/contracts`' error catalogue and `zod` to the browser. Since
  1.5.0 the module switcher's client menu reached `@infrabyx/contracts/errors` through `nav-core` and `shell`, so every
  page that imported `@infrabyx/ui` carried about 32 kB gzipped more first-load JavaScript. `assertNavTree` and
  `navForRoles` move to a module the client views never import; `ModuleSwitcher` checks the tree on the server
  (`IPB-UX-002`, as before) and then renders the client menu; `MAX_TOP_LEVEL_NAV` lives in a module that imports
  nothing; and `package.json` declares `"sideEffects": ["*.css"]`, so a client file that imports one name from the
  root gets only that. The root export is unchanged: same names, same behaviour. A new size test bundles the client
  graph and fails on any module outside `ui`'s own code or on growth beyond `client-size.json`'s allowance.
  **Products:** take this version; no code change. Remove any temporary first-load budget raise made for `ui` 1.5 or
  1.6. **FinbyxCl: `ui` 1.6.2 lets you restore `apps/public`'s first-load budget to 150 kB** (the platform's own
  `apps/public` measured 176.0 kB before and 144.3 kB after, on all 16 routes). Keep `assertNavTree`, `navForRoles`
  and anything throwing `IpbError` in server code (guide §7im). Owner accepted as built (#298, R1-D-478).

## 1.6.1

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0

## 1.6.0

### Minor Changes

- 4da8649: Named product roles with their workspaces (PR-FBX-945; R1-D-463, R1-D-468, owner question #294). `@infrabyx/contracts`: `defineProductRoles` declares a product's roles (label, workspaces, an `ORG_MEMBER`, `ORG_MAKER` or `ORG_CHECKER` floor, `mfa`, required on a checker floor; help key `hlp.<prefix>.role.<role>`), with `assertProductRoleFloors` and `missingProductRoleFloors` (a product role without its floor role is refused `IPB-UX-011`), `productRoleMfaFloor`, `workspacesForRoles`, `catalogueWorkspaces` and `isCatalogueRole`. `@infrabyx/tenancy`: `PgKernelOptions.productRoles` makes every `mutate` and `read` refuse a context holding a declared product role without its floor. `@infrabyx/ui`: `navForRoles` shows a catalogue workspace only to the roles that open it, held with their floor. `@infrabyx/connectors`: `KeycloakRealmSpec` and `KeycloakIdentityOptions` take `productRoleCatalogue` (roles created with their labels, every `mfa` role on the MFA floor; `realmMfaFloor`); Zitadel's `applyInstance` creates the catalogue's project roles (`zitadelProjectRoles`). `@infrabyx/seed`: `seedAdapters.productRoleCatalogue` makes the persona check refuse an undeclared role or one whose floor is not the persona's platform role. No migration, setting or environment variable.

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0

## 1.5.4

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0

## 1.5.3

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0

## 1.5.2

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0

## 1.5.1

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0

## 1.5.0

### Minor Changes

- 739024d: Shell navigation variants over one filtered tree (PR-FBX-976): `NavTree`, `filterNavTree` and `assertNavTree` (seven top-level entries, a group counting once; `IPB-UX-002`); `SidebarNav`, `PageTabs`, `GroupedNav` and the `ModuleSwitcher` menu button, each item with an optional hint line linked by `aria-describedby`; a `Tooltip` (500 ms on hover, focus or long press; WCAG 2.2 SC 1.4.13); `Header` gains `switcher` and `search` slots and `nav` becomes optional; `AppShell` gains `sidebar` and `tabs`. `[data-density]` row, control and target tokens (`--row-height`, `--control-min`, `--target-min`). Devanagari under `:lang(hi)` in every token pack, line-height 1.5 (PR-FBX-977).

## 1.4.12

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0

## 1.4.11

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0

## 1.4.10

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0

## 1.4.9

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0

## 1.4.8

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0

## 1.4.7

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0

## 1.4.6

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0

## 1.4.5

### Patch Changes

- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
  - @infrabyx/contracts@1.66.0

## 1.4.4

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0

## 1.4.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0

## 1.4.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0

## 1.4.1

### Patch Changes

- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0

## 1.4.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
  - @infrabyx/contracts@1.61.0

## 1.3.31

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0

## 1.3.30

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0

## 1.3.29

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0

## 1.3.28

### Patch Changes

- Updated dependencies [8c31007]
  - @infrabyx/contracts@1.57.0

## 1.3.27

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0

## 1.3.26

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0

## 1.3.25

### Patch Changes

- Updated dependencies [4e319d1]
  - @infrabyx/contracts@1.54.0

## 1.3.24

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0

## 1.3.23

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0

## 1.3.22

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/contracts@1.51.0

## 1.3.21

### Patch Changes

- Updated dependencies [9abffba]
  - @infrabyx/contracts@1.50.0

## 1.3.20

### Patch Changes

- Updated dependencies [4fbcf73]
  - @infrabyx/contracts@1.49.0

## 1.3.19

### Patch Changes

- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/contracts@1.48.0

## 1.3.18

### Patch Changes

- Updated dependencies [5ee71f6]
  - @infrabyx/contracts@1.47.0

## 1.3.17

### Patch Changes

- Updated dependencies [5aba118]
- Updated dependencies [21a2bc4]
- Updated dependencies [ef3adc2]
- Updated dependencies [01f9313]
- Updated dependencies [200a8a4]
  - @infrabyx/contracts@1.46.0

## 1.3.16

### Patch Changes

- Updated dependencies [75cbd9a]
- Updated dependencies [beca045]
- Updated dependencies [199c930]
- Updated dependencies [a702fdc]
  - @infrabyx/contracts@1.45.0

## 1.3.15

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [98a1d62]
  - @infrabyx/contracts@1.44.0

## 1.3.14

### Patch Changes

- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/contracts@1.43.0

## 1.3.13

### Patch Changes

- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [dbb08e6]
  - @infrabyx/contracts@1.42.0

## 1.3.12

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0

## 1.3.11

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0

## 1.3.10

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0

## 1.3.9

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0

## 1.3.8

### Patch Changes

- Updated dependencies [82dc7ef]
- Updated dependencies [1cdbf0f]
- Updated dependencies [2f9d3f8]
- Updated dependencies [b0e0b72]
- Updated dependencies [9e626ef]
- Updated dependencies [aac1c2c]
- Updated dependencies [d58d5f0]
- Updated dependencies [dbaecff]
- Updated dependencies [80a843a]
- Updated dependencies [1cdbf0f]
- Updated dependencies [ff2a74b]
- Updated dependencies [d35f7e9]
  - @infrabyx/contracts@1.37.0

## 1.3.7

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0

## 1.3.6

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0

## 1.3.5

### Patch Changes

- Updated dependencies [3e69471]
  - @infrabyx/contracts@1.34.0

## 1.3.4

### Patch Changes

- Updated dependencies [34f5e49]
  - @infrabyx/contracts@1.33.0

## 1.3.3

### Patch Changes

- Updated dependencies [6bb68c1]
  - @infrabyx/contracts@1.32.0

## 1.3.2

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0

## 1.3.1

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0

## 1.3.0

### Minor Changes

- 1089dc7: `DataGrid`, an accessible data grid on the WAI-ARIA grid pattern (windowed rows, typed columns with validators, cell edit, row selection), and `ColumnMapper`, a drag-and-drop column mapping with a select-list and keyboard alternative (PR-LDC-32).

### Patch Changes

- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
  - @infrabyx/contracts@1.29.0

## 1.2.16

### Patch Changes

- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0

## 1.2.15

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0

## 1.2.14

### Patch Changes

- Updated dependencies [0aa0f1d]
  - @infrabyx/contracts@1.26.0

## 1.2.13

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0

## 1.2.12

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/contracts@1.24.0

## 1.2.11

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0

## 1.2.10

### Patch Changes

- Updated dependencies [3c9bb25]
  - @infrabyx/contracts@1.22.0

## 1.2.9

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/contracts@1.21.0

## 1.2.8

### Patch Changes

- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0

## 1.2.7

### Patch Changes

- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
  - @infrabyx/contracts@1.19.0

## 1.2.6

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/contracts@1.18.0

## 1.2.5

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0

## 1.2.4

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/contracts@1.16.0

## 1.2.3

### Patch Changes

- Updated dependencies [1b99d7a]
- Updated dependencies [c83e9e0]
- Updated dependencies [af2ae98]
- Updated dependencies [c4117e4]
  - @infrabyx/contracts@1.15.0

## 1.2.2

### Patch Changes

- Updated dependencies [97e8524]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/contracts@1.14.0

## 1.2.1

### Patch Changes

- Updated dependencies [cff2a02]
  - @infrabyx/contracts@1.13.0

## 1.2.0

### Minor Changes

- 63c5ad2: The application shell's shared parts (Finbyx PR-FBX-09; R1-D-32): `CommandPalette`, `SearchResults` and the search logic (`checkQuery`, `globalSearch`, `staticProvider`, `paletteEvent`, also as `@infrabyx/ui/search` without React) with the IPB-07-17 refusals; `WorkspaceSwitcher` and `resolveWorkspace`; the page states `EmptyState`, `Skeleton`, `ErrorState`, `PermissionDenied` and `StateView`; the templates `ListPage`, `DetailPage`, `WizardPage`, `ApprovalQueuePage` and `DashboardPage` (a widget needs an evidence class, IPB-UX-009); `ColumnChooser`, `applyColumns`, `moveColumn` and `SavedViewPicker` for saved views; `KeyboardMap` from the shortcut registry; a `density` option on `DataTable` and sticky table headers. English and Hindi strings.

### Patch Changes

- Updated dependencies [63c5ad2]
  - @infrabyx/contracts@1.12.0

## 1.1.10

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0

## 1.1.9

### Patch Changes

- Updated dependencies [138ae44]
  - @infrabyx/contracts@1.10.0

## 1.1.8

### Patch Changes

- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0

## 1.1.7

### Patch Changes

- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0

## 1.1.6

### Patch Changes

- Updated dependencies [f5622c9]
  - @infrabyx/contracts@1.7.0

## 1.1.5

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0

## 1.1.4

### Patch Changes

- Updated dependencies [849b8f9]
  - @infrabyx/contracts@1.5.0

## 1.1.3

### Patch Changes

- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0

## 1.1.2

### Patch Changes

- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0

## 1.1.1

### Patch Changes

- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0

## 1.1.0

### Minor Changes

- 84e4200: The Studio page editor gains a visual block editor (platform request PR-038, R1-D-02). `ContentEditScreen` takes `blocks: { options, action }`: for a body with blocks it shows each block with its own form (text, numbers, choices, lists of items with a blank row to add and a checkbox to remove, optional groups such as buttons, tables, and rich text written as paragraphs), buttons to move a block up or down or remove it, and a form to add a block of any type at any position. Everything is a plain form post, with no JavaScript. `blockHandlers(cms, options).blocks` applies one operation to the blocks of the current revision and saves the result through `saveDraft`, so the service checks the whole body and voids approvals as before; a post made against an older revision is refused, and the service's field errors land on the field they are about. A block type without a form (tabs) keeps a JSON field, and the whole body stays editable as JSON under "Edit the whole body as JSON". New help keys `hlp.studio.block_*` and `hlp.studio.rich_text` are in the platform registry. Products mount the new action next to `save` (the reference console posts it to `/studio-actions/pages/blocks`).

### Patch Changes

- Updated dependencies [588b509]
  - @infrabyx/contracts@1.1.0

## 1.0.0

### Major Changes

- 9ec9a2c: 1.0.0, the platform baseline release (IPB-14 §14.5 item 1; owner answer #67(4), PL6-D-16). Every `@infrabyx/*` package moves to 1.0.0 together; the public API is unchanged from the 0.x set of the PL6 gate (`docs/phases/PL6-gate.md` §6), so a product upgrades by moving every dependency to 1.0.0 at once. From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting is a major release with an ADR (IPB-09-34/35).

### Patch Changes

- Updated dependencies [9ec9a2c]
  - @infrabyx/contracts@1.0.0

## 0.1.0

### Minor Changes

- f1a36a1: Owner answer #52 (PL5-D-05): the accent is a fill only. `buildTheme` keeps a light accent as set (it moves it only when text on it cannot meet the floor), and `DECLARED_PAIRS` no longer contains accent/surface. Components never use `--color-accent` for text, borders, outlines or icon strokes; a unit test enforces it.
- b50922c: PL5 session 8a: `@infrabyx/ui/studio`, the Studio screens every product mounts (OWNER-QUESTIONS #41): the frame and the Approvals, Brand, Pages and sections, Menus, Footer and contact, Redirects, Media, Claims Register and Preview links screens, with their form handlers and `encodeResult`/`decodeResult` for post-redirect-get. Screens take the package services through structural types and work without JavaScript.

  The form primitives gain `SelectField` and `date`/`datetime-local` inputs; optional `error`, `hint` and `defaultValue` accept `undefined`; `DataTable` cells may hold links and buttons.

- 1076df2: PL5 session 8b: the remaining `@infrabyx/ui/studio` screens: Policies (`PoliciesScreen`, `PolicyEditScreen`, `policyHandlers`), Consent texts (`ConsentTextsScreen`, `consentTextHandlers`), the read-only Feedback, Trust documents and Pricing screens, `ResourceVersionsPanel` with `resourceHandlers`, and an `extra` slot on `ContentEditScreen`. `ApprovalsScreen` optionally lists submitted policy versions and consent drafts. `ContentReader.list` takes its filter as optional, like the `cms` service.
- 8dfe167: Design tokens, i18n and server-rendered components for PL5 (IPB-06, IPB-07 §07.4.1). Tokens cover seven product identities in four themes (light, dark and high contrast in light and dark), and every declared pair is checked against its WCAG floor (`@IPB-06-AT-10`). Contrast helpers (`contrastRatio`, `nearestCompliant`) back the brand guard, and stylesheets are built to `dist/tokens/<product>.css` and `dist/styles.css` with no inline styles. `ui/i18n` provides en-IN and hi-IN catalogues, Indian amount grouping from integer paise, `DD MMM YYYY` dates in Asia/Kolkata, and amounts in words. The components are the shell (skip links, header capped at seven items, breadcrumb), the footer, form fields with error summary, a help popover, a live region and notices, the AI label, a data table and chart, and click-to-load media. The package stays private until the PL5 gate.

### Patch Changes

- b7de3c6: PL5 session 7: the base styles hide every element with the `hidden` attribute (`[hidden] { display: none !important; }`), so a component's own `display` rule no longer shows a dismissed banner or a closed panel.
- f1da214: PL5 session 9: every Studio screen takes `sections` (the sections the viewer may open; the menu shows only these), and `StudioPage` accepts it as `undefined` for "all".
- Updated dependencies [de53086]
- Updated dependencies [f1a36a1]
- Updated dependencies [1fecf45]
- Updated dependencies [b0dc390]
- Updated dependencies [686d24b]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
- Updated dependencies [36338c3]
- Updated dependencies [934355c]
  - @infrabyx/contracts@0.5.0
