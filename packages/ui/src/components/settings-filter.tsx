"use client";
// The settings page's search as you type (PR-FBX-15 part (5), plan §6.1; R1-D-514). The page is
// server markup: a GET form whose `q` the server filters by. This adds the live part: as the person
// types, rows marked `data-ibx-search` that do not hold every typed word are hidden, the parts of
// the home page marked `data-ibx-hide-on-search` step aside for the results marked
// `data-ibx-show-on-search`, and the count is put in a status line. Nothing typed leaves the browser
// until the form is sent, and `SearchGuard` checks that send. Without script the form still works.
import { useEffect } from "react";

export function SettingsLiveFilter({
  inputId,
  scopeId,
  statusId,
  matches,
  matchesOne,
  none,
  settle = 0,
}: {
  inputId: string;
  /** The element holding the rows, the home parts and the results. */
  scopeId: string;
  /** An element with `role="status"`. */
  statusId: string;
  /** "{count} settings match", in the page's language. */
  matches: string;
  matchesOne: string;
  none: string;
  /** Milliseconds without typing before the count is announced (default: at once). */
  settle?: number;
}) {
  useEffect(() => {
    const input = document.getElementById(inputId);
    const scope = document.getElementById(scopeId);
    const status = document.getElementById(statusId);
    if (!(input instanceof HTMLInputElement) || !scope || !status) return;
    const all = (sel: string) => Array.from(scope.querySelectorAll<HTMLElement>(sel));
    let last: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const q = input.value.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
      if (q === last) return;
      last = q;
      clearTimeout(timer);
      // Under two characters is no search: the page as it is without one.
      if (q.length < 2) {
        for (const el of all("[data-ibx-search], [data-ibx-hide-on-search]")) el.hidden = false;
        for (const el of all("[data-ibx-show-on-search]")) el.hidden = true;
        status.textContent = "";
        return;
      }
      const words = q.split(" ");
      let count = 0;
      for (const el of all("[data-ibx-search]")) {
        const text = el.dataset.ibxSearch ?? "";
        const show = words.every((w) => text.includes(w));
        el.hidden = !show;
        if (show) count += 1;
      }
      for (const el of all("[data-ibx-hide-on-search]")) el.hidden = true;
      for (const el of all("[data-ibx-show-on-search]")) el.hidden = false;
      const text =
        count === 0 ? none : count === 1 ? matchesOne : matches.replace("{count}", String(count));
      if (settle > 0) timer = setTimeout(() => (status.textContent = text), settle);
      else status.textContent = text;
    };
    input.addEventListener("input", apply);
    if (input.value) apply();
    else last = "";
    return () => {
      clearTimeout(timer);
      input.removeEventListener("input", apply);
    };
  }, [inputId, scopeId, statusId, matches, matchesOne, none, settle]);
  return null;
}
