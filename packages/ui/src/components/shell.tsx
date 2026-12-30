// The page shell (IPB-06 SC 2.4.1, 2.4.2, 2.4.8, 3.2.3; IPB-07-05; IPB-04 §04.4.5). Server-rendered:
// skip links first in the DOM, landmarks, one `main`, at most seven primary nav items, and a
// breadcrumb on every page below the top level. No inline styles (the CSP has no unsafe-inline).
import type { ReactNode } from "react";
import { IpbError } from "@infrabyx/contracts/errors";
import { messages, type Messages } from "../i18n/messages.js";
import {
  MAX_TOP_LEVEL_NAV,
  MENU_BUTTON_ID,
  SEARCH_SHEET_ID,
  SIDEBAR_ID,
  SITE_MENU_ID,
} from "./limits.js";
import { DrawerFocusOut, SheetFocus } from "./overlay-client.js";

export { MAX_TOP_LEVEL_NAV, SEARCH_SHEET_ID };
const en = messages("en-IN");

export interface NavLink {
  label: string;
  href: string;
  /** Marks the current section (`aria-current="page"` on an exact match). */
  current?: boolean;
}

export function SkipLinks({
  t = en,
  filters,
  table,
  drawer,
}: {
  t?: Messages;
  /** The navigation is in a drawer below 48rem: skip to the button that opens it there. */
  drawer?: boolean;
  filters?: boolean;
  table?: boolean;
}) {
  return (
    <div className="ibx-skip">
      <a className="ibx-skip__link" href="#main">
        {t.t("ui.skip.main")}
      </a>
      <a className={`ibx-skip__link${drawer ? " ibx-skip__link--wide" : ""}`} href="#navigation">
        {t.t("ui.skip.navigation")}
      </a>
      {drawer ? (
        <a className="ibx-skip__link ibx-skip__link--narrow" href={`#${MENU_BUTTON_ID}`}>
          {t.t("ui.skip.navigation")}
        </a>
      ) : null}
      {filters ? (
        <a className="ibx-skip__link" href="#filters">
          {t.t("ui.skip.filters")}
        </a>
      ) : null}
      {table ? (
        <a className="ibx-skip__link" href="#table">
          {t.t("ui.skip.table")}
        </a>
      ) : null}
    </div>
  );
}

export interface HeaderProps {
  /** Before the brand: the `SidebarMenuButton` of a shell with `sidebarDrawer` (R2c). */
  start?: ReactNode;
  /**
   * The brand link. Leave it out only when the sidebar carries it (the workspace switcher of
   * `SidebarFrame`), as in the workbench style's top bar (R1-D-480).
   */
  brand?: {
    name: string;
    href: string;
    logoSrc?: string;
    /** The drawing for the dark themes, beside `logoSrc` (PR-UDF-148 (3)). */
    logoSrcDark?: string;
    logoAlt?: string;
  };
  /**
   * The top-level links (`#navigation`, the skip link's target, even when empty). Leave it out only
   * when a `SidebarNav` or `GroupedNav` on the page carries `#navigation`.
   */
  nav?: readonly NavLink[];
  /**
   * Below 64rem the links of `nav` stand behind a "Menu" button and open as a sheet at the top of
   * the screen, for a website on a phone (PR-UDF-157; a native popover: Esc, a click outside and
   * focus return without script). For entries with pages under them, use `SiteHeader`.
   */
  menu?: boolean;
  /** The module switcher (`ModuleSwitcher`), placed to the left of `search` (PR-FBX-976). */
  switcher?: ReactNode;
  /** The business date (`BusinessDateChip`), between the switcher and the search (R1-D-480). */
  businessDate?: ReactNode;
  /** The search box. */
  search?: ReactNode;
  /** The Create menu (`CreateMenu`), after the search (R1-D-480). */
  create?: ReactNode;
  /** Icon buttons: inbox, notifications, help (`IconButton`), after Create (R1-D-480). */
  utilities?: ReactNode;
  /** The account menu (`AccountMenu`), last (R1-D-480). */
  account?: ReactNode;
  /** Language switch, log in, primary call to action (IPB-04 §04.4.5). */
  actions?: ReactNode;
  /**
   * Below 48rem, one row of 56 px (R1-D-530): `start`, the brand, a search button, the utilities
   * and the account menu. The button opens `search` as a sheet at the top of the screen (a native
   * popover: Esc, a click outside and focus return without script; focus moves to the field). The
   * switcher, the business date and Create are hidden there when the shell's drawer carries them
   * (`AppShell`'s `menuExtras`); without it they stay and the bar wraps. From 48rem, unchanged.
   * For a shell with `sidebarDrawer` whose links are in the sidebar (not `nav`, not `actions`).
   */
  compact?: boolean;
  /**
   * In a `compact` header below 48rem, the icon buttons shown in place of `utilities` (the inbox
   * alone, say); put the rest in `menuExtras`. By default `utilities`.
   */
  narrowUtilities?: ReactNode;
  t?: Messages;
}

