"use client";
// The search fields' check in the browser (FinbyxCl PR-FBX-997; IPB-07-17, IPB-UX-003). `TopSearch`
// and `CommandPalette` are plain forms that POST the query, and the server refuses a protected
// identifier (Aadhaar, VID, PAN, card number) before any provider sees it. That still sent the
// identifier to the product's server, its logs and anything between. This runs the same
// `checkQuery` on submit: a refused identifier is cleared from the field and never sent; a query too
// short or too long is not sent either, and stays for the person to correct. The message is put in
// the field's own alert. It renders nothing; it adds behaviour to the server markup, so without
// script (or before the page has hydrated) the form posts as before and the server still refuses.
import { useEffect } from "react";
import { checkQuery } from "../search/index.js";

/** The refusal texts, already in the page's language (data, so a server wrapper may pass them). */
export interface SearchGuardText {
  refused: string;
  tooShort: string;
  tooLong: string;
}

export function SearchGuard({
  formId,
  inputId,
  errorId,
  text,
}: {
  formId: string;
  inputId: string;
  /** An element with `role="alert"` the field's `aria-describedby` names; empty when all is well. */
  errorId: string;
  text: SearchGuardText;
}) {
  const { refused, tooShort, tooLong } = text;
  useEffect(() => {
    const form = document.getElementById(formId);
    const input = document.getElementById(inputId);
    const error = document.getElementById(errorId);
    if (!(form instanceof HTMLFormElement) || !(input instanceof HTMLInputElement) || !error)
      return;
    const show = (message: string | undefined) => {
      error.textContent = message ?? "";
      if (message === undefined) input.removeAttribute("aria-invalid");
      else input.setAttribute("aria-invalid", "true");
    };
    const onSubmit = (e: SubmitEvent) => {
      const check = checkQuery(input.value);
      if (check.ok) {
        show(undefined);
        return;
      }
      // Capture phase, before any other handler: nothing else sees the submit.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (check.code === "IPB-UX-003") {
        input.value = "";
        show(refused);
      } else show(check.code === "too_short" ? tooShort : tooLong);
      input.focus();
    };
    const onInput = () => {
      if (input.hasAttribute("aria-invalid")) show(undefined);
    };
    form.addEventListener("submit", onSubmit, true);
    input.addEventListener("input", onInput);
    return () => {
      form.removeEventListener("submit", onSubmit, true);
      input.removeEventListener("input", onInput);
    };
  }, [formId, inputId, errorId, refused, tooShort, tooLong]);
  return null;
}
