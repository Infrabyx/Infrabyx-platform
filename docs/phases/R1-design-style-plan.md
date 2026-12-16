# R1 plan: the opt-in "workbench" style of `ui` (FinbyxCl PR-FBX-988 and the design system umbrella)

Status: drafted 16 Dec 2026 (sixty-fourth session) from the owner's message of 16 Dec 2026, 22:30 IST, and FinbyxCl
PR-FBX-988 (pre-pilot, priority 1). Package: `ui` minor per release (R1 = 1.7.0). Decisions R1-D-480 (R1), owner
question #299.

## 1. What is asked

A product's approved design differs from `ui`'s default style everywhere: plain underlined navigation links, a bare
header, page tabs that wrap onto several rows, plain forms and tables. The owner asks for that design as an **opt-in,
token-driven style of `ui`**, in four releases, each its own minor and version PR, with release notes telling
products how to switch it on:

| Release                             | Scope                                                                                                                                                          | Visual target (in the product repository, private)                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **R1 shell** (this plan, built now) | sidebar rows, tab bar, top bar slots, page header, workspace/entity switcher; grouped and switcher variants                                                    | the four navigation-layout screens and `tokens/components.css` (filed by FinbyxCl's PR #1020) |
| R2 core                             | buttons, fields, amount input (lakh/crore grouping), business-date picker, data table, KPI tile, status chips, banners, info popover with regulatory reference | the components sheet (not yet filed)                                                          |
| R3                                  | settings row, maker-checker diff, dialog, effective-dated drawer, toast, stepper, file upload with scan chip, autosave chip, four-state component, Vidhi panel | the components sheet (not yet filed)                                                          |
| R4                                  | chart styles of the data-viz sheet; the icon contract (product icons through `currentColor`, 1.75 px stroke; Lucide for generic icons)                         | the data-viz sheet and icons (not yet filed)                                                  |

R2 to R4 wait for the sheets, the icon set and `ui/README.md` (the white-label generator contract) to reach the
product's default branch: on 16 Dec only `tokens/` and the four navigation screens exist. Each gets its own section
here, written when its target lands.

**Rules that bind every release:** tokens only (no colour in component CSS); white-label through the existing
tenant override (`buildTheme(product, theme, { primary, accent })`), every derived colour computed (IPB-07-32), and
the generator contract's locked items (status colours, focus ring, chart palette, figures font, type scale,
spacing, targets, Vidhi label, mandatory footer) never taking a tenant value; WCAG 2.2 AA and a 2 px focus ring at
3:1 in light, dark, hc_light and hc_dark; keyboard and ARIA as today; `prefers-reduced-motion`; no horizontal page
scroll at 1280, 1440 and 390 px; **the default style and every product that does not opt in unchanged**; the client
size check (R1-D-476) green, a baseline raised only in a PR that says why; nothing of the product's brand (names,
logo, screens, icons) in this public repository (PL2-D-62): generic, token-driven components only.

## 2. How a product opts in (R1-D-480 (1))

1. Link `@infrabyx/ui/workbench.css` **after** `@infrabyx/ui/styles.css` and the product's token stylesheet.
2. Set `data-ibx-style="workbench"` on `<html>` (or on any container, to try it on one page).

Every rule of `workbench.css` is scoped under `[data-ibx-style="workbench"]`, so linking the file changes nothing
until the attribute is set, and a product that never links it is unchanged byte for byte. The name is generic
("workbench": a dense staff application), not a product's. New props and components are additive: a product that
passes none of them renders today's markup.

## 3. Tokens (R1-D-480 (2))

Three derived colours, computed per product, theme and tenant override, never set (IPB-07-32):

| Token                  | Use                                            | Derivation                                                                                                                                 | Pairs checked (floor)                                        |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `--color-primary-tint` | the current row, the selected tab's menu entry | primary mixed into the surface, 12 % stepping down to 0 % until every pair passes (0 % in high contrast: the 2 px bar and weight carry it) | primary, text, text-muted on it (text); focus on it (UI 3:1) |
| `--color-hover`        | row and button hover                           | text mixed into the surface, 5 % stepping down                                                                                             | text, text-muted, primary on it (text); focus (UI)           |
| `--color-pressed`      | pressed state                                  | text mixed into the surface, 10 % stepping down                                                                                            | text, primary on it (text); focus (UI)                       |

They join `ColourToken` and `DECLARED_PAIRS`, so the token test checks all seven products in all four themes, and the
brand contrast guard checks a tenant's override the same way. Layout values the style needs (sidebar width 15 rem,
top-bar height) are declared inside `workbench.css` from the spacing scale.

## 4. Components (R1)

