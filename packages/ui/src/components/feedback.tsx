// Confirmation dialog, toasts, the autosave chip and the stepper (FinbyxCl PR-FBX-988 R3; R1-D-489;
// the product's modern UI/UX standard §5, §6 and its components sheet). Server components; the
// dialog and toasts add a small client piece (`feedback-client.tsx`).
//
// - `ConfirmDialog` is route-rendered, like the drawer: the product renders it when the URL asks
//   for the confirmation (`?confirm=write-off`). Only for irreversible or regulated acts; its text
//   states the consequence and whether it can be reversed. Cancel is a link back to the page;
//   confirming posts the form. Default focus is on Cancel for a destructive act.
// - `Toast` reports the outcome of an act after the redirect (success: `role="status"`, closes
//   itself; failure: `role="alert"`, stays). A toast never carries the only copy of an error: the
//   failure is also shown where it happened.
// - `AutosaveChip` states a form's save state as a status; the product does the saving.
// - `Stepper` marks each step done, current or upcoming in text, not by colour alone.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { overlayCloseHref } from "./blocks.js";
import { DialogKeys, ToastView } from "./feedback-client.js";

const en = messages("en-IN");

export interface ConfirmDialogProps {
  /** A question naming the act and the record ("Write off FBX-LN-000912?"). */
  title: string;
  /** The consequence and whether it can be reversed, in one or two sentences. */
  children: ReactNode;
  /** The confirming button's label: a verb naming the act ("Submit write-off for approval"). */
  confirmLabel: string;
  /** Where the confirmation posts. */
  action: string;
  csrfToken?: string;
  /** A name and value sent with the confirming button. */
  name?: string;
  value?: string;
  /** The page without the dialog. */
  cancelHref: string;
  cancelLabel?: string;
  /**
   * A word the person types before confirming (PR-EQ-042), for the few acts that cannot be undone.
   * The browser refuses the post without it, with or without script, and the product's server checks
   * it again with `confirmWordMatches` and renders the dialog with `error` when it is wrong.
   */
  typeWord?: { word: string; name?: string; error?: string };
  /** Destructive: the confirming button in the danger style and focus on Cancel. */
  destructive?: boolean;
  id?: string;
  /** The control that opened the dialog, focused again when it closes. */
  returnFocusId?: string;
  t?: Messages;
}

/** The posted name of the typed word, unless the product names its own. */
export const CONFIRM_WORD_FIELD = "confirm_word";

/** Whether the posted text is the word the dialog asked for: spaces around it do not count, case does. */
export function confirmWordMatches(word: string, posted: unknown): boolean {
  return (
    word.trim() !== "" &&
    typeof posted === "string" &&
    posted.trim().normalize("NFC") === word.trim().normalize("NFC")
  );
}

/** The word as an HTML `pattern`: every character stands for itself. */
const wordPattern = (word: string) =>
  `\\s*${word.trim().replace(/[\^$\\.*+?()[\]{}|/]/g, "\\$&")}\\s*`;

