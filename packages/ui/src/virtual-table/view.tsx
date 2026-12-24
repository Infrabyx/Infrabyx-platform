"use client";
// The table for long lists (more than about 200 rows; R2c, R1-D-488; standard §5): TanStack Table
// for sorting and selection, TanStack Virtual for keeping only the rows in view (plus a margin) in
// the page. It is a real `<table>`: `aria-rowcount` and `aria-rowindex` give the full size, the
// header stays in view, the row header links the whole row to its record, and selection posts with
// a `BulkActionBar`'s form (`@infrabyx/ui/table`) through hidden inputs (rows out of view are not in the page). The
// server renders the first rows, so the page reads before the script runs. Sizes are set through
// the CSSOM after render, so the CSP needs no inline style attributes.
import {
  createColumnHelper,
  createSortedRowModel,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TableRows } from "../components/overlay-client.js";
import type { Density } from "../tokens/themes.js";

export interface VirtualColumn {
  key: string;
  header: string;
  /** Right-aligned, tabular figures, sorted as numbers (give `sortValues`). */
  numeric?: boolean;
  /** The column that names each row: `<th scope="row">`, and the row's link when it has `href`. */
  rowHeader?: boolean;
  /** The header becomes a sort button. */
  sortable?: boolean;
}

export interface VirtualRow {
  /** Stable: the posted id and the row link's id suffix. */
  id: string;
  /** The record the row opens. */
  href?: string;
  /** Each cell's text, formatted on the server (`formatAmountInr`, `formatDateDisplay`, …). */
  cells: Readonly<Record<string, string>>;
  /** Values to sort by where the text does not sort (amounts in paise, ISO dates). */
  sortValues?: Readonly<Record<string, string | number>>;
}

export interface VirtualTableStrings {
  selectColumn: string;
  /** "Select {row}". */
  selectRow: string;
}

export interface VirtualTableViewProps {
  id: string;
  caption: string;
  columns: readonly VirtualColumn[];
  rows: readonly VirtualRow[];
  density?: Density;
  /** Selection posting with a `BulkActionBar`'s form. */
  selection?: { form: string; name?: string; defaultSelected?: readonly string[] };
  defaultSort?: { key: string; direction: "ascending" | "descending" };
  strings: VirtualTableStrings;
}

const features = tableFeatures({
  rowSortingFeature,
  rowSelectionFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic },
});
const helper = createColumnHelper<typeof features, VirtualRow>();

/** Row heights by density (IPB-07-13); real heights are measured after render. */
const ROW = { compact: 36, comfortable: 44, spacious: 56 } as const;
/** The viewport the server renders for (the stylesheet caps the region at 36rem). */
const SERVER_VIEWPORT = 576;

const sortMark = { asc: "\u2191", desc: "\u2193" } as const;

