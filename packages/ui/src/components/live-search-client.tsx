"use client";
// The typing half of `FilterBar` and `TypeAheadList` (plan §7.3; IPB-07-17, IPB-UX-003). Behaviour
// only: it renders nothing and works on the server's markup.
//
// The check is `TopSearch`'s (`searchRefusal`, R1-D-497). Searching as the person types needs more:
// - a protected identifier is cleared at once when it is pasted or is a PAN, and otherwise on Enter,
//   on leaving the field, or after a pause. Not on its twelfth digit: a 14-digit loan account number
//   passes through twelve digits on the way;
// - text that may be the start of one is never sent by a pause (`isPartialIdentifier`), and after a
//   refusal neither are further digits, which may be the rest of it.
//
// The navigation is the product's: `LiveSearchField` raises a cancelable event on the form, and
// `FilterBarNavigate` answers it with the router's `replace`. If nothing answers, typing sends nothing
// and Enter submits the form.
import { useEffect, useRef } from "react";
import { searchRefusal, type SearchRefusal } from "@infrabyx/contracts/search-refusal";
import { LIVE_MIN_LENGTH, NAVIGATE_EVENT, isPartialIdentifier } from "./search-typing.js";

const PAUSE_MS = 350;
const CLEAR_MS = 1500;

/** The texts, already in the page's language. */
export interface LiveSearchText {
  refused: string;
  /** For a GSTIN that holds a person's PAN; without it `refused` is shown. */
  refusedGstin?: string;
  tooLong: string;
  pressEnter: string;
}

