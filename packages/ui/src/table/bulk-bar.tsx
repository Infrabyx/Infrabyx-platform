"use client";
// The bulk action bar (R2c, R1-D-488; standard §5): the form the table's selection checkboxes post
// with (they name it in their `form` attribute), the count of selected rows, "Select all rows",
// the actions and "Clear selection". Without script it is a plain form: the checked rows post
// with whichever action is pressed. With script the count follows the checkboxes, the bar stays
// in view while rows are selected, and an action with none selected posts nothing and says so.
//
// A `VirtualTable` keeps its selection in hidden inputs of this form (rows out of view are not in
// the page) and talks to the bar through two events on the form: it sends `ibx-selection`
// ({ count, total }) when its selection changes, and handles `ibx-select-all` ({ checked }) by
// calling `preventDefault()`, so the bar leaves the checkboxes alone.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

export interface BulkActionBarStrings {
  label: string;
  /** "{count} selected". */
  selected: string;
  none: string;
  selectFirst: string;
  selectAll: string;
  clear: string;
}

export interface BulkActionBarViewProps {
  formId: string;
  action: string;
  method: "get" | "post";
  /** The field name the checkboxes post (default `ids`). */
  name: string;
  csrfToken?: string;
  /** The submit buttons (`Button type="submit" name="intent" value="approve"`). */
  children: ReactNode;
  strings: BulkActionBarStrings;
}

interface Tally {
  count: number;
  total: number;
}

function controls(form: HTMLFormElement, name: string) {
  return Array.from(form.elements).filter(
    (el): el is HTMLInputElement => el instanceof HTMLInputElement && el.name === name,
  );
}

function tallyOf(form: HTMLFormElement, name: string): Tally {
  const els = controls(form, name);
  const boxes = els.filter((el) => el.type === "checkbox");
  const count = els.filter((el) =>
    el.type === "checkbox" ? el.checked : el.type === "hidden",
  ).length;
  return { count, total: boxes.length };
}

export function BulkActionBarView(p: BulkActionBarViewProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const allRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);
  const [tally, setTally] = useState<Tally>({ count: 0, total: 0 });
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    setMounted(true);
    let fromTable: Tally | null = null;
    const recount = () => setTally(fromTable ?? tallyOf(form, p.name));
    const onChange = (e: Event) => {
      const el = e.target;
      if (el instanceof HTMLInputElement && el.form === form && el.name === p.name) {
        setMessage(undefined);
        recount();
      }
    };
    const onSelection = (e: Event) => {
      const d = (e as CustomEvent<Tally>).detail;
      fromTable = { count: d.count, total: d.total };
      setMessage(undefined);
      recount();
    };
    recount();
    document.addEventListener("change", onChange);
    form.addEventListener("ibx-selection", onSelection);
    // A virtual table that mounted first answers with its count.
    form.dispatchEvent(new Event("ibx-selection-request"));
    return () => {
      document.removeEventListener("change", onChange);
      form.removeEventListener("ibx-selection", onSelection);
    };
  }, [p.name]);

  useEffect(() => {
    const all = allRef.current;
    if (!all) return;
    all.checked = tally.total > 0 && tally.count >= tally.total;
    all.indeterminate = tally.count > 0 && tally.count < tally.total;
  }, [tally, mounted]);

  const setAll = (checked: boolean) => {
    const form = formRef.current;
    if (!form) return;
    const e = new CustomEvent("ibx-select-all", { detail: { checked }, cancelable: true });
    if (form.dispatchEvent(e)) {
      for (const el of controls(form, p.name)) if (el.type === "checkbox") el.checked = checked;
      setTally(tallyOf(form, p.name));
    }
    setMessage(undefined);
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (tally.count > 0) return;
    e.preventDefault();
    setMessage(p.strings.selectFirst);
  };

  const active = tally.count > 0;
  return (
    <form
      id={p.formId}
      ref={formRef}
      className={`ibx-bulkbar${active ? " ibx-bulkbar--active" : ""}`}
      action={p.action}
      method={p.method}
      aria-label={p.strings.label}
      onSubmit={mounted ? onSubmit : undefined}
    >
      {p.csrfToken ? <input type="hidden" name="csrf" value={p.csrfToken} /> : null}
      {mounted && tally.total > 0 ? (
        <label className="ibx-bulkbar__all">
          <input
            ref={allRef}
            type="checkbox"
            className="ibx-table__check"
            onChange={(e) => setAll(e.currentTarget.checked)}
          />
          {p.strings.selectAll}
        </label>
      ) : null}
      <p className="ibx-bulkbar__count" role="status">
        {message ??
          (active ? p.strings.selected.replace("{count}", String(tally.count)) : p.strings.none)}
      </p>
      <div className="ibx-bulkbar__actions">
        {p.children}
        {mounted && active ? (
          <button
            type="button"
            className="ibx-button ibx-button--ghost"
            onClick={() => setAll(false)}
          >
            {p.strings.clear}
          </button>
        ) : null}
      </div>
    </form>
  );
}
