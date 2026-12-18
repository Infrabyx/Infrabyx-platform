"use client";
// Behaviour for the R3 confirmation dialog and toasts (R1-D-489). Both add to server markup.
//
// - `DialogKeys`: the server renders the confirmation as an open, non-modal `<dialog>` (so it works
//   without script); on mount it becomes modal (`showModal()`: focus is kept inside, the page behind
//   is inert, `::backdrop` dims it) and focus goes to the element marked `data-ibx-autofocus`
//   (Cancel for a destructive act). Esc follows the Cancel link; on unmount after a client-side
//   navigation, focus returns to `returnFocusId`.
// - `ToastView`: one toast. A live region present when the page loads is not announced, so after
//   hydration the message is re-inserted (a new key), which a screen reader announces. A success
//   toast closes itself after `timeout` ms unless the pointer or focus is on it; every toast can be
//   dismissed; an error toast never closes by itself.
import { useEffect, useRef, useState, type ReactNode } from "react";

export function DialogKeys({
  dialogId,
  returnFocusId,
}: {
  dialogId: string;
  returnFocusId?: string;
}) {
  useEffect(() => {
    const dialog = document.getElementById(dialogId);
    if (!(dialog instanceof HTMLDialogElement)) return;
    if (!dialog.matches(":modal")) {
      dialog.close();
      dialog.showModal();
    }
    dialog.querySelector<HTMLElement>("[data-ibx-autofocus]")?.focus();
    const onCancel = (e: Event) => {
      e.preventDefault();
      dialog.querySelector<HTMLAnchorElement>("[data-ibx-close]")?.click();
    };
    dialog.addEventListener("cancel", onCancel);
    return () => {
      dialog.removeEventListener("cancel", onCancel);
      if (!returnFocusId) return;
      const active = document.activeElement;
      if (active === null || active === document.body || dialog.contains(active)) {
        document.getElementById(returnFocusId)?.focus();
      }
    };
  }, [dialogId, returnFocusId]);
  return null;
}

export function ToastView({
  tone,
  icon,
  children,
  action,
  dismissLabel,
  timeout = 6000,
}: {
  tone: "success" | "error" | "info";
  icon: string;
  children: ReactNode;
  action?: ReactNode;
  dismissLabel: string;
  timeout?: number;
}) {
  const [hydrated, setHydrated] = useState(false);
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (tone === "error" || !open || !hydrated) return;
    const el = ref.current;
    let held = false;
    let timer = window.setTimeout(() => {
      if (!held) setOpen(false);
    }, timeout);
    const hold = () => {
      held = true;
      window.clearTimeout(timer);
    };
    const release = () => {
      if (el?.matches(":hover") || el?.contains(document.activeElement)) return;
      held = false;
      timer = window.setTimeout(() => setOpen(false), timeout);
    };
    el?.addEventListener("pointerenter", hold);
    el?.addEventListener("focusin", hold);
    el?.addEventListener("pointerleave", release);
    el?.addEventListener("focusout", release);
    return () => {
      window.clearTimeout(timer);
      el?.removeEventListener("pointerenter", hold);
      el?.removeEventListener("focusin", hold);
      el?.removeEventListener("pointerleave", release);
      el?.removeEventListener("focusout", release);
    };
  }, [tone, open, hydrated, timeout]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      className={`ibx-toast ibx-toast--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      <p className="ibx-toast__text" key={hydrated ? "live" : "ssr"}>
        <span className="ibx-toast__icon" aria-hidden="true">
          {icon}
        </span>
        {children}
      </p>
      {action ? <div className="ibx-toast__action">{action}</div> : null}
      {hydrated ? (
        <button
          type="button"
          className="ibx-iconbutton ibx-toast__dismiss"
          aria-label={dismissLabel}
          onClick={() => setOpen(false)}
        >
          <span aria-hidden="true">{"\u00d7"}</span>
        </button>
      ) : null}
    </div>
  );
}