function TypeWord({
  id,
  word,
  name = CONFIRM_WORD_FIELD,
  error,
  t,
}: {
  id: string;
  word: string;
  name?: string;
  error?: string;
  t: Messages;
}) {
  if (word.trim() === "") throw new Error("ConfirmDialog: typeWord needs a word");
  const fid = `${id}-word`;
  return (
    <div className={`ibx-field ibx-dialog__word${error ? " ibx-field--error" : ""}`}>
      <label className="ibx-field__label" htmlFor={fid}>
        {t.t("ui.dialog.type_word", { word: word.trim() })}
      </label>
      {error ? (
        <p className="ibx-field__error" id={`${fid}-error`}>
          {error}
        </p>
      ) : null}
      <input
        className="ibx-field__input"
        id={fid}
        name={name}
        type="text"
        required
        pattern={wordPattern(word)}
        title={t.t("ui.dialog.type_word_wrong", { word: word.trim() })}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fid}-error` : undefined}
      />
    </div>
  );
}

/** A modal confirmation for an irreversible or regulated act (standard §5). */
export function ConfirmDialog(p: ConfirmDialogProps) {
  const t = p.t ?? en;
  const auto = useId();
  const id = p.id ?? `ibx-dialog-${auto.replace(/[^\w-]/g, "")}`;
  const focusCancel = p.destructive ? { "data-ibx-autofocus": "" } : {};
  const focusConfirm = p.destructive ? {} : { "data-ibx-autofocus": "" };
  return (
    <dialog
      className={`ibx-dialog${p.destructive ? " ibx-dialog--destructive" : ""}`}
      id={id}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      open
    >
      <h2 className="ibx-dialog__title" id={`${id}-title`}>
        {p.title}
      </h2>
      <div className="ibx-dialog__body" id={`${id}-body`}>
        {p.children}
      </div>
      <form className="ibx-dialog__actions" method="post" action={p.action}>
        {p.csrfToken ? <input type="hidden" name="csrf" value={p.csrfToken} /> : null}
        {p.typeWord ? <TypeWord id={id} t={t} {...p.typeWord} /> : null}
        <a
          className="ibx-button ibx-button--secondary"
          href={overlayCloseHref(p.cancelHref, p.returnFocusId)}
          data-ibx-close=""
          {...focusCancel}
        >
          {p.cancelLabel ?? t.t("ui.dialog.cancel")}
        </a>
        <button
          type="submit"
          className={`ibx-button ibx-button--${p.destructive ? "danger" : "primary"}`}
          name={p.name}
          value={p.value}
          {...focusConfirm}
        >
          {p.confirmLabel}
        </button>
      </form>
      <DialogKeys dialogId={id} {...(p.returnFocusId ? { returnFocusId: p.returnFocusId } : {})} />
    </dialog>
  );
}

/** The fixed place toasts appear in (bottom right; above the tab bar on small screens). */
export function ToastRegion({ children, t = en }: { children?: ReactNode; t?: Messages }) {
  return (
    <section className="ibx-toasts" aria-label={t.t("ui.toast.region")}>
      {children}
    </section>
  );
}

const TOAST_ICON = { success: "\u2713", error: "!", info: "i" } as const;

export interface ToastProps {
  tone: "success" | "error" | "info";
  /** One sentence: what happened ("Return DNBS-02 submitted for sign-off."). */
  children: ReactNode;
  /** One action: Undo (where safe) or Retry, a link or a small form the product renders. */
  action?: ReactNode;
  /** How long a success or info toast stays, in ms (default 6000); paused while hovered or focused. */
  timeout?: number;
  t?: Messages;
}

/** A toast reporting the outcome of an act (standard §6). Put it inside `ToastRegion`. */
export function Toast({ tone, children, action, timeout, t = en }: ToastProps) {
  return (
    <ToastView
      tone={tone}
      icon={TOAST_ICON[tone]}
      action={action}
      dismissLabel={t.t("ui.toast.dismiss")}
      {...(timeout !== undefined ? { timeout } : {})}
    >
      {children}
    </ToastView>
  );
}

export type AutosaveState = "saved" | "saving" | "failed";

/** A form's save state (standard §5: autosave chip). `role="status"`, so a change is announced. */
export function AutosaveChip({
  state,
  time,
  retry,
  t = en,
}: {
  state: AutosaveState;
  /** When it was saved, as shown on screens ("10:42 IST"). */
  time?: string;
  /** A Retry button or link, shown when saving failed. */
  retry?: ReactNode;
  t?: Messages;
}) {
  const text =
    state === "saving"
      ? t.t("ui.autosave.saving")
      : state === "failed"
        ? t.t("ui.autosave.failed")
        : time
          ? t.t("ui.autosave.saved", { time })
          : t.t("ui.autosave.saved_plain");
  return (
    <p className={`ibx-autosave ibx-autosave--${state}`} role="status">
      <span className="ibx-autosave__icon" aria-hidden="true">
        {state === "saved" ? "\u2713" : state === "failed" ? "!" : "\u2022"}
      </span>
      {text}
      {state === "failed" && retry ? <span className="ibx-autosave__retry"> {retry}</span> : null}
    </p>
  );
}

/** A long flow's steps (standard §5: stepper), each marked done, current or upcoming in text. */
export function Stepper({
  steps,
  current,
  label,
  t = en,
}: {
  steps: readonly string[];
  /** The index of the current step. */
  current: number;
  /** The navigation's name; defaults to "Steps". */
  label?: string;
  t?: Messages;
}) {
  if (!Number.isInteger(current) || current < 0 || current >= steps.length) {
    throw new RangeError("Stepper: current step out of range");
  }
  return (
    <nav className="ibx-stepper" aria-label={label ?? t.t("ui.page.steps")}>
      <ol className="ibx-stepper__list">
        {steps.map((s, i) => {
          const state = i < current ? "done" : i === current ? "current" : "upcoming";
          return (
            <li
              key={s}
              className={`ibx-stepper__step ibx-stepper__step--${state}`}
              aria-current={state === "current" ? "step" : undefined}
            >
              <span className="ibx-stepper__mark" aria-hidden="true">
                {state === "done" ? "\u2713" : i + 1}
              </span>
              <span className="ibx-stepper__name">{s}</span>
              {state !== "upcoming" ? (
                <span className="ibx-visually-hidden">
                  {" "}
                  ({t.t(state === "done" ? "ui.stepper.done" : "ui.stepper.current")})
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
