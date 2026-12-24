// @infrabyx/ui/date-picker — the business-date picker (FinbyxCl PR-FBX-988 R2b; R1-D-487). The
// first widget on a library (React Aria Components, R1-D-484), so it is its own subpath with its
// own size baseline and never reached from the root (R1-D-483 (3)). `BusinessDatePicker` is a
// server component: it computes the strings with the product's translator and renders the client
// view. The posted value is an ISO date (`YYYY-MM-DD`); the server checks it again (a business
// day, in range), which is the check that counts.
import { HelpButton, type HelpEntry } from "../components/help.js";
import { messages, type Messages } from "../i18n/messages.js";
import { displayIso, displayIsoTime } from "./iso.js";
import { BusinessDatePickerView } from "./view.js";

export { displayIso, displayIsoTime } from "./iso.js";
export type { BusinessDatePickerStrings } from "./view.js";

const en = messages("en-IN");

export interface BusinessDatePickerProps {
  id: string;
  name?: string;
  label: string;
  helpKey: string;
  help?: HelpEntry;
  hint?: string;
  /** The server's error after a refused post; cleared when the person picks another date. */
  error?: string;
  required?: boolean;
  /** The tenant's business date, ISO (`YYYY-MM-DD`): the calendar opens on its month and marks it. */
  businessDate: string;
  /** ISO; after a refused post, the date the person chose. */
  defaultValue?: string;
  min?: string;
  max?: string;
  /** The tenant's holidays, ISO, from its business calendar. */
  nonBusinessDates?: readonly string[];
  /** Weekly offs: 0 Sunday … 6 Saturday. */
  weeklyOff?: readonly number[];
  /** Let a non-business day be chosen (still struck); off by default. */
  allowNonBusinessDays?: boolean;
  /** The page's own words for an empty required date and for one typed in part (PR-OH-20). */
  validation?: { valueMissing?: string; incomplete?: string };
  t?: Messages;
}

/** A date field with typed DD-MM-YYYY entry and a business-day calendar (standard §5). */
export function BusinessDatePicker(p: BusinessDatePickerProps) {
  return picker(p, false);
}

/**
 * A date and a time in India time (PR-FBX-1008): typed DD-MM-YYYY with the calendar, and beside it
 * a typed 24-hour HH:MM. `defaultValue`, `min`, `max` and the posted value are `YYYY-MM-DDTHH:MM`
 * without a zone: the server reads them as IST. `businessDate` stays a date.
 */
export function BusinessDateTimePicker(p: BusinessDatePickerProps) {
  return picker(p, true);
}

function picker(p: BusinessDatePickerProps, withTime: boolean) {
  const t = p.t ?? en;
  const struck = !!(p.nonBusinessDates?.length || p.weeklyOff?.length);
  return (
    <BusinessDatePickerView
      id={p.id}
      name={p.name ?? p.id}
      label={p.label}
      {...(p.help ? { helpButton: <HelpButton entry={p.help} label={p.label} t={t} /> } : {})}
      {...(p.hint !== undefined ? { hint: p.hint } : {})}
      {...(p.error !== undefined ? { error: p.error } : {})}
      {...(p.required !== undefined ? { required: p.required } : {})}
      businessDate={p.businessDate}
      {...(p.defaultValue !== undefined ? { defaultValue: p.defaultValue } : {})}
      {...(p.min !== undefined ? { min: p.min } : {})}
      {...(p.max !== undefined ? { max: p.max } : {})}
      {...(p.nonBusinessDates ? { nonBusinessDates: p.nonBusinessDates } : {})}
      {...(p.weeklyOff ? { weeklyOff: p.weeklyOff } : {})}
      {...(p.allowNonBusinessDays ? { allowNonBusinessDays: true } : {})}
      {...(withTime ? { withTime: true } : {})}
      locale={t.locale === "hi-IN" ? "hi-IN" : "en-IN"}
      helpKey={p.helpKey}
      strings={{
        requirement: `(${p.required ? t.t("ui.field.required") : t.t("ui.field.optional")})`,
        format: t.t("ui.date.format"),
        openCalendar: t.t("ui.date.open_calendar", { label: p.label }),
        previousMonth: t.t("ui.date.previous_month"),
        nextMonth: t.t("ui.date.next_month"),
        missing:
          p.validation?.valueMissing ?? t.t(withTime ? "ui.date.time_missing" : "ui.date.missing"),
        incomplete:
          p.validation?.incomplete ??
          t.t(withTime ? "ui.date.time_incomplete" : "ui.date.incomplete"),
        legend: t.t(struck ? "ui.date.legend" : "ui.date.legend_plain", {
          date: displayIso(p.businessDate),
        }),
        notBusinessDay: t.t("ui.date.not_business_day"),
        beforeMin: p.min ? t.t("ui.date.before_min", { min: displayIsoTime(p.min) }) : "",
        afterMax: p.max ? t.t("ui.date.after_max", { max: displayIsoTime(p.max) }) : "",
        ...(withTime ? { time: t.t("ui.date.time") } : {}),
      }}
    />
  );
}
