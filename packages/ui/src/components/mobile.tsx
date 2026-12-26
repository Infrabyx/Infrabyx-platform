// Small screens (R2c, R1-D-488; standard §8): the bottom tab bar, the bottom sheet, and the button
// that opens the sidebar as a drawer below 48rem. Server components; the sheet's keys and focus
// come from `OverlayKeys`, the sidebar drawer from the native popover (no script).
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { overlayCloseHref } from "./blocks.js";
import { MENU_BUTTON_ID, SIDEBAR_ID } from "./limits.js";
import { CountText } from "./nav-label.js";
import { OverlayKeys } from "./overlay-client.js";

export { SIDEBAR_ID };

const en = messages("en-IN");

/** At most five destinations in a bottom tab bar (standard §8). */
export const MAX_TAB_BAR_ITEMS = 5;

export interface TabBarItem {
  label: string;
  href: string;
  /** Decorative. */
  icon?: ReactNode;
  current?: boolean;
  /** Shown beside the icon when it is above 0, and read as "(3 items)" (PR-EQ-058). */
  count?: number;
}

/** The tab bar's height in CSS pixels: 56 by default, 64 for the field app's larger targets. */
export type TabBarHeight = 56 | 64;

/**
 * The bottom tab bar of the portal and the field app: up to five destinations, each an icon and
 * its label, the current one marked by a 3 px bar above it and its label in the accent colour
 * (never underlined). Shown below 48rem only; put it in `AppShell`'s `afterFooter`.
 */
export function TabBar({
  items,
  label,
  height = 56,
  more,
  t = en,
}: {
  items: readonly TabBarItem[];
  /** The navigation's name; "Main" by default. */
  label?: string;
  /** 56 (default) or 64 px (PR-FBX-996); the page's bottom padding and toasts follow it. */
  height?: TabBarHeight;
  /**
   * A last entry that opens the sidebar drawer (`AppShell` with `sidebarDrawer`), which comes up from
   * the bottom with `drawerFrom="bottom"` (PR-EQ-036). It counts towards the five. `skipTarget`: this
   * is the page's only button for the drawer, so the skip link leads here. `current`: the open page
   * is one that people reach through "More" (PR-EQ-058, PR-LD-36). While the drawer is open the mark
   * stands on "More".
   */
  more?: { label?: string; icon?: ReactNode; skipTarget?: boolean; current?: boolean };
  t?: Messages;
}) {
  const count = items.length + (more ? 1 : 0);
  if (count > MAX_TAB_BAR_ITEMS) {
    throw new Error(
      `TabBar: at most ${MAX_TAB_BAR_ITEMS} destinations (standard §8); got ${count}`,
    );
  }
  if (height !== 56 && height !== 64) throw new Error(`TabBar: height is 56 or 64; got ${height}`);
  return (
    <nav
      className={height === 64 ? "ibx-tabbar ibx-tabbar--64" : "ibx-tabbar"}
      aria-label={label ?? t.t("ui.tabbar.label")}
    >
      <ul className="ibx-tabbar__list">
        {items.map((i) => (
          <li key={i.href}>
            <a
              className="ibx-tabbar__link"
              href={i.href}
              aria-current={i.current ? "page" : undefined}
            >
              {i.icon ? (
                <span className="ibx-tabbar__icon" aria-hidden="true">
                  {i.icon}
                </span>
              ) : null}
              <span className="ibx-tabbar__label">{i.label}</span>
              {i.count !== undefined && i.count > 0 ? (
                <span className="ibx-tabbar__count">
                  <CountText count={i.count} t={t} />
                </span>
              ) : null}
            </a>
          </li>
        ))}
        {more ? (
          <li>
            <button
              type="button"
              id={more.skipTarget ? MENU_BUTTON_ID : undefined}
              className="ibx-tabbar__link ibx-tabbar__more"
              popoverTarget={SIDEBAR_ID}
              aria-current={more.current ? "true" : undefined}
            >
              <span className="ibx-tabbar__icon" aria-hidden="true">
                {more.icon ?? (
                  <svg viewBox="0 0 24 24" focusable="false">
                    <path
                      d="M5 12h.01M12 12h.01M19 12h.01"
                      stroke="currentColor"
                      strokeWidth="4"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
              </span>
              <span className="ibx-tabbar__label">{more.label ?? t.t("ui.tabbar.more")}</span>
            </button>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

/**
 * A bottom sheet: on small screens, in place of a dialog (standard §8). Like `Drawer`, the URL names
 * it and the product's route renders it; "Close" links back. With script, focus moves to its title,
 * Esc closes it and focus returns to `returnFocusId`. From 48rem it sits centred at the bottom,
 * at most 40rem wide.
 */
export function Sheet({
  title,
  closeHref,
  children,
  footer,
  id,
  returnFocusId,
  t = en,
}: {
  title: ReactNode;
  closeHref: string;
  children: ReactNode;
  /** The primary action, kept in view at the bottom. */
  footer?: ReactNode;
  id?: string;
  returnFocusId?: string;
  t?: Messages;
}) {
  const auto = useId();
  const sid = id ?? `ibx-sheet-${auto.replace(/[^\w-]/g, "")}`;
  const hid = `${sid}-title`;
  return (
    <section className="ibx-sheet" id={sid} aria-labelledby={hid}>
      <div className="ibx-sheet__head">
        <h2 className="ibx-sheet__title" id={hid} tabIndex={-1}>
          {title}
        </h2>
        <a
          className="ibx-iconbutton ibx-sheet__close"
          href={overlayCloseHref(closeHref, returnFocusId)}
          data-ibx-close=""
        >
          <span aria-hidden="true">{"\u00D7"}</span>
          <span className="ibx-visually-hidden">{t.t("ui.drawer.close")}</span>
        </a>
      </div>
      <div className="ibx-sheet__body">{children}</div>
      {footer ? <div className="ibx-sheet__foot">{footer}</div> : null}
      <OverlayKeys containerId={sid} titleId={hid} {...(returnFocusId ? { returnFocusId } : {})} />
    </section>
  );
}

/**
 * The button that opens the sidebar as a drawer below 48rem (hidden from 48rem, where the sidebar
 * is always shown). Put it first in the header (`Header`'s `start`) of a shell with `sidebarDrawer`.
 * The native popover gives it Esc, a click outside to close, and focus return, without script.
 */
export function SidebarMenuButton({
  target = SIDEBAR_ID,
  t = en,
}: {
  target?: string;
  t?: Messages;
}) {
  return (
    <button
      type="button"
      // The skip link's target while the drawer is closed (PR-OH-15).
      id={target === SIDEBAR_ID ? MENU_BUTTON_ID : undefined}
      className="ibx-iconbutton ibx-menubutton"
      popoverTarget={target}
    >
      <svg
        className="ibx-menubutton__icon"
        viewBox="0 0 24 24"
        width="20"
        height="20"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M4 6h16M4 12h16M4 18h16"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <span className="ibx-visually-hidden">{t.t("ui.sidebar.menu")}</span>
    </button>
  );
}
