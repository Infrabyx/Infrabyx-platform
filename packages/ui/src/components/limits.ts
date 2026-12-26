// The top-level navigation ceiling (IPB-07-05; `IPB-UX-002`), in a module that imports nothing, so
// the client views (`nav-client.tsx`) read it without the server shell and its error catalogue
// (PR-FBX-96). `shell.tsx` re-exports it; the root export is unchanged.
/** At most seven primary navigation entries. */
export const MAX_TOP_LEVEL_NAV = 7;

/** The sidebar's id when `AppShell` has `sidebarDrawer` (R2c): `SidebarMenuButton`'s target. */
export const SIDEBAR_ID = "ibx-sidebar";

/** The id of the button that opens it. */
export const MENU_BUTTON_ID = "sidebar-menu";

/** The search sheet's id in a `compact` header (R1-D-530): the search button's popover target. */
export const SEARCH_SHEET_ID = "ibx-search-sheet";

/** The element id of a website's menu below 64rem (`Header` with `menu`, `SiteHeader`). */
export const SITE_MENU_ID = "ibx-site-menu";
