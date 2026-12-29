// @infrabyx/ui/form — form controls that need a little script (FinbyxCl PR-FBX-988 R2b; R1-D-487).
// Its own subpath with its own size baseline (R1-D-483 (3)), so the root client graph does not
// move. The two exports are server components: each computes its strings with the product's
// translator and renders a client view that takes strings only (a function cannot cross to the
// client). Without script both still work: the form posts and the server's errors come back.
import type { ReactNode } from "react";
import { HelpButton, type HelpEntry } from "../components/help.js";
import { FieldError, fieldMessageAttributes, type FieldMessages } from "../components/forms.js";
import { formatAmountInr, type SupportedLocale } from "../i18n/format.js";
import { messages, type Messages } from "../i18n/messages.js";
import { AmountInput, type AmountInputMessages } from "./amount-input.js";
import { ValidatedFormView, type SummaryError } from "./validated-form.js";

export { checkAmount, wordsFor, type AmountInputMessages } from "./amount-core.js";
export { checkFields, type CheckFieldsOptions } from "./check.js";
export { messageFor } from "./validity.js";
export type { SummaryError } from "./validated-form.js";
export {
  CustomFields,
  customFieldFaultText,
  customFieldSummary,
  type CustomFieldsProps,
} from "./custom-fields.js";
export {
  FIELD_ROWS_LIMIT,
  FieldRows,
  type FieldRowContext,
  type FieldRowsProps,
} from "./field-rows.js";
export { FileFingerprint, type FileFingerprintProps } from "./file-fingerprint.js";
export {
  readFieldRows,
  rowFieldId,
  rowFieldName,
  type PostedRow,
  type ReadRowsOptions,
} from "./rows-core.js";

const en = messages("en-IN");

export interface ValidatedFormProps {
  id: string;
  action?: string;
  method?: "get" | "post";
  /** `multipart/form-data` for a form with a file, so that it posts without script too (PR-OH-36). */
  encType?: "application/x-www-form-urlencoded" | "multipart/form-data";
  /** Errors the server found on the last post, in the order of the fields. */
  errors?: readonly SummaryError[];
  children: ReactNode;
  t?: Messages;
}

/**
 * A form with inline validation on blur and an error summary on submit (standard §5). Put `Field`s
 * with `validation` messages, `AmountField`s and other controls inside; re-render it with the
 * server's `errors` (and each field's `error`) after a refused post.
 */
export function ValidatedForm({ t = en, ...p }: ValidatedFormProps) {
  return <ValidatedFormView {...p} summaryTitle={t.t("ui.errors.summary")} />;
}

export interface AmountFieldProps {
  id: string;
  name?: string;
  label: string;
  helpKey: string;
  help?: HelpEntry;
  hint?: string;
  /** The server's error after a refused post. */
  error?: string;
  required?: boolean;
  /**
   * What the field shows: after a refused post, the text the person typed, unchanged ("never clear
   * user input"); for an existing amount, `formatAmountInput(minor)`.
   */
  defaultValue?: string;
  /** Bounds in paise, inclusive; shown in the messages in rupees. */
  min?: number;
  max?: number;
  /** Message when the field is required and empty (`ValidatedForm` shows it). */
  validation?: Pick<FieldMessages, "valueMissing">;
  t?: Messages;
}

/**
 * An amount in rupees (standard §5, the components sheet): a ₹ prefix, typed entry formatted on
 * blur, and the amount in words under the field. The server parses the posted text with
 * `parseAmountInr` (from `@infrabyx/ui/i18n`).
 */
export function AmountField(p: AmountFieldProps) {
  const t = p.t ?? en;
  const locale: SupportedLocale = t.locale === "hi-IN" ? "hi-IN" : "en-IN";
  const hintId = p.hint ? `${p.id}-hint` : undefined;
  const errorId = `${p.id}-error`;
  const described = [hintId, p.error ? errorId : undefined, `${p.id}-words`]
    .filter(Boolean)
    .join(" ");
  const msgs: AmountInputMessages = {
    invalid: t.t("ui.amount.invalid"),
    precision: t.t("ui.amount.precision"),
    tooLarge: t.t("ui.amount.too_large"),
    ...(p.min !== undefined
      ? { belowMin: t.t("ui.amount.below_min", { min: formatAmountInr(p.min) }) }
      : {}),
    ...(p.max !== undefined
      ? { aboveMax: t.t("ui.amount.above_max", { max: formatAmountInr(p.max) }) }
      : {}),
  };
  return (
    <div className={`ibx-field ibx-amount${p.error ? " ibx-field--error" : ""}`}>
      <div className="ibx-field__label-row">
        <label className="ibx-field__label" htmlFor={p.id}>
          {p.label}
          <span className="ibx-visually-hidden">{`, ${t.t("ui.amount.currency")}`}</span>
          <span className="ibx-field__req">
            {" "}
            ({p.required ? t.t("ui.field.required") : t.t("ui.field.optional")})
          </span>
        </label>
        {p.help ? <HelpButton entry={p.help} label={p.label} t={t} /> : null}
      </div>
      {p.hint ? (
        <p className="ibx-field__hint" id={hintId}>
          {p.hint}
        </p>
      ) : null}
      <FieldError id={errorId} error={p.error} live />
      <AmountInput
        id={p.id}
        name={p.name ?? p.id}
        {...(p.defaultValue !== undefined ? { defaultValue: p.defaultValue } : {})}
        {...(p.required !== undefined ? { required: p.required } : {})}
        {...(p.min !== undefined ? { min: p.min } : {})}
        {...(p.max !== undefined ? { max: p.max } : {})}
        locale={locale}
        describedBy={described}
        invalidOnLoad={p.error !== undefined}
        messages={msgs}
        dataMessages={fieldMessageAttributes(p.validation)}
        helpKey={p.helpKey}
      />
    </div>
  );
}
