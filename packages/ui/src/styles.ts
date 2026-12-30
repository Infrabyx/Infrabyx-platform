// Component styles (IPB-06, IPB-07-02…04): tokens only, `rem` sizes, a visible focus ring that is a
// token, targets of at least 24×24 CSS px (44 px for buttons), underlined links in text, and no
// animation beyond the duration tokens (zero under reduced motion). Shipped as `dist/styles.css`.
const PANEL_TONE = `--color-bg: var(--color-panel); --color-surface: var(--color-panel); --color-surface-raised: var(--color-panel);
  --color-text: var(--color-on-panel); --color-text-muted: var(--color-on-panel-muted); --color-link: var(--color-on-panel); --color-focus: var(--color-on-panel);
  --color-primary: var(--color-on-panel); --color-on-primary: var(--color-panel); --color-border: var(--color-panel-line);
  --color-border-strong: var(--color-on-panel-muted); --color-border-control: var(--color-on-panel-muted); color: var(--color-text);`;

export const COMPONENT_CSS = String.raw`
*, *::before, *::after { box-sizing: border-box; }
html { font-size: 100%; -webkit-text-size-adjust: 100%; scroll-padding-top: var(--space-6); }
body { margin: 0; background: var(--color-bg); color: var(--color-text); font-family: var(--font-body);
  font-size: var(--text-base); line-height: 1.5; }
h1, h2, h3, h4 { font-family: var(--font-heading); font-weight: var(--font-weight-heading, 700); line-height: 1.25; margin: 0 0 var(--space-3); }
h1 { font-size: var(--text-3xl); } h2 { font-size: var(--text-2xl); } h3 { font-size: var(--text-xl); }
:where(:lang(hi)):not(code, kbd, pre, samp) { font-family: var(--font-body); line-height: 1.5; }
:where(:lang(hi)):is(h1, h2, h3, h4) { font-family: var(--font-heading); }
p { margin: 0 0 var(--space-3); max-width: 75ch; }
a { color: var(--color-link); text-decoration: underline; text-underline-offset: 0.15em; }
a:hover { text-decoration-thickness: 2px; }
:focus-visible { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
img { max-width: 100%; height: auto; }
[hidden] { display: none !important; }
.ibx-visually-hidden { position: absolute !important; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

.ibx-skip__link { position: absolute; left: var(--space-2); top: -10rem; z-index: 100; padding: var(--space-2) var(--space-4);
  background: var(--color-surface); color: var(--color-link); border: 2px solid var(--color-border-strong); }
.ibx-skip__link:focus { top: var(--space-2); }
.ibx-skip__link--narrow { display: none; }
@media (max-width: 48rem) {
  .ibx-skip__link--wide { display: none; }
  body:has(#sidebar-menu) .ibx-skip__link--narrow { display: inline; }
}
body:not(:has(#navigation :is(a, button, summary, input, [tabindex]))) .ibx-skip__link:is([href="#navigation"], [href="#sidebar-menu"]) { display: none; }

.ibx-header { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-4); padding: var(--space-3) var(--space-6);
  border-bottom: 1px solid var(--color-border); background: var(--color-surface); }
.ibx-header__brand { font-weight: 700; font-size: var(--text-lg); color: var(--color-text); text-decoration: none; }
.ibx-header__logo { height: 2rem; width: auto; }
.ibx-header__logo--dark { display: none; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) .ibx-header__logo--light { display: none; }
  :root:not([data-theme]) .ibx-header__logo--dark { display: revert; }
}
:root:is([data-theme="dark"], [data-theme="hc_dark"]) .ibx-header__logo--light { display: none; }
:root:is([data-theme="dark"], [data-theme="hc_dark"]) .ibx-header__logo--dark { display: revert; }
.ibx-nav__list { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); list-style: none; margin: 0; padding: 0; }
.ibx-nav__link { display: inline-block; min-height: 1.5rem; padding: var(--space-2) var(--space-1); color: var(--color-text); }
.ibx-nav__link[aria-current="page"] { font-weight: 700; text-decoration-thickness: 3px; }
.ibx-header__tools { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
.ibx-header__actions { margin-left: auto; display: flex; gap: var(--space-3); align-items: center; }
.ibx-main { display: block; padding: var(--space-6); max-width: var(--main-width, 72rem); margin: 0 auto; }
.ibx-main:focus { outline: none; }
.ibx-breadcrumb { padding: var(--space-3) var(--space-6) 0; max-width: 72rem; margin: 0 auto; }
.ibx-breadcrumb__list { display: flex; flex-wrap: wrap; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
.ibx-breadcrumb__list li + li::before { content: "/"; margin-right: var(--space-2); color: var(--color-text-muted); }

/* A website's links behind a "Menu" button below 64rem (PR-UDF-157, PR-LD-38): the same list in a
   native popover, a sheet at the top or, for SiteHeader, the whole screen. */
.ibx-button.ibx-nav__toggle, .ibx-nav__menuactions { display: none; }
.ibx-nav__toggle { gap: var(--space-2); }
.ibx-nav__menu[popover] { display: contents; position: static; inset: auto; width: auto; height: auto; max-width: none; max-height: none; margin: 0; padding: 0;
  overflow: visible; border: 0; color: inherit; background: transparent; }
.ibx-siteheader { position: relative; }
.ibx-sitenav__button { display: flex; align-items: center; list-style: none; text-decoration: underline; text-underline-offset: 0.15em; cursor: pointer; }
.ibx-sitenav__button::-webkit-details-marker { display: none; }
.ibx-sitenav__button::after { content: ""; flex: none; width: 0.4375rem; height: 0.4375rem; margin-left: var(--space-2); border-right: 2px solid currentColor;
  border-bottom: 2px solid currentColor; transform: translateY(-25%) rotate(45deg); }
.ibx-sitenav__entry[open] > .ibx-sitenav__button { color: var(--color-link); }
.ibx-sitenav__button[aria-current] { font-weight: 700; text-decoration: underline; text-decoration-thickness: 3px; text-underline-offset: 0.15em; }
.ibx-sitepanel ul { list-style: none; margin: 0; padding: 0; }
.ibx-sitepanel__inner { display: flex; gap: var(--space-8); max-width: 72rem; margin: 0 auto; }
.ibx-sitepanel__lead { flex: 1 1 14rem; }
.ibx-sitepanel__links { flex: 3 1 28rem; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr)); gap: var(--space-2) var(--space-6); align-content: start; }
.ibx-sitepanel__note { flex: 1 1 14rem; padding-left: var(--space-6); border-left: 1px solid var(--color-border); }
.ibx-sitepanel__link { display: block; padding: var(--space-2) 0; text-decoration: none; }
.ibx-sitepanel__name { display: block; font-weight: 600; text-decoration: underline; text-underline-offset: 0.15em; }
.ibx-sitepanel__link[aria-current] .ibx-sitepanel__name { text-decoration-thickness: 3px; }
.ibx-sitepanel__text { display: block; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-sitepanel .ibx-sitepanel__under { padding: var(--space-1) 0 var(--space-2) var(--space-3); border-left: 2px solid var(--color-border); }
.ibx-sitepanel__lead > a, .ibx-sitepanel__under a { display: inline-flex; align-items: center; min-height: 1.5rem; }
.ibx-sitepanel__under a { font-size: var(--text-sm); }
.ibx-sitepanel__under a[aria-current] { font-weight: 700; text-decoration-thickness: 3px; }
@media (min-width: 64rem) {
  .ibx-sitepanel { position: absolute; top: 100%; left: 0; right: 0; z-index: 50; max-height: 75vh; overflow: auto; padding: var(--space-6);
    border-bottom: 1px solid var(--color-border); color: var(--color-text); background: var(--color-surface-raised); box-shadow: var(--shadow-2); }
}
@media (max-width: 63.9375rem) {
  /* "Menu" stands at the end of the bar, with what follows it there. */
  .ibx-nav--menu { margin-left: auto; }
  .ibx-nav--menu ~ :is(.ibx-header__actions, .ibx-header__end) { margin-left: 0; }
  .ibx-nav--menu .ibx-nav__toggle { display: inline-flex; }
  .ibx-siteheader__actions--wide { display: none; }
  .ibx-nav__menu[popover]:not(:popover-open) { display: none; }
  .ibx-nav__menu:popover-open { position: fixed; inset: 0 0 auto 0; z-index: 50; display: flex; flex-direction: column; gap: var(--space-3); max-height: 100dvh; overflow: auto;
    padding: var(--space-3) var(--space-4) var(--space-4); color: var(--color-text); background: var(--color-surface); box-shadow: var(--shadow-2); }
  .ibx-nav__menu--page:popover-open { inset: 0; height: 100dvh; box-shadow: none; }
  .ibx-nav__menu::backdrop { background: var(--scrim, color-mix(in srgb, black 55%, transparent)); }
  .ibx-nav__toggle--close { flex: none; align-self: flex-end; }
  .ibx-nav__menu .ibx-nav__list { flex-direction: column; flex-wrap: nowrap; gap: 0; }
  .ibx-nav__menu .ibx-nav__list > li + li { border-top: 1px solid var(--color-border); }
  .ibx-nav__menu .ibx-nav__link { display: flex; align-items: center; min-height: 3rem; }
  .ibx-sitenav__button::after { margin-left: auto; }
  .ibx-sitenav__entry[open] > .ibx-sitenav__button::after { transform: translateY(25%) rotate(225deg); }
  .ibx-sitepanel { padding: 0 0 var(--space-4) var(--space-3); }
  .ibx-sitepanel__inner { flex-direction: column; gap: var(--space-3); }
  .ibx-sitepanel__lead, .ibx-sitepanel__links, .ibx-sitepanel__note { flex: none; }
  .ibx-sitepanel__lead > a, .ibx-sitepanel__under a, .ibx-sitepanel__link { min-height: 2.75rem; }
  .ibx-sitepanel__link { box-sizing: border-box; }
  .ibx-sitepanel__note { padding: var(--space-3) 0 0; border-left: 0; border-top: 1px solid var(--color-border); }
  .ibx-nav__menuactions { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: auto; padding-top: var(--space-4); }
}

.ibx-nav-hint { display: block; font-size: var(--text-sm); font-weight: 400; color: var(--color-text-muted); }
/* An entry with a hint: the press area, the focus ring and the mark of the current entry cover both
   lines (PR-LD-37). The link is stretched over its entry, as a table row's is. */
:is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint) { position: relative; border-radius: var(--radius-sm); }
:is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint) :is(.ibx-sidenav__link, .ibx-groupnav__link, .ibx-switcher__item)::after { content: ""; position: absolute; inset: 0; border-radius: inherit; }
:is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint) :is(.ibx-sidenav__link, .ibx-groupnav__link, .ibx-switcher__item):focus-visible { outline: none; }
:is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint) :is(.ibx-sidenav__link, .ibx-groupnav__link, .ibx-switcher__item):focus-visible::after { outline: var(--focus-width) solid var(--color-focus); outline-offset: -2px; }
:is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint) :is(.ibx-sidenav__link, .ibx-groupnav__link, .ibx-switcher__item)[aria-current] { box-shadow: none; }
.ibx-switcher__entry:has(> .ibx-nav-hint) .ibx-switcher__item { background: none; }
.ibx-switcher__entry:has(> .ibx-nav-hint):has(.ibx-switcher__item:is(:hover, :focus)) { background: var(--color-surface); }
:is(.ibx-sidenav__item, .ibx-groupnav__item, .ibx-switcher__entry):has(> .ibx-nav-hint):has([aria-current]) { box-shadow: inset 0.25rem 0 0 var(--color-primary); }
.ibx-shell { display: grid; grid-template-columns: minmax(14rem, 18rem) minmax(0, 1fr); align-items: start; }
.ibx-shell__side { border-right: 1px solid var(--color-border); background: var(--color-surface); min-height: 100%; }
/* The sidebar in the panel's colours (PR-LDC-78): the names change their value inside it, so every part of it follows. */
.ibx-shell__side--panel { ${PANEL_TONE} }
@media (min-width: 48.0625rem) { .ibx-shell__side--panel-wide { ${PANEL_TONE} } }
.ibx-shell > .ibx-main { margin: 0; max-width: var(--main-width, none); }
.ibx-sidenav { padding: var(--space-4) var(--space-3); }
.ibx-sidenav__group + .ibx-sidenav__group, .ibx-sidenav__list + .ibx-sidenav__group, .ibx-sidenav__group + .ibx-sidenav__list { margin-top: var(--space-4); }
.ibx-sidenav__heading { font-size: var(--text-sm); font-weight: 700; color: var(--color-text-muted); margin: 0 0 var(--space-1); padding: 0 var(--space-3); }
.ibx-sidenav__heading + .ibx-nav-hint { padding: 0 var(--space-3); margin: 0 0 var(--space-1); }
.ibx-sidenav__list, .ibx-pagetabs__list, .ibx-groupnav__top, .ibx-groupnav__list, .ibx-switcher__menu, .ibx-switcher__menu ul { list-style: none; margin: 0; padding: 0; }
.ibx-sidenav__link, .ibx-groupnav__link { display: flex; align-items: center; min-height: var(--row-height, 2.75rem); padding: 0 var(--space-3); color: var(--color-text); border-radius: var(--radius-sm); }
.ibx-sidenav__item > .ibx-nav-hint, .ibx-groupnav__item > .ibx-nav-hint { padding: 0 var(--space-3) var(--space-1); }
.ibx-sidenav__link[aria-current], .ibx-groupnav__link[aria-current] { font-weight: 700; box-shadow: inset 0.25rem 0 0 var(--color-primary); }
.ibx-pagetabs { border-bottom: 1px solid var(--color-border); margin: 0 0 var(--space-6); }
.ibx-pagetabs__list { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); }
.ibx-pagetabs__link { display: inline-flex; align-items: center; min-height: 2.75rem; padding: 0 var(--space-2); color: var(--color-text); }
.ibx-pagetabs__link[aria-current="page"] { font-weight: 700; box-shadow: inset 0 -0.25rem 0 var(--color-primary); }
.ibx-pagetabs__item > .ibx-nav-hint { padding: 0 var(--space-2) var(--space-1); }
.ibx-pagetabs__section { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); }
.ibx-pagetabs__heading { flex: none; min-width: 9rem; padding: 0 var(--space-2); font-size: var(--text-sm); font-weight: 600; color: var(--color-text-muted); }
.ibx-pagetabs--line { display: flex; align-items: flex-end; }
.ibx-pagetabs--line .ibx-pagetabs__list { flex: 0 1 auto; flex-wrap: nowrap; min-width: 0; overflow-x: auto; }
.ibx-pagetabs--line .ibx-pagetabs__link { white-space: nowrap; }
/* The line opens at the open page's tab, by this rule where a browser knows it and by TabLine. The tab
   is not held there: a held tab lay over its neighbours, whose targets became too small (PR-LDC-94). */
.ibx-pagetabs--line .ibx-pagetabs__item:has(> [aria-current="page"]) { flex: none; max-width: 100%; scroll-initial-target: nearest; }
.ibx-pagetabs--line .ibx-pagetabs__link[aria-current="page"] { white-space: normal; }
.ibx-switcher--tabs { flex: none; }
.ibx-switcher--tabs .ibx-switcher__button { min-height: 2.75rem; padding: 0 var(--space-2); border-color: transparent; background: transparent; color: var(--color-text); font-weight: 400; }
.ibx-switcher--tabs .ibx-switcher__menu { left: auto; right: 0; }
.ibx-groupnav { padding: var(--space-4) var(--space-3); }
.ibx-groupnav__summary { display: block; min-height: 2.75rem; padding: var(--space-2) var(--space-3); cursor: pointer; font-weight: 600; list-style: none; }
.ibx-groupnav__summary::-webkit-details-marker { display: none; }
.ibx-groupnav__summary::before { content: "\25B8"; content: "\25B8" / ""; display: inline-block; width: 1.5rem; }
.ibx-groupnav__group[open] > .ibx-groupnav__summary::before { content: "\25BE"; content: "\25BE" / ""; }
.ibx-groupnav__summary > .ibx-nav-hint { padding-left: 1.5rem; }
.ibx-groupnav__list { padding-left: 1.5rem; }
.ibx-switcher { position: relative; display: inline-block; }
.ibx-switcher__button::after { content: "\25BE"; content: "\25BE" / ""; margin-left: var(--space-2); }
.ibx-switcher__menu { position: absolute; top: 100%; left: 0; z-index: 50; min-width: 16rem; max-height: 70vh; overflow: auto;
  margin-top: var(--space-1); padding: var(--space-2) 0; background: var(--color-surface-raised); color: var(--color-text);
  border: 2px solid var(--color-border-strong); border-radius: var(--radius-md); box-shadow: var(--shadow-2); }
.ibx-switcher__heading { display: block; padding: var(--space-2) var(--space-3) var(--space-1); font-size: var(--text-sm); font-weight: 700; color: var(--color-text-muted); }
.ibx-switcher__item { display: flex; align-items: center; min-height: 2.75rem; padding: 0 var(--space-3); color: var(--color-text); text-decoration: none; }
.ibx-switcher__item:hover, .ibx-switcher__item:focus { background: var(--color-surface); text-decoration: underline; }
.ibx-switcher__item[aria-current="page"] { font-weight: 700; box-shadow: inset 0.25rem 0 0 var(--color-primary); }
.ibx-switcher__entry > .ibx-nav-hint { padding: 0 var(--space-3) var(--space-1); }
.ibx-switcher__form { margin: 0; }
button.ibx-switcher__item { width: 100%; border: 0; background: none; font: inherit; text-align: start; cursor: pointer; }
:where(.ibx-switcher__entry:not(:has(> .ibx-nav-hint))) button.ibx-switcher__item:is(:hover, :focus) { background: var(--color-surface); }
/* At the right end of the bar a menu opens to the left, or it leaves the screen. */
@media (min-width: 48.0625rem) { .ibx-header .ibx-switcher--account .ibx-switcher__menu { left: auto; right: 0; } }
/* On a narrow screen the button can stand anywhere in the bar: the menu hangs from the bar's own end. */
@media (max-width: 48rem) {
  .ibx-header:not(.ibx-header--compact) { position: relative; }
  .ibx-header:not(.ibx-header--compact) .ibx-switcher--account { position: static; }
  .ibx-header:not(.ibx-header--compact) .ibx-switcher--account .ibx-switcher__menu { left: auto; right: 0; max-width: 100%; box-sizing: border-box; }
}
.ibx-tooltip { position: relative; display: inline-flex; }
.ibx-tooltip__bubble { position: absolute; top: 100%; left: 0; z-index: 60; width: max-content; max-width: 20rem;
  padding: var(--space-2) var(--space-3); border-top: var(--space-1) solid transparent; background-clip: padding-box;
  background-color: var(--color-text); color: var(--color-bg); border-radius: var(--radius-sm); font-size: var(--text-sm); font-weight: 400; }

.ibx-button { display: inline-flex; align-items: center; justify-content: center; min-height: var(--control-min, 2.75rem); min-width: var(--control-min, 2.75rem);
  padding: var(--space-2) var(--space-4); border-radius: var(--radius-button, var(--radius-md)); border: 2px solid var(--color-border-strong);
  background: var(--color-surface); color: var(--color-text); font: inherit; font-weight: 600; cursor: pointer; text-decoration: none; }
.ibx-button--primary { background: var(--color-primary); color: var(--color-on-primary); border-color: var(--color-primary); }
.ibx-button--danger { background: var(--color-danger-bg); color: var(--color-danger); border-color: var(--color-danger); }
.ibx-button--ghost { border-color: transparent; background: transparent; color: var(--color-link); }
.ibx-button[disabled] { cursor: not-allowed; opacity: 0.7; }

.ibx-field { margin: 0 0 var(--space-4); }
.ibx-field__label-row { display: flex; gap: var(--space-2); align-items: center; }
.ibx-field__label { font-weight: 600; }
.ibx-field__req { font-weight: 400; color: var(--color-text-muted); }
.ibx-field__hint { color: var(--color-text-muted); margin: var(--space-1) 0; }
.ibx-field__error { color: var(--color-danger); font-weight: 600; margin: var(--space-1) 0; }
.ibx-field__input { display: block; width: 100%; max-width: 36rem; min-height: var(--control-min, 2.75rem); padding: var(--space-2) var(--space-3);
  font: inherit; color: var(--color-text); background: var(--color-surface); border: 2px solid var(--color-border-strong);
  border-radius: var(--radius-sm); }
.ibx-field--error .ibx-field__input { border-color: var(--color-danger); }
.ibx-field__affix { display: flex; align-items: stretch; max-width: 36rem; }
.ibx-field__prefix { display: inline-flex; flex: none; align-items: center; padding: 0 var(--space-3); color: var(--color-text-muted);
  background: var(--color-surface-raised); border: 2px solid var(--color-border-strong); border-right: 0;
  border-radius: var(--radius-sm) 0 0 var(--radius-sm); font-variant-numeric: tabular-nums; }
.ibx-field__affix .ibx-field__input { flex: 1 1 auto; width: auto; min-width: 0; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; }
.ibx-field--error .ibx-field__prefix { border-color: var(--color-danger); }
.ibx-nowrap { white-space: nowrap; }
.ibx-check { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: flex-start; margin: 0 0 var(--space-4); }
.ibx-check__input { width: 1.5rem; height: 1.5rem; margin: 0.125rem 0 0; accent-color: var(--color-primary); }
.ibx-check__label { flex: 1 1 0; min-width: min(8rem, 60%); }
.ibx-check > .ibx-field__error { flex: 1 1 100%; }
.ibx-error-summary { border: 3px solid var(--color-danger); padding: var(--space-4); margin: 0 0 var(--space-6); background: var(--color-surface); }
.ibx-error-summary__title { font-size: var(--text-lg); color: var(--color-danger); }
.ibx-error { border-left: 4px solid var(--color-danger); padding: var(--space-3) var(--space-4); background: var(--color-danger-bg); color: var(--color-text); }
.ibx-error__what { font-weight: 700; }
.ibx-error__code { color: var(--color-text-muted); font-size: var(--text-sm); }

.ibx-help__button { display: inline-flex; align-items: center; justify-content: center; width: 1.5rem; height: 1.5rem;
  border-radius: 50%; border: 2px solid var(--color-border-strong); background: var(--color-surface); color: var(--color-link);
  font-weight: 700; font-size: var(--text-sm); cursor: pointer; padding: 0; }
.ibx-help__popover { max-width: 22rem; padding: var(--space-4); border: 2px solid var(--color-border-strong); border-radius: var(--radius-md);
  background: var(--color-surface-raised); color: var(--color-text); box-shadow: var(--shadow-2); }
.ibx-help__term { font-size: var(--text-lg); }
.ibx-help__footer { color: var(--color-text-muted); font-size: var(--text-sm); }

.ibx-notice { display: flex; gap: var(--space-3); padding: var(--space-3) var(--space-4); border-radius: var(--radius-md); border: 2px solid; }
.ibx-notice__icon { font-weight: 700; }
.ibx-notice__title { font-weight: 700; margin: 0; }
.ibx-notice--success { background: var(--color-success-bg); color: var(--color-success); }
.ibx-notice--warning { background: var(--color-warning-bg); color: var(--color-warning); }
.ibx-notice--danger { background: var(--color-danger-bg); color: var(--color-danger); }
.ibx-notice--info { background: var(--color-info-bg); color: var(--color-info); }
.ibx-ai-label { display: inline-block; padding: 0 var(--space-2); border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm);
  font-size: var(--text-sm); color: var(--color-text); }

.ibx-table-wrap { overflow-x: auto; max-width: 100%; }
.ibx-table { border-collapse: collapse; width: 100%; }
.ibx-table caption { text-align: left; font-weight: 700; padding: var(--space-2) 0; }
.ibx-table th, .ibx-table td { text-align: left; padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--color-border); }
.ibx-num { text-align: right; font-variant-numeric: tabular-nums; }
.ibx-chart__svg { width: 100%; max-width: 32rem; height: auto; }
.ibx-chart__label, .ibx-chart__value { fill: var(--color-text); font-size: 14px; }
.ibx-chart__bar { fill: var(--color-primary); }

.ibx-table tbody tr { height: var(--row-height, 2.75rem); }
.ibx-table--compact { --row-height: 2.25rem; }
.ibx-table--compact th, .ibx-table--compact td { padding-top: var(--space-1); padding-bottom: var(--space-1); }
.ibx-table--spacious { --row-height: 3.5rem; }
.ibx-table--spacious th, .ibx-table--spacious td, [data-density="spacious"] .ibx-table:not(.ibx-table--compact) :is(th, td) { padding-top: var(--space-3); padding-bottom: var(--space-3); }
.ibx-table thead th { position: sticky; top: 0; background: var(--color-surface); }
.ibx-grid, .ibx-mapper { margin: 0 0 var(--space-4); }
.ibx-grid__caption { font-weight: 700; margin: 0 0 var(--space-1); }
.ibx-grid__viewport { overflow: auto; max-width: 100%; max-height: 32rem; border: 1px solid var(--color-border); background: var(--color-surface); }
.ibx-grid__head { position: sticky; top: 0; z-index: 1; background: var(--color-surface); }
.ibx-grid__head, .ibx-grid__body { width: max-content; min-width: 100%; }
.ibx-grid__row { display: flex; min-height: 2.75rem; border-bottom: 1px solid var(--color-border); }
.ibx-grid--compact .ibx-grid__row { min-height: 2.25rem; }
.ibx-grid--spacious .ibx-grid__row { min-height: 3.5rem; }
.ibx-grid__cell { flex: 1 0 10rem; width: 10rem; display: flex; align-items: center; gap: var(--space-1); padding: var(--space-1) var(--space-3);
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ibx-grid__cell.ibx-num { justify-content: flex-end; }
.ibx-grid__cell:focus-visible { outline-offset: -0.25rem; }
.ibx-grid__colhead { font-weight: 700; white-space: normal; }
.ibx-grid__cell--readonly { color: var(--color-text-muted); }
.ibx-grid__row--selected { background: var(--color-surface-raised); box-shadow: inset 0.25rem 0 0 var(--color-primary); }
.ibx-grid__row--selected > :first-child::before { content: "\2713"; font-weight: 700; }
.ibx-grid__editor { width: 100%; min-height: 1.75rem; padding: 0 var(--space-2); font: inherit; color: var(--color-text);
  background: var(--color-surface); border: 2px solid var(--color-border-strong); border-radius: var(--radius-sm); }
.ibx-grid__editor[type="checkbox"] { width: 1.5rem; height: 1.5rem; accent-color: var(--color-primary); }
.ibx-grid__editor[aria-invalid="true"] { border-color: var(--color-danger); border-style: dashed; }
.ibx-mapper__cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: var(--space-6); }
.ibx-mapper__heading { font-weight: 600; margin: 0 0 var(--space-2); }
.ibx-mapper__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.ibx-mapper__source { width: 100%; flex-direction: column; align-items: flex-start; text-align: left; cursor: grab; }
.ibx-mapper__source[aria-pressed="true"], .ibx-mapper__source--dragging { border-style: dashed; border-color: var(--color-primary); }
.ibx-mapper__sample, .ibx-mapper__status { font-weight: 400; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-mapper__target { border: 2px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-3); }
.ibx-mapper__target--candidate, .ibx-mapper__target--over { border-style: dashed; border-color: var(--color-focus); }
.ibx-kbd { font-family: var(--font-mono); padding: 0 var(--space-1); border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); }

.ibx-disclosure > summary { display: inline-flex; align-items: center; min-height: 2.75rem; cursor: pointer; font-weight: 600; }
.ibx-disclosure > summary::before { content: "" / ""; flex: none; box-sizing: border-box; width: 0.5rem; height: 0.5rem; margin: 0 var(--space-3) 0 var(--space-1);
  border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(-45deg); transition: transform var(--duration-fast); }
.ibx-disclosure[open] > summary::before { transform: rotate(45deg); }
.ibx-palette__row { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.ibx-palette__row .ibx-field__input { flex: 1 1 18rem; }
.ibx-palette__heading { font-size: var(--text-lg); margin-top: var(--space-4); }
.ibx-palette__list, .ibx-workspace__list, .ibx-views__list, .ibx-chooser__list { list-style: none; margin: 0; padding: 0; }
.ibx-palette__hit { display: flex; flex-direction: column; min-height: 2.75rem; padding: var(--space-2) 0; }
.ibx-palette__detail { color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-palette__code { font-weight: 400; }
.ibx-workspace__list a, .ibx-views__list a { display: inline-block; min-height: 1.5rem; padding: var(--space-2) var(--space-1); }
.ibx-workspace__list a[aria-current="true"], .ibx-views__list a[aria-current="true"] { font-weight: 700; }
.ibx-chooser__item { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; padding: var(--space-1) 0; }
.ibx-chooser__set { border: 1px solid var(--color-border); padding: var(--space-3); margin: 0 0 var(--space-3); }

.ibx-page__head { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: baseline; margin: 0 0 var(--space-4); }
.ibx-page__head h1 { flex: 1 1 20rem; }
.ibx-page__actions, .ibx-state__actions { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
.ibx-page__toolbar { display: flex; flex-wrap: wrap; gap: var(--space-4); margin: 0 0 var(--space-4); }
.ibx-state { border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-6); background: var(--color-surface); }
.ibx-state__title { font-size: var(--text-lg); font-weight: 700; }
p.ibx-state__title { font-size: inherit; }
h1.ibx-state__title { font-size: var(--text-3xl); }
.ibx-state--error, .ibx-state--denied { border-color: var(--color-danger); }
.ibx-state__ref { color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-skeleton { display: flex; flex-direction: column; gap: var(--space-2); }
.ibx-skeleton--cards { flex-direction: row; flex-wrap: wrap; }
.ibx-skeleton__line { display: block; height: 2.75rem; border-radius: var(--radius-sm); background: var(--color-border); }
.ibx-skeleton--text .ibx-skeleton__line { height: 1rem; max-width: 60ch; }
.ibx-skeleton--cards .ibx-skeleton__line { width: 16rem; height: 8rem; }
.ibx-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--space-3); margin: 0 0 var(--space-6); }
.ibx-facts dt { font-weight: 600; color: var(--color-text-muted); }
.ibx-facts dd { margin: 0; overflow-wrap: anywhere; }
.ibx-steps { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-6); list-style: decimal inside; margin: 0 0 var(--space-4); padding: 0; }
.ibx-steps [aria-current="step"] { font-weight: 700; text-decoration: underline; text-decoration-thickness: 3px; }
.ibx-widgets { display: grid; grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr)); gap: var(--space-4); }
.ibx-widget { border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-4); background: var(--color-surface); }
.ibx-widget__title { font-size: var(--text-lg); }
.ibx-widget__evidence { font-size: var(--text-sm); margin: var(--space-3) 0 0; }

.ibx-ctl { border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-4); margin: 0 0 var(--space-4); }
.ibx-ctl__caption { display: flex; flex-direction: column; gap: var(--space-1); margin: var(--space-2) 0; }
.ibx-ctl__title { font-weight: 700; }
.ibx-ctl__notice { color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-ctl__frame { width: 100%; aspect-ratio: 16 / 9; border: 0; }

.ibx-footer { border-top: 1px solid var(--color-border); background: var(--color-surface-raised); padding: var(--space-8) var(--space-6); margin-top: var(--space-10); }
.ibx-footer__nav { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: var(--space-6); max-width: 72rem; margin: 0 auto; }
.ibx-footer--panel { ${PANEL_TONE} background: var(--color-panel); }
.ibx-sitefooter__brand, .ibx-sitefooter__row { max-width: 72rem; margin: 0 auto; }
.ibx-footer .ibx-sitefooter__row { margin: var(--space-6) auto 0; padding-top: var(--space-4); border-top: 1px solid var(--color-border); }
.ibx-sitefooter__notes section + section { margin-top: var(--space-4); }
.ibx-sitefooter__notes p { max-width: 75ch; margin: 0; }
.ibx-sitefooter__notes a { text-decoration: underline; }
.ibx-sitefooter__contact { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-8); }
.ibx-sitefooter__contact .ibx-footer__address { flex-flow: row wrap; gap: 0 var(--space-4); margin: 0; }
.ibx-footer__heading { font-size: var(--text-base); }
.ibx-footer ul { list-style: none; margin: 0; padding: 0; }
.ibx-footer li { margin: 0 0 var(--space-2); }
.ibx-footer li a { display: inline-block; min-height: 1.5rem; padding: 0.125rem 0; }
.ibx-footer__address { display: flex; flex-direction: column; font-style: normal; margin: 0 0 var(--space-3); }
.ibx-footer__label { font-weight: 600; }
.ibx-footer__legal { max-width: 72rem; margin: var(--space-6) auto 0; padding-top: var(--space-4); border-top: 1px solid var(--color-border); }
.ibx-footer__social, .ibx-footer__utilities { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); }
.ibx-footer__entity, .ibx-footer__officers { font-size: var(--text-sm); overflow-wrap: anywhere; }

/* Shell parts added by R1-D-480. Base rules only: their dense look is in workbench.css (opt-in). */
.ibx-nav-icon { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 1.25rem; height: 1.25rem; }
.ibx-nav-icon > svg { width: 100%; height: 100%; }
.ibx-nav-count { margin-left: var(--space-2); font-size: var(--text-sm); color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
.ibx-nav-newtab { margin-left: var(--space-1); }
.ibx-header__end { margin-left: auto; display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
.ibx-header__utilities { display: flex; gap: var(--space-1); align-items: center; }
.ibx-bizdate { display: inline-flex; gap: var(--space-1); align-items: center; margin: 0; max-width: none; font-size: var(--text-sm); }
.ibx-bizdate__label { font-weight: 600; }
.ibx-topsearch { position: relative; display: flex; flex: 1 1 16rem; gap: var(--space-2); align-items: center; min-width: 0; }
/* The search fields' alert (PR-FBX-997): always in the page, so a screen reader hears it when it is filled; takes no room while empty. */
.ibx-search-error:empty { margin: 0; }
.ibx-search-error:empty::before { content: none; }
.ibx-topsearch__error { position: absolute; top: calc(100% + var(--space-1)); left: 0; z-index: 3; margin: 0; padding: var(--space-1) var(--space-2);
  max-width: 100%; background: var(--color-surface); border: 2px solid var(--color-danger); border-radius: var(--radius-sm); }
.ibx-topsearch__error:empty { padding: 0; border: 0; }
.ibx-topsearch__input { flex: 1 1 auto; min-width: 0; min-height: var(--control-min, 2.75rem); padding: 0 var(--space-3); font: inherit;
  color: var(--color-text); background: var(--color-surface); border: 2px solid var(--color-border-strong); border-radius: var(--radius-sm); }
.ibx-iconbutton { position: relative; display: inline-flex; align-items: center; justify-content: center; min-width: var(--control-min, 2.75rem);
  min-height: var(--control-min, 2.75rem); padding: 0; border: 2px solid transparent; border-radius: var(--radius-md); background: transparent;
  color: var(--color-text); font: inherit; cursor: pointer; }
.ibx-iconbutton__badge .ibx-nav-count { margin-left: var(--space-1); color: var(--color-text); }
.ibx-avatar { display: inline-flex; align-items: center; justify-content: center; font-weight: 700; }
.ibx-pagehead { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-6); align-items: flex-end; justify-content: space-between; margin: 0 0 var(--space-6); }
.ibx-pagehead__text { flex: 1 1 20rem; min-width: 0; }
.ibx-pagehead .ibx-breadcrumb { padding: 0; margin: 0 0 var(--space-2); max-width: none; }
.ibx-pagehead__title { margin: 0; }
.ibx-pagehead__subtitle { margin: var(--space-1) 0 0; color: var(--color-text-muted); }
.ibx-pagehead__actions { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
.ibx-pagehead__actions .ibx-button { gap: var(--space-2); }
.ibx-sideframe { display: flex; flex-direction: column; gap: var(--space-3); min-height: 100%; }
.ibx-sideframe__foot { margin-top: auto; border-top: 1px solid var(--color-border); }
.ibx-workspace__label { flex: none; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-workspace__description { display: block; font-size: var(--text-sm); font-weight: 400; color: var(--color-text-muted); }

/* Whole-block targets (R1-D-483): one stretched link or button per block, secondary actions above
   it; hover, pressed, focus and selected on the whole block. Base tokens only: the tinted states
   (hover, pressed, the selected tint) are the workbench look, in workbench.css. */
.ibx-block { --ibx-block-radius: var(--radius-md); position: relative; display: flex; gap: var(--space-3); align-items: flex-start;
  min-height: var(--control-min, 2.75rem); padding: var(--space-4); border: 1px solid var(--color-border);
  border-radius: var(--ibx-block-radius); background: var(--color-surface); color: var(--color-text); }
.ibx-block:hover { border-color: var(--color-border-strong); }
.ibx-block:has(.ibx-block__link:active) { box-shadow: inset 0 0 0 1px var(--color-border-strong); }
.ibx-block--selected, .ibx-block--selected:hover { border-color: var(--color-primary); box-shadow: inset 0.25rem 0 0 var(--color-primary); }
.ibx-block--disabled, .ibx-block--disabled:hover { background: var(--color-surface); border-style: dashed; color: var(--color-text-muted); cursor: not-allowed; }
.ibx-block__body { flex: 1 1 12rem; min-width: 0; }
.ibx-block__titlerow { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; justify-content: space-between; }
.ibx-block__title { margin: 0; font-size: var(--text-base); font-weight: 600; line-height: 1.4; }
.ibx-block__link { color: inherit; font: inherit; text-decoration: none; }
button.ibx-block__link { margin: 0; padding: 0; border: 0; background: none; text-align: inherit; cursor: pointer; }
.ibx-block__link::after { content: ""; position: absolute; inset: 0; border-radius: var(--ibx-block-radius); }
.ibx-block__link:hover { text-decoration: underline; }
.ibx-block__link:focus-visible { outline: none; }
.ibx-block__link:focus-visible::after { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
.ibx-block__actions, .ibx-block__raise { position: relative; z-index: 1; }
.ibx-block__actions { display: flex; flex: none; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.ibx-block__icon, .ibx-option__icon, .ibx-state__icon { display: inline-flex; flex: none; width: 1.5rem; height: 1.5rem; color: var(--color-text-muted); }
.ibx-block__icon > svg, .ibx-option__icon > svg, .ibx-state__icon > svg { width: 100%; height: 100%; }
.ibx-block__eyebrow { margin: 0; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-block__desc { margin: var(--space-1) 0 0; color: var(--color-text-muted); }
.ibx-block__meta { margin-top: var(--space-2); font-size: var(--text-sm); }
.ibx-block__reason { margin: var(--space-1) 0 0; font-size: var(--text-sm); }
.ibx-block__status { flex: none; }
.ibx-tile { flex-direction: column; gap: var(--space-1); }
.ibx-tile:has(> .ibx-block__actions) { padding-right: calc(var(--space-4) + 2rem); }
.ibx-tile > .ibx-block__actions { position: absolute; top: var(--space-2); right: var(--space-2); }
.ibx-tile__label { font-size: var(--text-sm); font-weight: 600; color: var(--color-text-muted); }
.ibx-tile__value { font-size: var(--text-2xl); font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; }
.ibx-tile__context { display: flex; gap: var(--space-1); margin: 0; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-row { flex-wrap: wrap; align-items: center; padding: var(--space-3); border-width: 0 0 1px; --ibx-block-radius: 0; background: transparent; }
.ibx-row__facts { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); list-style: none; margin: var(--space-1) 0 0; padding: 0;
  font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-row__facts li + li::before { content: "\00B7"; content: "\00B7" / ""; margin-right: var(--space-2); }
.ibx-row__aside { flex: none; font-size: var(--text-sm); color: var(--color-text-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.ibx-blocklist { margin: 0 0 var(--space-6); }
.ibx-connection { margin: 0 0 var(--space-6); }
.ibx-connection__name { margin: 0 0 var(--space-3); font-size: var(--text-lg); }
.ibx-connection > .ibx-table-wrap { margin: 0 0 var(--space-3); }
/* The heading above names the service; the caption is for a screen reader. */
.ibx-connection caption { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.ibx-connection .ibx-table-wrap { position: relative; }
.ibx-connection__note { margin: 0 0 var(--space-3); }
.ibx-blocklist__heading { display: flex; gap: var(--space-2); align-items: baseline; font-size: var(--text-lg); }
.ibx-blocklist__count { font-size: var(--text-sm); font-weight: 400; color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
.ibx-blocklist__count::before { content: "\00B7  "; content: "\00B7  " / ""; }
.ibx-blocklist__list { display: grid; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
.ibx-blocklist--rows .ibx-blocklist__list { gap: 0; border-top: 1px solid var(--color-border); }
.ibx-blocklist--cards .ibx-blocklist__list { grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); }
.ibx-blocklist--tiles .ibx-blocklist__list { grid-template-columns: repeat(auto-fit, minmax(min(100%, 11.875rem), 1fr)); }
.ibx-blocklist__item { display: flex; min-width: 0; }
.ibx-blocklist__item > .ibx-block { flex: 1 1 auto; min-width: 0; }
.ibx-chip { display: inline-flex; align-items: center; gap: var(--space-1); min-height: 1.5rem; padding: 0 var(--space-2);
  border: 1px solid currentColor; border-radius: 999px; font-size: var(--text-sm); font-weight: 600; line-height: 1.25; white-space: nowrap; }
.ibx-chip__icon { font-size: var(--text-xs); }
.ibx-chip--success { color: var(--color-success); background: var(--color-success-bg); }
.ibx-chip--warning { color: var(--color-warning); background: var(--color-warning-bg); }
.ibx-chip--danger { color: var(--color-danger); background: var(--color-danger-bg); }
.ibx-chip--info { color: var(--color-info); background: var(--color-info-bg); }
.ibx-chip--neutral { color: var(--color-text); background: var(--color-surface); border-color: var(--color-border-strong); }
/* data-ibx-chips="pattern" on the page (PR-LDC-78): a pattern for each tone, for eyes and paper without colour. */
[data-ibx-chips="pattern"] .ibx-chip { position: relative; overflow: hidden; padding-left: 0.875rem; }
[data-ibx-chips="pattern"] .ibx-chip::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 0.4375rem; background: var(--ibx-chip-pattern);
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
[data-ibx-chips="pattern"] .ibx-chip--success { --ibx-chip-pattern: linear-gradient(currentColor, currentColor); }
[data-ibx-chips="pattern"] .ibx-chip--warning { --ibx-chip-pattern: repeating-linear-gradient(-45deg, currentColor 0 1px, transparent 1px 4px); }
[data-ibx-chips="pattern"] .ibx-chip--danger { --ibx-chip-pattern: repeating-linear-gradient(45deg, currentColor 0 2px, transparent 2px 4px); }
[data-ibx-chips="pattern"] .ibx-chip--info { --ibx-chip-pattern: repeating-linear-gradient(0deg, currentColor 0 1px, transparent 1px 4px); }
[data-ibx-chips="pattern"] .ibx-chip--neutral { --ibx-chip-pattern: radial-gradient(currentColor 1px, transparent 1.2px) 0 0 / 4px 4px; }
/* A browser drops gradients in forced colours; the pattern is what is left of the tone there. */
@media (forced-colors: active) { [data-ibx-chips="pattern"] .ibx-chip::before { forced-color-adjust: none; color: CanvasText; } }
.ibx-filterchips, .ibx-filterchips__list { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.ibx-filterchips { margin: 0 0 var(--space-4); }
.ibx-filterchips__list { list-style: none; margin: 0; padding: 0; }
.ibx-fchip, .ibx-filterchips__clear { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--control-min, 2.75rem);
  padding: 0 var(--space-3); border-radius: 999px; font-size: var(--text-sm); text-decoration: none; }
.ibx-fchip { border: 1px solid var(--color-border-strong); background: var(--color-surface); color: var(--color-text); }
.ibx-filterchips__clear { color: var(--color-link); font-weight: 600; }
.ibx-fchip:hover .ibx-fchip__label, .ibx-filterchips__clear:hover { text-decoration: underline; }
.ibx-fchip:hover { border-width: 2px; padding: 0 calc(var(--space-3) - 1px); }
.ibx-fchip__x { font-weight: 700; }
.ibx-filterbar, .ibx-typeahead { --control-min: 2.75rem; min-width: 0; }
[data-density="spacious"] :is(.ibx-filterbar, .ibx-typeahead) { --control-min: 3.25rem; }
.ibx-filterbar { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); margin: 0 0 var(--space-4); }
.ibx-livesearch__row { display: flex; gap: var(--space-2); align-items: center; }
.ibx-livesearch__input { flex: 1 1 auto; min-width: 0; }
.ibx-livesearch__note, .ibx-livesearch__count { margin: var(--space-1) 0 0; color: var(--color-text-muted); }
.ibx-typeahead > .ibx-livesearch__count { margin: 0 0 var(--space-2); }
.ibx-filterbar .ibx-livesearch__note:empty, .ibx-filterbar .ibx-livesearch__count, .ibx-livesearch__note:empty, .ibx-typeahead > .ibx-livesearch__count:empty { margin: 0; }
.ibx-filterbar__filter { display: grid; gap: var(--space-1) var(--space-3); min-width: 0; }
.ibx-filterbar__label { font-size: var(--text-sm); font-weight: 600; }
.ibx-filterbar__chips { display: flex; flex-wrap: wrap; gap: var(--space-2); min-width: 0; margin: 0; padding: 0; list-style: none; }
.ibx-filterbar__chips > li { min-width: 0; }
.ibx-filterbar__chip { justify-content: center; min-width: var(--control-min); max-width: 100%; overflow-wrap: anywhere; }
.ibx-filterbar__chip[aria-current="true"] { background: var(--color-primary-fill); border-color: var(--color-primary-fill); color: var(--color-on-primary-fill); font-weight: 600; }
.ibx-filterbar__chip[aria-current="true"]::before { content: "\2713"; content: "\2713" / ""; }
.ibx-filterbar__chip:hover { text-decoration: underline; }
@media (min-width: 48rem) {
  .ibx-filterbar__filter { grid-template-columns: 8rem minmax(0, 1fr); align-items: start; }
  .ibx-filterbar__label { padding-top: 0.75rem; }
}
.ibx-options { min-width: 0; margin: 0 0 var(--space-4); padding: 0; border: 0; }
.ibx-options__legend { margin: 0 0 var(--space-2); padding: 0; font-weight: 600; }
.ibx-options__list { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr)); }
.ibx-options--cols-1 .ibx-options__list { grid-template-columns: minmax(0, 1fr); }
@media (min-width: 48rem) {
  .ibx-options--cols-2 .ibx-options__list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ibx-options--cols-3 .ibx-options__list { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.ibx-option { display: flex; gap: var(--space-3); align-items: flex-start; min-height: var(--control-min, 2.75rem); padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); background: var(--color-surface); color: var(--color-text); cursor: pointer; }
.ibx-option:hover { box-shadow: inset 0 0 0 1px var(--color-border-strong); }
.ibx-option:has(:checked) { border-color: var(--color-primary); box-shadow: inset 0 0 0 1px var(--color-primary); }
.ibx-option:has(:focus-visible) { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
@supports selector(:has(*)) { .ibx-option__input:focus-visible { outline: none; } }
.ibx-option__input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0.125rem 0 0; accent-color: var(--color-primary); }
.ibx-option__text { display: grid; gap: var(--space-1); min-width: 0; }
.ibx-option__label { font-weight: 600; }
.ibx-option__desc { font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-option--disabled, .ibx-option--disabled:hover { background: var(--color-surface); border-style: dashed; color: var(--color-text-muted); cursor: not-allowed; }
.ibx-option--picture { display: grid; align-content: start; grid-template-columns: auto minmax(0, 1fr); }
.ibx-option__picture { display: block; grid-column: 1 / -1; overflow: hidden; border: 1px solid var(--color-border); border-radius: var(--radius-sm); }
.ibx-option__picture > :is(img, svg) { display: block; width: 100%; height: auto; }
.ibx-option--picture .ibx-option__icon { grid-column: 2; }
.ibx-option--picture .ibx-option__icon + .ibx-option__text { grid-column: 1 / -1; }
.ibx-options--error .ibx-option { border-color: var(--color-danger); }
.ibx-drawer { position: fixed; inset: 0 0 0 auto; z-index: 45; display: flex; flex-direction: column; width: min(30rem, 100%);
  background: var(--color-surface-raised); color: var(--color-text); border-left: 1px solid var(--color-border); box-shadow: var(--shadow-2); }
.ibx-drawer--lg { width: min(40rem, 100%); }
.ibx-drawer__head { display: flex; gap: var(--space-3); align-items: flex-start; justify-content: space-between; padding: var(--space-4) var(--space-6);
  border-bottom: 1px solid var(--color-border); }
.ibx-drawer__titles { min-width: 0; }
.ibx-drawer__title { margin: 0; font-size: var(--text-xl); }
.ibx-drawer__subtitle { margin: var(--space-1) 0 0; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-drawer__close { flex: none; font-size: var(--text-xl); text-decoration: none; }
.ibx-drawer__body { flex: 1 1 auto; overflow-y: auto; padding: var(--space-4) var(--space-6); }
.ibx-drawer__foot { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; padding: var(--space-3) var(--space-6);
  border-top: 1px solid var(--color-border); }
.ibx-actionbar { position: sticky; bottom: 0; z-index: 20; display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center;
  margin: var(--space-6) 0 0; padding: var(--space-3) var(--space-4); border-top: 1px solid var(--color-border); background: var(--color-surface); box-shadow: var(--shadow-1); }
html:has(.ibx-actionbar) { scroll-padding-bottom: 6rem; }
.ibx-actionbar__status { margin: 0; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-actionbar__actions { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-left: auto; }
.ibx-date { font-variant-numeric: tabular-nums; white-space: nowrap; }
.ibx-state__icon { width: 2.5rem; height: 2.5rem; margin: 0 0 var(--space-3); }

/* R2b form controls (R1-D-487): structure and states with base tokens; the look is in workbench.css. */
.ibx-button { gap: var(--space-2); }
.ibx-button__icon { display: inline-flex; flex: none; width: 1.125rem; height: 1.125rem; }
.ibx-button__icon > svg { width: 100%; height: 100%; }
.ibx-button__spinner { flex: none; width: 1em; height: 1em; border: 2px solid currentColor; border-right-color: transparent;
  border-radius: 50%; animation: ibx-spin calc(var(--duration-slow) * 3) linear infinite; }
@keyframes ibx-spin { to { transform: rotate(360deg); } }
.ibx-button[aria-disabled="true"] { cursor: not-allowed; }
.ibx-button--unavailable { opacity: 0.7; }
.ibx-button-wrap { display: inline-flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); max-width: 24rem; }
.ibx-button__reason { font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-check__reason { flex: 1 1 100%; margin: 0; padding-left: calc(1.5rem + var(--space-2)); font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-check--disabled .ibx-check__label { color: var(--color-text-muted); }

/* The notification centre (R1-D-511): the bell is the disclosure's summary; the panel is placed as the menus are. */
.ibx-notify { position: relative; display: inline-block; }
.ibx-notify__bell { list-style: none; }
.ibx-notify__bell::-webkit-details-marker { display: none; }
.ibx-notify__panel { position: absolute; top: 100%; right: 0; z-index: 50; width: min(24rem, calc(100vw - var(--space-8))); max-height: 70vh; overflow: auto;
  margin-top: var(--space-1); padding: var(--space-2) 0; background: var(--color-surface-raised); color: var(--color-text);
  border: 2px solid var(--color-border-strong); border-radius: var(--radius-md); box-shadow: var(--shadow-2); }
.ibx-notify__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-2) var(--space-3); }
.ibx-notify__heading { margin: 0; font-size: var(--text-lg); }
.ibx-notify__mark { margin: 0; }
.ibx-notify__item--unread .ibx-block__link { font-weight: 700; }
.ibx-notify__all { margin: 0; padding: var(--space-2) var(--space-3); }
.ibx-notify-prefs__class, .ibx-notify-prefs__timing { margin: 0 0 var(--space-4); padding: var(--space-4); border: 1px solid var(--color-border); border-radius: var(--radius-md); }
.ibx-notify-prefs__legend { padding: 0 var(--space-1); font-weight: 700; }
.ibx-notify-prefs__channels { display: flex; flex-wrap: wrap; gap: 0 var(--space-6); }
.ibx-notify-prefs__channels .ibx-check { flex: 1 1 14rem; }
.ibx-notify-prefs__table { margin: 0 0 var(--space-4); }
.ibx-notify-prefs__table th[scope="row"] { font-weight: 400; }
.ibx-table .ibx-notify-prefs__group { padding-top: var(--space-4); }
.ibx-notify-prefs__tick { display: inline-flex; align-items: center; justify-content: center; min-width: 2.75rem; min-height: 2.75rem; margin-left: calc(-1 * var(--space-2)); cursor: pointer; }
.ibx-notify-prefs__tick .ibx-check__input { margin: 0; }
.ibx-notify-prefs__always, .ibx-notify-prefs__required { display: block; font-size: var(--text-sm); color: var(--color-text-muted); }
.ibx-field__error::before { content: "!" / ""; display: inline-flex; align-items: center; justify-content: center; width: 1.125rem; height: 1.125rem;
  margin-right: var(--space-2); border-radius: 50%; background: var(--color-danger); color: var(--color-surface); font-size: var(--text-xs); }
.ibx-field--readonly .ibx-field__input { background: var(--color-bg); border-style: dashed; }
.ibx-amount__control { position: relative; display: flex; align-items: stretch; max-width: 20rem; }
.ibx-amount__prefix { position: absolute; left: var(--space-3); top: 50%; transform: translateY(-50%); color: var(--color-text-muted); pointer-events: none; }
.ibx-amount__input { padding-left: calc(var(--space-3) + 1.25ch); font-family: var(--font-mono); font-variant-numeric: tabular-nums; text-align: right; }
.ibx-amount__words { margin: var(--space-1) 0 0; min-height: 1.5em; color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-banner { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-4);
  border-bottom: 2px solid; color: var(--color-text); }
.ibx-banner--info { background: var(--color-info-bg); border-color: var(--color-info); }
.ibx-banner--warning { background: var(--color-warning-bg); border-color: var(--color-warning); }
.ibx-banner--danger { background: var(--color-danger-bg); border-color: var(--color-danger); }
.ibx-banner--neutral { background: var(--color-surface); border-color: var(--color-border-strong); }
.ibx-banner__icon { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 1.25rem; height: 1.25rem;
  border-radius: 50%; border: 2px solid currentColor; font-weight: 700; font-size: var(--text-xs); }
.ibx-banner--info .ibx-banner__icon { color: var(--color-info); }
.ibx-banner--warning .ibx-banner__icon { color: var(--color-warning); }
.ibx-banner--danger .ibx-banner__icon { color: var(--color-danger); }
.ibx-banner__text { flex: 1 1 20rem; margin: 0; max-width: none; }
.ibx-banner__name { font-weight: 700; }
.ibx-banner__action { flex: none; }
.ibx-banner__watermark { display: none; }
@media print { .ibx-banner__watermark { display: block; position: fixed; inset: 40% 0 auto; text-align: center; font-size: 5rem;
  font-weight: 700; opacity: 0.12; transform: rotate(-30deg); pointer-events: none; } }
.ibx-info { display: inline-flex; vertical-align: middle; }
.ibx-info__button { display: inline-flex; align-items: center; justify-content: center; width: 1.5rem; height: 1.5rem; padding: 0;
  border-radius: 50%; border: 2px solid var(--color-border-strong); background: var(--color-surface); color: var(--color-link);
  font: inherit; font-weight: 700; font-size: var(--text-sm); cursor: pointer; }
.ibx-info__popover { width: min(22rem, calc(100vw - 2rem)); padding: var(--space-4); border: 2px solid var(--color-border-strong);
  border-radius: var(--radius-md); background: var(--color-surface-raised); color: var(--color-text); box-shadow: var(--shadow-2); }
@supports (position-area: bottom) {
  .ibx-info__popover { inset: auto; margin: var(--space-1) 0 0; position-area: bottom span-right; position-try-fallbacks: flip-block, flip-inline; }
}
.ibx-info__popover:popover-open { display: block; }
.ibx-info__title, .ibx-info__body, .ibx-info__ref, .ibx-info__ref-title, .ibx-info__ref-text, .ibx-info__more { display: block; }
.ibx-info__title { font-family: var(--font-heading); font-size: var(--text-lg); font-weight: 700; line-height: 1.25; margin: 0 0 var(--space-2); }
.ibx-info__ref { margin: var(--space-3) 0 0; padding: var(--space-3) 0 0; border-top: 1px solid var(--color-border); font-size: var(--text-sm); }
.ibx-info__ref-title { font-weight: 700; margin: 0 0 var(--space-1); }
.ibx-info__more { margin: var(--space-3) 0 0; font-size: var(--text-sm); }
.ibx-datepicker .ibx-field__hint, .ibx-datepicker .ibx-field__error { display: block; }
.ibx-datepicker__group { display: flex; align-items: center; width: 100%; max-width: 14rem; min-height: var(--control-min, 2.75rem);
  padding: 0 0 0 var(--space-3); color: var(--color-text); background: var(--color-surface); border: 2px solid var(--color-border-strong);
  border-radius: var(--radius-sm); }
.ibx-datepicker__group[data-focus-within] { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
.ibx-datepicker[data-invalid] .ibx-datepicker__group, .ibx-datepicker.ibx-field--error .ibx-datepicker__group { border-color: var(--color-danger); }
.ibx-datepicker__input { display: flex; flex: 1 1 auto; unicode-bidi: isolate; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.ibx-datepicker__segment { padding: 0 1px; border-radius: 2px; caret-color: transparent; }
.ibx-datepicker__segment[data-placeholder] { color: var(--color-text-muted); }
.ibx-datepicker__segment[data-type="literal"] { color: var(--color-text-muted); }
.ibx-datepicker__segment:focus, .ibx-datepicker__segment[data-focused] { outline: none; background: var(--color-primary); color: var(--color-on-primary); }
.ibx-datepicker__button { display: inline-flex; flex: none; align-items: center; justify-content: center; width: max(var(--control-min, 2.75rem), 2.75rem);
  min-height: 2.75rem; margin: calc(-1 * var(--dp-border, 2px)) calc(-1 * var(--dp-border, 2px)) calc(-1 * var(--dp-border, 2px)) 0;
  align-self: stretch; padding: 0; border: 0; border-left: 1px solid var(--color-border); background: transparent; color: var(--color-text); cursor: pointer; }
.ibx-datepicker__button svg { width: 1.25rem; height: 1.25rem; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.ibx-datepicker-wrap--time { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); }
.ibx-datepicker-wrap--time > .ibx-datepicker { flex: 0 1 16rem; }
.ibx-datepicker-wrap--time > .ibx-datepicker__time { flex: 0 1 auto; }
.ibx-datepicker__time .ibx-datepicker__group { max-width: 7rem; }
.ibx-datepicker-wrap > [data-react-aria-prevent-focus] { position: fixed; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; padding: 0;
  overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
[data-react-aria-pressable] { touch-action: pan-x pan-y pinch-zoom; }
.ibx-datepicker__popover { padding: var(--space-3); border: 2px solid var(--color-border-strong); border-radius: var(--radius-md);
  background: var(--color-surface-raised); color: var(--color-text); box-shadow: var(--shadow-2); }
.ibx-datepicker__dialog:focus { outline: none; }
.ibx-calendar__head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin: 0 0 var(--space-2); }
.ibx-calendar__title { margin: 0; font-size: var(--text-base); }
.ibx-calendar__nav { display: inline-flex; align-items: center; justify-content: center; width: var(--control-min, 2.75rem); height: var(--control-min, 2.75rem);
  padding: 0; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text);
  font-size: var(--text-xl); cursor: pointer; }
.ibx-calendar__grid { border-collapse: collapse; }
.ibx-calendar__grid th { padding: var(--space-1) 0; font-size: var(--text-xs); font-weight: 600; color: var(--color-text-muted); }
.ibx-calendar__cell { display: flex; align-items: center; justify-content: center; width: 2.75rem; height: 2.75rem; border-radius: var(--radius-sm);
  font-variant-numeric: tabular-nums; cursor: pointer; }
.ibx-calendar__cell[data-outside-month] { visibility: hidden; }
.ibx-calendar__cell[data-hovered] { background: var(--color-bg); }
.ibx-calendar__cell[data-focus-visible] { outline: var(--focus-width) solid var(--color-focus); outline-offset: -2px; }
.ibx-calendar__cell--closed, .ibx-calendar__cell[data-unavailable] { color: var(--color-text-muted); text-decoration: line-through; cursor: not-allowed; }
.ibx-calendar__cell[data-disabled] { color: var(--color-text-muted); cursor: not-allowed; }
.ibx-calendar__cell--business { box-shadow: inset 0 0 0 2px var(--color-primary); font-weight: 700; }
.ibx-calendar__cell[data-selected] { background: var(--color-primary); color: var(--color-on-primary); text-decoration: none; }
.ibx-calendar__legend { max-width: 19.25rem; margin: var(--space-2) 0 0; font-size: var(--text-sm); color: var(--color-text-muted); }

/* R2c (R1-D-488): the full DataTable, the bulk bar, the virtual table, the tab bar, the sheet and
   the sidebar drawer below 48rem. */
.ibx-table-wrap--sticky { max-height: min(70vh, 36rem); overflow: auto; }
.ibx-table-wrap--sticky thead th { z-index: 3; }
.ibx-table__row--link { position: relative; cursor: pointer; }
.ibx-table__rowlink { color: var(--color-link); font-weight: 600; text-decoration: underline; text-underline-offset: 0.15em; }
.ibx-table__rowlink::after { content: ""; position: absolute; inset: 0; }
.ibx-table__row--link:hover .ibx-table__rowlink { text-decoration-thickness: 2px; }
.ibx-table__rowlink:focus-visible { outline: none; }
.ibx-table__rowlink:focus-visible::after { outline: var(--focus-width) solid var(--color-focus); outline-offset: -2px; }
.ibx-table__select, .ibx-table__actions { position: relative; z-index: 1; }
/* A control in any other cell lies above the row's link (PR-EQ-062); ":where", so that a control's own position wins. */
:where(.ibx-table__row--link :is(a:not(.ibx-table__rowlink), button, input, select, textarea, label, summary, [role="button"], [tabindex])) { position: relative; z-index: 1; }
.ibx-table th.ibx-table__select, .ibx-table td.ibx-table__select { width: 3rem; min-width: 3rem; padding-right: 0; }
.ibx-table__check { width: 1.25rem; height: 1.25rem; margin: 0; vertical-align: middle; accent-color: var(--color-primary); }
.ibx-table .ibx-table__actions { width: 1%; white-space: nowrap; text-align: right; }
.ibx-table__sort { display: inline-flex; align-items: center; gap: var(--space-1); min-height: 1.5rem; padding: 0; border: 0; background: none;
  color: inherit; font: inherit; font-weight: 700; text-decoration: none; cursor: pointer; }
.ibx-table__sort:hover { text-decoration: underline; }
.ibx-table__sortmark { color: var(--color-text-muted); font-weight: 400; }
.ibx-table th[aria-sort="ascending"] .ibx-table__sortmark, .ibx-table th[aria-sort="descending"] .ibx-table__sortmark { color: var(--color-text); font-weight: 700; }
.ibx-table__empty td { padding: var(--space-6) var(--space-3); }
.ibx-table--pin-first tr > :first-child,
.ibx-table--pin-first.ibx-table--select tr > :nth-child(2) { position: sticky; left: 0; z-index: 2; background: var(--color-surface); }
.ibx-table--pin-first.ibx-table--select tr > :nth-child(2) { left: 3rem; }
.ibx-table--pin-first thead tr > :first-child,
.ibx-table--pin-first.ibx-table--select thead tr > :nth-child(2) { z-index: 4; }
.ibx-table--pin-first tr > :first-child:not(.ibx-table__select),
.ibx-table--pin-first.ibx-table--select tr > :nth-child(2) { box-shadow: inset -1px 0 0 var(--color-border); }
.ibx-table tbody tr.ibx-vtable__pad { height: 0; }
.ibx-vtable__pad td { height: 0; padding: 0; border: 0; }
.ibx-bulkbar { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); align-items: center; margin: var(--space-3) 0; padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface); }
.ibx-bulkbar--active { position: sticky; bottom: 0; z-index: 5; border-color: var(--color-primary); box-shadow: var(--shadow-2); }
.ibx-bulkbar__all { display: inline-flex; gap: var(--space-2); align-items: center; min-height: var(--control-min, 2.75rem); font-weight: 600; }
.ibx-bulkbar__count { margin: 0; font-weight: 600; }
.ibx-bulkbar__action { display: grid; gap: var(--space-1); align-content: start; justify-items: start; max-width: 18rem; }
.ibx-bulkbar__about { color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-bulkbar__actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-left: auto; }
/* The stage board (PR-OH-29): one column after another on a phone, side by side from 48rem. */
.ibx-board { max-width: 100%; overflow-x: auto; }
.ibx-board__jump { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); margin: 0 0 var(--space-3); padding: 0; list-style: none; }
.ibx-board__jump a { display: inline-flex; align-items: center; min-height: var(--control-min, 2.75rem); }
.ibx-board__stages { display: grid; gap: var(--space-4); }
.ibx-board__stage { min-width: 0; padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-bg); }
.ibx-board__stage[data-ibx-over] { outline: 2px dashed var(--color-primary); outline-offset: -4px; }
.ibx-board__heading { display: flex; gap: var(--space-2); align-items: baseline; justify-content: space-between; margin: 0 0 var(--space-2); font-size: var(--text-md); }
.ibx-board__count, .ibx-board__summary, .ibx-board__empty, .ibx-board__fixed { color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-board__count { font-weight: 400; }
.ibx-board__summary, .ibx-board__empty, .ibx-board__more, .ibx-board__fixed { margin: 0 0 var(--space-2); }
.ibx-board__cards { display: grid; gap: var(--space-2); margin: 0 0 var(--space-2); padding: 0; list-style: none; }
.ibx-board__card { min-width: 0; padding: var(--space-2) var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface); overflow-wrap: anywhere; }
.ibx-board[data-ibx-drag] .ibx-board__card[draggable="true"] { cursor: grab; }
.ibx-board__title { margin: 0 0 var(--space-1); font-weight: 600; }
.ibx-board__move > summary { display: inline-flex; align-items: center; min-height: var(--control-min, 2.75rem); color: var(--color-link); cursor: pointer; }
.ibx-board__move > summary::after { content: ""; width: 0.4rem; height: 0.4rem; margin-left: var(--space-2); border-right: 2px solid currentColor;
  border-bottom: 2px solid currentColor; transform: translateY(-25%) rotate(45deg); }
.ibx-board__move[open] > summary::after { transform: translateY(25%) rotate(-135deg); }
.ibx-board__move > form { display: grid; gap: var(--space-2); padding-bottom: var(--space-1); }
@media (min-width: 48.0625rem) {
  .ibx-board__jump { display: none; }
  .ibx-board__stages { grid-auto-flow: column; grid-auto-columns: minmax(16rem, 1fr); align-items: start; }
}
.ibx-tabletools { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); align-items: center; justify-content: space-between; margin: 0 0 var(--space-3); }
.ibx-tabletools__start, .ibx-tabletools__end { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; min-width: 0; }
.ibx-tabletools .ibx-filterchips { margin: 0; }
.ibx-segmented { display: inline-flex; }
.ibx-segmented__item { display: inline-flex; align-items: center; min-height: var(--control-min, 2.75rem); padding: 0 var(--space-3); border: 1px solid var(--color-border-strong);
  background: var(--color-surface); color: var(--color-text); font-size: var(--text-sm); text-decoration: none; }
.ibx-segmented__item:first-child { border-radius: var(--radius-sm) 0 0 var(--radius-sm); }
.ibx-segmented__item:last-child { border-radius: 0 var(--radius-sm) var(--radius-sm) 0; }
.ibx-segmented__item + .ibx-segmented__item { border-left: 0; }
.ibx-segmented__item[aria-current] { border-color: var(--color-primary); background: var(--color-primary); color: var(--color-on-primary); font-weight: 600; }
.ibx-segmented__item:hover:not([aria-current]) { text-decoration: underline; }
.ibx-tabbar { display: none; }
.ibx-tabbar__list { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 0; padding: 0; list-style: none; }
.ibx-tabbar__link { display: flex; flex-direction: column; gap: 0.125rem; align-items: center; justify-content: center; min-height: 3.5rem; padding: var(--space-1);
  color: var(--color-text-muted); font-size: var(--text-xs); text-align: center; text-decoration: none; }
.ibx-tabbar__more { width: 100%; border: 0; background: none; font-family: inherit; cursor: pointer; }
.ibx-tabbar--64 .ibx-tabbar__link { min-height: 4rem; }
.ibx-tabbar__link { position: relative; }
.ibx-tabbar__link[aria-current], body:has(.ibx-shell__side--drawer:popover-open) .ibx-tabbar__more { color: var(--color-primary); font-weight: 700; }
body:has(.ibx-shell__side--drawer:popover-open) .ibx-tabbar__link:not(.ibx-tabbar__more) { color: var(--color-text-muted); font-weight: inherit; }
body:has(.ibx-shell__side--drawer:popover-open) .ibx-tabbar__link:not(.ibx-tabbar__more)::before { display: none; }
.ibx-tabbar__link[aria-current]::before, body:has(.ibx-shell__side--drawer:popover-open) .ibx-tabbar__more::before { content: ""; position: absolute; top: 0; left: 25%; right: 25%; height: 3px; border-radius: 0 0 2px 2px;
  background: var(--color-primary); }
@media (forced-colors: active) { .ibx-tabbar__link::before { forced-color-adjust: none; background: Highlight; } }
.ibx-tabbar__icon { display: inline-flex; width: 1.5rem; height: 1.5rem; }
.ibx-tabbar__icon > svg { width: 100%; height: 100%; }
.ibx-tabbar__count { position: absolute; top: var(--space-1); left: calc(50% + var(--space-2)); }
.ibx-tabbar__count .ibx-nav-count { display: block; min-width: 1.125rem; margin: 0; padding: 0 var(--space-1); border-radius: 999px; font-size: var(--text-xs); font-weight: 700;
  line-height: 1.125rem; text-align: center; color: var(--color-bg); background: var(--color-text); box-shadow: none; }
.ibx-sheet { position: fixed; inset: auto 0 0 0; z-index: 45; display: flex; flex-direction: column; max-height: 85vh; border: 1px solid var(--color-border);
  border-bottom: 0; border-radius: var(--radius-dialog, var(--radius-lg, 0.75rem)) var(--radius-dialog, var(--radius-lg, 0.75rem)) 0 0; background: var(--color-surface); box-shadow: var(--shadow-2); }
.ibx-sheet::before { content: ""; flex: none; align-self: center; width: 2.5rem; height: 0.25rem; margin-top: var(--space-2); border-radius: 999px; background: var(--color-border-strong); }
.ibx-sheet__head { display: flex; gap: var(--space-3); align-items: flex-start; justify-content: space-between; padding: var(--space-2) var(--space-4); }
.ibx-sheet__title { margin: 0; font-size: var(--text-lg); }
.ibx-sheet__close { flex: none; font-size: var(--text-xl); text-decoration: none; }
.ibx-sheet__body { flex: 1 1 auto; overflow-y: auto; padding: 0 var(--space-4) var(--space-4); }
.ibx-sheet__foot { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; padding: var(--space-3) var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom));
  border-top: 1px solid var(--color-border); }
.ibx-menubutton { display: none; }
@media (min-width: 48.0625rem) {
  .ibx-sheet { left: 50%; right: auto; width: min(40rem, 100%); transform: translateX(-50%); }
  .ibx-shell__side--drawer[popover] { display: block; position: static; inset: auto; width: auto; height: auto; max-width: none; max-height: none; margin: 0; padding: 0;
    overflow: visible; border: 0; border-right: 1px solid var(--color-border); color: var(--color-text); background: var(--color-surface); }
}
@media (max-width: 48rem) {
  .ibx-tabbar { display: block; position: fixed; inset: auto 0 0 0; z-index: 40; padding-bottom: env(safe-area-inset-bottom); border-top: 1px solid var(--color-border);
    background: var(--color-surface); }
  body:has(.ibx-tabbar) { padding-bottom: calc(3.5rem + env(safe-area-inset-bottom)); }
  body:has(.ibx-tabbar--64) { padding-bottom: calc(4rem + env(safe-area-inset-bottom)); }
  .ibx-menubutton { display: inline-flex; }
  .ibx-shell__side--drawer:popover-open { inset: 0 auto 0 0; width: min(20rem, 85vw); height: 100%; max-height: none; margin: 0; padding: 0; overflow-y: auto;
    border: 0; border-right: 1px solid var(--color-border); color: var(--color-text); background: var(--color-surface); }
  .ibx-shell__side--bottom:popover-open { inset: auto 0 0 0; width: auto; max-width: none; height: auto; max-height: 85vh; padding-bottom: env(safe-area-inset-bottom);
    border-right: 0; border-top: 1px solid var(--color-border); border-radius: var(--radius-dialog, var(--radius-lg, 0.75rem)) var(--radius-dialog, var(--radius-lg, 0.75rem)) 0 0; }
  /* The sheet stands on the tab bar, so "More" keeps its mark and closes it again (PR-EQ-058, PR-LD-36). */
  body:has(.ibx-tabbar) { --ibx-tabbar-space: calc(3.5rem + 1px + env(safe-area-inset-bottom)); }
  body:has(.ibx-tabbar--64) { --ibx-tabbar-space: calc(4rem + 1px + env(safe-area-inset-bottom)); }
  body:has(.ibx-tabbar) .ibx-shell__side--bottom:popover-open { bottom: var(--ibx-tabbar-space); max-height: calc(85vh - var(--ibx-tabbar-space)); padding-bottom: 0; }
  body:has(.ibx-tabbar) .ibx-shell__side--bottom::backdrop { inset: 0 0 var(--ibx-tabbar-space) 0; }
  .ibx-shell__side--drawer::backdrop { background: var(--scrim, color-mix(in srgb, black 55%, transparent)); }
}

/* The compact top bar (R1-D-530): below 48rem one row of 56 px (menu, brand, search button, the
   utilities, account); the search opens as a sheet at the top (a native popover); what the drawer
   carries (menuExtras) leaves the bar. From 48rem the same parts sit as in the full bar. */
.ibx-searchbutton, .ibx-header__utilities--narrow, .ibx-shell__menuextras { display: none; }
.ibx-header__wide { display: contents; }
.ibx-header__search { display: contents; }
.ibx-header__search[popover] { position: static; inset: auto; width: auto; height: auto; max-width: none; max-height: none; margin: 0; padding: 0;
  overflow: visible; border: 0; color: inherit; background: transparent; }
@media (max-width: 48rem) {
  .ibx-header--compact { flex-wrap: nowrap; align-items: center; gap: var(--space-1); min-height: 3.5rem; box-sizing: border-box;
    padding: var(--space-1) var(--space-2); }
  .ibx-header--compact .ibx-header__brand { flex: 0 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .ibx-header--compact .ibx-header__logo { max-width: 100%; }
  .ibx-header--compact .ibx-header__tools { display: contents; }
  .ibx-header--compact .ibx-header__end { flex: none; flex-wrap: nowrap; gap: var(--space-1); margin-left: auto; }
  .ibx-header--compact .ibx-header__utilities { flex-wrap: nowrap; }
  .ibx-header--compact .ibx-searchbutton { display: inline-flex; }
  .ibx-header--compact .ibx-header__utilities--wide { display: none; }
  .ibx-header--compact .ibx-header__utilities--narrow { display: flex; }
  body:has(.ibx-shell__menuextras) .ibx-header--compact .ibx-header__wide { display: none; }
  .ibx-header__search[popover]:not(:popover-open) { display: none; }
  .ibx-header__search:popover-open { position: fixed; inset: 0 0 auto 0; z-index: 50; display: flex; width: auto; padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--color-border); color: var(--color-text); background: var(--color-surface); box-shadow: var(--shadow-2); }
  .ibx-header__search:popover-open > .ibx-topsearch { flex: 1 1 auto; }
  .ibx-header__search::backdrop { background: var(--scrim, color-mix(in srgb, black 55%, transparent)); }
  .ibx-header--compact .ibx-switcher { max-width: 100%; }
  .ibx-header--compact .ibx-switcher__button { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .ibx-header--compact .ibx-switcher__menu { position: fixed; top: 3.5rem; left: var(--space-2); right: var(--space-2); min-width: 0; max-height: calc(100dvh - 4rem); }
  .ibx-shell__menuextras .ibx-switcher__menu { max-width: calc(min(20rem, 85vw) - 2 * var(--space-4)); min-width: 0; }
  .ibx-shell__menuextras { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-2); padding: var(--space-3) var(--space-4);
    border-bottom: 1px solid var(--color-border); }
}

/* A person's own text size (PR-EQ-037): the root size, so all that is measured in rem follows. At 150
   per cent and more a compact header takes a second line instead of squeezing its parts. */
:root[data-text-scale="125"] { font-size: 125%; }
:root[data-text-scale="150"] { font-size: 150%; }
:root[data-text-scale="175"] { font-size: 175%; }
:root[data-text-scale="200"] { font-size: 200%; }
:root:is([data-text-scale="150"], [data-text-scale="175"], [data-text-scale="200"]) .ibx-header--compact { flex-wrap: wrap; height: auto; }
:root:is([data-text-scale="150"], [data-text-scale="175"], [data-text-scale="200"]) .ibx-header--compact .ibx-header__end { flex-wrap: wrap; justify-content: flex-end; max-width: 100%; }
:root:is([data-text-scale="150"], [data-text-scale="175"], [data-text-scale="200"]) .ibx-header--compact .ibx-header__brand { max-width: 100%; white-space: normal; }

/* A top-bar panel (PR-EQ-036). */
.ibx-panel { position: relative; display: inline-block; }
.ibx-panel__button { list-style: none; cursor: pointer; }
.ibx-panel__button::-webkit-details-marker { display: none; }
.ibx-panel__button.ibx-button::after { content: "\25BE"; content: "\25BE" / ""; margin-left: var(--space-2); }
.ibx-panel__body { position: absolute; top: 100%; right: 0; z-index: 50; box-sizing: border-box; width: min(24rem, calc(100vw - var(--space-8))); max-height: 70vh; overflow: auto;
  margin-top: var(--space-1); padding: var(--space-2); background: var(--color-surface-raised); color: var(--color-text);
  border: 2px solid var(--color-border-strong); border-radius: var(--radius-md); box-shadow: var(--shadow-2); }
.ibx-panel__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); margin: 0 0 var(--space-2); }
.ibx-panel__heading { margin: 0; font-size: var(--text-lg); }
.ibx-panel__body > .ibx-blocklist { margin: 0; }
.ibx-panel__body > .ibx-blocklist + .ibx-blocklist { margin-top: var(--space-4); }
.ibx-panel__foot { padding: var(--space-2) 0 0; }
@media (max-width: 48rem) { .ibx-panel__body { position: fixed; top: 3.5rem; left: var(--space-2); right: var(--space-2); width: auto; max-height: calc(100dvh - 4rem); } }

/* A switch (PR-EQ-048): the track, and the state in words beside it. */
.ibx-switch-form { margin: 0; }
.ibx-switch { display: inline-flex; gap: var(--space-3); align-items: center; min-height: max(2.75rem, var(--control-min, 2.75rem)); padding: 0; border: 0; background: none; color: var(--color-text);
  font: inherit; text-align: start; cursor: pointer; }
.ibx-switch__label { font-weight: 600; }
.ibx-switch__input { appearance: none; position: relative; flex: none; box-sizing: border-box; width: 2.75rem; height: 1.5rem; margin: 0; border: 2px solid var(--color-border-strong); border-radius: 999px;
  background: var(--color-surface); cursor: pointer; }
.ibx-switch__input::before { content: ""; position: absolute; top: 50%; left: 0.1875rem; width: 0.875rem; height: 0.875rem; border-radius: 50%; transform: translateY(-50%); background: var(--color-border-strong); }
.ibx-switch__input:checked, .ibx-switch[aria-checked="true"] .ibx-switch__input { border-color: var(--color-primary); background: var(--color-primary); }
.ibx-switch__input:checked::before, .ibx-switch[aria-checked="true"] .ibx-switch__input::before { left: auto; right: 0.1875rem; background: var(--color-on-primary); }
.ibx-switch__input:focus-visible, button.ibx-switch:focus-visible { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
.ibx-switch__input:disabled { border-style: dashed; cursor: not-allowed; }
.ibx-switch__state { display: inline-grid; }
.ibx-switch__state > span { grid-area: 1 / 1; }
.ibx-switch__on { visibility: hidden; }
:is(.ibx-switch__input:checked + .ibx-switch__state, .ibx-switch[aria-checked="true"] .ibx-switch__state) .ibx-switch__on { visibility: visible; }
:is(.ibx-switch__input:checked + .ibx-switch__state, .ibx-switch[aria-checked="true"] .ibx-switch__state) .ibx-switch__off { visibility: hidden; }
@media (forced-colors: active) { .ibx-switch__input::before { forced-color-adjust: none; background: ButtonText; }
  .ibx-switch__input:checked::before, .ibx-switch[aria-checked="true"] .ibx-switch__input::before { background: Highlight; } }

/* R3 (R1-D-489): the confirmation dialog, toasts, the autosave chip, the stepper, settings rows, the
   maker-checker review, effective-dated history, the activity timeline, the Vidhi panel and the file
   drop zone. Structure and accessibility only; the workbench look is in workbench.css. */
.ibx-dialog { width: min(32rem, calc(100% - 2 * var(--space-4))); max-height: calc(100% - 2 * var(--space-8)); padding: var(--space-6); overflow-y: auto;
  border: 1px solid var(--color-border); border-radius: var(--radius-dialog, var(--radius-md)); color: var(--color-text); background: var(--color-surface); box-shadow: var(--shadow-2); }
.ibx-dialog:not(:modal) { position: fixed; inset: 0; z-index: 60; margin: auto; height: fit-content; }
.ibx-dialog::backdrop { background: var(--scrim, color-mix(in srgb, black 55%, transparent)); }
.ibx-dialog__title { margin: 0 0 var(--space-3); font-size: var(--text-lg); }
.ibx-dialog__body { margin-bottom: var(--space-6); }
.ibx-dialog__body > :first-child { margin-top: 0; }
.ibx-dialog__word { flex: 1 0 100%; margin: 0 0 var(--space-3); }
.ibx-dialog__actions { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; margin: 0; }
.ibx-toasts { position: fixed; right: var(--space-4); bottom: var(--space-4); z-index: 70; display: flex; flex-direction: column; gap: var(--space-2);
  width: min(24rem, calc(100% - 2 * var(--space-4))); pointer-events: none; }
.ibx-toasts:empty { display: none; }
.ibx-toast { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3) var(--space-4); border: 1px solid var(--color-border);
  border-left: 4px solid var(--color-info); border-radius: var(--radius-md); color: var(--color-text); background: var(--color-surface); box-shadow: var(--shadow-2); pointer-events: auto; }
.ibx-toast--success { border-left-color: var(--color-success); }
.ibx-toast--error { border-left-color: var(--color-danger); }
.ibx-toast__text { flex: 1 1 auto; margin: 0; }
.ibx-toast__icon { margin-right: var(--space-2); font-weight: 700; }
.ibx-toast__dismiss { flex: none; }
@media (max-width: 48rem) { body:has(.ibx-tabbar) .ibx-toasts { bottom: calc(4rem + env(safe-area-inset-bottom)); }
  body:has(.ibx-tabbar--64) .ibx-toasts { bottom: calc(4.5rem + env(safe-area-inset-bottom)); } }
.ibx-autosave { display: inline-flex; gap: var(--space-1); align-items: center; margin: 0; padding: 0 var(--space-2); border: 1px solid var(--color-border);
  border-radius: 999px; color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-autosave--failed { border-color: var(--color-danger); color: var(--color-danger); }
.ibx-stepper__list { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-6); margin: 0 0 var(--space-4); padding: 0; list-style: none; }
.ibx-stepper__step { display: inline-flex; gap: var(--space-2); align-items: center; color: var(--color-text-muted); }
.ibx-stepper__mark { display: inline-grid; place-items: center; width: 1.75rem; height: 1.75rem; border: 1px solid var(--color-border-strong); border-radius: 50%;
  font-variant-numeric: tabular-nums; }
.ibx-stepper__step--done, .ibx-stepper__step--current { color: var(--color-text); }
.ibx-stepper__step--current { font-weight: 700; }
.ibx-stepper__step--current .ibx-stepper__mark { border-width: 2px; border-color: var(--color-primary); }
.ibx-setting-class { display: inline-flex; gap: var(--space-1); align-items: center; }
.ibx-setting__value { font-variant-numeric: tabular-nums; font-weight: 600; }
.ibx-setting__citation, .ibx-setting__key { font-size: var(--text-sm); color: var(--color-text-muted); }
/* The generated settings page (PR-FBX-15 part (5), R1-D-514). */
.ibx-settings > * + * { margin-top: var(--space-6); }
.ibx-settings-search { margin: 0; }
.ibx-settings-search__row { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin-top: var(--space-1); }
.ibx-settings-search__input { flex: 1 1 20rem; }
.ibx-settings-search__status { margin: var(--space-1) 0 0; color: var(--color-text-muted); }
.ibx-settings-search__status:empty { margin: 0; }
.ibx-settings__home > * + * { margin-top: var(--space-6); }
.ibx-settings-attention__count { font-variant-numeric: tabular-nums; font-weight: 700; font-size: var(--text-lg); }
.ibx-settings-sections > * + * { margin-top: var(--space-6); }
.ibx-settings-hidden > summary, .ibx-settings-customise > summary { cursor: pointer; font-weight: 600; min-height: var(--control-min, 2.75rem); display: flex; align-items: center; }
.ibx-settings-filters__list { flex-wrap: wrap; margin: 0; padding: 0; list-style: none; }
.ibx-settings-filters__list > li { display: contents; }
.ibx-settings-filter { gap: var(--space-2); }
.ibx-settings-filter__count { font-variant-numeric: tabular-nums; }
.ibx-settings-customise__group { margin-top: var(--space-6); }
.ibx-settings-customise__list { margin: var(--space-3) 0; padding: 0; list-style: none; }
.ibx-settings-customise__item { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); align-items: center; justify-content: space-between;
  padding: var(--space-2) 0; border-bottom: 1px solid var(--color-border); }
.ibx-settings-customise__name { display: inline-flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; font-weight: 600; }
.ibx-settings-customise__actions { display: inline-flex; flex-wrap: wrap; gap: var(--space-2); }
.ibx-settings.ibx-settings-customise--page .ibx-settings-customise__form .ibx-button.ibx-button { min-height: max(2.75rem, var(--control-min, 2.75rem)); min-width: 2.75rem; }
.ibx-settings-empty { color: var(--color-text-muted); }
.ibx-review { padding: var(--space-4); border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface); }
.ibx-review + .ibx-review, .ibx-table-wrap + .ibx-review { margin-top: var(--space-6); }
.ibx-review__title { margin: 0 0 var(--space-3); font-size: var(--text-lg); }
.ibx-review__subtitle { margin: var(--space-4) 0 var(--space-2); font-size: var(--text-base); }
.ibx-review__diff { width: 100%; border-collapse: collapse; }
.ibx-review__diff th, .ibx-review__diff td { padding: var(--space-2); border-bottom: 1px solid var(--color-border); text-align: left; }
.ibx-review__before, .ibx-review__after { font-variant-numeric: tabular-nums; }
.ibx-review__before { color: var(--color-danger); text-decoration: line-through; }
.ibx-review__after { color: var(--color-success); font-weight: 700; }
.ibx-review__consequences { margin: 0; padding-left: var(--space-6); }
.ibx-review__people { color: var(--color-text-muted); }
.ibx-review__actions { display: flex; flex-wrap: wrap; gap: var(--space-4); align-items: flex-end; }
.ibx-review__actions form { margin: 0; }
.ibx-review__return { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; }
.ibx-history, .ibx-timeline { margin: 0; padding: 0; list-style: none; }
.ibx-history__entry { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; padding: var(--space-2) 0; border-bottom: 1px solid var(--color-border); }
.ibx-history__date, .ibx-history__value { font-variant-numeric: tabular-nums; }
.ibx-history__entry--superseded .ibx-history__value { color: var(--color-text-muted); }
.ibx-timeline__item { position: relative; padding: 0 0 var(--space-4) var(--space-6); border-left: 2px solid var(--color-border); margin-left: var(--space-2); }
.ibx-timeline__dot { position: absolute; left: -0.4375rem; top: 0.25rem; width: 0.75rem; height: 0.75rem; border: 2px solid var(--color-border-strong); border-radius: 50%;
  background: var(--color-surface); }
.ibx-timeline__head { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: baseline; margin: 0; }
.ibx-timeline__actor { font-weight: 600; }
.ibx-timeline__time { color: var(--color-text-muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
.ibx-timeline__text > :first-child { margin-top: var(--space-1); }
.ibx-vidhi { display: flex; flex-direction: column; gap: var(--space-3); width: min(25rem, 100%); padding: var(--space-4); border-left: 1px solid var(--color-border);
  color: var(--color-text); background: var(--color-surface); }
.ibx-vidhi__head { display: flex; gap: var(--space-3); align-items: flex-start; justify-content: space-between; }
.ibx-vidhi__title { margin: 0; font-size: var(--text-lg); }
.ibx-vidhi__close { flex: none; font-size: var(--text-xl); text-decoration: none; }
/* The AI label, data class and autonomy are never hidden by a theme or style (components sheet). */
.ibx-vidhi__meta { display: flex !important; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin: 0; font-size: var(--text-sm); visibility: visible !important; }
.ibx-vidhi__meta .ibx-ai-label { display: inline-block !important; }
.ibx-vidhi__answer > :first-child { margin-top: 0; }
.ibx-vidhi__subtitle { margin: 0 0 var(--space-1); font-size: var(--text-base); }
.ibx-vidhi__sources { margin: 0; padding-left: var(--space-6); }
.ibx-vidhi__proposal { padding: var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); background: var(--color-info-bg); }
.ibx-vidhi__proposal > p { margin: 0 0 var(--space-3); }
.ibx-vidhi__actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.ibx-vidhi__actions form { margin: 0; }
.ibx-vidhi__footer { margin: 0; color: var(--color-text-muted); font-size: var(--text-sm); }
@media (max-width: 48rem) { .ibx-vidhi { position: fixed; inset: auto 0 0 0; z-index: 45; width: auto; max-height: 85vh; overflow-y: auto; border-left: 0;
  border-top: 1px solid var(--color-border); box-shadow: var(--shadow-2); } }
.ibx-filedrop__zone { position: relative; display: grid; place-items: center; min-height: 6rem; padding: var(--space-4); border: 2px dashed var(--color-border-strong);
  border-radius: var(--radius-md); text-align: center; }
.ibx-filedrop__zone:has(:focus-visible) { outline: var(--focus-width) solid var(--color-focus); outline-offset: 2px; }
.ibx-filedrop__zone:hover { border-color: var(--color-primary); }
.ibx-filedrop__text { display: grid; gap: var(--space-1); justify-items: center; cursor: pointer; }
.ibx-filedrop__choose { color: var(--color-link); font-weight: 600; }
.ibx-filedrop__hint { color: var(--color-text-muted); font-size: var(--text-sm); }
.ibx-filedrop__input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.ibx-field--invalid .ibx-filedrop__zone { border-color: var(--color-danger); }
.ibx-filedrop__chosen { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.ibx-filedrop__chosen:not(:empty) { margin-block-start: var(--space-2); }
.ibx-rows { min-width: 0; margin: 0 0 var(--space-4); padding: 0; border: 0; }
.ibx-rows__legend { padding: 0; font-weight: 600; }
.ibx-rows__list { display: grid; gap: var(--space-3); margin-block: var(--space-2); }
.ibx-rows__list:empty { display: none; }
.ibx-rows__row { min-width: 0; margin: 0; padding: var(--space-3) var(--space-4) var(--space-4); border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); }
.ibx-rows__title { padding: 0 var(--space-1); font-weight: 600; }
.ibx-rows__fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: 0 var(--space-4); align-items: start; }
.ibx-rows__add { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; }
.ibx-fingerprint { min-width: 0; padding: 0; border: 0; }
.ibx-fingerprint > legend { padding: 0; }
.ibx-fingerprint > label { display: block; margin-block-start: var(--space-3); }
.ibx-fingerprint__value { font-family: var(--font-mono); }
.ibx-filedrop__files { display: grid; gap: var(--space-2); margin: var(--space-2) 0 0; padding: 0; list-style: none; }
.ibx-filedrop__files:empty { display: none; }
.ibx-filedrop__file { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; }
.ibx-filedrop__name { overflow-wrap: anywhere; font-weight: 600; }
.ibx-filedrop__size { color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
.ibx-filedrop__reason { flex-basis: 100%; color: var(--color-danger); font-size: var(--text-sm); }


/* DataTable cards (PR-FBX-994): below 48rem each row of a table with a card prop is a card; the table
   keeps its roles (set in the markup). Its column headers and the columns not on the card are
   visually hidden, never removed, so each cell keeps its place under its column header. */
.ibx-table__cardlabel { display: none; }
@media (max-width: 48rem) {
  .ibx-table-wrap--cards, .ibx-table-wrap--cards.ibx-table-wrap--sticky { max-height: none; overflow: visible; }
  .ibx-table--cards, .ibx-table--cards > tbody { display: block; }
  .ibx-table--cards > caption { display: block; }
  .ibx-table--cards > thead { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%);
    white-space: nowrap; border: 0; }
  .ibx-table.ibx-table--cards > tbody > tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--space-3); row-gap: var(--space-1);
    align-items: center; height: auto; margin: 0 0 var(--space-3); padding: var(--space-3) var(--space-4); border: 1px solid var(--color-border);
    border-radius: var(--radius-md); background: var(--color-surface); }
  .ibx-table.ibx-table--cards.ibx-table--select > tbody > tr { grid-template-columns: auto minmax(0, 1fr) auto; }
  .ibx-table.ibx-table--cards > tbody > tr > * { display: block; min-width: 0; padding: 0; border: 0; text-align: left; }
  .ibx-table--cards.ibx-table--pin-first tr > :is(:first-child, :nth-child(2)) { position: static; left: auto; box-shadow: none; background: none; }
  .ibx-table--cards.ibx-table--pin-first tr > .ibx-table__select, .ibx-table--cards.ibx-table--pin-first tr > .ibx-table__actions { position: relative; }
  .ibx-table.ibx-table--cards > tbody > tr > .ibx-table__cardoff { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap; border: 0; }
  .ibx-table--cards .ibx-table__select { grid-row: 1; grid-column: 1; width: auto; min-width: 0; }
  .ibx-table--cards .ibx-table__cardhead { grid-row: 1; grid-column: 1; overflow-wrap: anywhere; font-weight: 700; }
  .ibx-table--cards.ibx-table--select .ibx-table__cardhead { grid-column: 2; }
  .ibx-table--cards .ibx-table__cardstatus { grid-row: 1; grid-column: -2; justify-self: end; }
  .ibx-table.ibx-table--cards > tbody > tr > .ibx-table__cardfield { display: flex; grid-column: 1 / -1; gap: var(--space-3); align-items: baseline;
    justify-content: space-between; }
  .ibx-table--cards.ibx-table--select .ibx-table__cardfield { grid-column: 2 / -1; }
  .ibx-table--cards .ibx-table__cardlabel { display: inline; flex: none; color: var(--color-text-muted); font-size: var(--text-sm); }
  .ibx-table--cards .ibx-table__cardvalue { min-width: 0; overflow-wrap: anywhere; text-align: right; }
  .ibx-table--cards .ibx-table__cardvalue form { text-align: left; }
  .ibx-table.ibx-table--cards > tbody > tr > .ibx-table__actions { grid-column: 1 / -1; justify-self: end; width: auto; }
  .ibx-table.ibx-table--cards > tbody > tr.ibx-table__empty > td { grid-column: 1 / -1; }
}

@media (max-width: 48rem) {
  .ibx-shell { grid-template-columns: minmax(0, 1fr); }
  .ibx-shell__side { border-right: 0; border-bottom: 1px solid var(--color-border); min-height: 0; }
}
@media (max-width: 40rem) {
  .ibx-header, .ibx-main, .ibx-footer { padding-left: var(--space-4); padding-right: var(--space-4); }
  .ibx-header__actions { margin-left: 0; }
}
`;
