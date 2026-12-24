// Form primitives (IPB-06 SC 1.3.1, 1.3.5, 2.5.3, 3.3.1–3.3.3; IPB-07-26, 07-42). Every field has a
// visible label, a help key (required by the type), `autocomplete` where the purpose is known, and
// an error linked by `aria-describedby`. Consent checkboxes are never pre-ticked (IPB-05 template 18,
// IPB-07-30): the component has no `defaultChecked`.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { HelpButton, type HelpEntry } from "./help.js";

const en = messages("en-IN");

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

/**
 * A native button (standard §3: one filled primary per view; secondary outlined; ghost for
 * tertiary; danger outlined in the danger colour, never the default). R2b (R1-D-487) adds three
 * optional states; without them the markup is unchanged:
 * - `loading`: a spinner inside the button, `aria-busy` and `aria-disabled`, and `type="button"`, so
 *   a second press posts nothing; `loadingLabel` replaces the label ("Saving").
 * - `disabledReason`: the button stays focusable (`aria-disabled`, not `disabled`), does nothing
 *   (`type="button"`, no name or value) and says why, in text after it linked by `aria-describedby`
 *   (standard §2.4: "reason in help text").
 * - `icon`: a decorative leading icon; the label carries the meaning.
 * - `form`: the id of the form it posts, when the button stands outside it (PR-EQ-037).
 * - `formNoValidate`: posts a `ValidatedForm` without its check ("Back" in a form of several steps).
 */
