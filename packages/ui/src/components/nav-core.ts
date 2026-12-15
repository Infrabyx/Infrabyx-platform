// Navigation over one tree (PR-FBX-976; IPB-07-05, IPB-07-22; `IPB-UX-002`). A product builds one
// tree of module groups, modules and pages, filters it for the person (role, entitlement, simple
// mode) and hands the same tree to whichever variant it shows: the left sidebar with page tabs, the
// module switcher next to search, or grouped expandable sections. The seven-item ceiling counts the
// top level of the filtered tree, so a group counts once however many modules it holds.
// No "use client": the server renders from these helpers, and the client views run the same
// reducers for the menu button (WAI-ARIA APG menu button) and the tooltip (WCAG 2.2 SC 1.4.13).
import { IpbError } from "@infrabyx/contracts/errors";
import {
  catalogueWorkspaces,
  workspacesForRoles,
  type ProductRoleCatalogue,
} from "@infrabyx/contracts/roles";
import { MAX_TOP_LEVEL_NAV } from "./shell.js";

/** The top-level ceiling in simple mode (IPB-07-23). */
export const MAX_SIMPLE_NAV = 4;
/** Hover and focus delay before a tooltip shows, and the long-press time on touch (PR-FBX-976). */
export const TOOLTIP_DELAY_MS = 500;

/** A page of a module, shown as a page tab. */
export interface NavPage {
  id: string;
  label: string;
  href: string;
  /** One short line under the label, linked by `aria-describedby`. */
  hint?: string;
  current?: boolean;
}

/** A module: a link, and its pages when it has more than one. */
export interface NavModule extends NavPage {
  pages?: readonly NavPage[];
}

/** A group of modules. It counts once towards the ceiling. */
export interface NavGroup {
  id: string;
  label: string;
  hint?: string;
  modules: readonly NavModule[];
}

export type NavEntry = NavGroup | NavModule;
export type NavTree = readonly NavEntry[];

export const isNavGroup = (e: NavEntry): e is NavGroup => "modules" in e;

const NODE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/**
 * Keeps what `keep` allows and drops groups and modules left empty by it. A module whose pages are
 * all dropped is dropped only when it had pages; its own link stays otherwise.
 */
export function filterNavTree(
  tree: NavTree,
  keep: (node: NavGroup | NavModule | NavPage) => boolean,
): NavEntry[] {
  const mod = (m: NavModule): NavModule | null => {
    if (!keep(m)) return null;
    if (!m.pages) return m;
    const pages = m.pages.filter(keep);
    return pages.length ? { ...m, pages } : null;
  };
  const out: NavEntry[] = [];
  for (const e of tree) {
    if (isNavGroup(e)) {
      if (!keep(e)) continue;
      const modules = e.modules.map(mod).filter((m): m is NavModule => m !== null);
      if (modules.length) out.push({ ...e, modules });
    } else {
      const m = mod(e);
      if (m) out.push(m);
    }
  }
  return out;
}

/**
 * The tree a person holding `roles` sees under the product's role catalogue (Finbyx PR-FBX-945;
 * R1-D-463 §3.4). A group whose id is a workspace some catalogue role opens is kept only for a
 * person holding such a role together with its floor (`workspacesForRoles`); every other entry
 * stays as `keep` (default: everything) decides, as `filterNavTree` does. Groups left empty are
 * dropped. Showing a workspace grants nothing: the product's AUTHZ policy still decides each
 * screen and action.
 */
export function navForRoles(
  tree: NavTree,
  roles: readonly string[],
  catalogue: ProductRoleCatalogue,
  keep: (node: NavGroup | NavModule | NavPage) => boolean = () => true,
): NavEntry[] {
  const gated = catalogueWorkspaces(catalogue);
  const open = workspacesForRoles(roles, catalogue);
  return filterNavTree(tree, (node) => {
    if ("modules" in node && gated.has(node.id) && !open.has(node.id)) return false;
    return keep(node);
  });
}

/** The count the ceiling applies to: each group once, each ungrouped module once. */
export const topLevelCount = (tree: NavTree): number => tree.length;

/**
 * Refuses a tree over the ceiling (`IPB-UX-002`) or one whose ids repeat or cannot be used in an
 * `id` attribute (ids name the hint lines and the menu entries).
 */
export function assertNavTree(tree: NavTree, max: number = MAX_TOP_LEVEL_NAV): void {
  const n = topLevelCount(tree);
  if (n > max)
    throw new IpbError("IPB-UX-002", {
      detail: `${n} top-level nav entries (groups count once); at most ${max}`,
    });
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (!NODE_ID.test(id)) throw new TypeError(`nav id "${id}" is not a plain identifier`);
    if (seen.has(id)) throw new TypeError(`nav id "${id}" is used twice`);
    seen.add(id);
  };
  for (const e of tree) {
    visit(e.id);
    for (const m of isNavGroup(e) ? e.modules : [e]) {
      if (m !== e) visit(m.id);
      for (const p of m.pages ?? []) visit(p.id);
    }
  }
}

/** Every module of the tree in reading order, with its group when it has one. */
export function navModules(tree: NavTree): { group?: NavGroup; module: NavModule }[] {
  return tree.flatMap((e) =>
    isNavGroup(e) ? e.modules.map((module) => ({ group: e, module })) : [{ module: e }],
  );
}

/** The module the person is in: the current one, or the one holding the current page. */
export function currentNavModule(tree: NavTree): { group?: NavGroup; module: NavModule } | null {
  return (
    navModules(tree).find(({ module: m }) => m.current || (m.pages ?? []).some((p) => p.current)) ??
    null
  );
}

