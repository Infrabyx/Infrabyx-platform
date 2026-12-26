"use client";
// Keyboard and focus for the route-rendered overlays (Drawer, Sheet; R2c, R1-D-488) and focus
// return to the row that opened one. Both render nothing: they add behaviour to server markup.
//
// - `OverlayKeys`: when the overlay mounts, focus moves to its title (so a keyboard user lands in
//   it); Esc follows its close link, unless something inside a nested layer (an open popover, a
//   dialog, an expanded combobox or menu) takes the key first; on unmount (a client-side
//   navigation), focus returns to the element named by `returnFocusId`.
// - `TableRows`: for a table whose rows link to their records, after a full page load whose URL
//   ends in `#<id>` of an element inside the table (a drawer's close link carries the opener's
//   id), that element takes focus; and a click anywhere on a row that is not on a control follows
//   the row's link. The stylesheet stretches the link over its row, but a pinned first column
//   (`position: sticky`) keeps the stretch inside its own cell, so the click is handled here too.
// - `DrawerFocusOut`: the sidebar drawer (a native popover, R2c) closes when keyboard focus leaves
//   it (Tab past its last link or Shift+Tab before its first), and focus returns to the menu button
//   that opened it (FinbyxCl P14-B093). No focus trap: Tab still moves on, it just closes the drawer.
// - `DisclosureKeys`: an open `<details>` that lies over the page (a top-bar panel, the notification
//   centre, a site menu's entry) closes on Esc, on a press outside and when focus moves on
//   (PR-EQ-058, PR-UDF-150). Without script its own button still closes it.
import { useEffect } from "react";

/** The disclosures that lie over the page. */
const LAYERS =
  "details.ibx-panel[open], details.ibx-notify[open], details.ibx-sitenav__entry[open]";

// An entry left open in a phone menu that was closed since is not on the screen, and takes no Esc.
const layerOpen = () =>
  [...document.querySelectorAll(LAYERS)].some((d) => d.checkVisibility?.() ?? true);

function nestedLayerTakesEscape(target: EventTarget | null, layers = true): boolean {
  if (document.querySelector(":popover-open, dialog[open]") || (layers && layerOpen())) return true;
  const el = target instanceof Element ? target : null;
  return Boolean(el?.closest('[aria-expanded="true"], [role="combobox"], [role="listbox"]'));
}

export function OverlayKeys({
  containerId,
  titleId,
  returnFocusId,
}: {
  containerId: string;
  titleId: string;
  returnFocusId?: string;
}) {
  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!container.contains(document.activeElement)) {
      document.getElementById(titleId)?.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (nestedLayerTakesEscape(e.target)) return;
      const close = container.querySelector<HTMLAnchorElement>("[data-ibx-close]");
      if (!close) return;
      e.preventDefault();
      close.click();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (!returnFocusId) return;
      // A client-side navigation removed the overlay and kept the list: focus the opener.
      const active = document.activeElement;
      if (active === null || active === document.body || container.contains(active)) {
        document.getElementById(returnFocusId)?.focus();
      }
    };
  }, [containerId, titleId, returnFocusId]);
  return null;
}

/**
 * Closes the open `<details>` with the id `within`, or one inside the element with that id. After Esc
 * the focus is back on its button. Inside an open popover (a site's menu on a phone) the entries are
 * folds of a list, and the popover's own keys apply.
 */
export function DisclosureKeys({ within }: { within: string }) {
  useEffect(() => {
    const root = document.getElementById(within);
    if (!root) return;
    const opened = () => {
      const all =
        root instanceof HTMLDetailsElement ? [root] : [...root.querySelectorAll("details")];
      return all.find((d) => d.open && !d.closest(":popover-open"));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const d = opened();
      if (!d || nestedLayerTakesEscape(e.target, false)) return;
      e.preventDefault();
      const active = document.activeElement;
      const inside = active === null || active === document.body || d.contains(active);
      d.open = false;
      if (inside) d.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
    };
    const onOutside = (e: Event) => {
      const d = opened();
      if (d && e.target instanceof Node && !d.contains(e.target)) d.open = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onOutside, true);
    document.addEventListener("focusin", onOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onOutside, true);
      document.removeEventListener("focusin", onOutside);
    };
  }, [within]);
  return null;
}

