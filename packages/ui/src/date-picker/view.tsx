"use client";
// The business-date picker's client view (FinbyxCl PR-FBX-988 R2b; R1-D-487; R1-D-484: React Aria
// Components, the first library widget). Typed entry in DD-MM-YYYY segments (the literal between
// segments is always "-"), a calendar in a popover from the button beside it, weeks from Monday,
// non-business days struck and refused, the business date marked, and the value posted as an ISO
// date (`YYYY-MM-DD`) in a hidden input named `name`. Keyboard (React Aria): arrows move between
// segments and days, Up and Down change a segment, PageUp and PageDown change the month, Esc closes
// the calendar and focus returns to the button. Strings come in as props from the server wrapper.
import { parseDate, parseTime, type CalendarDate, type DateValue } from "@internationalized/date";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
  TimeField,
  type TimeValue,
} from "react-aria-components";
import {
  CHECK_EVENT,
  FIXED_EVENT,
  guardSubmits,
  PROBLEM_ATTR,
  WIDGET_ATTR,
} from "../form/picker.js";
import { afterPress, watchPresses } from "../form/press.js";
import { displayIso } from "./iso.js";

export interface BusinessDatePickerStrings {
  /** "(required)" or "(optional)". */
  requirement: string;
  /** "DD-MM-YYYY, IST". */
  format: string;
  openCalendar: string;
  previousMonth: string;
  nextMonth: string;
  /** The date is required and empty. */
  missing: string;
  /** Some of its parts are filled and some are not. */
  incomplete: string;
  /** "Struck dates are non-business days. Business date 30-11-2026." */
  legend: string;
  /** With "{date}" where the chosen date goes. */
  notBusinessDay: string;
  beforeMin: string;
  afterMax: string;
  /** "Time (HH:MM, 24-hour, IST)": the label of the time beside the date. */
  time?: string;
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
  /**
   * Ask for a time too (PR-FBX-1008): `YYYY-MM-DDTHH:MM` in `defaultValue`, `min`, `max` and the
   * post. The time is typed; choosing a day in the calendar never fills it in.
   */
  withTime?: boolean;
  locale: "en-IN" | "hi-IN";
  helpKey: string;
  strings: BusinessDatePickerStrings;
}

const two = (n: number) => String(n).padStart(2, "0");
const dayOf = (iso: string) => iso.slice(0, 10);

/** 0 Sunday … 6 Saturday for a calendar date, independent of the locale's first day. */
const weekday = (d: DateValue) => new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();

type Filled = "none" | "part" | "all";

/** How much of the typed date is there, read from its parts: React Aria reports only a whole date. */
function filledIn(root: Element): Filled {
  const parts = root.querySelectorAll(".ibx-datepicker__input [role=spinbutton]");
  const empty = root.querySelectorAll(".ibx-datepicker__input [role=spinbutton][data-placeholder]");
  if (empty.length === 0) return "all";
  return empty.length === parts.length ? "none" : "part";
}

