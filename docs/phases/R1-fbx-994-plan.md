# R1 plan: the owner's addendum of 18 Dec 2026, 12:00 IST (PR-FBX-994, P14-B093, PR-FBX-993)

Status: **built as asked (R1-D-495, owner question #305).** The owner asked for one `ui` minor for items 1 to 4,
a verified release, then R4. Item 2 also needs `workflow`, `contracts` and `export` minors.

Spec: IPB-02-19 (data classes), IPB-06 (accessibility, WCAG 2.2 AA), IPB-09-28 (expand-only migrations), IPB-09-34
(export maps, IPB-ENG-006). Base: `@infrabyx/ui` `DataTable`, `AppShell`, `WorkspaceSwitcher`; `@infrabyx/workflow`
`InboxService`; `@infrabyx/export` `REF-EXPORT-1.9`.

## 1. Interfaces

### (1) DataTable cards below 48rem (PR-FBX-994, FinbyxCl #9113)

- `DataTable` takes `card?: { columns: readonly string[]; status?: string }`. `assertCard` throws `DataTable card:
…` for fewer than two or more than four columns, a repeat, an unknown column, the row-header column, or the status
  column named as a field.
- With `card`, the same `<table>` is restyled below 48rem: each body row is a grid card. The row header (with
  `rowHref`, the stretched link) is on the first line, the status cell at its end. The chosen columns are rows of
  label and value; the label is an `aria-hidden` copy of the column header.
- Semantics: every element states its role (`table`, `rowgroup`, `row`, `columnheader`, `rowheader`, `cell`). WebKit
  drops a table's implicit roles once its display changes; Chromium keeps them. The header row is visually hidden,
  never `display: none`. The cells a card does not show are visually hidden too, so each cell keeps its column.
- Without `card`, the markup is byte-identical to 1.12.0's.

### (2) The inbox's From and Amount (PR-FBX-994)

- `contracts` `InboxItemInput` gains `makerId?: string` and `amount?: { minor: number; currency: string }`.
- `workflow` `raise` validates the amount (`assertInboxAmount`: a non-negative safe integer and `^[A-Z]{3}$`) before
  any query. It stores `makerId ?? excludePrincipal`, so an approval item names its maker. The audit row records both.
- `escalate` carries the maker and the amount onto the escalation item.
- `list` returns `maker: { id, displayName } | null` and `amount: { minor, currency } | null`. Display names come
  from `createWorkflow({ makerNames })`, `(ctx, ids) => Promise<ReadonlyMap<string, string>>`. It is called once per
  page with the distinct ids, after the read's transaction. The name is `null` without a lookup.

### (3) Sidebar drawer focus-out (P14-B093)

- `DrawerFocusOut` (client, in `overlay-client`) listens for `focusout` on the drawer. When focus moves to an element
  outside it while it is open, it closes the popover on the next tick, unless focus came back. It then focuses the
  `[popovertarget]` menu button. There is no focus trap; Esc and light dismiss are unchanged.

### (4) Switcher descriptions (PR-FBX-993)

- Each `WorkspaceSwitcher` menu link renders `<span class="ibx-workspace__description">` after its label when the
  workspace has a description.

## 2. Data model and migrations

`workflow/0012_inbox_maker_amount.sql` (expand-only, nullable):

| Column            | Type and check              | Data class   |
| ----------------- | --------------------------- | ------------ |
| `maker_id`        | `text`, 1 to 200 characters | INTERNAL     |
| `amount_minor`    | `bigint`, `>= 0`            | CONFIDENTIAL |
| `amount_currency` | `text`, `~ '^[A-Z]{3}$'`    | INTERNAL     |

Plus `inbox_item_amount_pair`: both amount columns or neither. Its checksum is in `checksums.json`.

`export`: `REF-EXPORT-1.10` adds the three fields to `inbox_item`. 1.9 is emitted for the 90-day dual run, and
golden archives 1.10 and 1.10-restricted are regenerated.

## 3. Tests by IPB ID

- IPB-06 (accessibility):
  - `tables.test.tsx`: roles and markup, selection and actions, the refusals, and the CSS, which never uses
    `display: none` on the head or the off-card cells.
  - `cards.browser.test.ts` at 390 px in Chromium and WebKit:
    - each row is a card inside the width;
    - role counts in the DOM, `getByRole` and the ARIA snapshot (Chromium also checks the CDP accessibility tree);
    - a click anywhere on a card follows its link;
    - at 1280 px it is a plain table;
    - keyboard-only drawer: Tab past the last row and Shift+Tab before the first close it and focus the menu
      button; Esc still closes it; Tab at 1280 px is unchanged;
    - axe in light and dark, in both styles, with the drawer open and closed.
- IPB-06: `shell-parts.test.tsx`, the switcher's description in the menu.
- IPB-02-19, IPB-09-28: `inbox-maker-amount.int.test.ts`, five tests:
  - defaults and reads;
  - one lookup per page with distinct ids;
  - no name stored, the ledger digest, and an amount above 2^31;
  - refusals, plus the table's pair and checks;
  - escalation keeps both.
- IPB-02-19, IPB-09-28: `inbox.test.ts`, `assertInboxAmount` and a refusal before any query.
- IPB-09-34 (@IPB-09-AT-14, @IPB-09-AT-15):
  - `REF-EXPORT-1.10 matches the platform migrations`;
  - the golden archives;
  - the export-map gate passes with the `export_map: REF-EXPORT-1.10` changeset line.

## 4. Stubs

None.

## 5. Exit gate

- [x] IPB-09 required checks green, with the WebKit leg running (`IPB_REQUIRE_WEBKIT=1` on 24.22.3).
- [x] Changesets: `ui`, `workflow`, `contracts` and `export` minors.
- [x] Guide §7iy, threat model §3.260, platform-requests rows, R1-D-495, owner question #305.

## 6. Owner decisions

Question #305 asks whether the approvals engine should carry a display amount beside the sealed payload. That touches
maker-checker data, so it waits for the owner's answer. Default: no.