/** `aria-current` for a module link: `page` on the page itself, `true` when a page inside it is. */
export function moduleCurrent(m: NavModule): "page" | "true" | undefined {
  if (m.current) return "page";
  return (m.pages ?? []).some((p) => p.current) ? "true" : undefined;
}

export const navHintId = (prefix: string, nodeId: string) => `${prefix}-${nodeId}-hint`;

// ---- Menu button (WAI-ARIA APG) --------------------------------------------------------------

export interface MenuState {
  open: boolean;
  /** The highlighted entry, or -1. */
  active: number;
}
export interface MenuKeyResult {
  state: MenuState;
  /** Where focus goes: the button, or the active entry. */
  focus?: "button" | "item";
  /** Space on an entry follows it, as Enter does on a link. */
  activate?: boolean;
  /** Whether the view calls `preventDefault`. */
  handled: boolean;
}

export const MENU_CLOSED: MenuState = { open: false, active: -1 };

/** Keys on the button: Enter, Space and Down open on the first entry, Up on the last. */
export function menuButtonKey(state: MenuState, key: string, count: number): MenuKeyResult {
  if (count === 0) return { state, handled: false };
  if (key === "Enter" || key === " " || key === "ArrowDown")
    return { state: { open: true, active: 0 }, focus: "item", handled: true };
  if (key === "ArrowUp")
    return { state: { open: true, active: count - 1 }, focus: "item", handled: true };
  if (key === "Escape" && state.open) return { state: MENU_CLOSED, focus: "button", handled: true };
  return { state, handled: false };
}

/**
 * Keys inside the menu: arrows wrap, Home and End, Escape closes and returns focus to the button,
 * Tab closes and lets focus move on, Space follows the entry, and a letter moves to the next entry
 * that starts with it.
 */
export function menuKey(state: MenuState, key: string, labels: readonly string[]): MenuKeyResult {
  const n = labels.length;
  if (!state.open || n === 0) return { state, handled: false };
  const to = (active: number): MenuKeyResult => ({
    state: { open: true, active },
    focus: "item",
    handled: true,
  });
  switch (key) {
    case "ArrowDown":
      return to((state.active + 1 + n) % n);
    case "ArrowUp":
      return to((state.active - 1 + n) % n);
    case "Home":
      return to(0);
    case "End":
      return to(n - 1);
    case "Escape":
      return { state: MENU_CLOSED, focus: "button", handled: true };
    case "Tab":
      return { state: MENU_CLOSED, handled: false };
    case " ":
      return { state, activate: true, handled: true };
  }
  if ([...key].length === 1 && /\S/u.test(key)) {
    const k = key.toLocaleLowerCase();
    for (let i = 1; i <= n; i++) {
      const j = (state.active + i) % n;
      if (labels[j]!.trim().toLocaleLowerCase().startsWith(k)) return to(j);
    }
    return { state, handled: true };
  }
  return { state, handled: false };
}

// ---- Tooltip (WCAG 2.2 SC 1.4.13: dismissible, hoverable, persistent) -------------------------

export interface TooltipState {
  hover: boolean;
  focus: boolean;
  /** Touch: `pending` while the finger is down, `held` once the long press has fired. */
  press: "none" | "pending" | "held";
  /** Escape hides it until hover, focus and press have all ended. */
  dismissed: boolean;
  visible: boolean;
}
export type TooltipEvent =
  | "hover-start"
  | "hover-end"
  | "focus"
  | "blur"
  | "press-start"
  | "press-cancel"
  | "outside"
  | "escape"
  | "timer";

export const TOOLTIP_IDLE: TooltipState = {
  hover: false,
  focus: false,
  press: "none",
  dismissed: false,
  visible: false,
};

const wanted = (s: TooltipState) => (s.hover || s.focus || s.press !== "none") && !s.dismissed;

/**
 * One step of the tooltip. `schedule` asks the view to start the delay timer (the timer then sends
 * `timer`); `cancel` asks it to clear the timer. A tooltip never shows before the delay, stays while
 * the pointer is over the trigger or the tooltip, while the trigger has focus, or after a long press
 * until the next tap elsewhere; Escape hides it.
 */
export function tooltipStep(
  s: TooltipState,
  e: TooltipEvent,
): { state: TooltipState; effect?: "schedule" | "cancel" } {
  const n: TooltipState = { ...s };
  switch (e) {
    case "hover-start":
      n.hover = true;
      break;
    case "hover-end":
      n.hover = false;
      break;
    case "focus":
      n.focus = true;
      break;
    case "blur":
      n.focus = false;
      break;
    case "press-start":
      n.press = "pending";
      break;
    case "press-cancel":
      if (n.press === "pending") n.press = "none";
      break;
    case "outside":
      n.press = "none";
      break;
    case "escape":
      if (wanted(s)) n.dismissed = true;
      break;
    case "timer":
      if (n.press === "pending") n.press = "held";
      break;
  }
  if (!n.hover && !n.focus && n.press === "none") n.dismissed = false;
  const want = wanted(n);
  if (e === "timer") {
    n.visible = want;
    return { state: n };
  }
  if (!want) {
    n.visible = false;
    return wanted(s) && !s.visible ? { state: n, effect: "cancel" } : { state: n };
  }
  if (s.visible) return { state: n };
  // A new reason to show: start the timer unless one is already running for an earlier reason.
  if (!wanted(s) || e === "press-start") return { state: n, effect: "schedule" };
  return { state: n };
}
