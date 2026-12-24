// The fields a tenant added to a record type (IPB-07-40; LawDocs PR-LD-07; R1-D-614), drawn with the
// ordinary form components from the definitions in `cst.custom_fields.<record_type>`. Server
// components: the form posts without script, and the server checks it with the same definitions
// (`readCustomFields`, `checkCustomFieldValues` in `@infrabyx/contracts/custom-fields`).
import type { ReactNode } from "react";
import {
  customFieldLabel,
  customFieldName,
  maxLengthOf,
  type CustomFieldDef,
  type CustomFieldFault,
} from "@infrabyx/contracts/custom-fields";
import { OptionCardGroup } from "../components/blocks.js";
import { Field, SelectField, type FieldMessages } from "../components/forms.js";
import { formatDateDisplay } from "../i18n/format.js";
import { messages, type Messages } from "../i18n/messages.js";
import type { SummaryError } from "./validated-form.js";

const en = messages("en-IN");

/** The element id of a field, for the error summary's link and a label of your own. */
const idOf = (prefix: string, key: string) => `${prefix}-${key}`;

const shown = (v: number | string | undefined, t: Messages): string =>
  typeof v === "number"
    ? new Intl.NumberFormat(t.locale, { maximumFractionDigits: 6 }).format(v)
    : v === undefined
      ? ""
      : formatDateDisplay(v);

const isChoice = (f: CustomFieldDef) => f.options !== undefined || f.type === "yes_no";

/** A fault from `checkCustomFieldValues` in words, for the field it is about. */
export function customFieldFaultText(
  fault: CustomFieldFault,
  field: CustomFieldDef,
  t: Messages = en,
): string {
  const limit = shown(fault.limit, t);
  const date = field.type === "date";
  switch (fault.problem) {
    case "required":
      return t.t(
        isChoice(field) ? "ui.options.missing" : date ? "ui.date.missing" : "ui.custom.required",
      );
    case "too_long":
      return t.t("ui.custom.too_long", { max: limit });
    case "below_min":
      return t.t(date ? "ui.date.before_min" : "ui.amount.below_min", { min: limit });
    case "above_max":
      return t.t(date ? "ui.date.after_max" : "ui.amount.above_max", { max: limit });
    case "not_an_option":
      return t.t("ui.options.missing");
    case "aadhaar":
      return t.t("ui.custom.aadhaar");
    default:
      return t.t(
        isChoice(field)
          ? "ui.options.missing"
          : date
            ? "ui.date.incomplete"
            : field.type === "integer"
              ? "ui.custom.whole_number"
              : field.type === "decimal"
                ? "ui.custom.number"
                : "ui.custom.wrong_type",
      );
  }
}

export interface CustomFieldsProps {
  /** The setting's value; retired fields are left out. */
  fields: readonly CustomFieldDef[];
  /** What the record holds, or after a refused post what the person typed (`readCustomFields`). */
  values?: Readonly<Record<string, unknown>>;
  /** From `checkCustomFieldValues`; also list them in the form's summary (`customFieldSummary`). */
  faults?: readonly CustomFieldFault[];
  /** The help key of fields without one of their own (IPB-07-42). */
  helpKey: string;
  /** The start of each element's id (default `cf`). */
  idPrefix?: string;
  /**
   * Draws a date field, such as `BusinessDatePicker` with your calendar; without it a plain date
   * input is used. It posts `YYYY-MM-DD` under `name`.
   */
  dateField?: (p: {
    id: string;
    name: string;
    label: string;
    helpKey: string;
    hint?: string;
    error?: string;
    required: boolean;
    defaultValue?: string;
    min?: string;
    max?: string;
  }) => ReactNode;
  t?: Messages;
}

