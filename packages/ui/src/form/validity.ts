// The form's validity helpers, outside the client view (PR-FBX-991): a value a server module imports
// from a "use client" module is a client reference, not the value. Browser-only (they read the DOM).

const FLAGS = [
  ["valueMissing", "data-msg-value-missing"],
  ["typeMismatch", "data-msg-type-mismatch"],
  ["patternMismatch", "data-msg-pattern-mismatch"],
  ["tooShort", "data-msg-too-short"],
  ["tooLong", "data-msg-too-long"],
  ["rangeUnderflow", "data-msg-range-underflow"],
  ["rangeOverflow", "data-msg-range-overflow"],
] as const;

export type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export const isControl = (el: EventTarget | null): el is Control =>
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

const isChoice = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox");

/** The controls of a form (also those tied to it by `form="…"`), or those inside another element. */
export const controlsIn = (root: Element): Element[] =>
  root instanceof HTMLFormElement
    ? Array.from(root.elements)
    : Array.from(root.querySelectorAll("input, select, textarea"));

/** A radio or checkbox group in a form, read as one field (PR-FBX-1001). */
export interface ChoiceGroup {
  name: string;
  inputs: HTMLInputElement[];
  /** The element around every choice: its fieldset or `role="group"`/`"radiogroup"`, if any. */
  box: Element | null;
}

/**
 * The group a radio or checkbox belongs to: the form's choices of the same type and name. A radio
 * always has one; a checkbox has one when it shares its name or sits in an `OptionCardGroup`, so a
 * lone checkbox stays a field of its own.
 */
export function groupOf(el: EventTarget | null, form: Element): ChoiceGroup | undefined {
  if (!(el instanceof HTMLInputElement) || !isChoice(el) || !el.name) return undefined;
  const inputs = controlsIn(form)
    .filter(isChoice)
    .filter((x) => x.type === el.type && x.name === el.name);
  if (el.type === "checkbox" && inputs.length < 2 && !el.closest(".ibx-options")) return undefined;
  const around = el.closest("fieldset, [role=group], [role=radiogroup]");
  const box = around && form.contains(around) && holdsOnly(around, inputs) ? around : null;
  return { name: el.name, inputs, box };
}

/** Whether every control inside `el` is one of `inputs`, and every one of `inputs` is inside. */
const holdsOnly = (el: Element, inputs: readonly HTMLInputElement[]): boolean =>
  inputs.every((x) => el.contains(x)) &&
  Array.from(el.querySelectorAll("input, select, textarea")).every(
    (x) => x instanceof HTMLInputElement && inputs.includes(x),
  );

/**
 * Whether an error's `fieldId` means this group: its name, a choice's id, its box's id, or the id of
 * a wrapper that holds this group and no other control.
 */
export function namesGroup(fieldId: string, g: ChoiceGroup, form: HTMLFormElement): boolean {
  if (fieldId === g.name || g.inputs.some((x) => x.id === fieldId)) return true;
  const el = document.getElementById(fieldId);
  return !!el && el !== form && form.contains(el) && holdsOnly(el, g.inputs);
}

/** The group an error's `fieldId` means, if it means one. */
export function groupNamed(fieldId: string, form: HTMLFormElement): ChoiceGroup | undefined {
  const own = document.getElementById(fieldId);
  if (own && isControl(own)) return undefined;
  for (const el of Array.from(form.elements)) {
    const g = groupOf(el, form);
    if (g && namesGroup(fieldId, g, form)) return g;
  }
  return undefined;
}

/** Shows a group's error: the reverse of `clearGroup`, in the line the group renders. */
export function showGroup(g: ChoiceGroup, message: string): void {
  for (const x of g.inputs) x.setAttribute("aria-invalid", "true");
  if (!g.box) return;
  if (g.box.classList.contains("ibx-options")) g.box.classList.add("ibx-options--error");
  const line = g.box.querySelector<HTMLElement>(".ibx-field__error");
  if (!line) return;
  line.textContent = message;
  line.hidden = false;
  const described = (g.box.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  if (line.id && !described.includes(line.id))
    g.box.setAttribute("aria-describedby", [...described, line.id].join(" "));
}

/** Clears a group's error: its line, its error look, `aria-invalid` and the described-by link. */
export function clearGroup(g: ChoiceGroup): void {
  for (const x of g.inputs) x.removeAttribute("aria-invalid");
  if (!g.box) return;
  g.box.classList.remove("ibx-options--error", "ibx-field--error");
  g.box.removeAttribute("aria-invalid");
  const hidden = new Set<string>();
  // The line is hidden, not emptied: its text is React's.
  for (const line of g.box.querySelectorAll<HTMLElement>(".ibx-field__error")) {
    line.hidden = true;
    if (line.id) hidden.add(line.id);
  }
  const left = (g.box.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter((x) => x && !hidden.has(x));
  if (left.length) g.box.setAttribute("aria-describedby", left.join(" "));
  else g.box.removeAttribute("aria-describedby");
}
