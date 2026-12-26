"use client";
// A menu button of links (WAI-ARIA APG menu button; R1-D-480): the module switcher, the Create menu
// and the account menu share this one client view and the reducers in `nav-core.ts`.
// `aria-haspopup="menu"`, `aria-expanded`; Enter, Space and Down open on the first entry, Up on the
// last; arrows wrap; Home, End and first-letter type-ahead; Escape closes and returns focus to the
// button; Tab closes; Space follows an entry. Entries are links, so each goes to its own address;
// one that changes something (sign out) posts a form (PR-LD-35).
// Nothing here may reach `@infrabyx/contracts` (PR-FBX-96; the client size test enforces it). No
// inline styles: the menu is placed by the stylesheet and shown with the `hidden` attribute.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { messages, messagesFrom, type Messages, type MessagesData } from "../i18n/messages.js";
import {
  MENU_CLOSED,
  menuButtonKey,
  menuKey,
  navHintId,
  type MenuKeyResult,
  type MenuState,
} from "./nav-core.js";
import { NavLabel, newTabLink } from "./nav-label.js";

const en = messages("en-IN");

export interface LinkMenuItem {
  id: string;
  label: string;
  href: string;
  /** One short line under the label, linked by `aria-describedby`. */
  hint?: string | undefined;
  /** Decorative. */
  icon?: ReactNode | undefined;
  count?: number | undefined;
  /** Opens another website: a new tab, with a mark and the words saying so (PR-EQ-048). */
  newTab?: boolean | undefined;
  /** `aria-current="page"`. */
  current?: boolean | undefined;
}

/** An entry that posts a form, such as "Sign out" (PR-LD-35). */
export interface LinkMenuFormItem {
  id: string;
  label: string;
  /** Where the form posts, and its hidden fields (the form's token). */
  form: { action: string; fields?: Readonly<Record<string, string>> | undefined };
  hint?: string | undefined;
  /** Decorative. */
  icon?: ReactNode | undefined;
}

export interface LinkMenuSection {
  id: string;
  /** A heading over the section's entries (a labelled group). */
  label?: string | undefined;
  items: readonly (LinkMenuItem | LinkMenuFormItem)[];
}

export interface LinkMenuProps {
  /** Prefix for the element ids. */
  id: string;
  sections: readonly LinkMenuSection[];
  /** The button's content; it must give the button its accessible name. */
  button: ReactNode;
  /** A modifier class on the root (`ibx-switcher--create`, `ibx-switcher--account` …). */
  variant?: string | undefined;
  /**
   * The translator, from a client component only. A server component passes `strings` instead
   * (`messagesData(t, LINK_MENU_KEYS)`, from `nav-core.ts`): Next.js refuses a function from a server component
   * (PR-FBX-991).
   */
  t?: Messages | undefined;
  /** The templates the menu reads, as plain data; used when `t` is not given. */
  strings?: MessagesData | undefined;
}

export function LinkMenu({
  id,
  sections,
  button: buttonContent,
  variant,
  t: given,
  strings,
}: LinkMenuProps) {
  const t = given ?? (strings ? messagesFrom(strings) : en);
  const [state, setState] = useState<MenuState>(MENU_CLOSED);
  const [focusTo, setFocusTo] = useState<{ to: "button" | "item"; n: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLElement | null)[]>([]);
  const all = sections.flatMap((s) => s.items);
  const labels = all.map((m) => m.label);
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
  const entry = (m: LinkMenuItem | LinkMenuFormItem) => {
    const i = index++;
    const hintId = m.hint ? navHintId(id, m.id) : undefined;
    const item = {
      ref: (el: HTMLElement | null) => {
        items.current[i] = el;
      },
      role: "menuitem",
      tabIndex: -1,
      className: "ibx-switcher__item",
    };
    return (
      <li key={m.id} role="none" className="ibx-switcher__entry">
        {"form" in m ? (
          <form method="post" action={m.form.action} role="none" className="ibx-switcher__form">
            {Object.entries(m.form.fields ?? {}).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <button type="submit" {...item} aria-describedby={hintId}>
              <NavLabel label={m.label} icon={m.icon} t={t} />
            </button>
          </form>
        ) : (
          <a
            {...item}
            href={m.href}
            aria-current={m.current ? "page" : undefined}
            aria-describedby={hintId}
            {...newTabLink(m.newTab)}
          >
            <NavLabel label={m.label} icon={m.icon} count={m.count} t={t} newTab={m.newTab} />
          </a>
        )}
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
      className={variant ? `ibx-switcher ${variant}` : "ibx-switcher"}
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
          apply(menuButtonKey(state, e.key, all.length), e);
        }}
      >
        {buttonContent}
      </button>
      <ul
        id={menuId}
        role="menu"
        aria-labelledby={buttonId}
        className="ibx-switcher__menu"
        hidden={!state.open}
        onKeyDown={(e) => apply(menuKey(state, e.key, labels), e)}
      >
        {sections.map((s) =>
          s.label ? (
            <li key={s.id} role="none" className="ibx-switcher__group">
              <span className="ibx-switcher__heading" id={`${id}-${s.id}-label`}>
                {s.label}
              </span>
              <ul role="group" aria-labelledby={`${id}-${s.id}-label`}>
                {s.items.map(entry)}
              </ul>
            </li>
          ) : (
            s.items.map(entry)
          ),
        )}
      </ul>
    </div>
  );
}