export function BusinessDatePickerView(p: BusinessDatePickerViewProps) {
  const [serverError, setServerError] = useState(p.error);
  const [value, setValue] = useState<DateValue | null>(
    p.defaultValue ? parseDate(dayOf(p.defaultValue)) : null,
  );
  const [time, setTime] = useState<TimeValue | null>(
    p.withTime && p.defaultValue ? parseTime(p.defaultValue.slice(11, 16)) : null,
  );
  const [filled, setFilled] = useState<Filled>(p.defaultValue ? "all" : "none");
  // An empty or half-typed date is an error only once the person has left it or tried to send it.
  const [checked, setChecked] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const closed = new Set(p.nonBusinessDates ?? []);
  const off = new Set(p.weeklyOff ?? []);
  const nonBusiness = (d: DateValue) => closed.has(d.toString()) || off.has(weekday(d));
  const min = p.min ? parseDate(dayOf(p.min)) : undefined;
  const max = p.max ? parseDate(dayOf(p.max)) : undefined;
  const validate = (v: DateValue | null): string | null => {
    if (!v) return null;
    if (min && v.compare(min) < 0) return p.strings.beforeMin;
    if (max && v.compare(max) > 0) return p.strings.afterMax;
    if (!p.allowNonBusinessDays && nonBusiness(v))
      return p.strings.notBusinessDay.replace("{date}", displayIso(v.toString()));
    return null;
  };
  const posted =
    value && time ? `${value.toString()}T${two(time.hour)}:${two(time.minute)}` : undefined;
  // On the first or last day allowed, the time counts too; both are "YYYY-MM-DDTHH:MM", in IST.
  const outside = !posted
    ? undefined
    : p.min && posted < p.min
      ? p.strings.beforeMin
      : p.max && posted.slice(0, p.max.length) > p.max
        ? p.strings.afterMax
        : undefined;
  const gap =
    filled === "part"
      ? p.strings.incomplete
      : filled === "none" && p.required
        ? p.strings.missing
        : undefined;
  const problem = gap ?? validate(value) ?? outside;
  const shown = serverError ?? (checked ? (gap ?? outside) : undefined);

  useEffect(() => {
    watchPresses();
    guardSubmits();
    const el = root.current;
    if (!el) return;
    const read = () => setFilled(filledIn(el));
    const parts = new MutationObserver(read);
    parts.observe(el, { subtree: true, childList: true, attributeFilter: ["data-placeholder"] });
    read();
    const check = () => setChecked(true);
    el.addEventListener(CHECK_EVENT, check);
    return () => {
      parts.disconnect();
      el.removeEventListener(CHECK_EVENT, check);
    };
  }, []);

  const had = useRef(problem);
  useEffect(() => {
    if (had.current && !problem) {
      setChecked(false);
      root.current?.dispatchEvent(new Event(FIXED_EVENT, { bubbles: true }));
    }
    had.current = problem;
  }, [problem]);

  return (
    <I18nProvider locale={p.locale}>
      {/* The wrapper styles the hidden native date input React Aria adds for autofill, whose inline
          style a strict CSP drops from server-rendered markup. */}
      <div
        className={`ibx-datepicker-wrap${p.withTime ? " ibx-datepicker-wrap--time" : ""}`}
        {...(p.withTime ? { role: "group", "aria-label": p.label } : {})}
        ref={root}
        {...{ [WIDGET_ATTR]: p.id, [PROBLEM_ATTR]: problem }}
        onBlur={(e) => {
          const to = e.relatedTarget;
          if (to instanceof Element && (root.current?.contains(to) || to.closest("[role=dialog]")))
            return;
          afterPress(() => {
            // Leaving an untouched field says nothing; a half-typed date is said at once.
            if (root.current && (outside || filledIn(root.current) === "part")) setChecked(true);
          });
        }}
      >
        <DatePicker<CalendarDate>
          id={p.id}
          className={`ibx-field ibx-datepicker${shown ? " ibx-field--error" : ""}`}
          {...(p.withTime ? {} : { name: p.name })}
          {...(p.defaultValue ? { defaultValue: parseDate(dayOf(p.defaultValue)) } : {})}
          placeholderValue={parseDate(p.businessDate)}
          {...(min ? { minValue: min } : {})}
          {...(max ? { maxValue: max } : {})}
          {...(p.allowNonBusinessDays ? {} : { isDateUnavailable: nonBusiness })}
          isRequired={p.required === true}
          {...(shown ? { isInvalid: true } : {})}
          validate={validate}
          validationBehavior="aria"
          shouldForceLeadingZeros
          firstDayOfWeek="mon"
          onChange={(v) => {
            setValue(v);
            setServerError(undefined);
          }}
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
            <span className="ibx-nowrap">{p.strings.format}</span>
          </Text>
          <FieldError className="ibx-field__error">
            {({ validationErrors }) => (
              <span id={`${p.id}-problem`}>{shown ?? validationErrors.join(" ")}</span>
            )}
          </FieldError>
          <Group className="ibx-datepicker__group">
            {/* React Aria's own style attributes are left out: a strict CSP refuses them in server
                markup, and the stylesheet carries the same rules (PR-OH-18, PR-EQ-022 (2)). */}
            <DateInput
              className="ibx-datepicker__input"
              render={({ style: _, ...rest }) => <div {...rest} />}
            >
              {(segment) => (
                <DateSegment
                  segment={segment.type === "literal" ? { ...segment, text: "-" } : segment}
                  className="ibx-datepicker__segment"
                  render={({ style: _, ...rest }) => <span {...rest} />}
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
        {p.withTime ? (
          <TimeField
            className="ibx-field ibx-datepicker ibx-datepicker__time"
            value={time}
            hourCycle={24}
            granularity="minute"
            shouldForceLeadingZeros
            isRequired={p.required === true}
            {...(shown ? { isInvalid: true, "aria-describedby": `${p.id}-problem` } : {})}
            validationBehavior="aria"
            onChange={(v) => {
              setTime(v);
              setServerError(undefined);
            }}
          >
            <Label className="ibx-field__label">{p.strings.time}</Label>
            <div className="ibx-datepicker__group">
              <DateInput
                className="ibx-datepicker__input"
                render={({ style: _, ...rest }) => <div {...rest} />}
              >
                {(segment) => (
                  <DateSegment
                    segment={segment}
                    className="ibx-datepicker__segment"
                    render={({ style: _, ...rest }) => <span {...rest} />}
                  />
                )}
              </DateInput>
            </div>
          </TimeField>
        ) : null}
        {p.withTime ? <input type="hidden" name={p.name} value={posted ?? ""} /> : null}
      </div>
    </I18nProvider>
  );
}
