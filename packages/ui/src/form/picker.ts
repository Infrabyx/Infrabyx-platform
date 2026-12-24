// What `ValidatedForm` and a widget that is not one native control say to each other (PR-EQ-020,
// PR-OH-20). The widget marks its root with `data-ibx-widget="<field id>"` and keeps the message of
// its present error, if any, in `data-ibx-problem`. The form asks it to show the error with a
// `ibx:check` event; the widget says its error has gone with a bubbling `ibx:fixed`.
export const WIDGET_ATTR = "data-ibx-widget";
export const PROBLEM_ATTR = "data-ibx-problem";
export const CHECK_EVENT = "ibx:check";
export const FIXED_EVENT = "ibx:fixed";

/** Marks a form that checks its widgets itself and lists the errors (`ValidatedForm`). */
export const CHECKS_ATTR = "data-ibx-checks";

const PARTS =
  "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), " +
  "button:not(:disabled), a[href], [tabindex]:not([tabindex='-1']), [role=spinbutton]";

/** The element to focus for an error's field: itself, or the first part of a composite one. */
export function focusTarget(el: HTMLElement): HTMLElement {
  // A date that is whole beside a time that is not: the gap is in the time.
  if (!el.querySelector("[role=spinbutton][data-placeholder]")) {
    const time = el
      .closest(`[${WIDGET_ATTR}]`)
      ?.querySelector<HTMLElement>(".ibx-datepicker__time [role=spinbutton][data-placeholder]");
    if (time) return time;
  }
  return el.matches(`${PARTS}, [tabindex]`) ? el : (el.querySelector<HTMLElement>(PARTS) ?? el);
}

/** A widget in a disabled fieldset posts nothing, so nothing in it is checked (PR-EQ-035). */
const isOff = (widget: Element) =>
  Array.from(widget.querySelectorAll("input")).some((x) => x.matches(":disabled"));

/** The widgets inside `root` whose value would be lost or refused, in the order of the page. */
export const failingWidgets = (root: ParentNode): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(`[${WIDGET_ATTR}][${PROBLEM_ATTR}]`)).filter(
    (w) => w.getAttribute(PROBLEM_ATTR) && !isOff(w),
  );

/** The field a widget stands for, to focus. */
const fieldOf = (widget: HTMLElement) =>
  document.getElementById(widget.getAttribute(WIDGET_ATTR) ?? "") ?? widget;

/** Whether the pressed button leaves the checks out ("Back"), as in the browser. */
export const skipsChecks = (e: SubmitEvent): boolean => {
  const by = e.submitter;
  return (
    (by instanceof HTMLButtonElement || by instanceof HTMLInputElement) &&
    by.formNoValidate === true
  );
};

/**
 * Stop a form that would post a widget's value empty or wrong (PR-EQ-035). A widget is not a native
 * control, so the browser's own check passes over it. As with that check, the form's `submit`
 * handlers do not run, the errors show and the first one gets the focus. In a `noValidate` form the
 * page has said that it checks by itself: the post is prevented and its handlers still run, so they
 * can call `checkFields` and list every error.
 */
function onSubmit(e: Event) {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || form.hasAttribute(CHECKS_ATTR)) return;
  if (skipsChecks(e as SubmitEvent)) return;
  const failing = failingWidgets(form);
  if (!failing.length) return;
  e.preventDefault();
  if (!form.noValidate) e.stopPropagation();
  for (const w of failing) w.dispatchEvent(new Event(CHECK_EVENT));
  focusTarget(fieldOf(failing[0]!)).focus();
}

let guarding = false;
/** Start stopping such submits on this page; call it from an effect. Safe to call more than once. */
export function guardSubmits(): void {
  if (guarding) return;
  guarding = true;
  document.addEventListener("submit", onSubmit, true);
}
