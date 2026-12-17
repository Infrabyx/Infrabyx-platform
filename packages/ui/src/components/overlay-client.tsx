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
import { useEffect } from "react";

function nestedLayerTakesEscape(target: EventTarget | null): boolean {
  if (document.querySelector(":popover-open, dialog[open]")) return true;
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