export function LiveSearchField({
  formId,
  inputId,
  value,
  text,
}: {
  formId: string;
  /** The alert is `${inputId}-error` and the polite note `${inputId}-note`. */
  inputId: string;
  /** The search text the server rendered the page for. */
  value: string;
  text: LiveSearchText;
}) {
  const { refused, tooLong, pressEnter } = text;
  const refusedGstin = text.refusedGstin ?? refused;
  /** What the URL holds, and what was sent and has not come back as `value` yet. */
  const url = useRef({ now: value, sent: new Set<string>() });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // A soft navigation (the back button, a chip) changes `value` and leaves the field as it was.
  useEffect(() => {
    const u = url.current;
    if (u.now === value) {
      u.sent.clear();
      return;
    }
    // The answer to an earlier search, overtaken by a later one.
    if (u.sent.delete(value)) return;
    u.now = value;
    const input = document.getElementById(inputId);
    if (input instanceof HTMLInputElement) input.value = value;
  }, [inputId, value]);

  useEffect(() => {
    const form = document.getElementById(formId);
    const input = document.getElementById(inputId);
    const error = document.getElementById(`${inputId}-error`);
    const note = document.getElementById(`${inputId}-note`);
    if (!(form instanceof HTMLFormElement) || !(input instanceof HTMLInputElement)) return;
    if (!error || !note) return;
    let clearing = false;
    let afterRefusal = false;
    const stop = () => clearTimeout(timer.current);
    const show = (message: string) => {
      error.textContent = message;
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    };
    const isLive = () => form.dataset["ibxLive"] !== undefined;

    /** Asks the product to go to the form's address; false when nothing answered. */
    const send = (): boolean => {
      const q = input.value.trim();
      if (q === url.current.now) return isLive();
      const params = new URLSearchParams();
      for (const [k, v] of new FormData(form)) {
        const s = k === input.name ? q : v;
        if (typeof s === "string" && s) params.append(k, s);
      }
      const action = form.getAttribute("action") ?? "";
      const href = params.size ? `${action}?${params.toString()}` : action;
      const answered = !form.dispatchEvent(
        new CustomEvent(NAVIGATE_EVENT, { cancelable: true, detail: { href } }),
      );
      if (answered) {
        url.current.now = q;
        url.current.sent.add(q);
      }
      return answered;
    };

    const refuse = (why: SearchRefusal) => {
      stop();
      afterRefusal = true;
      note.textContent = "";
      clearing = true;
      input.value = "";
      // Whatever else follows the field (the type-ahead's rows) sees it empty.
      input.dispatchEvent(new Event("input", { bubbles: true }));
      clearing = false;
      show(why.messageKey === "ui.search.refused_gstin" ? refusedGstin : refused);
      if (isLive()) send();
    };

    const onInput = (e?: Event) => {
      if (clearing || (e instanceof InputEvent && e.isComposing)) return;
      stop();
      if (input.hasAttribute("aria-invalid")) show("");
      note.textContent = "";
      const q = input.value.trim();
      const found = searchRefusal(q);
      if (found) {
        const pasted = e instanceof InputEvent && /^insertFrom/.test(e.inputType);
        if (pasted || found.patternClass === "pan_pattern") refuse(found);
        else timer.current = setTimeout(() => refuse(found), CLEAR_MS);
        return;
      }
      if (!isLive()) return;
      if (afterRefusal && /[^\p{Nd}\s-]/u.test(q)) afterRefusal = false;
      if (q && (isPartialIdentifier(q) || afterRefusal)) {
        note.textContent = pressEnter;
        return;
      }
      if (q && q.length < LIVE_MIN_LENGTH) return;
      timer.current = setTimeout(send, PAUSE_MS);
    };

    const onSubmit = (e: SubmitEvent) => {
      stop();
      const halt = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      const found = searchRefusal(input.value);
      if (found) {
        halt();
        refuse(found);
        input.focus();
      } else if (input.value.length > input.maxLength) {
        halt();
        show(tooLong);
      } else {
        note.textContent = "";
        if (send()) halt();
      }
    };
    const onBlur = () => {
      const found = searchRefusal(input.value);
      if (found) refuse(found);
    };
    // A chip is followed: the search that was waiting must not replace it.
    const bar = form.closest(".ibx-filterbar");
    const onClick = (e: Event) => {
      if (e.target instanceof Element && e.target.closest("a")) stop();
    };

    // The full check decides from here; the pattern is for a browser without script.
    form.noValidate = true;
    form.addEventListener("submit", onSubmit, true);
    input.addEventListener("input", onInput);
    input.addEventListener("compositionend", onInput);
    input.addEventListener("blur", onBlur);
    bar?.addEventListener("click", onClick);
    // Typed before the script ran.
    if (input.value.trim() !== url.current.now) onInput();
    return () => {
      stop();
      form.noValidate = false;
      form.removeEventListener("submit", onSubmit, true);
      input.removeEventListener("input", onInput);
      input.removeEventListener("compositionend", onInput);
      input.removeEventListener("blur", onBlur);
      bar?.removeEventListener("click", onClick);
    };
  }, [formId, inputId, refused, refusedGstin, tooLong, pressEnter]);
  return null;
}

/**
 * Makes a `FilterBar` search as the person types. The product renders it from its own client
 * component, because the navigation is a function and cannot cross from the server:
 *
 * ```tsx
 * "use client";
 * export function LoansNavigate() {
 *   const router = useRouter();
 *   return <FilterBarNavigate id="loans" navigate={(href) => router.replace(href, { scroll: false })} />;
 * }
 * ```
 */
export function FilterBarNavigate({
  id,
  navigate,
}: {
  /** The `FilterBar`'s id. */
  id: string;
  /** Goes to `href` in place: the page keeps its scroll and the field its focus. */
  navigate: (href: string) => void;
}) {
  const go = useRef(navigate);
  useEffect(() => {
    go.current = navigate;
  });
  useEffect(() => {
    const form = document.getElementById(`${id}-form`);
    if (!form) return;
    const onNavigate = (e: Event) => {
      e.preventDefault();
      go.current((e as CustomEvent<{ href: string }>).detail.href);
    };
    form.dataset["ibxLive"] = "";
    form.addEventListener(NAVIGATE_EVENT, onNavigate);
    return () => {
      delete form.dataset["ibxLive"];
      form.removeEventListener(NAVIGATE_EVENT, onNavigate);
    };
  }, [id]);
  return null;
}
