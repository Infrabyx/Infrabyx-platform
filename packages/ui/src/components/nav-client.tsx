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
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
} from "react";
import { messages, type Messages } from "../i18n/messages.js";
import {
  currentNavModule,
  isNavGroup,
  MENU_CLOSED,
  menuButtonKey,
  menuKey,
  navHintId,
  TOOLTIP_DELAY_MS,
  TOOLTIP_IDLE,
  tooltipStep,
  type MenuKeyResult,
  type MenuState,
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
  t?: Messages;
}

/**
 * The module switcher's client menu: a menu button listing every module of the tree under its
 * group. Products render `ModuleSwitcher` (`nav.tsx`), which checks the tree first.
 */
export function ModuleSwitcherMenu({ tree, id = "module-switcher", t = en }: ModuleSwitcherProps) {
  const [state, setState] = useState<MenuState>(MENU_CLOSED);
  const [focusTo, setFocusTo] = useState<{ to: "button" | "item"; n: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLAnchorElement | null)[]>([]);
  const modules: NavModule[] = tree.flatMap((e) => (isNavGroup(e) ? e.modules : [e]));
  const labels = modules.map((m) => m.label);
  const current = currentNavModule(tree)?.module;
  const menuId = `${id}-menu`;
  const buttonId = `${id}-button`;

  useEffect(() => {
    if (!focusTo) return;
    if (focusTo.to === "button") button.current?.focus();
    else items.current[state.active]?.focus();
  }, [focusTo, state.active]);

  const apply = (r: MenuKeyResult, e: KeyboardEvent) => {
    if (r.handled) e.preventDefault();
    setState(r.state);
    if (r.focus) setFocusTo((f) => ({ to: r.focus!, n: (f?.n ?? 0) + 1 }));
    if (r.activate) items.current[r.state.active]?.click();
  };

  let index = 0;
  const entry = (m: NavModule) => {
    const i = index++;
    const hintId = m.hint ? navHintId(id, m.id) : undefined;
    return (
      <li key={m.id} role="none" className="ibx-switcher__entry">
        <a
          ref={(el) => {
            items.current[i] = el;
          }}
          role="menuitem"
          tabIndex={-1}
          className="ibx-switcher__item"
          href={m.href}
          aria-current={m === current ? "page" : undefined}
          aria-describedby={hintId}
        >
          {m.label}
        </a>
        {m.hint ? (
          <span className="ibx-nav-hint" id={hintId}>
            {m.hint}
          </span>
        ) : null}
      </li>
    );
  };

  return (
    <div
      className="ibx-switcher"
      onBlur={(e) => {
        if (state.open && !e.currentTarget.contains(e.relatedTarget as Node | null))
          setState(MENU_CLOSED);
      }}
    >
      <button
        ref={button}
        id={buttonId}
        type="button"
        className="ibx-button ibx-switcher__button"
        aria-haspopup="menu"
        aria-expanded={state.open}
        aria-controls={menuId}
        onClick={() => {
          if (state.open) setState(MENU_CLOSED);
          else {
            setState({ open: true, active: 0 });
            setFocusTo((f) => ({ to: "item", n: (f?.n ?? 0) + 1 }));
          }
        }}
        onKeyDown={(e) => {
          // Enter and Space also fire `click`; leave those to it.
          if (e.key === "Enter" || e.key === " ") return;
          apply(menuButtonKey(state, e.key, modules.length), e);
        }}
      >
        <span className="ibx-visually-hidden">{t.t("ui.nav.switch_module")}: </span>
        {current?.label ?? t.t("ui.nav.modules")}
      </button>
      <ul
        id={menuId}
        role="menu"
        aria-labelledby={buttonId}
        className="ibx-switcher__menu"
        hidden={!state.open}
        onKeyDown={(e) => apply(menuKey(state, e.key, labels), e)}
      >
        {tree.map((e) =>
          isNavGroup(e) ? (
            <li key={e.id} role="none" className="ibx-switcher__group">
              <span className="ibx-switcher__heading" id={`${id}-${e.id}-label`}>
                {e.label}
              </span>
              <ul role="group" aria-labelledby={`${id}-${e.id}-label`}>
                {e.modules.map(entry)}
              </ul>
            </li>
          ) : (
            entry(e)
          ),
        )}
      </ul>
    </div>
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

  const describedBy = [children.props["aria-describedby"], id].filter(Boolean).join(" ");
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
      {cloneElement(children, { "aria-describedby": describedBy })}
      <span role="tooltip" id={id} className="ibx-tooltip__bubble" hidden={!state.visible}>
        {content}
      </span>
    </span>
  );
}