export function VirtualTableView(p: VirtualTableViewProps) {
  const density = p.density ?? "comfortable";
  const name = p.selection?.name ?? "ids";
  const [sorting, setSorting] = useState<SortingState>(() =>
    p.defaultSort
      ? [{ id: p.defaultSort.key, desc: p.defaultSort.direction === "descending" }]
      : [],
  );
  const [rowSelection, setRowSelection] = useState<RowSelectionState>(() =>
    Object.fromEntries((p.selection?.defaultSelected ?? []).map((id) => [id, true])),
  );
  const columns = useMemo(
    () =>
      helper.columns(
        p.columns.map((c) =>
          helper.accessor((r) => r.sortValues?.[c.key] ?? r.cells[c.key] ?? "", {
            id: c.key,
            header: c.header,
            enableSorting: c.sortable === true,
            sortFn: c.numeric ? "basic" : "alphanumeric",
          }),
        ),
      ),
    [p.columns],
  );
  const table = useTable({
    features,
    columns,
    data: p.rows as VirtualRow[],
    getRowId: (r) => r.id,
    state: { sorting, rowSelection },
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    enableMultiSort: false,
    enableSortingRemoval: false,
  });
  const rows = table.getRowModel().rows;

  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const topPad = useRef<HTMLTableCellElement>(null);
  const bottomPad = useRef<HTMLTableCellElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW[density],
    getItemKey: (i) => rows[i]?.id ?? i,
    overscan: 8,
    scrollMargin,
    initialRect: { width: 0, height: SERVER_VIEWPORT },
  });
  const items = virtualizer.getVirtualItems();
  const padTop = items.length ? items[0]!.start - scrollMargin : 0;
  const padBottom = items.length
    ? virtualizer.getTotalSize() - (items.at(-1)!.end - scrollMargin)
    : 0;

  // The body's offset inside the scrolling region (the caption and the header come first).
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const body = bodyRef.current;
    if (!scroll || !body) return;
    const m =
      body.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
    if (Math.abs(m - scrollMargin) > 0.5) setScrollMargin(m);
  });
  useLayoutEffect(() => {
    if (topPad.current) topPad.current.style.height = `${Math.max(0, padTop)}px`;
    if (bottomPad.current) bottomPad.current.style.height = `${Math.max(0, padBottom)}px`;
  });

  const selectedIds = useMemo(
    () => Object.keys(rowSelection).filter((k) => rowSelection[k]),
    [rowSelection],
  );
  // Tell the bulk bar the count, and select or clear every row when it asks.
  const latest = useRef({ table, count: selectedIds.length, total: rows.length });
  latest.current = { table, count: selectedIds.length, total: rows.length };
  const formId = p.selection?.form;
  useEffect(() => {
    if (!formId) return;
    const form = document.getElementById(formId);
    if (!form) return;
    const send = () =>
      form.dispatchEvent(
        new CustomEvent("ibx-selection", {
          detail: { count: latest.current.count, total: latest.current.total },
        }),
      );
    const onAll = (e: Event) => {
      e.preventDefault();
      latest.current.table.toggleAllRowsSelected(
        (e as CustomEvent<{ checked: boolean }>).detail.checked,
      );
    };
    form.addEventListener("ibx-select-all", onAll);
    form.addEventListener("ibx-selection-request", send);
    send();
    return () => {
      form.removeEventListener("ibx-select-all", onAll);
      form.removeEventListener("ibx-selection-request", send);
    };
  }, [formId, selectedIds.length, rows.length]);

  const span = p.columns.length + (p.selection ? 1 : 0);
  const linkKey = (p.columns.find((c) => c.rowHeader) ?? p.columns[0])?.key;
  return (
    <div
      className="ibx-table-wrap ibx-table-wrap--sticky ibx-vtable"
      role="region"
      aria-label={p.caption}
      tabIndex={0}
      id={p.id}
      ref={scrollRef}
    >
      <table
        className={`ibx-table${density === "comfortable" ? "" : ` ibx-table--${density}`}${p.selection ? " ibx-table--select" : ""}`}
        aria-rowcount={rows.length + 1}
      >
        <caption>{p.caption}</caption>
        <thead>
          <tr aria-rowindex={1}>
            {p.selection ? (
              <th scope="col" className="ibx-table__select">
                <span className="ibx-visually-hidden">{p.strings.selectColumn}</span>
              </th>
            ) : null}
            {table.getHeaderGroups()[0]!.headers.map((h, i) => {
              const c = p.columns[i]!;
              const dir = h.column.getIsSorted();
              return (
                <th
                  key={h.id}
                  scope="col"
                  className={c.numeric ? "ibx-num" : undefined}
                  aria-sort={
                    dir === "asc"
                      ? "ascending"
                      : dir === "desc"
                        ? "descending"
                        : c.sortable
                          ? "none"
                          : undefined
                  }
                >
                  {c.sortable ? (
                    <button
                      type="button"
                      className="ibx-table__sort"
                      onClick={() => h.column.toggleSorting(dir === "asc")}
                    >
                      {c.header}
                      <span className="ibx-table__sortmark" aria-hidden="true">
                        {dir ? sortMark[dir] : "\u2195"}
                      </span>
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          <tr className="ibx-vtable__pad" aria-hidden="true">
            <td colSpan={span} ref={topPad} />
          </tr>
          {items.map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            const r = row.original;
            const label = r.cells[linkKey ?? ""] ?? r.id;
            return (
              <tr
                key={row.id}
                data-index={item.index}
                ref={virtualizer.measureElement}
                aria-rowindex={item.index + 2}
                className={r.href ? "ibx-table__row--link" : undefined}
              >
                {p.selection ? (
                  <td className="ibx-table__select">
                    <input
                      type="checkbox"
                      className="ibx-table__check"
                      checked={row.getIsSelected()}
                      onChange={row.getToggleSelectedHandler()}
                      aria-label={p.strings.selectRow.replace("{row}", label)}
                    />
                  </td>
                ) : null}
                {p.columns.map((c) => {
                  const text = r.cells[c.key] ?? "";
                  const content =
                    r.href && c.key === linkKey ? (
                      <a className="ibx-table__rowlink" href={r.href} id={`${p.id}-row-${r.id}`}>
                        {text}
                      </a>
                    ) : (
                      text
                    );
                  return c.rowHeader ? (
                    <th key={c.key} scope="row">
                      {content}
                    </th>
                  ) : (
                    <td key={c.key} className={c.numeric ? "ibx-num" : undefined}>
                      {content}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          <tr className="ibx-vtable__pad" aria-hidden="true">
            <td colSpan={span} ref={bottomPad} />
          </tr>
        </tbody>
      </table>
      {p.selection
        ? selectedIds.map((sid) => (
            <input key={sid} type="hidden" name={name} form={p.selection!.form} value={sid} />
          ))
        : null}
      <TableRows scope={p.id} />
    </div>
  );
}
