"use client";
// The business-date picker's client view (FinbyxCl PR-FBX-988 R2b; R1-D-487; R1-D-484: React Aria
// Components, the first library widget). Typed entry in DD-MM-YYYY segments (the literal between
// segments is always "-"), a calendar in a popover from the button beside it, weeks from Monday,
// non-business days struck and refused, the business date marked, and the value posted as an ISO
// date (`YYYY-MM-DD`) in a hidden input named `name`. Keyboard (React Aria): arrows move between
// segments and days, Up and Down change a segment, PageUp and PageDown change the month, Esc closes
// the calendar and focus returns to the button. Strings come in as props from the server wrapper.
import { parseDate, type CalendarDate, type DateValue } from "@internationalized/date";
import { useState, type ReactNode } from "react";
import {
  Button,
  Calendar,
  CalendarCell,
  CalendarGrid,
  DateInput,
  DatePicker,
  DateSegment,
  Dialog,
  FieldError,
  Group,
  Heading,
  I18nProvider,
  Label,
  Popover,
  Text,
} from "react-aria-components";

export interface BusinessDatePickerStrings {
  /** "(required)" or "(optional)". */
  requirement: string;
  /** "DD-MM-YYYY, IST". */
  format: string;
  openCalendar: string;
  previousMonth: string;
  nextMonth: string;
  /** "Struck dates are non-business days. Business date 30-11-2026." */
  legend: string;
  /** With "{date}" where the chosen date goes. */
  notBusinessDay: string;
  beforeMin: string;
  afterMax: string;
}

export interface BusinessDatePickerViewProps {
  id: string;
  name: string;
  label: string;
  /** The help button, rendered by the server wrapper. */
  helpButton?: ReactNode;
  hint?: string;
  error?: string;
  required?: boolean;
  /** ISO dates (`YYYY-MM-DD`). */
  businessDate: string;
  defaultValue?: string;
  min?: string;
  max?: string;
  nonBusinessDates?: readonly string[];
  /** Days of the week that are never business days: 0 Sunday … 6 Saturday. */
  weeklyOff?: readonly number[];
  /** Let a non-business day be chosen (still struck). */
  allowNonBusinessDays?: boolean;
  locale: "en-IN" | "hi-IN";
  helpKey: string;
  strings: BusinessDatePickerStrings;
}

/** "2026-11-30" → "30-11-2026". */
export const displayIso = (iso: string) => iso.split("-").reverse().join("-");

/** 0 Sunday … 6 Saturday for a calendar date, independent of the locale's first day. */
const weekday = (d: DateValue) => new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();

export function BusinessDatePickerView(p: BusinessDatePickerViewProps) {
  const [serverError, setServerError] = useState(p.error);
  const closed = new Set(p.nonBusinessDates ?? []);
  const off = new Set(p.weeklyOff ?? []);
  const nonBusiness = (d: DateValue) => closed.has(d.toString()) || off.has(weekday(d));
  const min = p.min ? parseDate(p.min) : undefined;
  const max = p.max ? parseDate(p.max) : undefined;
  const validate = (v: DateValue | null): string | null => {
    if (!v) return null;
    if (min && v.compare(min) < 0) return p.strings.beforeMin;
    if (max && v.compare(max) > 0) return p.strings.afterMax;
    if (!p.allowNonBusinessDays && nonBusiness(v))
      return p.strings.notBusinessDay.replace("{date}", displayIso(v.toString()));
    return null;
  };
  return (
    <I18nProvider locale={p.locale}>
      {/* The wrapper styles the hidden native date input React Aria adds for autofill, whose inline
          style a strict CSP drops from server-rendered markup. */}
      <div className="ibx-datepicker-wrap">
        <DatePicker<CalendarDate>
          id={p.id}
          className={`ibx-field ibx-datepicker${serverError ? " ibx-field--error" : ""}`}
          name={p.name}
          {...(p.defaultValue ? { defaultValue: parseDate(p.defaultValue) } : {})}
          placeholderValue={parseDate(p.businessDate)}
          {...(min ? { minValue: min } : {})}
          {...(max ? { maxValue: max } : {})}
          {...(p.allowNonBusinessDays ? {} : { isDateUnavailable: nonBusiness })}
          isRequired={p.required === true}
          {...(serverError ? { isInvalid: true } : {})}
          validate={validate}
          validationBehavior="aria"
          shouldForceLeadingZeros
          firstDayOfWeek="mon"
          onChange={() => setServerError(undefined)}
          data-help-key={p.helpKey}
        >
          <div className="ibx-field__label-row">
            <Label className="ibx-field__label">
              {p.label}
              <span className="ibx-field__req"> {p.strings.requirement}</span>
            </Label>
            {p.helpButton}
          </div>
          <Text slot="description" className="ibx-field__hint">
            {p.hint ? `${p.hint} ` : ""}
            {p.strings.format}
          </Text>
          <FieldError className="ibx-field__error">
            {({ validationErrors }) => serverError ?? validationErrors.join(" ")}
          </FieldError>
          <Group className="ibx-datepicker__group">
            <DateInput className="ibx-datepicker__input">
              {(segment) => (
                <DateSegment
                  segment={segment.type === "literal" ? { ...segment, text: "-" } : segment}
                  className="ibx-datepicker__segment"
                />
              )}
            </DateInput>
            <Button className="ibx-datepicker__button" aria-label={p.strings.openCalendar}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
              </svg>
            </Button>
          </Group>
          <Popover className="ibx-datepicker__popover" placement="bottom start">
            <Dialog className="ibx-datepicker__dialog" aria-label={p.label}>
              <Calendar className="ibx-calendar" firstDayOfWeek="mon">
                <header className="ibx-calendar__head">
                  <Button
                    slot="previous"
                    className="ibx-calendar__nav"
                    aria-label={p.strings.previousMonth}
                  >
                    <span aria-hidden="true">‹</span>
                  </Button>
                  <Heading className="ibx-calendar__title" />
                  <Button
                    slot="next"
                    className="ibx-calendar__nav"
                    aria-label={p.strings.nextMonth}
                  >
                    <span aria-hidden="true">›</span>
                  </Button>
                </header>
                <CalendarGrid className="ibx-calendar__grid" weekdayStyle="short">
                  {(date) => (
                    <CalendarCell
                      date={date}
                      className={() =>
                        [
                          "ibx-calendar__cell",
                          nonBusiness(date) ? "ibx-calendar__cell--closed" : "",
                          date.toString() === p.businessDate ? "ibx-calendar__cell--business" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")
                      }
                    />
                  )}
                </CalendarGrid>
                <p className="ibx-calendar__legend">{p.strings.legend}</p>
              </Calendar>
            </Dialog>
          </Popover>
        </DatePicker>
      </div>
    </I18nProvider>
  );
}
