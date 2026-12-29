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
// - a button with `formNoValidate` ("Back") posts without that check (PR-OH-27); the server still
//   checks what it stores;
// - a summary the server rendered gets focus when the page loads;
// - a radio or checkbox group is one field (PR-FBX-1001): its server error may name the group's name,
//   its fieldset or a wrapper around it, and clears everywhere as soon as a choice changes;
// - a required card group and a date picker are checked too, and a date typed in part is refused
//   (PR-EQ-020, PR-OH-20);
// - a check a press causes waits until the press ends, so an error line that goes away never moves
//   the button from under it (PR-EQ-026 (2), PR-OH-21);
// - nothing the person typed is ever cleared.
// Messages come from each field's `data-msg-*` attributes (`Field`'s `validation`), so no function
// crosses from the server. The summary's strings come in as props.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { checkFields, show, type SummaryError } from "./check.js";
import { CHECKS_ATTR, FIXED_EVENT, focusTarget, skipsChecks, WIDGET_ATTR } from "./picker.js";
import { afterPress, watchPresses } from "./press.js";
import {
  clearGroup,
  groupNamed,
  groupOf,
  isControl,
  namesGroup,
  type Control,
} from "./validity.js";

export type { SummaryError } from "./check.js";

export interface ValidatedFormViewProps {
  id: string;
  action?: string;
  method?: "get" | "post";
  encType?: "application/x-www-form-urlencoded" | "multipart/form-data";
  /** The summary's heading ("There is a problem"). */
  summaryTitle: string;
  /** Errors the server found on the last post, in the order of the fields. */
  errors?: readonly SummaryError[];
  children: ReactNode;
}

const without = (s: readonly SummaryError[], fieldId: string) =>
  s.filter((x) => x.fieldId !== fieldId);

export function ValidatedFormView({
  id,
  action,
  method = "post",
  encType,
  summaryTitle,
  errors = [],
  children,
}: ValidatedFormViewProps) {
  const [summary, setSummary] = useState<readonly SummaryError[]>(errors);
  const summaryRef = useRef<HTMLDivElement>(null);
  const dirty = useRef(new Set<string>());
  const focusSummary = useRef(errors.length > 0);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    watchPresses();
    const form = formRef.current;
    if (!form) return;
    form.setAttribute(CHECKS_ATTR, "");
    const fixed = (e: Event) => {
      const from = e.target;
      if (!(from instanceof Element)) return;
      const id = from.getAttribute(WIDGET_ATTR);
      if (id) return setSummary((s) => (s.some((x) => x.fieldId === id) ? without(s, id) : s));
      // A row that is being taken away (`FieldRows`): its fields' errors go with it. They are named
      // now, while the row is still on the page.
      const gone = new Set(Array.from(from.querySelectorAll("[id]"), (x) => x.id));
      setSummary((s) =>
        s.some((x) => gone.has(x.fieldId)) ? s.filter((x) => !gone.has(x.fieldId)) : s,
      );
    };
    form.addEventListener(FIXED_EVENT, fixed);
    return () => form.removeEventListener(FIXED_EVENT, fixed);
  }, []);

  useEffect(() => {
    if (!focusSummary.current) return;
    focusSummary.current = false;
    summaryRef.current?.focus();
  }, [summary]);

  const onInput = (e: FormEvent<HTMLFormElement>) => {
    if (isControl(e.target) && e.target.id) dirty.current.add(e.target.id);
  };

  // A group's error belongs to the group, not to the choice that was clicked, so leaving a control
  // never matched it. The server found it; any change answers it until the next post.
  const onChange = (e: FormEvent<HTMLFormElement>) => {
    const form = e.currentTarget;
    const g = groupOf(e.target, form);
    if (!g) return;
    clearGroup(g);
    setSummary((s) => {
      const rest = s.filter((x) => !namesGroup(x.fieldId, g, form));
      return rest.length === s.length ? s : rest;
    });
  };

  const onBlur = (e: FormEvent<HTMLFormElement>) => {
    const el = e.target;
    if (!isControl(el) || !el.id) return;
    // Only a field the person changed, or one already showing an error, is checked on leaving it.
    if (!dirty.current.has(el.id) && el.getAttribute("aria-invalid") !== "true") return;
    afterPress(() => el.isConnected && leave(el));
  };

  const leave = (el: Control) => {
    const message = show(el);
    // Keep the summary in step with fixes made after a failed submit.
    setSummary((s) => {
      if (!s.length) return s;
      const rest = without(s, el.id);
      const at = s.findIndex((x) => x.fieldId === el.id);
      if (!message) return rest;
      const next = [...rest];
      next.splice(at < 0 ? next.length : at, 0, { fieldId: el.id, message });
      return next;
    });
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    // "Back" in a form of several steps: the button leaves the check out, as in the browser.
    if (skipsChecks(e.nativeEvent as SubmitEvent)) return;
    const found = checkFields(e.currentTarget);
    if (!found.length) return;
    e.preventDefault();
    focusSummary.current = true;
    setSummary(found);
  };

  return (
    <form
      ref={formRef}
      id={id}
      action={action}
      method={method}
      encType={encType}
      noValidate
      onInput={onInput}
      onChange={onChange}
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
                  const form = ev.currentTarget.closest("form");
                  const g = form ? groupNamed(x.fieldId, form) : undefined;
                  const el = g
                    ? (g.inputs.find((i) => i.checked && !i.disabled) ??
                      g.inputs.find((i) => !i.disabled))
                    : document.getElementById(x.fieldId);
                  if (!el) return;
                  ev.preventDefault();
                  el.scrollIntoView({ block: "center" });
                  focusTarget(el).focus();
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
