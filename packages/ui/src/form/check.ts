// The check of every field under an element, for `ValidatedForm` and for a page with its own form or
// steps (PR-EQ-035; R1-D-584). Outside the client view, so a client component can import the function
// itself (PR-FBX-991). Browser-only: it reads the DOM.
import { CHECK_EVENT, failingWidgets, focusTarget, PROBLEM_ATTR, WIDGET_ATTR } from "./picker.js";
import { controlsIn, groupOf, isControl, messageFor, showGroup, type Control } from "./validity.js";

export interface SummaryError {
  fieldId: string;
  message: string;
}

/** Fill or clear a field's error line; returns the message shown, if any. */
export function show(el: Control): string | undefined {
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

export interface CheckFieldsOptions {
  /** Move the focus to the first field that failed. Default false. */
  focus?: boolean;
}

/**
 * Check every field under `root` (a form, a step's fieldset or any other element), show each error
 * on its field and return the errors in the order of the page: none means that the step may go on.
 * It checks native controls, choice groups and the widgets (`BusinessDatePicker`: empty, typed in
 * part or not allowed). A disabled control or fieldset posts nothing, so it is left out.
 */
export function checkFields(root: Element, o: CheckFieldsOptions = {}): SummaryError[] {
  const found: SummaryError[] = [];
  const groups = new Set<string>();
  const fields = [...controlsIn(root), ...failingWidgets(root)].sort((a, b) =>
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
  for (const el of fields) {
    const widget = el.getAttribute(WIDGET_ATTR);
    if (widget) {
      el.dispatchEvent(new Event(CHECK_EVENT));
      found.push({ fieldId: widget, message: el.getAttribute(PROBLEM_ATTR)! });
      continue;
    }
    if (!isControl(el)) continue;
    const g = groupOf(el, root);
    if (g?.box?.classList.contains("ibx-options")) {
      if (groups.has(g.name)) continue;
      groups.add(g.name);
      const failed = g.inputs.find((x) => messageFor(x) !== undefined);
      if (!failed) continue;
      const message = messageFor(failed)!;
      showGroup(g, message);
      found.push({ fieldId: g.box.id || g.name, message });
      continue;
    }
    if (!el.id) continue;
    const message = show(el);
    if (message) found.push({ fieldId: el.id, message });
  }
  const first = found[0];
  if (o.focus && first) {
    const el =
      document.getElementById(first.fieldId) ??
      root.querySelector<HTMLElement>(`[name="${CSS.escape(first.fieldId)}"]:not(:disabled)`);
    if (el) focusTarget(el).focus();
  }
  return found;
}
