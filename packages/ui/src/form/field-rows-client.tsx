"use client";
// Rows of fields that a person adds and removes (Finbyx PR-FBX-943; R1-D-752; IPB-06 SC 1.3.1,
// 2.4.3, 3.3.1, 4.1.3). The server renders every row that may appear, those with values and enough
// empty ones, and this view shows the ones in use: so any field may stand in a row, a date picker
// too, and no function crosses from the server. A row keeps its number (`slot`) in names and ids for
// as long as it is there, and its title counts from the top.
// - Add puts an empty row at the end and moves the focus to its first field;
// - Remove moves the focus to the row that takes its place, else to the Add button, and takes the
//   row's errors out of the form's summary;
// - both are said in a live region; neither button is a submit button, so Enter in a field posts the
//   form as it does everywhere else.
// Without script the rows with values and the empty rows of the first page are there and post; the
// buttons, which would do nothing, are not shown.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FIXED_EVENT, focusTarget } from "./picker.js";

const fill = (template: string, vars: Readonly<Record<string, string | number>>) =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));

export interface FieldRowsViewProps {
  id: string;
  /** Every row the server rendered, by slot: first those with values, then the empty ones. */
  rows: readonly ReactNode[];
  /** How many of them have values. */
  filled: number;
  /** How many are shown at first. */
  shown: number;
  min: number;
  max: number;
  words: {
    title: string;
    add: string;
    remove: string;
    added: string;
    removed: string;
    full: string;
  };
}

export function FieldRowsView(p: FieldRowsViewProps) {
  const [slots, setSlots] = useState<readonly number[]>(() =>
    Array.from({ length: p.shown }, (_, i) => i),
  );
  const [ready, setReady] = useState(false);
  const [said, setSaid] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const next = useRef<number | "add" | undefined>(undefined);
  useEffect(() => setReady(true), []);

  useEffect(() => {
    const to = next.current;
    if (to === undefined) return;
    next.current = undefined;
    const row = typeof to === "number" ? list.current?.children[to] : undefined;
    if (row instanceof HTMLElement) focusTarget(row).focus();
    else add.current?.focus();
  }, [slots]);

  const full = slots.length >= p.max;
  const onAdd = () => {
    if (full) return;
    // Only an empty row: one that had values would come back with them.
    const free = p.rows.findIndex((_, i) => i >= p.filled && !slots.includes(i));
    if (free < 0) return;
    next.current = slots.length;
    setSlots([...slots, free]);
    setSaid(fill(p.words.added, { n: slots.length + 1 }));
  };
  const onRemove = (at: number) => {
    list.current?.children[at]?.dispatchEvent(new Event(FIXED_EVENT, { bubbles: true }));
    const left = slots.filter((_, i) => i !== at);
    next.current = at < left.length ? at : "add";
    setSlots(left);
    setSaid(fill(p.words.removed, { n: at + 1, count: left.length }));
  };

  return (
    <>
      <div className="ibx-rows__list" ref={list}>
        {slots.map((slot, at) => (
          <fieldset className="ibx-rows__row" key={slot}>
            <legend className="ibx-rows__title">{fill(p.words.title, { n: at + 1 })}</legend>
            <div className="ibx-rows__fields">{p.rows[slot]}</div>
            {ready && slots.length > p.min ? (
              <button
                type="button"
                className="ibx-button ibx-button--secondary ibx-rows__remove"
                onClick={() => onRemove(at)}
              >
                {fill(p.words.remove, { n: at + 1 })}
              </button>
            ) : null}
          </fieldset>
        ))}
      </div>
      {ready ? (
        <div className="ibx-rows__add">
          <button
            ref={add}
            type="button"
            className={`ibx-button ibx-button--secondary${full ? " ibx-button--unavailable" : ""}`}
            aria-disabled={full ? true : undefined}
            aria-describedby={full ? `${p.id}-full` : undefined}
            onClick={onAdd}
          >
            {p.words.add}
          </button>
          {full ? (
            <span className="ibx-button__reason" id={`${p.id}-full`}>
              {p.words.full}
            </span>
          ) : null}
        </div>
      ) : null}
      <p className="ibx-visually-hidden" role="status">
        {said}
      </p>
    </>
  );
}