/** The search button of a `compact` header: shown below 48rem only, it opens the search sheet. */
function SearchButton({ t }: { t: Messages }) {
  return (
    <button
      type="button"
      className="ibx-iconbutton ibx-searchbutton"
      popoverTarget={SEARCH_SHEET_ID}
    >
      <svg
        className="ibx-searchbutton__icon"
        viewBox="0 0 24 24"
        width="20"
        height="20"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M16 16l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="ibx-visually-hidden">{t.t("ui.search.label")}</span>
    </button>
  );
}

export function Header({
  start,
  brand,
  nav,
  menu = false,
  switcher,
  businessDate,
  search,
  create,
  utilities,
  account,
  actions,
  compact = false,
  narrowUtilities,
  t = en,
}: HeaderProps) {
  if (nav && nav.length > MAX_TOP_LEVEL_NAV)
    throw new IpbError("IPB-UX-002", {
      detail: `${nav.length} top-level nav items; at most ${MAX_TOP_LEVEL_NAV}`,
    });
  if (!compact) {
    return (
      <header className="ibx-header">
        {start}
        <Brand brand={brand} />
        <TopNav nav={nav} menu={menu} t={t} />
        {switcher || search ? (
          <div className="ibx-header__tools">
            {switcher}
            {businessDate}
            {search}
          </div>
        ) : businessDate ? (
          <div className="ibx-header__tools">{businessDate}</div>
        ) : null}
        {create || utilities || account ? (
          <div className="ibx-header__end">
            {create}
            {utilities ? <div className="ibx-header__utilities">{utilities}</div> : null}
            {account}
          </div>
        ) : null}
        {actions ? <div className="ibx-header__actions">{actions}</div> : null}
      </header>
    );
  }
  // Compact: the same parts in the same order from 48rem; `.ibx-header__wide` (display: contents)
  // marks what the drawer carries below it, and the search sits in a popover the button opens.
  const narrow = narrowUtilities !== undefined;
  return (
    <header className="ibx-header ibx-header--compact">
      {start}
      <Brand brand={brand} />
      <TopNav nav={nav} menu={menu} t={t} />
      {switcher || search || businessDate ? (
        <div className="ibx-header__tools">
          {switcher ? <div className="ibx-header__wide">{switcher}</div> : null}
          {businessDate ? <div className="ibx-header__wide">{businessDate}</div> : null}
          {search ? (
            <div className="ibx-header__search" id={SEARCH_SHEET_ID} popover="auto">
              {search}
              <SheetFocus sheetId={SEARCH_SHEET_ID} />
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="ibx-header__end">
        {search ? <SearchButton t={t} /> : null}
        {create ? <div className="ibx-header__wide">{create}</div> : null}
        {utilities ? (
          <div
            className={
              narrow ? "ibx-header__utilities ibx-header__utilities--wide" : "ibx-header__utilities"
            }
          >
            {utilities}
          </div>
        ) : null}
        {narrow ? (
          <div className="ibx-header__utilities ibx-header__utilities--narrow">
            {narrowUtilities}
          </div>
        ) : null}
        {account}
      </div>
      {actions ? <div className="ibx-header__actions">{actions}</div> : null}
    </header>
  );
}

/** The brand link of a header. Internal: `Header` and `SiteHeader` take it as `brand`. */
export function Brand({ brand }: { brand: HeaderProps["brand"] }) {
  if (!brand) return null;
  const alt = brand.logoAlt ?? brand.name;
  return (
    <a className="ibx-header__brand" href={brand.href}>
      {brand.logoSrc ? (
        brand.logoSrcDark ? (
          // Both are in the page; the theme shows one, and `display: none` hides the other from a reader too.
          <>
            <img
              className="ibx-header__logo ibx-header__logo--light"
              src={brand.logoSrc}
              alt={alt}
            />
            <img
              className="ibx-header__logo ibx-header__logo--dark"
              src={brand.logoSrcDark}
              alt={alt}
            />
          </>
        ) : (
          <img className="ibx-header__logo" src={brand.logoSrc} alt={alt} />
        )
      ) : (
        <span className="ibx-header__name">{brand.name}</span>
      )}
    </a>
  );
}

/** The button that opens a website's menu below 64rem, and the one inside it that closes it. */
export function MenuToggle({ close = false, t }: { close?: boolean; t: Messages }) {
  return (
    <button
      type="button"
      className={`ibx-button ibx-nav__toggle${close ? " ibx-nav__toggle--close" : ""}`}
      popoverTarget={SITE_MENU_ID}
      popoverTargetAction={close ? "hide" : "toggle"}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <path
          d={close ? "M6 6l12 12M18 6L6 18" : "M4 6h16M4 12h16M4 18h16"}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      {t.t(close ? "ui.drawer.close" : "ui.sidebar.menu")}
    </button>
  );
}

function TopNav({ nav, menu, t }: { nav: HeaderProps["nav"]; menu: boolean; t: Messages }) {
  if (!nav) return null;
  const list = (
    <ul className="ibx-nav__list">
      {nav.map((item) => (
        <li key={item.href}>
          <a
            className="ibx-nav__link"
            href={item.href}
            aria-current={item.current ? "page" : undefined}
          >
            {item.label}
          </a>
        </li>
      ))}
    </ul>
  );
  const folds = menu && nav.length > 0;
  return (
    <nav
      id="navigation"
      className={folds ? "ibx-nav ibx-nav--menu" : "ibx-nav"}
      aria-label={t.t("ui.nav.main")}
    >
      {folds ? (
        <>
          <MenuToggle t={t} />
          <div className="ibx-nav__menu" id={SITE_MENU_ID} popover="auto">
            <MenuToggle t={t} close />
            {list}
          </div>
          <DrawerFocusOut drawerId={SITE_MENU_ID} />
        </>
      ) : (
        list
      )}
    </nav>
  );
}

export function Breadcrumb({ items, t = en }: { items: readonly NavLink[]; t?: Messages }) {
  if (items.length < 2) return null;
  return (
    <nav className="ibx-breadcrumb" aria-label={t.t("ui.nav.breadcrumb")}>
      <ol className="ibx-breadcrumb__list">
        {items.map((item, i) =>
          i === items.length - 1 ? (
            <li key={item.href}>
              <span aria-current="page">{item.label}</span>
            </li>
          ) : (
            <li key={item.href}>
              <a href={item.href}>{item.label}</a>
            </li>
          ),
        )}
      </ol>
    </nav>
  );
}

export interface AppShellProps {
  header: ReactNode;
  footer: ReactNode;
  children: ReactNode;
  /** Before `main`: a breadcrumb, a preview banner. */
  beforeMain?: ReactNode;
  /** After the footer: the cookie banner, the feedback dialog (they must not cover focus). */
  afterFooter?: ReactNode;
  /** A `SidebarNav` (or `GroupedNav`) to the left of `main` (PR-FBX-976). */
  sidebar?: ReactNode;
  /** Above the content, inside `main`: the module's `PageTabs`. */
  tabs?: ReactNode;
  /** Inside `main`, before `tabs`: the `PageHeader`, so the tab bar sits under it (R1-D-480). */
  head?: ReactNode;
  /**
   * Below 48rem the sidebar becomes a drawer behind the header's `SidebarMenuButton` (a native
   * popover: Esc, a click outside and focus return without script); from 48rem it shows as before.
   * Focus leaving the drawer by keyboard closes it and returns to the menu button (P14-B093).
   */
  sidebarDrawer?: boolean;
  /** Where the drawer comes from below 48rem: the side (default), or the bottom as a sheet (PR-EQ-036). */
  drawerFrom?: "side" | "bottom";
  /**
   * The sidebar in the colours of the panel (`panel`, `on-panel`, `panel-current`, `panel-line`) in
   * place of the page's (PR-LDC-78): dark in every theme when the product's panel is. `"panel-wide"`:
   * from 48rem only, and the drawer below it keeps the page's colours.
   */
  sidebarTone?: "panel" | "panel-wide";
  /**
   * At the top of the drawer, below 48rem only (R1-D-530): what a `compact` header hides there,
   * such as the business date, Create (give it its own `id`, as the header's copy keeps its own)
   * and the module switcher. Needs `sidebar` and `sidebarDrawer`. From 48rem it is not shown.
   */
  menuExtras?: ReactNode;
  t?: Messages;
}

/** One shell for every page (IPB-06 SC 3.2.3). `main` takes focus from the skip link. */
export function AppShell({
  header,
  footer,
  children,
  beforeMain,
  afterFooter,
  sidebar,
  tabs,
  head,
  sidebarDrawer = false,
  drawerFrom = "side",
  sidebarTone,
  menuExtras,
  t = en,
}: AppShellProps) {
  if (menuExtras !== undefined && !(sidebar && sidebarDrawer))
    throw new Error("AppShell: menuExtras needs a sidebar with sidebarDrawer (R1-D-530)");
  const main = (
    <main id="main" className="ibx-main" tabIndex={-1}>
      {head}
      {tabs}
      {children}
    </main>
  );
  const side = `ibx-shell__side${sidebarTone ? ` ibx-shell__side--${sidebarTone}` : ""}`;
  return (
    <>
      <SkipLinks t={t} {...(sidebar && sidebarDrawer ? { drawer: true } : {})} />
      {header}
      {beforeMain}
      {sidebar ? (
        <div className="ibx-shell">
          {sidebarDrawer ? (
            <div
              className={`${side} ibx-shell__side--drawer${drawerFrom === "bottom" ? " ibx-shell__side--bottom" : ""}`}
              id={SIDEBAR_ID}
              popover="auto"
            >
              {menuExtras !== undefined ? (
                <section className="ibx-shell__menuextras" aria-label={t.t("ui.sidebar.menu")}>
                  {menuExtras}
                </section>
              ) : null}
              {sidebar}
              <DrawerFocusOut drawerId={SIDEBAR_ID} />
            </div>
          ) : (
            <div className={side}>{sidebar}</div>
          )}
          {main}
        </div>
      ) : (
        main
      )}
      {footer}
      {afterFooter}
    </>
  );
}

/** `<Page> · <Module> · <Product display name>` (IPB-06 SC 2.4.2). */
export function pageTitle(page: string, product: string, module?: string): string {
  return [page, module, product].filter((p): p is string => Boolean(p && p.trim())).join(" · ");
}