| Item                                             | Change                                                                                                                                                                                     | Accessibility                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Nav nodes (`NavPage`, `NavModule`, `NavGroup`)   | optional `icon` (ReactNode, decorative) and `count` (number)                                                                                                                               | icon `aria-hidden`; the count is visible digits plus visually hidden "(n items)" inside the link, so the name reads "My list (38 items)" |
| `SidebarNav`, `GroupedNav`                       | render icon, label and count pill inside the link; the whole row is the link                                                                                                               | `aria-current` as today                                                                                                                  |
| `GroupedNav` (grouped variant)                   | groups as rows with an icon and a chevron; open group's modules indented with pills                                                                                                        | `<details name>` as today                                                                                                                |
| `ModuleSwitcher` (switcher variant)              | the button shows the current module's icon and label; the menu shows icon, label and hint per entry, two columns in the workbench style                                                    | APG menu button as today                                                                                                                 |
| `PageTabs` (tab bar)                             | label then "· n" count; a 2 px indicator under the current tab; **never wraps: the list scrolls sideways inside the bar, with edge shading while more tabs are off-screen** (R1-D-480 (3)) | links with `aria-current="page"` as today; a focused tab scrolls into view                                                               |
| `Header` (top bar)                               | `brand` optional; new slots in this order: `switcher`, `businessDate`, `search`, `create`, `utilities`, `account`, then `actions`                                                          | landmarks as today                                                                                                                       |
| `BusinessDateChip`                               | new: a labelled `<time>`                                                                                                                                                                   | text, not a control                                                                                                                      |
| `TopSearch`                                      | new: one search field (POST, as the palette: never in a URL) with a visible shortcut hint                                                                                                  | label (visually hidden), `aria-keyshortcuts`, hint linked by `aria-describedby`                                                          |
| `IconButton`                                     | new: a link or button with an icon, a visually hidden name and an optional badge                                                                                                           | name always present; the badge's number has hidden text "(n new)"                                                                        |
| `LinkMenu` (client), `CreateMenu`, `AccountMenu` | new: a menu button of links, one generic client view shared with the module switcher                                                                                                       | APG menu button, the same reducers as the switcher                                                                                       |
| `PageHeader`                                     | new: breadcrumb, `h1`, one-line subtitle, the primary action on the right                                                                                                                  | one `h1`; breadcrumb as `Breadcrumb`                                                                                                     |
| `SidebarFrame`                                   | new: `top` (workspace switcher), `context` (the entity line), `nav`, `footer` (Settings and Help, outside the seven, IPB-07-05)                                                            | regions are plain `div`s; the navs keep their landmarks                                                                                  |
| `WorkspaceSwitcher`                              | optional `mark` (ReactNode) and `description` per workspace: the summary shows mark, name and description with a chevron                                                                   | disclosure of links as today                                                                                                             |

The module switcher's client view is refactored onto `LinkMenu`, so the three menus share one client module; the
client-size baseline moves only if the graph grows by more than 1,024 B, and then in this PR with the reason.

## 5. Layout at 1280, 1440 and 390 px

Sidebar 15 rem beside `main` at 48 rem and wider; below that the sidebar stacks above `main` (as today). The top bar
wraps: the search takes its own row at narrow widths; nothing has a fixed width wider than the viewport; the tab bar
scrolls inside itself; the switcher menu is at most `100vw - 2 rem` wide and one column below 48 rem.

## 6. Tests

- **Unit** (`vitest`, server render): each new prop and component, slot order, hidden count and badge text, icons
  hidden, `aria-current`, `PageHeader` structure, `LinkMenu` with the existing menu reducers.
- **Tokens:** the new pairs for every product in four themes; a tenant override (light and dark primaries) still
  passes; the default stylesheet `styles.css` has no rule from `workbench.css`; every `workbench.css` rule is scoped
  and uses no colour literal.
- **Browser** (`workbench.browser.test.ts`, Chromium, skipped where none is installed): a fixture page of the shell in
  the three variants, in light, dark, hc_light and hc_dark: axe (WCAG 2.2 AA tags) with no violation; at 1280, 1440
  and 390 px no horizontal page scroll; the focus ring on a sidebar row, a tab, an icon button and the menu button is
  2 px with at least 3:1 against its background; reduced motion leaves no transition.
- **Client size:** `client-size.test.ts` unchanged and green.
- **Comparison page:** the fixture rendered at 1440 × 900 beside each design screen, published as a private page for
  the owner (the screens are the product's and stay out of this public repository).

## 7. Exit gate (R1)

IPB-09 required checks green on the PR; the tests above; version PR merged; release run verified (tags, BOM
signature, attestations, registry checksums); STATUS records what products install and how to switch the style on.

## 8. Owner decisions needed

None block R1. The defaults taken are R1-D-480 (1) to (5), owner question #299. R2 to R4 need the product's sheets on
its default branch.