/** A tenant's own fields, to put inside a form of yours (`ValidatedForm` checks them on blur). */
export function CustomFields({
  fields,
  values = {},
  faults = [],
  helpKey,
  idPrefix = "cf",
  dateField,
  t = en,
}: CustomFieldsProps) {
  return (
    <>
      {fields
        .filter((f) => !f.retired)
        .map((f) => {
          const id = idOf(idPrefix, f.key);
          const name = customFieldName(f.key);
          const fault = faults.find((x) => x.key === f.key);
          const hint =
            (f.hints && Object.hasOwn(f.hints, t.locale) ? f.hints[t.locale] : undefined) ?? f.hint;
          const v = Object.hasOwn(values, f.key) ? values[f.key] : undefined;
          const text = typeof v === "string" || typeof v === "number" ? String(v) : undefined;
          const base = {
            id,
            name,
            label: customFieldLabel(f, t.locale),
            helpKey: f.help_key ?? helpKey,
            required: f.required === true,
            ...(hint !== undefined ? { hint } : {}),
            ...(fault ? { error: customFieldFaultText(fault, f, t) } : {}),
          };
          const say = (problem: CustomFieldFault["problem"], limit?: number | string) =>
            customFieldFaultText(
              { key: f.key, problem, ...(limit !== undefined ? { limit } : {}) },
              f,
              t,
            );
          const validation: FieldMessages = {
            valueMissing: say("required"),
            invalid: say("wrong_type"),
            ...(f.min !== undefined ? { rangeUnderflow: say("below_min", f.min) } : {}),
            ...(f.max !== undefined ? { rangeOverflow: say("above_max", f.max) } : {}),
          };
          const shared = { ...base, t, ...(text !== undefined ? { defaultValue: text } : {}) };
          switch (f.type) {
            case "text":
            case "long_text":
              return (
                <Field
                  key={f.key}
                  {...shared}
                  validation={validation}
                  maxLength={maxLengthOf(f)!}
                  multiline={f.type === "long_text"}
                />
              );
            case "integer":
            case "decimal":
              // Typed as text: a number input drops what it cannot read, and changes on a scroll.
              return (
                <Field
                  key={f.key}
                  {...shared}
                  inputMode={f.type === "integer" && !(Number(f.min) < 0) ? "numeric" : "decimal"}
                  pattern={
                    f.type === "integer" ? "\\s*-?[\\d,]+\\s*" : "\\s*-?[\\d,]+(\\.\\d{1,6})?\\s*"
                  }
                  validation={{ ...validation, patternMismatch: say("wrong_type") }}
                />
              );
            case "date": {
              const range = {
                ...(typeof f.min === "string" ? { min: f.min } : {}),
                ...(typeof f.max === "string" ? { max: f.max } : {}),
              };
              return dateField ? (
                <DateSlot key={f.key}>
                  {dateField({
                    ...base,
                    ...range,
                    ...(text !== undefined ? { defaultValue: text } : {}),
                  })}
                </DateSlot>
              ) : (
                <Field key={f.key} {...shared} {...range} type="date" validation={validation} />
              );
            }
            case "choice":
            case "yes_no": {
              const options =
                f.type === "yes_no"
                  ? [
                      { value: "yes", label: t.t("ui.grid.yes") },
                      { value: "no", label: t.t("ui.grid.no") },
                    ]
                  : (f.options ?? []).map((o) => ({
                      value: o.value,
                      label: customFieldLabel(o, t.locale),
                    }));
              const chosen = typeof v === "boolean" ? (v ? "yes" : "no") : text;
              // A stored option that was taken away since stays chosen, or saving would lose it.
              if (chosen && !options.some((o) => o.value === chosen))
                options.push({ value: chosen, label: chosen });
              return (
                <SelectField
                  key={f.key}
                  {...base}
                  options={[{ value: "", label: t.t("ui.custom.choose") }, ...options]}
                  defaultValue={chosen ?? ""}
                  validation={validation}
                  t={t}
                />
              );
            }
            case "choices": {
              const chosen = Array.isArray(v) ? v.map(String) : [];
              const options = (f.options ?? []).map((o) => ({
                value: o.value,
                label: customFieldLabel(o, t.locale),
              }));
              for (const c of chosen)
                if (!options.some((o) => o.value === c)) options.push({ value: c, label: c });
              return (
                <div key={f.key} data-help-key={base.helpKey}>
                  <OptionCardGroup
                    id={id}
                    legend={
                      <>
                        {base.label}
                        <span className="ibx-field__req">
                          {" "}
                          ({f.required ? t.t("ui.field.required") : t.t("ui.field.optional")})
                        </span>
                      </>
                    }
                    name={name}
                    type="checkbox"
                    options={options}
                    defaultValue={chosen}
                    {...(hint !== undefined ? { hint } : {})}
                    {...(base.error !== undefined ? { error: base.error } : {})}
                    t={t}
                  />
                  {/* A browser posts nothing when no box is ticked; this says the question was asked. */}
                  <input type="hidden" name={`${name}.shown`} value="1" />
                </div>
              );
            }
          }
        })}
    </>
  );
}

const DateSlot = ({ children }: { children: ReactNode }) => <>{children}</>;

/** The faults as entries of the form's error summary, each a link to its field. */
export function customFieldSummary(
  fields: readonly CustomFieldDef[],
  faults: readonly CustomFieldFault[],
  o: { idPrefix?: string; t?: Messages } = {},
): SummaryError[] {
  const t = o.t ?? en;
  return faults.flatMap((x) => {
    const f = fields.find((d) => d.key === x.key && !d.retired);
    return f
      ? [
          {
            fieldId: idOf(o.idPrefix ?? "cf", f.key),
            message: `${customFieldLabel(f, t.locale)}: ${customFieldFaultText(x, f, t)}`,
          },
        ]
      : [];
  });
}
