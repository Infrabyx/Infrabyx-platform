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
