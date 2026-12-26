// The workbench style (FinbyxCl PR-FBX-988; R1-D-480): a dense staff-application look for the
// shell, opt-in. Shipped as `dist/workbench.css`; a product links it after `styles.css` and its
// token stylesheet and sets `data-ibx-style="workbench"` on `<html>` (or on a container to try it
// on one page). Every rule is scoped under that attribute, so linking the file alone changes
// nothing, and no product that leaves it out changes at all. Tokens only: no colour literal (the
// state backgrounds `--color-primary-tint`, `--color-hover` and `--color-pressed` are derived per
// product, theme and tenant override, IPB-07-32). Motion uses the duration tokens, which are zero
// under reduced motion (IPB-06-34). The focus ring stays the global token ring (IPB-06-21).
const S = '[data-ibx-style="workbench"]';
/** The style on the root element: the sidebar is fixed on the left of the whole window. */
const R = ':root[data-ibx-style="workbench"]';

export const WORKBENCH_STYLE = "workbench" as const;

export const WORKBENCH_CSS = String.raw`
/* @infrabyx/ui workbench style (R1-D-480). Opt in with data-ibx-style="workbench". */
${S} { --wb-side: 15rem; --wb-bar: 2px; }

/* Frame: the sidebar fixed on the left at 48rem and wider; the top bar sticky over the content. */
${S} .ibx-main { max-width: var(--main-width, none); padding: var(--space-4) var(--space-6) var(--space-8); }
${S} .ibx-shell__side { border-right: 1px solid var(--color-border); background: var(--color-surface); }
${S} .ibx-shell__side--panel { --color-primary-tint: var(--color-panel-current); --color-hover: var(--color-panel-current); --color-pressed: var(--color-panel-current);
  --color-primary-fill: var(--color-on-panel); --color-on-primary-fill: var(--color-panel); }
@media (min-width: 48.0625rem) { ${S} .ibx-shell__side--panel-wide { --color-primary-tint: var(--color-panel-current); --color-hover: var(--color-panel-current); --color-pressed: var(--color-panel-current);
  --color-primary-fill: var(--color-on-panel); --color-on-primary-fill: var(--color-panel); } }
@media (min-width: 48.0625rem) {
  ${R}:has(.ibx-shell__side) body { padding-left: var(--wb-side); }
  ${R} .ibx-shell { display: block; }
  ${R} .ibx-shell__side { position: fixed; inset: 0 auto 0 0; z-index: 30; width: var(--wb-side); overflow-y: auto; }
}
${S} .ibx-header { position: sticky; top: 0; z-index: 40; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm); }
${S} .ibx-header__tools { flex: 1 1 24rem; flex-wrap: nowrap; gap: var(--space-2); min-width: 0; }
${S} .ibx-header__end { gap: var(--space-1); flex-wrap: nowrap; }
@media (max-width: 48rem) {
  ${S} .ibx-header__tools { flex-wrap: wrap; flex-basis: 100%; }
  ${S} .ibx-topsearch { flex-basis: 100%; }
  ${S} .ibx-header__end { margin-left: 0; }
}
@media (max-width: 48rem) {
  /* The compact bar (R1-D-530) keeps one row: its tools are not a row of their own. */
  ${S} .ibx-header--compact { padding: var(--space-1) var(--space-2); }
  ${S} .ibx-header--compact .ibx-header__tools { display: contents; }
  ${S} .ibx-header--compact .ibx-header__end { margin-left: auto; }
  ${S} .ibx-header__search:popover-open .ibx-topsearch { flex-basis: auto; }
}

/* The sidebar's frame: workspace box, context line, navigation, Settings and Help at the foot. */
${S} .ibx-sideframe { gap: var(--space-2); padding: var(--space-3); }
@media (min-width: 48.0625rem) { ${R} .ibx-sideframe { min-height: 100vh; } }
${S} .ibx-sideframe__context { display: flex; gap: var(--space-2); align-items: center; padding: 0 var(--space-1);
  font-size: var(--text-xs); color: var(--color-text-muted); }
${S} .ibx-sideframe__foot { padding-top: var(--space-2); }
${S} .ibx-workspace { margin: 0; }
${S} .ibx-workspace__summary, ${S} p.ibx-workspace { display: flex; align-items: center; gap: var(--space-3);
  min-height: var(--control-min); padding: var(--space-2); border: 1px solid var(--control-edge, var(--color-border)); border-radius: var(--radius-sm);
  background: var(--color-surface); list-style: none; }
${S} .ibx-workspace__summary { cursor: pointer; }
${S} .ibx-workspace__summary::-webkit-details-marker { display: none; }
${S} .ibx-workspace__summary::after { content: ""; flex: none; margin-left: auto; width: 0.5rem; height: 0.5rem;
  border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: translateY(-25%) rotate(45deg); }
${S} .ibx-workspace[open] > .ibx-workspace__summary::after { transform: translateY(25%) rotate(-135deg); }
${S} .ibx-workspace__summary:hover { background: var(--color-hover); }
${S} .ibx-workspace__mark { display: inline-flex; flex: none; width: 1.5rem; height: 1.5rem; }
${S} .ibx-workspace__mark > svg, ${S} .ibx-workspace__mark > img { width: 100%; height: 100%; }
${S} .ibx-workspace__name { display: grid; flex: 1 1 auto; min-width: 0; line-height: 1.25; font-weight: 700; }
${S} .ibx-workspace__description { font-size: var(--text-xs); }
${S} .ibx-workspace__list { display: grid; gap: 1px; margin-top: var(--space-1); }
${S} .ibx-workspace__list a { display: flex; align-items: center; min-height: var(--row-height); padding: 0 var(--space-2);
  border-radius: var(--radius-sm); color: var(--color-text); text-decoration: none; }
${S} .ibx-workspace__list a:hover { background: var(--color-hover); }
${S} .ibx-workspace__list a[aria-current] { background: var(--color-primary-tint); color: var(--color-primary);
  box-shadow: inset var(--wb-bar) 0 0 var(--color-primary); }

/* Sidebar rows: the whole row is the link, no underline; hover, pressed, and the current row
   tinted with a 2 px bar on its left (aria-current carries it for assistive technology). */
${S} .ibx-sidenav, ${S} .ibx-groupnav { padding: 0; }
${S} .ibx-sidenav__list, ${S} .ibx-groupnav__top, ${S} .ibx-groupnav__list { display: grid; gap: 1px; }
${S} .ibx-sidenav__group + .ibx-sidenav__group, ${S} .ibx-sidenav__list + .ibx-sidenav__group,
${S} .ibx-sidenav__group + .ibx-sidenav__list { margin-top: var(--space-3); }
${S} .ibx-sidenav__heading { margin: 0; padding: var(--space-2) var(--space-2) var(--space-1); font-size: var(--text-xs);
  font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--color-text-muted); }
${S} .ibx-sidenav__link, ${S} .ibx-groupnav__link, ${S} .ibx-groupnav__summary {
  display: flex; align-items: center; gap: var(--space-3); min-height: var(--row-height); padding: 0 var(--space-2);
  border-radius: var(--radius-sm); color: var(--color-text); font-weight: 400; text-decoration: none;
  transition: background-color var(--duration-fast) ease-out; }
${S} .ibx-sidenav__link:hover, ${S} .ibx-groupnav__link:hover, ${S} .ibx-groupnav__summary:hover { background: var(--color-hover); }
${S} .ibx-sidenav__link:hover .ibx-nav-label, ${S} .ibx-groupnav__link:hover .ibx-nav-label { text-decoration: var(--nav-hover-line, underline); }
${S} .ibx-sidenav__link:active, ${S} .ibx-groupnav__link:active, ${S} .ibx-groupnav__summary:active { background: var(--color-pressed); }
${S} .ibx-sidenav__link[aria-current], ${S} .ibx-groupnav__link[aria-current] { background: var(--color-primary-tint);
  color: var(--color-primary); font-weight: 600; box-shadow: inset var(--wb-bar) 0 0 var(--color-primary); }
${S} .ibx-sidenav__item > .ibx-nav-hint, ${S} .ibx-groupnav__item > .ibx-nav-hint { padding: 0 var(--space-2) var(--space-1);
  font-size: var(--text-xs); }
${S} :is(.ibx-sidenav__link, .ibx-groupnav__link):has(.ibx-nav-icon) + .ibx-nav-hint { padding-left: calc(var(--space-2) + 1.25rem + var(--space-3)); }
/* With a hint the tint and the bar are the entry's, over both lines (PR-LD-37). */
${S} :is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint) :is(.ibx-sidenav__link, .ibx-groupnav__link, .ibx-switcher__item) { background: none; box-shadow: none; }
${S} :is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint):has(:is(.ibx-sidenav__link, .ibx-groupnav__link, .ibx-switcher__item):is(:hover, .ibx-switcher__item:focus)) { background: var(--color-hover); }
${S} :is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint):has(:is(.ibx-sidenav__link, .ibx-groupnav__link, .ibx-switcher__item):active) { background: var(--color-pressed); }
${S} :is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint):has([aria-current]) { background: var(--color-primary-tint);
  box-shadow: inset var(--wb-bar) 0 0 var(--color-primary); }
${S} .ibx-nav-label { flex: 1 1 auto; min-width: 0; }
${S} .ibx-nav-icon { width: 1.25rem; height: 1.25rem; color: inherit; }
${S} .ibx-nav-count { flex: none; margin-left: auto; min-width: 1.75rem; padding: 0 var(--space-2); border-radius: 999px;
  font-size: var(--text-xs); font-weight: 600; line-height: 1.25rem; text-align: center; color: var(--color-text);
  background: var(--color-bg); box-shadow: inset 0 0 0 1px var(--color-border); }
${S} .ibx-nav-count--inline { min-width: 0; margin-left: var(--space-1); padding: 0; font-size: inherit; font-weight: inherit;
  line-height: inherit; color: inherit; background: none; box-shadow: none; }

/* Grouped variant: sections open to show their entries (one open at a time), a chevron on the right. */
${S} .ibx-groupnav__summary { cursor: pointer; flex-wrap: wrap; row-gap: 0; list-style: none; }
${S} .ibx-groupnav__summary::before { display: none; }
${S} .ibx-groupnav__summary::after { content: ""; order: 1; flex: none; margin-left: auto; width: 0.5rem; height: 0.5rem;
  border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); }
${S} .ibx-groupnav__group[open] > .ibx-groupnav__summary::after { transform: translateY(-25%) rotate(45deg); }
${S} .ibx-groupnav__label { display: flex; flex: 1 1 auto; align-items: center; gap: var(--space-3); min-width: 0; }
${S} .ibx-groupnav__summary > .ibx-nav-hint { order: 2; flex-basis: 100%; padding: 0 0 var(--space-1); font-size: var(--text-xs); }
${S} .ibx-groupnav__group:has([aria-current]) > .ibx-groupnav__summary { color: var(--color-primary); font-weight: 600; }
${S} .ibx-groupnav__list { padding: 1px 0 var(--space-1) var(--space-6); }
${S} .ibx-groupnav__entry--heading > .ibx-sidenav__heading { margin-top: var(--space-2); }

/* Tab bar: no underlined text; a 2 px indicator under the current tab; "· n" counts; it never
   wraps: the list scrolls inside the bar, shaded at an edge while tabs are hidden past it. */
${S} .ibx-pagetabs { margin: 0 0 var(--space-4); border-bottom: 1px solid var(--color-border); }
${S} .ibx-pagetabs__list { position: relative; flex-wrap: nowrap; gap: 0; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: thin;
  scroll-padding-inline: var(--space-8);
  background: var(--pagetabs-edge,
    linear-gradient(to right, var(--color-bg) 40%, transparent) left center / var(--space-8) 100% no-repeat local,
    linear-gradient(to left, var(--color-bg) 40%, transparent) right center / var(--space-8) 100% no-repeat local,
    linear-gradient(to right, color-mix(in srgb, var(--color-text) 22%, transparent), transparent) left center / var(--space-3) 100% no-repeat scroll,
    linear-gradient(to left, color-mix(in srgb, var(--color-text) 22%, transparent), transparent) right center / var(--space-3) 100% no-repeat scroll); }
${S} .ibx-pagetabs__item { flex: none; }
${S} .ibx-pagetabs__link { min-height: var(--control-min); padding: 0 var(--space-3); white-space: nowrap; text-decoration: none;
  color: var(--color-text-muted); transition: background-color var(--duration-fast) ease-out; }
${S} .ibx-pagetabs__link:hover { color: var(--color-text); background: var(--color-hover); }
${S} .ibx-pagetabs__link:hover .ibx-nav-label { text-decoration: var(--nav-hover-line, underline); }
${S} .ibx-pagetabs__link:focus-visible { outline-offset: calc(-1 * var(--focus-width)); }
${S} .ibx-pagetabs__link[aria-current="page"] { color: var(--color-primary); font-weight: 600;
  box-shadow: inset 0 calc(-1 * var(--wb-bar)) 0 var(--color-primary); }
${S} .ibx-pagetabs__item > .ibx-nav-hint { padding: 0 var(--space-3) var(--space-1); font-size: var(--text-xs); white-space: nowrap; }

/* Top bar parts. */
${S} .ibx-bizdate { flex: none; min-height: var(--control-min); padding: 0 var(--space-2); border: 1px solid var(--color-border);
  border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: var(--text-xs); white-space: nowrap; }
${S} .ibx-topsearch { flex: 1 1 12rem; min-height: var(--control-min); padding: 0 var(--space-2); border: 1px solid var(--control-edge, var(--color-border));
  border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-muted); }
${S} .ibx-topsearch:focus-within { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
${S} .ibx-topsearch__input { min-height: calc(var(--control-min) - 2px); padding: 0; border: 0; background: transparent; }
${S} .ibx-topsearch__input:focus, ${S} .ibx-topsearch__input:focus-visible { outline: none; }
${S} .ibx-topsearch__input::placeholder { color: var(--color-text-muted); opacity: 1; }
${S} .ibx-topsearch__key { flex: none; font-size: var(--text-xs); color: var(--color-text-muted); }
${S} .ibx-header .ibx-switcher__button { gap: var(--space-2); min-height: var(--control-min); padding: 0 var(--space-3);
  border-width: 1px; border-color: var(--control-edge, var(--color-border)); border-radius: var(--radius-sm); font-size: var(--text-sm); white-space: nowrap; }
${S} .ibx-header .ibx-switcher__button:hover { background: var(--color-hover); }
${S} .ibx-iconbutton { border: 0; border-radius: var(--radius-sm); color: var(--color-text-muted);
  transition: background-color var(--duration-fast) ease-out; }
${S} .ibx-iconbutton:hover { color: var(--color-text); background: var(--color-hover); }
${S} .ibx-iconbutton:active { background: var(--color-pressed); }
${S} .ibx-iconbutton__badge { position: absolute; top: 0; right: 0; }
${S} :is(.ibx-iconbutton__badge, .ibx-tabbar__count) .ibx-nav-count { display: block; min-width: 1.125rem; margin: 0; padding: 0 var(--space-1);
  line-height: 1.125rem; color: var(--color-danger-bg); background: var(--color-danger); box-shadow: none; }
${S} .ibx-switcher--create .ibx-switcher__button::after, ${S} .ibx-switcher--account .ibx-switcher__button::after { content: none; }
${S} .ibx-switcher--modules .ibx-switcher__button::after { content: ""; width: 0.4375rem; height: 0.4375rem; margin-left: var(--space-1);
  border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: translateY(-25%) rotate(45deg); }
${S} .ibx-switcher--account .ibx-switcher__button { min-width: var(--control-min); padding: 0; border: 0; border-radius: 50%;
  background: transparent; }
${S} .ibx-avatar { width: 2rem; height: 2rem; border-radius: 50%; font-size: var(--text-xs); color: var(--color-primary);
  background: var(--color-primary-tint); box-shadow: inset 0 0 0 1px var(--color-border); }

/* Menus (module switcher, Create, account): rows like the sidebar's. */
${S} .ibx-switcher__menu { min-width: 14rem; max-width: calc(100vw - var(--space-8)); padding: var(--space-2);
  border: 1px solid var(--color-border); border-radius: var(--radius-sm); box-shadow: var(--shadow-2); }
${S} .ibx-switcher--create .ibx-switcher__menu, ${S} .ibx-switcher--account .ibx-switcher__menu { left: auto; right: 0; }
${S} .ibx-switcher--tabs .ibx-switcher__button { min-height: var(--control-min); padding: 0 var(--space-3); border-radius: 0; color: var(--color-text-muted); }
${S} .ibx-switcher--tabs .ibx-switcher__button:hover { color: var(--color-text); background: var(--color-hover); }
${S} .ibx-notify__panel { padding: var(--space-2); border: 1px solid var(--color-border); border-radius: var(--radius-sm); box-shadow: var(--shadow-2); }
${S} .ibx-notify[open] > .ibx-notify__bell { color: var(--color-text); background: var(--color-hover); }
${S} .ibx-switcher__heading { padding: var(--space-2) var(--space-2) var(--space-1); font-size: var(--text-xs); font-weight: 600;
  letter-spacing: 0.08em; text-transform: uppercase; }
${S} .ibx-switcher__item { gap: var(--space-3); min-height: var(--row-height); padding: 0 var(--space-2); border-radius: var(--radius-sm);
  font-weight: 600; }
${S} .ibx-switcher__item:hover, ${S} .ibx-switcher__item:focus { background: var(--color-hover); text-decoration: none; }
${S} .ibx-switcher__item[aria-current="page"] { background: var(--color-primary-tint); color: var(--color-primary);
  box-shadow: inset var(--wb-bar) 0 0 var(--color-primary); }
${S} .ibx-switcher__entry > .ibx-nav-hint { padding: 0 var(--space-2) var(--space-2); font-size: var(--text-xs); }
${S} .ibx-switcher__entry:has(.ibx-nav-icon) > .ibx-nav-hint { padding-left: calc(var(--space-2) + 1.25rem + var(--space-3)); }
@media (min-width: 48rem) {
  ${S} .ibx-switcher--modules .ibx-switcher__menu { width: min(40rem, calc(100vw - var(--space-8))); }
  ${S} .ibx-switcher--modules .ibx-switcher__group > ul { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 var(--space-2); }
}

/* Page header: breadcrumb, title, one-line subtitle, the primary action on the right. */
${S} .ibx-pagehead { align-items: flex-end; margin: 0 0 var(--space-4); padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--color-border); }
${S} .ibx-pagehead .ibx-breadcrumb { font-size: var(--text-sm); }
${S} .ibx-pagehead .ibx-breadcrumb a { color: var(--color-text-muted); text-decoration: none; }
${S} .ibx-pagehead .ibx-breadcrumb a:hover { color: var(--color-text); text-decoration: underline; }
${S} .ibx-pagehead__title, ${S} h1.ibx-state__title { font-size: var(--text-2xl); font-weight: 700; }
${S} .ibx-pagehead__subtitle { font-size: var(--text-sm); }
${S} .ibx-pagehead__actions .ibx-button { min-height: var(--control-min); padding: 0 var(--space-4); border-width: 1px;
  border-radius: var(--radius-sm); }

/* Whole-block components (R1-D-483): cards on the raised surface with the large radius and one
   elevation step; hover lifts one step; the selected block carries the 2 px accent bar. */
${S} .ibx-block { --ibx-block-radius: var(--radius-lg); box-shadow: var(--shadow-block, var(--shadow-1));
  transition: background-color var(--duration-fast) ease-out, box-shadow var(--duration-fast) ease-out; }
${S} .ibx-block:hover { background: var(--color-hover); box-shadow: var(--shadow-block-hover, var(--shadow-2)); }
${S} .ibx-block:has(.ibx-block__link:active) { background: var(--color-pressed); box-shadow: var(--shadow-block, var(--shadow-1)); }
${S} .ibx-block--selected, ${S} .ibx-block--selected:hover { background: var(--color-primary-tint); border-color: var(--color-border);
  box-shadow: inset var(--wb-bar) 0 0 var(--color-primary), var(--shadow-block, var(--shadow-1)); }
${S} .ibx-block--disabled, ${S} .ibx-block--disabled:hover { box-shadow: none; }
${S} .ibx-block__title { font-size: var(--text-sm); }
${S} .ibx-block__desc, ${S} .ibx-block__eyebrow { font-size: var(--text-xs); }
${S} .ibx-tile { padding: var(--space-3) var(--space-4); }
${S} .ibx-tile__label { font-size: var(--text-xs); letter-spacing: 0.02em; }
${S} .ibx-row { --ibx-block-radius: 0; min-height: var(--row-height); padding: var(--space-2) var(--space-3); box-shadow: none; }
${S} .ibx-row:hover { box-shadow: none; }
${S} .ibx-row.ibx-block--selected { box-shadow: inset var(--wb-bar) 0 0 var(--color-primary); }
${S} .ibx-blocklist__heading { font-size: var(--text-sm); }
${S} .ibx-chip { min-height: 1.25rem; border-radius: var(--radius-chip, var(--radius-sm)); font-size: var(--text-xs); }
${S} .ibx-chip:not(.ibx-chip--neutral) { border-color: transparent; }
${S} .ibx-fchip, ${S} .ibx-filterchips__clear { font-size: var(--text-xs); transition: background-color var(--duration-fast) ease-out; }
${S} .ibx-fchip:hover { border-width: 1px; padding: 0 var(--space-3); }
${S} .ibx-fchip:hover, ${S} .ibx-filterchips__clear:hover { background: var(--color-hover); }
${S} .ibx-filterbar__chip { font-size: var(--text-sm); }
${S} .ibx-filterbar__chip[aria-current="true"], ${S} .ibx-filterbar__chip[aria-current="true"]:hover { background: var(--color-primary-fill); }
${S} .ibx-fchip:active, ${S} .ibx-filterchips__clear:active { background: var(--color-pressed); }
${S} .ibx-option { border-radius: var(--radius-lg); border-color: var(--control-edge, var(--color-border)); transition: background-color var(--duration-fast) ease-out; }
${S} .ibx-option:hover { background: var(--color-hover); border-color: var(--color-border-strong); box-shadow: none; }
${S} .ibx-option:active { background: var(--color-pressed); }
${S} .ibx-option:has(:checked) { background: var(--color-primary-tint); border-color: var(--color-primary); box-shadow: inset 0 0 0 1px var(--color-primary); }
${S} .ibx-option--disabled:hover { background: var(--color-surface); }
${S} .ibx-drawer__close:hover { background: var(--color-hover); }
${S} .ibx-drawer__head { padding: var(--space-3) var(--space-4); }
${S} .ibx-drawer__title { font-size: var(--text-lg); }
${S} .ibx-drawer__body { padding: var(--space-4); }
${S} .ibx-drawer__foot { padding: var(--space-3) var(--space-4); }
${S} .ibx-actionbar { padding: var(--space-2) var(--space-4); }
${S} .ibx-actionbar .ibx-button { min-height: var(--control-min); padding: 0 var(--space-4); border-width: 1px; border-radius: var(--radius-sm); }

/* Empty, error and loading states: centred, an icon, one sentence, the next action. */
${S} .ibx-state { display: flex; flex-direction: column; align-items: center; text-align: center; padding: var(--space-8) var(--space-6);
  border-style: dashed; border-radius: var(--radius-lg); }
${S} .ibx-state > p { margin-left: auto; margin-right: auto; }
${S} .ibx-state__actions { justify-content: center; }
${S} .ibx-state__icon { width: 2rem; height: 2rem; }
${S} .ibx-skeleton__line { border-radius: var(--radius-sm); }
${S} .ibx-skeleton--cards .ibx-skeleton__line { border-radius: var(--radius-lg); }
/* R2b form controls (R1-D-487; standard §3, §5, the components sheet): one filled primary, secondary
   outlined, ghost for tertiary, danger outlined; fields with 1 px control borders at the density height. */
${S} .ibx-button { min-height: var(--control-min); padding: 0 var(--space-4); border-width: 1px; border-radius: var(--radius-sm);
  transition: background-color var(--duration-fast) ease-out, box-shadow var(--duration-fast) ease-out; }
${S} .ibx-button:hover { background-color: var(--color-hover); }
${S} .ibx-button:active { background-color: var(--color-pressed); }
${S} .ibx-button--primary:hover { background-color: var(--color-primary); box-shadow: var(--shadow-1); }
${S} .ibx-button--primary:active { background-color: var(--color-primary); box-shadow: none; }
${S} .ibx-button--danger { background: transparent; }
${S} .ibx-button--danger:hover, ${S} .ibx-button--danger:active { background-color: var(--color-danger-bg); }
${S} .ibx-button--ghost:hover { background-color: var(--color-hover); }
${S} .ibx-button[aria-disabled="true"]:hover, ${S} .ibx-button[disabled]:hover { background-color: var(--color-surface); box-shadow: none; }
${S} .ibx-button--primary[aria-disabled="true"]:hover, ${S} .ibx-button--primary[disabled]:hover { background-color: var(--color-primary); }
${S} .ibx-button--ghost[aria-disabled="true"]:hover, ${S} .ibx-button--danger[aria-disabled="true"]:hover { background-color: transparent; }
${S} .ibx-field { margin-bottom: var(--space-5); }
${S} .ibx-field__label { font-size: var(--text-sm); }
${S} .ibx-field__hint, ${S} .ibx-field__error { font-size: var(--text-sm); }
${S} .ibx-field__input, ${S} .ibx-datepicker__group { min-height: var(--control-min); border-width: 1px; }
${S} .ibx-field__prefix { border-width: 1px; border-right-width: 0; font-size: var(--text-sm); }
${S} .ibx-datepicker__group { --dp-border: 1px; }
${S} .ibx-field__input:hover, ${S} .ibx-datepicker__group:hover { border-color: var(--color-text); }
${S} .ibx-field--error .ibx-field__input { box-shadow: inset 0 0 0 1px var(--color-danger); }
${S} .ibx-field--readonly .ibx-field__input { border-style: solid; border-color: var(--color-border); }
${S} .ibx-error-summary { border-width: 2px; border-radius: var(--radius-md); }
${S} .ibx-banner { padding: var(--space-2) var(--space-6); border-bottom-width: 1px; font-size: var(--text-sm); }
${S} .ibx-banner__action .ibx-button { min-height: 2rem; }
${S} .ibx-info__button { width: 1.25rem; height: 1.25rem; border-width: 1px; font-size: var(--text-xs); color: var(--color-text-muted); }
${S} .ibx-info__button:hover { color: var(--color-text); background: var(--color-hover); }
${S} .ibx-info__popover, ${S} .ibx-datepicker__popover { border-width: 1px; border-color: var(--color-border); border-radius: var(--radius-lg); }
${S} .ibx-calendar__nav { border: 0; }
${S} .ibx-calendar__nav:hover, ${S} .ibx-calendar__cell[data-hovered]:not([data-selected]) { background: var(--color-hover); }

/* R2c (R1-D-488): tables, the bulk bar, view tools, the tab bar, the sheet and the sidebar drawer. */
${S} .ibx-table th, ${S} .ibx-table td { border-bottom-color: var(--color-border); }
${S} .ibx-table thead th { font-size: var(--text-xs); font-weight: 600; color: var(--color-text-muted); text-transform: none; }
${S} .ibx-table__sort { font-weight: 600; }
${S} .ibx-table tbody tr:hover > :is(td, th), ${S} .ibx-table__row--link:hover > :is(td, th) { background: var(--color-hover); }
${S} .ibx-table tbody tr:has(.ibx-table__check:checked) > :is(td, th) { background: var(--color-primary-tint); }
${S} .ibx-table__rowlink { color: var(--color-text); }
${S} .ibx-bulkbar { border-radius: var(--radius-sm); }
${S} .ibx-bulkbar--active { border-color: var(--color-border-strong); box-shadow: var(--shadow-2); }
${S} .ibx-segmented__item { min-height: 2.25rem; }
${S} .ibx-segmented__item[aria-current] { border-color: var(--color-border-strong); background: var(--color-hover); color: var(--color-text); }
${S} .ibx-chooser > summary, ${S} .ibx-views > summary { min-height: 2.25rem; }
${S} .ibx-sheet { border-radius: var(--radius-dialog, var(--radius-lg)) var(--radius-dialog, var(--radius-lg)) 0 0; }
${S} .ibx-sheet__close:hover { background: var(--color-hover); }

/* R3 (R1-D-489): dialog, toasts, autosave, stepper, settings rows, review, history, timeline, Vidhi, file drop. */
${S} .ibx-dialog { border-radius: var(--radius-dialog, var(--radius-lg)); }
${S} .ibx-toast { border-radius: var(--radius-lg); }
${S} .ibx-toast__dismiss:hover, ${S} .ibx-vidhi__close:hover { background: var(--color-hover); }
${S} .ibx-autosave { min-height: 1.5rem; background: var(--color-surface); }
${S} .ibx-stepper__step--done .ibx-stepper__mark { border-color: var(--color-primary); background: var(--color-primary-tint); }
${S} .ibx-stepper__step--current .ibx-stepper__mark { color: var(--color-on-primary); background: var(--color-primary); }
${S} .ibx-review { border-radius: var(--radius-lg); box-shadow: var(--shadow-1); }
${S} .ibx-review__diff thead th { font-size: var(--text-xs); font-weight: 600; color: var(--color-text-muted); }
${S} .ibx-timeline__item--ai .ibx-timeline__dot { border-color: var(--color-info); }
${S} .ibx-vidhi { background: var(--color-surface-raised); }
${S} .ibx-vidhi__proposal { border-radius: var(--radius-lg); border-color: var(--color-border); }
${S} .ibx-filedrop__zone { border-radius: var(--radius-lg); background: var(--color-surface); }
${S} .ibx-filedrop__zone:hover { background: var(--color-hover); }
`;
