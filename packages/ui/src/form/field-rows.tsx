// `FieldRows` (Finbyx PR-FBX-943; R1-D-752): the server's half. It renders each row with the
// product's own fields and hands them to the client view.
import { Fragment, type ReactNode } from "react";
import { FieldError } from "../components/forms.js";
import { formWords } from "../i18n/form-words.js";
import { messages, type Messages } from "../i18n/messages.js";
import { FieldRowsView } from "./field-rows-client.js";
import { rowFieldId, rowFieldName } from "./rows-core.js";

const en = messages("en-IN");

/** The most rows one group may have: each is rendered by the server, shown or not. */
export const FIELD_ROWS_LIMIT = 50;

export interface FieldRowContext<V> {
  /** The id of one of this row's fields. */
  id: (field: string) => string;
  /** The name it is posted with; `readFieldRows` reads it. */
  name: (field: string) => string;
  /** The row's values; undefined in an empty row. */
  value: V | undefined;
  /** The row's number in names and ids. For words use the row's title: it counts from the top. */
  slot: number;
}

export interface FieldRowsProps<V> {
  id: string;
  /** Also the start of each field's name. Default `id`. */
  name?: string;
  /** What the rows are together ("Loan-to-value bands"). */
  legend: string;
  hint?: string;
  /** One of them, as in "Add band" and "Band 2"; `title` is the word at the start of a title. */
  item: { word: string; title: string };
  /** The rows to begin with: the stored ones, or what was posted after a refusal. */
  values?: readonly V[];
  /** The fields of one row. Give each `ctx.id("…")` and `ctx.name("…")`. */
  row: (ctx: FieldRowContext<V>) => ReactNode;
  /** Never fewer rows than this. Default 0. */
  min?: number;
  /** Never more rows than this. Default 10, at most `FIELD_ROWS_LIMIT`. */
  max?: number;
  /** Empty rows shown at first, beside those with values. Default 1 when there are no values. */
  blank?: number;
  /** The server's error about the rows together ("The bands leave a gap"). */
  error?: string;
  t?: Messages;
}

/** Rows of fields that a person adds and removes, inside a `ValidatedForm` or any other form. */
export function FieldRows<V>(p: FieldRowsProps<V>) {
  const words = formWords(p.t ?? en);
  const values = p.values ?? [];
  const { min = 0, max = 10, name = p.id } = p;
  if (!(max >= 1 && max <= FIELD_ROWS_LIMIT && min >= 0 && min <= max))
    throw new RangeError(`FieldRows: min and max are 0 to ${FIELD_ROWS_LIMIT}, max at least 1`);
  const filled = values.length;
  const shown = Math.max(
    filled,
    Math.min(max, Math.max(min, filled + (p.blank ?? (filled === 0 ? 1 : 0)))),
  );
  const rows = Array.from({ length: filled + max }, (_, slot) => (
    <Fragment key={slot}>
      {p.row({
        id: (field) => rowFieldId(p.id, slot, field),
        name: (field) => rowFieldName(name, slot, field),
        value: values[slot],
        slot,
      })}
    </Fragment>
  ));
  const described = [p.hint ? `${p.id}-hint` : "", p.error ? `${p.id}-error` : ""]
    .filter(Boolean)
    .join(" ");
  const say = (key: Parameters<typeof words>[0], item: string) => words(key, { item, max });
  return (
    <fieldset className="ibx-rows" id={p.id} aria-describedby={described || undefined}>
      <legend className="ibx-rows__legend">{p.legend}</legend>
      {p.hint ? (
        <p className="ibx-field__hint" id={`${p.id}-hint`}>
          {p.hint}
        </p>
      ) : null}
      <FieldError id={`${p.id}-error`} error={p.error} />
      <FieldRowsView
        id={p.id}
        rows={rows}
        filled={filled}
        shown={shown}
        min={min}
        max={Math.max(max, filled)}
        words={{
          title: say("ui.rows.title", p.item.title),
          add: say("ui.rows.add", p.item.word),
          remove: say("ui.rows.remove", p.item.word),
          added: say("ui.rows.added", p.item.title),
          removed: say("ui.rows.removed", p.item.title),
          full: say("ui.rows.full", p.item.word),
        }}
      />
    </fieldset>
  );
}
