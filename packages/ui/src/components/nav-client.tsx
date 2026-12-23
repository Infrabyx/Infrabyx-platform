"use client";
// The module switcher and the tooltip (PR-FBX-976). The switcher is a WAI-ARIA APG menu button,
// placed by the header to the left of the search box: `aria-haspopup="menu"`, `aria-expanded`,
// arrows, Home/End and type-ahead inside, Escape closes and returns focus to the button. The
// tooltip shows after `TOOLTIP_DELAY_MS` on hover or focus and after a long press on touch, and
// meets WCAG 2.2 SC 1.4.13: Escape dismisses it, the pointer can move onto it, and it stays until
// hover, focus or the long press ends. The text is always in the accessibility tree through the
// trigger's `aria-describedby`, shown or not. The logic is in `nav-core.ts`. No inline styles:
// both pop-ups are placed by the stylesheet and shown with the `hidden` attribute.
// Nothing here may reach `@infrabyx/contracts` (PR-FBX-96): the tree is checked (`IPB-UX-002`) by
// the server wrapper `ModuleSwitcher` in `nav.tsx` before this menu renders, and the client size
// test (`client-size.test.ts`) fails if this module's graph reaches the error catalogue or `zod`.
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
} from "react";
import { messages, messagesFrom, type Messages, type MessagesData } from "../i18n/messages.js";
import { LinkMenu, type LinkMenuItem, type LinkMenuSection } from "./link-menu.js";
import { NavLabel } from "./nav-label.js";
import {
  currentNavModule,
  isNavGroup,
  TOOLTIP_DELAY_MS,
  TOOLTIP_IDLE,
  tooltipStep,
  type NavModule,
  type NavTree,
  type TooltipEvent,
  type TooltipState,
} from "./nav-core.js";

const en = messages("en-IN");

export interface ModuleSwitcherProps {
  tree: NavTree;
  /** Prefix for the element ids. */
  id?: string;
  /** The ceiling `ModuleSwitcher` checks the tree against on the server: 7, or 4 in simple mode. */
  max?: number;
  /**
   * The translator. `ModuleSwitcher` (server) sends its templates to the client menu as `strings`,
   * never the function, which Next.js refuses (PR-FBX-991); a client component may pass `t`.
   */
  t?: Messages;
  /** The templates the menu reads, as plain data (`messagesData(t, MODULE_SWITCHER_KEYS)`). */
  strings?: MessagesData;
}

/**
 * The module switcher's client menu: a menu button listing every module of the tree under its
 * group. Products render `ModuleSwitcher` (`nav.tsx`), which checks the tree first. The button
 * shows the current module's icon, when it has one, before its label.
 */
export function ModuleSwitcherMenu({
  tree,
  id = "module-switcher",
  t: given,
  strings,
}: ModuleSwitcherProps) {
  const t = given ?? (strings ? messagesFrom(strings) : en);
  const current = currentNavModule(tree)?.module;
  const item = (m: NavModule): LinkMenuItem => ({
    id: m.id,
    label: m.label,
    href: m.href,
    hint: m.hint,
    icon: m.icon,
    count: m.count,
    newTab: m.newTab,
    current: m === current,
  });
  let loose = 0;
  const sections: LinkMenuSection[] = tree.map((e) =>
    isNavGroup(e)
      ? { id: e.id, label: e.label, items: e.modules.map(item) }
      : { id: `loose-${loose++}`, items: [item(e)] },
  );
  return (
    <LinkMenu
      id={id}
      sections={sections}
      variant="ibx-switcher--modules"
      t={t}
      button={
        <>
          <span className="ibx-visually-hidden">{t.t("ui.nav.switch_module")}: </span>
          {current ? (
            <NavLabel label={current.label} icon={current.icon} t={t} />
          ) : (
            t.t("ui.nav.modules")
          )}
        </>
      }
    />
  );
}

export interface TooltipProps {
  /** The tooltip's text. Short: a tooltip never holds the only copy of something a person needs. */
  content: string;
  /** One focusable element (a button or link); it gets `aria-describedby`. */
  children: ReactElement<{ "aria-describedby"?: string }>;
}

/** A tooltip on one focusable element. */
export function Tooltip({ content, children }: TooltipProps) {
  const id = useId();
  const [state, setState] = useState<TooltipState>(TOOLTIP_IDLE);
  const stateRef = useRef(state);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wrap = useRef<HTMLSpanElement>(null);

  const send = (e: TooltipEvent) => {
    const r = tooltipStep(stateRef.current, e);
    stateRef.current = r.state;
    setState(r.state);
    if (r.effect) clearTimeout(timer.current);
    if (r.effect === "schedule") timer.current = setTimeout(() => send("timer"), TOOLTIP_DELAY_MS);
  };

  useEffect(() => () => clearTimeout(timer.current), []);
  // After a long press the tooltip stays until the next tap elsewhere.
  useEffect(() => {
    if (state.press !== "held") return;
    const onDown = (e: globalThis.PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) send("outside");
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [state.press]);

  // Under `next dev` a child rendered by a server component can arrive as a lazy reference, not an
  // element, so it has no props to clone (PR-FBX-995 (a)). It is then rendered as it is and the
  // description is linked on the element once mounted.
  const element = isValidElement(children) ? children : null;
  const describedBy = [element?.props["aria-describedby"], id].filter(Boolean).join(" ");
  useEffect(() => {
    if (element) return;
    const target = wrap.current?.firstElementChild;
    if (!target || target.getAttribute("role") === "tooltip") return;
    const ids = (target.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
    if (!ids.includes(id)) target.setAttribute("aria-describedby", [...ids, id].join(" "));
  }, [element, id]);
  const isTouch = (e: PointerEvent) => e.pointerType === "touch";
  return (
    <span
      ref={wrap}
      className="ibx-tooltip"
      onPointerEnter={(e) => !isTouch(e) && send("hover-start")}
      onPointerLeave={(e) => !isTouch(e) && send("hover-end")}
      onPointerDown={(e) => isTouch(e) && send("press-start")}
      onPointerUp={(e) => isTouch(e) && send("press-cancel")}
      onPointerCancel={(e) => isTouch(e) && send("press-cancel")}
      onContextMenu={(e) => {
        if (stateRef.current.press !== "none") e.preventDefault();
      }}
      onFocus={() => send("focus")}
      onBlur={() => send("blur")}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Only a shown tooltip takes Escape; otherwise it still reaches a dialog or menu around it.
        if (stateRef.current.visible) e.stopPropagation();
        send("escape");
      }}
    >
      {element ? cloneElement(element, { "aria-describedby": describedBy }) : children}
      <span role="tooltip" id={id} className="ibx-tooltip__bubble" hidden={!state.visible}>
        {content}
      </span>
    </span>
  );
}