export function Button({
  variant = "secondary",
  type = "button",
  children,
  name,
  value,
  disabled,
  loading,
  loadingLabel,
  disabledReason,
  icon,
  form,
  formNoValidate,
  describedBy,
  t = en,
  ...data
}: {
  variant?: ButtonVariant;
  type?: "button" | "submit" | "reset";
  children: ReactNode;
  name?: string;
  value?: string;
  disabled?: boolean;
  loading?: boolean;
  loadingLabel?: string;
  disabledReason?: string;
  icon?: ReactNode;
  form?: string;
  formNoValidate?: boolean;
  /** The id of text about this button that is already on the page ("Closes 3 matters"). */
  describedBy?: string;
  t?: Messages;
  [dataAttr: `data-${string}`]: string | undefined;
}) {
  const reasonId = useId();
  const inert = loading || disabledReason !== undefined;
  const className = [
    "ibx-button",
    `ibx-button--${variant}`,
    loading ? "ibx-button--loading" : "",
    disabledReason !== undefined ? "ibx-button--unavailable" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const button = (
    <button
      className={className}
      type={inert ? "button" : type}
      name={inert ? undefined : name}
      value={inert ? undefined : value}
      form={inert ? undefined : form}
      formNoValidate={inert ? undefined : formNoValidate}
      disabled={disabled}
      aria-disabled={inert ? true : undefined}
      aria-busy={loading ? true : undefined}
      aria-describedby={
        [describedBy, disabledReason !== undefined ? reasonId : undefined]
          .filter(Boolean)
          .join(" ") || undefined
      }
      {...data}
    >
      {loading ? <span className="ibx-button__spinner" aria-hidden="true" /> : null}
      {!loading && icon ? (
        <span className="ibx-button__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {loading && loadingLabel ? loadingLabel : children}
      {loading && !loadingLabel ? (
        <span className="ibx-visually-hidden">{` (${t.t("ui.button.busy")})`}</span>
      ) : null}
    </button>
  );
  if (disabledReason === undefined) return button;
  return (
    <span className="ibx-button-wrap">
      {button}
      <span className="ibx-button__reason" id={reasonId}>
        {disabledReason}
      </span>
    </span>
  );
}

export function ButtonLink({
  href,
  variant = "secondary",
  icon,
  children,
}: {
  href: string;
  variant?: ButtonVariant;
  /** A decorative leading icon (R2b). */
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <a className={`ibx-button ibx-button--${variant}`} href={href}>
      {icon ? (
        <span className="ibx-button__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </a>
  );
}

/**
 * Messages a field shows when the browser's constraint check fails, by `ValidityState` flag
 * (`@infrabyx/ui/form`'s `ValidatedForm` reads them from `data-msg-*` on blur and on submit; R2b).
 * `invalid` is the fallback for a flag without its own message.
 */
export interface FieldMessages {
  valueMissing?: string;
  patternMismatch?: string;
  tooShort?: string;
  tooLong?: string;
  typeMismatch?: string;
  rangeUnderflow?: string;
  rangeOverflow?: string;
  invalid?: string;
}

const MSG_ATTR: Record<keyof FieldMessages, string> = {
  valueMissing: "data-msg-value-missing",
  patternMismatch: "data-msg-pattern-mismatch",
  tooShort: "data-msg-too-short",
  tooLong: "data-msg-too-long",
  typeMismatch: "data-msg-type-mismatch",
  rangeUnderflow: "data-msg-range-underflow",
  rangeOverflow: "data-msg-range-overflow",
  invalid: "data-msg-invalid",
};

/** `FieldMessages` as the `data-msg-*` attributes `ValidatedForm` reads. */
export function fieldMessageAttributes(m: FieldMessages | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const k of Object.keys(MSG_ATTR) as (keyof FieldMessages)[])
    if (m[k] !== undefined) out[MSG_ATTR[k]] = m[k];
  return out;
}

/**
 * The error line under a label: text with an icon (drawn by CSS), linked by `aria-describedby`.
 * With `live` it is always rendered (hidden while empty) so a client check can fill it.
 */
export function FieldError({
  id,
  error,
  live,
}: {
  id: string;
  error?: string | undefined;
  live?: boolean;
}) {
  if (!error && !live) return null;
  return (
    <p className="ibx-field__error" id={id} hidden={!error}>
      {error}
    </p>
  );
}

export interface FieldProps {
  id: string;
  name?: string;
  label: string;
  /** Required (IPB-07-42); the help lint checks the key exists. */
  helpKey: string;
  help?: HelpEntry;
  type?:
    | "text"
    | "email"
    | "tel"
    | "url"
    | "number"
    | "search"
    | "password"
    | "date"
    | "datetime-local"
    | "time";
  autoComplete?: string;
  required?: boolean;
  hint?: string | undefined;
  error?: string | undefined;
  defaultValue?: string | undefined;
  multiline?: boolean;
  maxLength?: number;
  /** R2b: the browser's checks, reported by `ValidatedForm` with `validation`'s messages. */
  minLength?: number;
  pattern?: string;
  /** The first and last value of a `date`, `datetime-local`, `time` or `number` field (PR-LD-07). */
  min?: string;
  max?: string;
  inputMode?: "text" | "decimal" | "numeric" | "tel" | "email" | "url" | "search";
  /** R2b: messages for the inline check; the error line is then always rendered (hidden while empty). */
  validation?: FieldMessages;
  /**
   * R2b: read-only, never validated or posted as changed. A string says why ("Read-only: set at
   * sanction"), shown under the label; `true` shows "Read-only".
   */
  readOnly?: boolean | string;
  /**
   * PR-FBX-983: short fixed text before what is typed ("+91"). It is read with the label and never
   * posted: the server adds it. Not shown on a `multiline` field.
   */
  prefix?: string;
  t?: Messages;
}

export function Field(p: FieldProps) {
  const t = p.t ?? en;
  const hintId = p.hint ? `${p.id}-hint` : undefined;
  const errorId = `${p.id}-error`;
  const roId = p.readOnly ? `${p.id}-ro` : undefined;
  const describedBy =
    [hintId, roId, p.error ? errorId : undefined].filter(Boolean).join(" ") || undefined;
  const common = {
    id: p.id,
    name: p.name ?? p.id,
    required: p.required,
    "aria-invalid": p.error ? (true as const) : undefined,
    "aria-describedby": describedBy,
    defaultValue: p.defaultValue,
    maxLength: p.maxLength,
    minLength: p.minLength,
    readOnly: p.readOnly ? true : undefined,
    "data-help-key": p.helpKey,
    ...fieldMessageAttributes(p.validation),
  };
  const className = [
    "ibx-field",
    p.error ? "ibx-field--error" : "",
    p.readOnly ? "ibx-field--readonly" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const input = (
    <input
      className="ibx-field__input"
      type={p.type ?? "text"}
      autoComplete={p.autoComplete}
      pattern={p.pattern}
      min={p.min}
      max={p.max}
      inputMode={p.inputMode}
      {...common}
    />
  );
  const prefix = p.multiline ? undefined : p.prefix;
  return (
    <div className={className}>
      <div className="ibx-field__label-row">
        <label className="ibx-field__label" htmlFor={p.id}>
          {p.label}
          {prefix ? <span className="ibx-visually-hidden">{`, ${prefix}`}</span> : null}
          {p.readOnly ? null : (
            <span className="ibx-field__req">
              {" "}
              ({p.required ? t.t("ui.field.required") : t.t("ui.field.optional")})
            </span>
          )}
        </label>
        {p.help ? <HelpButton entry={p.help} label={p.label} t={t} /> : null}
      </div>
      {p.hint ? (
        <p className="ibx-field__hint" id={hintId}>
          {p.hint}
        </p>
      ) : null}
      {p.readOnly ? (
        <p className="ibx-field__hint ibx-field__readonly" id={roId}>
          {typeof p.readOnly === "string" ? p.readOnly : t.t("ui.field.read_only")}
        </p>
      ) : null}
      <FieldError id={errorId} error={p.error} live={p.validation !== undefined} />
      {p.multiline ? (
        <textarea className="ibx-field__input" rows={5} {...common} />
      ) : prefix ? (
        <span className="ibx-field__affix">
          <span className="ibx-field__prefix" aria-hidden="true">
            {prefix}
          </span>
          {input}
        </span>
      ) : (
        input
      )}
    </div>
  );
}

/** A native select with a visible label and a help key (no script, SC 3.2.2: no change on select). */
export function SelectField(p: {
  id: string;
  name?: string;
  label: string;
  helpKey: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string | undefined;
  required?: boolean;
  hint?: string | undefined;
  error?: string | undefined;
  /** Messages for the inline check, as on `Field` (PR-OH-20). */
  validation?: FieldMessages;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const hintId = p.hint ? `${p.id}-hint` : undefined;
  const errorId = p.error ? `${p.id}-error` : undefined;
  return (
    <div className={`ibx-field${p.error ? " ibx-field--error" : ""}`}>
      <label className="ibx-field__label" htmlFor={p.id}>
        {p.label}
        <span className="ibx-field__req">
          {" "}
          ({p.required ? t.t("ui.field.required") : t.t("ui.field.optional")})
        </span>
      </label>
      {p.hint ? (
        <p className="ibx-field__hint" id={hintId}>
          {p.hint}
        </p>
      ) : null}
      <FieldError id={`${p.id}-error`} error={p.error} live={p.validation !== undefined} />
      <select
        className="ibx-field__input"
        id={p.id}
        name={p.name ?? p.id}
        required={p.required}
        defaultValue={p.defaultValue}
        aria-invalid={p.error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        data-help-key={p.helpKey}
        {...fieldMessageAttributes(p.validation)}
      >
        {p.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * A consent or choice checkbox: unticked unless the person ticked it (`checked` from their input).
 * `disabledReason` makes it unchangeable and says why, in text after it (a locked choice, or a
 * channel not available yet); `postWhenDisabled` still posts its value through a hidden field, as
 * a disabled box posts nothing.
 */
export function CheckboxField(p: {
  id: string;
  name?: string;
  label: ReactNode;
  helpKey: string;
  required?: boolean;
  checked?: boolean;
  error?: string | undefined;
  value?: string;
  disabledReason?: string;
  postWhenDisabled?: boolean;
}) {
  const errorId = p.error ? `${p.id}-error` : undefined;
  const reasonId = p.disabledReason !== undefined ? `${p.id}-reason` : undefined;
  const describedBy = [errorId, reasonId].filter(Boolean).join(" ") || undefined;
  const disabled = p.disabledReason !== undefined;
  return (
    <div
      className={`ibx-check${p.error ? " ibx-field--error" : ""}${disabled ? " ibx-check--disabled" : ""}`}
    >
      {p.error ? (
        <p className="ibx-field__error" id={errorId}>
          {p.error}
        </p>
      ) : null}
      <input
        className="ibx-check__input"
        type="checkbox"
        id={p.id}
        name={p.name ?? p.id}
        value={p.value ?? "yes"}
        required={p.required}
        defaultChecked={p.checked === true}
        disabled={disabled || undefined}
        aria-invalid={p.error ? true : undefined}
        aria-describedby={describedBy}
        data-help-key={p.helpKey}
      />
      <label className="ibx-check__label" htmlFor={p.id}>
        {p.label}
      </label>
      {disabled ? (
        <p className="ibx-check__reason" id={reasonId}>
          {p.disabledReason}
        </p>
      ) : null}
      {disabled && p.postWhenDisabled && p.checked === true ? (
        <input type="hidden" name={p.name ?? p.id} value={p.value ?? "yes"} />
      ) : null}
    </div>
  );
}

/** The two state words of a switch; the stylesheet shows the one that applies. */
function SwitchState({ on, off }: { on: string; off: string }) {
  return (
    <span className="ibx-switch__state" aria-hidden="true">
      <span className="ibx-switch__on">{on}</span>
      <span className="ibx-switch__off">{off}</span>
    </span>
  );
}

/**
 * A choice in a form drawn as a switch, with its state in words beside it ("On", "Off"), so it is
 * never read from colour or position alone (PR-EQ-048). It is a native checkbox: Space changes it,
 * it posts `value` when on and nothing when off, and it works without script. For a change that
 * takes effect at once, use `SwitchForm`. Never for consent (`CheckboxField`).
 */
export function SwitchField(p: {
  id: string;
  name?: string;
  label: ReactNode;
  helpKey: string;
  /** Whether it is on when the page loads. */
  checked: boolean;
  value?: string;
  hint?: ReactNode;
  /** The state words; "On" and "Off" by default. */
  onLabel?: string;
  offLabel?: string;
  /** Why it cannot be changed. */
  disabledReason?: string;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const hintId = p.hint ? `${p.id}-hint` : undefined;
  const reasonId = p.disabledReason !== undefined ? `${p.id}-reason` : undefined;
  return (
    <div className="ibx-switch-field">
      <label className="ibx-switch" htmlFor={p.id}>
        <span className="ibx-switch__label">{p.label}</span>
        <input
          className="ibx-switch__input"
          type="checkbox"
          role="switch"
          id={p.id}
          name={p.name ?? p.id}
          value={p.value ?? "yes"}
          defaultChecked={p.checked}
          disabled={p.disabledReason !== undefined || undefined}
          aria-describedby={[hintId, reasonId].filter(Boolean).join(" ") || undefined}
          data-help-key={p.helpKey}
        />
        <SwitchState
          on={p.onLabel ?? t.t("ui.switch.on")}
          off={p.offLabel ?? t.t("ui.switch.off")}
        />
      </label>
      {p.hint ? (
        <p className="ibx-field__hint" id={hintId}>
          {p.hint}
        </p>
      ) : null}
      {reasonId ? (
        <p className="ibx-check__reason" id={reasonId}>
          {p.disabledReason}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A switch that takes effect at once, for a menu or a page's head (PR-EQ-048): one button in a form
 * of its own that posts the other state (`name` = "on" or "off"); the page comes back with the new
 * one. `role="switch"` with `aria-checked`, and the state in words.
 */
export function SwitchForm(p: {
  action: string;
  name: string;
  label: ReactNode;
  on: boolean;
  onLabel?: string;
  offLabel?: string;
  /** A hidden field the product's form handling needs (a CSRF token). */
  csrf?: { name: string; value: string };
  t?: Messages;
}) {
  const t = p.t ?? en;
  return (
    <form className="ibx-switch-form" method="post" action={p.action}>
      {p.csrf ? <input type="hidden" name={p.csrf.name} value={p.csrf.value} /> : null}
      <button
        className="ibx-switch"
        type="submit"
        role="switch"
        aria-checked={p.on}
        name={p.name}
        value={p.on ? "off" : "on"}
      >
        <span className="ibx-switch__label">{p.label}</span>
        <span className="ibx-switch__input" aria-hidden="true" />
        <SwitchState
          on={p.onLabel ?? t.t("ui.switch.on")}
          off={p.offLabel ?? t.t("ui.switch.off")}
        />
      </button>
    </form>
  );
}

/** Errors summarised at the top, each linked to its field; the page moves focus here. */
export function ErrorSummary({
  errors,
  t = en,
}: {
  errors: readonly { fieldId: string; message: string }[];
  t?: Messages;
}) {
  if (!errors.length) return null;
  return (
    <div className="ibx-error-summary" role="alert" tabIndex={-1} id="error-summary">
      <h2 className="ibx-error-summary__title">{t.t("ui.errors.summary")}</h2>
      <ul>
        {errors.map((e) => (
          <li key={e.fieldId}>
            <a href={`#${e.fieldId}`}>{e.message}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The four-part error (IPB-07-26): what happened, why, what to do, and the help key with its
 * code. Never blames the person; the correlation id goes under "Details".
 */
export function ErrorMessage(p: {
  code: string;
  whatHappened: string;
  why: string;
  whatToDo: string;
  helpKey: string;
  correlationId?: string;
  t?: Messages;
}) {
  const t = p.t ?? en;
  return (
    <div className="ibx-error" role="alert" data-help-key={p.helpKey}>
      <p className="ibx-error__what">{p.whatHappened}</p>
      <p className="ibx-error__why">{p.why}</p>
      <p className="ibx-error__todo">{p.whatToDo}</p>
      <p className="ibx-error__code">{t.t("ui.errors.reference", { code: p.code })}</p>
      {p.correlationId ? (
        <details className="ibx-error__details">
          <summary>{t.t("ui.errors.details")}</summary>
          <code>{p.correlationId}</code>
        </details>
      ) : null}
    </div>
  );
}
