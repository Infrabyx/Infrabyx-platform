// Arranging a page's sections by the person's own choices (PR-FBX-15 plan §6.3; R1-D-512): pinned
// first, then the rest in the person's order, hidden ones apart. The arrangement is kept per surface
// in `@infrabyx/config`'s `UiPreferences` (a product stores what `customiseSections` returns under a
// key such as `sections`). A section the page no longer has is dropped; a new one joins at the end.

/** One person's choices for a page's sections, as kept in `UiPreferences`. */
export interface SectionArrangement {
  /** Section ids in the person's order; ids not listed follow in the page's own order. */
  order?: readonly string[];
  /** Shown first, in this order. */
  pinned?: readonly string[];
  /** Not shown; listed under "Hidden sections" so they can be shown again. */
  hidden?: readonly string[];
}

export interface ArrangedSections<T> {
  pinned: T[];
  shown: T[];
  hidden: T[];
}

/** At most this many ids in each list; a page has fewer sections than that. */
export const MAX_ARRANGED_SECTIONS = 100;

/** The page's sections as the person arranged them; with no arrangement, the page's own order. */
export function arrangeSections<T extends { id: string }>(
  sections: readonly T[],
  pref?: SectionArrangement | null,
): ArrangedSections<T> {
  const byId = new Map(sections.map((s) => [s.id, s]));
  const known = (ids: readonly string[] | undefined) =>
    [...new Set(ids ?? [])].filter((id) => byId.has(id));
  const hidden = new Set(known(pref?.hidden));
  const pinnedIds = known(pref?.pinned).filter((id) => !hidden.has(id));
  const pinnedSet = new Set(pinnedIds);
  const ordered = [...known(pref?.order), ...sections.map((s) => s.id)];
  const rest = [...new Set(ordered)].filter((id) => !pinnedSet.has(id) && !hidden.has(id));
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)!);
  return {
    pinned: pick(pinnedIds),
    shown: pick(rest),
    hidden: sections.filter((s) => hidden.has(s.id)),
  };
}

/** What the Customise form posts: `pin:<id>`, `unpin:<id>`, `hide:<id>`, `show:<id>`, `up:<id>`, `down:<id>` or `reset`. */
export type CustomiseIntent = string;

/**
 * The arrangement after one Customise action, for the product to store. `up` and `down` move a
 * section one place among those shown with it (pinned among pinned, the rest among the rest).
 * An unknown action or section leaves it unchanged; `reset` returns the page's own order.
 */
export function customiseSections(
  sectionIds: readonly string[],
  pref: SectionArrangement | null | undefined,
  intent: CustomiseIntent,
): SectionArrangement {
  const current = arrangeSections(
    sectionIds.map((id) => ({ id })),
    pref,
  );
  let pinned = current.pinned.map((s) => s.id);
  let shown = current.shown.map((s) => s.id);
  let hidden = current.hidden.map((s) => s.id);
  if (intent === "reset") return {};
  const sep = intent.indexOf(":");
  const verb = sep < 0 ? intent : intent.slice(0, sep);
  const id = sep < 0 ? "" : intent.slice(sep + 1);
  if (!sectionIds.includes(id)) return normalise(pinned, shown, hidden);
  const drop = (ids: string[]) => ids.filter((x) => x !== id);
  switch (verb) {
    case "pin":
      if (!pinned.includes(id)) {
        pinned = [...pinned, id];
        shown = drop(shown);
        hidden = drop(hidden);
      }
      break;
    case "unpin":
      if (pinned.includes(id)) {
        pinned = drop(pinned);
        shown = [id, ...shown];
      }
      break;
    case "hide":
      if (!hidden.includes(id)) {
        pinned = drop(pinned);
        shown = drop(shown);
        hidden = [...hidden, id];
      }
      break;
    case "show":
      if (hidden.includes(id)) {
        hidden = drop(hidden);
        shown = [...shown, id];
      }
      break;
    case "up":
    case "down":
      pinned = move(pinned, id, verb);
      shown = move(shown, id, verb);
      break;
  }
  return normalise(pinned, shown, hidden);
}

function move(ids: string[], id: string, dir: "up" | "down"): string[] {
  const i = ids.indexOf(id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const out = [...ids];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

function normalise(pinned: string[], shown: string[], hidden: string[]): SectionArrangement {
  const cap = (ids: string[]) => ids.slice(0, MAX_ARRANGED_SECTIONS);
  return {
    order: cap(shown),
    ...(pinned.length ? { pinned: cap(pinned) } : {}),
    ...(hidden.length ? { hidden: cap(hidden) } : {}),
  };
}
