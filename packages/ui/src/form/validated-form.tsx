"use client";
// Inline validation with an error summary (FinbyxCl PR-FBX-988 R2b; R1-D-487; the product's modern
// UI/UX standard §5; IPB-06 SC 3.3.1, 3.3.3, 4.1.3). A progressive enhancement of a server form:
// without script the form posts and the server's errors come back in the summary and under each
// field. With script:
// - a field the person has changed is checked when they leave it (the browser's own constraint
//   check: `required`, `pattern`, `minlength`, `type`, and a field's own `setCustomValidity`), and
//   its error line under the label is filled or cleared, with `aria-invalid` and `aria-describedby`;
// - on submit every field is checked; if any fails, nothing is posted, the summary at the top lists
//   each error as a link to its field, and focus moves to the summary;
// - a summary the server rendered gets focus when the page loads;
// - nothing the person typed is ever cleared.
// Messages come from each field's `data-msg-*` attributes (`Field`'s `validation`), so no function
// crosses from the server. The summary's strings come in as props.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

export interface SummaryError {
  fieldId: string;
  message: string;
}

export interface ValidatedFormViewProps {
  id: string;
  action?: string;
  method?: "get" | "post";
  /** The summary's heading ("There is a problem"). */
  summaryTitle: string;
  /** Errors the server found on the last post, in the order of the fields. */
  errors?: readonly SummaryError[];
  children: ReactNode;
}

const FLAGS = [
  ["valueMissing", "data-msg-value-missing"],
  ["typeMismatch", "data-msg-type-mismatch"],
  ["patternMismatch", "data-msg-pattern-mismatch"],
  ["tooShort", "data-msg-too-short"],
  ["tooLong", "data-msg-too-long"],
  ["rangeUnderflow", "data-msg-range-underflow"],
  ["rangeOverflow", "data-msg-range-overflow"],
] as const;

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const isControl = (el: EventTarget | null): el is Control =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLSelectElement ||
  el instanceof HTMLTextAreaElement;

/** The message for a failed check: the field's own for the flag, its fallback, then the browser's. */
export function messageFor(el: Control): string | undefined {
  if (!el.willValidate || el.validity.valid) return undefined;
  if (el.validity.customError) return el.validationMessage;
  for (const [flag, attr] of FLAGS)
    if (el.validity[flag])
      return el.getAttribute(attr) ?? el.getAttribute("data-msg-invalid") ?? el.validationMessage;
  return el.getAttribute("data-msg-invalid") ?? el.validationMessage;
}

/** Fill or clear a field's error line; returns the message shown, if any. */
function show(el: Control): string | undefined {
  const message = messageFor(el);
  const line = document.getElementById(`${el.id}-error`);
  const field = el.closest(".ibx-field, .ibx-check");
  const described = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  const errorId = `${el.id}-error`;
  if (message) {
    el.setAttribute("aria-invalid", "true");
    if (line) {
      line.textContent = message;
      line.hidden = false;
      if (!described.includes(errorId)) described.push(errorId);
    }
    field?.classList.add("ibx-field--error");
  } else {
    el.removeAttribute("aria-invalid");
    if (line) {
      line.textContent = "";
      line.hidden = true;
    }
    const i = described.indexOf(errorId);
    if (i >= 0) described.splice(i, 1);
    field?.classList.remove("ibx-field--error");
  }
  if (described.length) el.setAttribute("aria-describedby", described.join(" "));
  else el.removeAttribute("aria-describedby");
  return message;
}

export function ValidatedFormView({
  id,
  action,
  method = "post",
  summaryTitle,
  errors = [],
  children,
}: ValidatedFormViewProps) {
  const [summary, setSummary] = useState<readonly SummaryError[]>(errors);
  const summaryRef = useRef<HTMLDivElement>(null);
  const dirty = useRef(new Set<string>());
  const focusSummary = useRef(errors.length > 0);

  useEffect(() => {
    if (!focusSummary.current) return;
    focusSummary.current = false;
    summaryRef.current?.focus();
  }, [summary]);

  const onInput = (e: FormEvent<HTMLFormElement>) => {
    if (isControl(e.target) && e.target.id) dirty.current.add(e.target.id);
  };

  const onBlur = (e: FormEvent<HTMLFormElement>) => {
    const el = e.target;
    if (!isControl(el) || !el.id) return;
    // Only a field the person changed, or one already showing an error, is checked on leaving it.
    if (!dirty.current.has(el.id) && el.getAttribute("aria-invalid") !== "true") return;
    const message = show(el);
    // Keep the summary in step with fixes made after a failed submit.
    setSummary((s) => {
      if (!s.length) return s;
      const rest = s.filter((x) => x.fieldId !== el.id);
      const at = s.findIndex((x) => x.fieldId === el.id);
      if (!message) return rest;
      const next = [...rest];
      next.splice(at < 0 ? next.length : at, 0, { fieldId: el.id, message });
      return next;
    });
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const found: SummaryError[] = [];
    for (const el of Array.from(e.currentTarget.elements)) {
      if (!isControl(el) || !el.id) continue;
      const message = show(el);
      if (message) found.push({ fieldId: el.id, message });
    }
    if (!found.length) return;
    e.preventDefault();
    focusSummary.current = true;
    setSummary(found);
  };

  return (
    <form
      id={id}
      action={action}
      method={method}
      noValidate
      onInput={onInput}
      onBlur={onBlur}
      onSubmit={onSubmit}
    >
      <div
        ref={summaryRef}
        className="ibx-error-summary"
        role="alert"
        tabIndex={-1}
        id={`${id}-summary`}
        aria-labelledby={`${id}-summary-title`}
        hidden={summary.length === 0}
      >
        <h2 className="ibx-error-summary__title" id={`${id}-summary-title`}>
          {summaryTitle}
        </h2>
        <ul>
          {summary.map((x) => (
            <li key={x.fieldId}>
              <a
                href={`#${x.fieldId}`}
                onClick={(ev) => {
                  const el = document.getElementById(x.fieldId);
                  if (!el) return;
                  ev.preventDefault();
                  el.scrollIntoView({ block: "center" });
                  el.focus();
                }}
              >
                {x.message}
              </a>
            </li>
          ))}
        </ul>
      </div>
      {children}
    </form>
  );
}