function fragmentId(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return "";
  }
}

const CONTROL = "a, button, input, select, textarea, label, summary, [role=button], [tabindex]";

export function TableRows({ scope }: { scope: string }) {
  useEffect(() => {
    const table = document.getElementById(scope);
    if (!table) return;
    const wanted = fragmentId(window.location.hash);
    const el = wanted ? document.getElementById(wanted) : null;
    if (el && table.contains(el)) el.focus();
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      const row = target?.closest("tr.ibx-table__row--link");
      if (!row || !table.contains(row)) return;
      const hit = target!.closest(CONTROL);
      if (hit && row.contains(hit)) return;
      // A person selecting text in a cell is not opening the record.
      if (String(window.getSelection() ?? "").length > 0) return;
      const link = row.querySelector<HTMLAnchorElement>("a.ibx-table__rowlink");
      if (!link) return;
      link.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
        }),
      );
    };
    table.addEventListener("click", onClick);
    return () => table.removeEventListener("click", onClick);
  }, [scope]);
  return null;
}

/**
 * Close the popover `drawerId` once focus has left it for another element of the page, and put
 * focus on its menu button (the element with `popovertarget` naming it). Nothing happens while the
 * popover is closed (from 48rem the sidebar is always shown), when focus leaves the window, or when
 * a click outside has already closed it (the popover's own light dismiss). A screen that becomes wide
 * enough to show the content in its place, such as a turned tablet, closes the popover too: it would
 * stay above the page without a place of its own.
 */
export function DrawerFocusOut({ drawerId }: { drawerId: string }) {
  useEffect(() => {
    const drawer = document.getElementById(drawerId);
    if (!drawer || typeof drawer.hidePopover !== "function") return;
    const isOpen = () => drawer.matches(":popover-open");
    const selector = `[popovertarget="${CSS.escape(drawerId)}"]`;
    // The menu button or the tab bar's "More": focus goes back to the one that was pressed.
    let opener: HTMLElement | null = null;
    const onPress = (e: Event) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(selector) : null;
      if (el) opener = el;
    };
    const onFocusOut = (e: FocusEvent) => {
      const to = e.relatedTarget;
      if (!(to instanceof Node) || drawer.contains(to) || !isOpen()) return;
      // After the move has finished, so the browser's own focus step does not undo ours.
      setTimeout(() => {
        if (!isOpen() || drawer.contains(document.activeElement)) return;
        drawer.hidePopover();
        const back = opener?.isConnected ? opener : document.querySelector<HTMLElement>(selector);
        back?.focus({ preventScroll: true });
      }, 0);
    };
    // The menu button is shown only where the popover is one.
    const onResize = () => {
      const outside = [...document.querySelectorAll(selector)].filter((b) => !drawer.contains(b));
      if (isOpen() && outside.length && outside.every((b) => b.checkVisibility?.() === false))
        drawer.hidePopover();
    };
    drawer.addEventListener("focusout", onFocusOut);
    document.addEventListener("click", onPress, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      drawer.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("click", onPress, true);
    };
  }, [drawerId]);
  return null;
}

/**
 * The compact header's search sheet (R1-D-530), a native popover: when it opens, focus moves to its
 * search field, so a person types at once. Esc, a click outside and focus return to the search
 * button are the popover's own, without script.
 */
export function SheetFocus({ sheetId }: { sheetId: string }) {
  useEffect(() => {
    const sheet = document.getElementById(sheetId);
    if (!sheet) return;
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState !== "open") return;
      sheet.querySelector<HTMLElement>("input:not([type=hidden])")?.focus({ preventScroll: true });
    };
    sheet.addEventListener("toggle", onToggle);
    return () => sheet.removeEventListener("toggle", onToggle);
  }, [sheetId]);
  return null;
}
