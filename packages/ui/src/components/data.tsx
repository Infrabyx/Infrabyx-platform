// Tables and charts (IPB-06-24, 06-25, SC 1.3.1, 1.4.1, 1.4.10; IPB-13-17). A table has a caption,
// column headers with scope, an optional row header and `aria-sort`; it reflows at 320 px through a
// labelled scroll region. A chart is an SVG image with a text summary and a "View as table" toggle
// (a native disclosure, no script), with direct labels so colour is never the only carrier.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { TableRows } from "./overlay-client.js";

const en = messages("en-IN");

export interface Column {
  key: string;
  header: string;
  /** The column that names each row (`<th scope="row">`). */
  rowHeader?: boolean;
  sort?: "ascending" | "descending";
  numeric?: boolean;
  /** The list's URL sorted by this column (server sorting): the header becomes a link. */
  sortHref?: string;
}

type Row = Readonly<Record<string, ReactNode>>;

export interface DataTableSelection {
  /** The `id` of the form the checkboxes post with (a `BulkActionBar`'s `formId`). */
  form: string;
  /** The field name each selected row's id posts as (default `ids`). */
  name?: string;
  /** The row's name in the checkbox's label ("Select {row}"). */
  label: (row: Row, index: number) => string;
  /** Ids checked when the page loads. */
  selected?: readonly string[];
}

export interface DataTableProps {
  caption: string;
  columns: readonly Column[];
  /** Cell values: text, numbers, or links and buttons (a row's actions). */
  rows: readonly Row[];
  /** Needed for row links' ids (focus return from a drawer): `{id}-row-{rowId}`. */
  id?: string;
  /** Row height (IPB-07-13): compact 36 px, comfortable 44 px. */
  density?: "compact" | "comfortable";
  /** Each row's stable id (default its index): the checkbox value and the row link's id. */
  rowId?: (row: Row, index: number) => string;
  /**
   * The record each row opens: the row header (or the first column) becomes a link stretched over
   * the whole row (standard §5). Keep other links and buttons out of the cells; use `rowActions`.
   */
  rowHref?: (row: Row, index: number) => string | undefined;
  /** A row's own actions (a `LinkMenu` or buttons), in a last column above the row link. */
  rowActions?: (row: Row, index: number) => ReactNode;
  /** Selection checkboxes posting with a bulk action form. */
  selection?: DataTableSelection;
  /** Keep the header in view: the table scrolls inside its region (at most 70% of the screen). */
  stickyHeader?: boolean;
  /** Keep the first column (and the checkbox column) in view when the table scrolls sideways. */
  stickyFirstColumn?: boolean;
  /** Shown in one cell across the table when there are no rows (an `EmptyState`). */
  empty?: ReactNode;
  t?: Messages;
}

const sortMark = { ascending: "\u2191", descending: "\u2193" } as const;

export function DataTable({
  caption,
  columns,
  rows,
  id,
  density = "comfortable",
  rowId = (_row, i) => String(i),
  rowHref,
  rowActions,
  selection,
  stickyHeader = false,
  stickyFirstColumn = false,
  empty,
  t = en,
}: DataTableProps) {
  const auto = useId();
  // Row links need an id on the region for their script (focus return, whole-row clicks).
  const regionId = id ?? (rowHref ? `ibx-table-${auto.replace(/[^\w-]/g, "")}` : undefined);
  // Without the R2c props the markup is as before (the class list, the cells, no extra columns).
  const linkCol = rowHref ? (columns.find((c) => c.rowHeader) ?? columns[0])?.key : undefined;
  const checked = new Set(selection?.selected ?? []);
  const tableClass = [
    "ibx-table",
    density === "compact" ? "ibx-table--compact" : "",
    stickyFirstColumn ? "ibx-table--pin-first" : "",
    selection ? "ibx-table--select" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const span = columns.length + (selection ? 1 : 0) + (rowActions ? 1 : 0);
  return (
    <div
      className={stickyHeader ? "ibx-table-wrap ibx-table-wrap--sticky" : "ibx-table-wrap"}
      role="region"
      aria-label={caption}
      tabIndex={0}
      id={regionId}
    >
      <table className={tableClass}>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {selection ? (
              <th scope="col" className="ibx-table__select">
                <span className="ibx-visually-hidden">{t.t("ui.table.select_column")}</span>
              </th>
            ) : null}
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                aria-sort={c.sort ?? (c.sortHref ? "none" : undefined)}
                className={c.numeric ? "ibx-num" : undefined}
              >
                {c.sortHref ? (
                  <a className="ibx-table__sort" href={c.sortHref}>
                    {c.header}
                    <span className="ibx-table__sortmark" aria-hidden="true">
                      {c.sort ? sortMark[c.sort] : "\u2195"}
                    </span>
                  </a>
                ) : (
                  c.header
                )}
              </th>
            ))}
            {rowActions ? (
              <th scope="col" className="ibx-table__actions">
                <span className="ibx-visually-hidden">{t.t("ui.table.actions")}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && empty !== undefined ? (
            <tr className="ibx-table__empty">
              <td colSpan={span}>{empty}</td>
            </tr>
          ) : null}
          {rows.map((r, i) => {
            const rid = rowId(r, i);
            const href = rowHref?.(r, i);
            const cell = (c: Column) =>
              href && c.key === linkCol ? (
                <a
                  className="ibx-table__rowlink"
                  href={href}
                  id={id ? `${id}-row-${rid}` : undefined}
                >
                  {r[c.key]}
                </a>
              ) : (
                r[c.key]
              );
            const rowClass = href ? "ibx-table__row--link" : undefined;
            return (
              <tr key={selection || rowHref || rowActions ? rid : i} className={rowClass}>
                {selection ? (
                  <td className="ibx-table__select">
                    <input
                      type="checkbox"
                      className="ibx-table__check"
                      name={selection.name ?? "ids"}
                      value={rid}
                      form={selection.form}
                      defaultChecked={checked.has(rid)}
                      aria-label={t.t("ui.table.select_row", { row: selection.label(r, i) })}
                    />
                  </td>
                ) : null}
                {columns.map((c) =>
                  c.rowHeader ? (
                    <th key={c.key} scope="row">
                      {cell(c)}
                    </th>
                  ) : (
                    <td key={c.key} className={c.numeric ? "ibx-num" : undefined}>
                      {cell(c)}
                    </td>
                  ),
                )}
                {rowActions ? <td className="ibx-table__actions">{rowActions(r, i)}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      {regionId && rowHref ? <TableRows scope={regionId} /> : null}
    </div>
  );
}

/** Density as two links (the list's URL with each density), the current one marked. */
export function DensityToggle({
  current,
  compactHref,
  comfortableHref,
  t = en,
}: {
  current: "compact" | "comfortable";
  compactHref: string;
  comfortableHref: string;
  t?: Messages;
}) {
  const link = (d: "comfortable" | "compact", href: string) => (
    <a
      className="ibx-segmented__item"
      href={href}
      aria-current={current === d ? "true" : undefined}
    >
      {t.t(`ui.table.density_${d}`)}
    </a>
  );
  return (
    <div className="ibx-segmented" role="group" aria-label={t.t("ui.table.density")}>
      {link("comfortable", comfortableHref)}
      {link("compact", compactHref)}
    </div>
  );
}

/**
 * The row above a table: filter chips and the search on the left (`children`), the view tools on
 * the right (`end`: saved views, the column chooser, density, export).
 */
export function TableToolbar({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  return (
    <div className="ibx-tabletools">
      <div className="ibx-tabletools__start">{children}</div>
      {end !== undefined ? <div className="ibx-tabletools__end">{end}</div> : null}
    </div>
  );
}

/** A horizontal bar chart with direct labels, a summary and the data table (IPB-06 §06.4.7). */
export function BarChart({
  id,
  title,
  summary,
  data,
  unit = "",
  t = en,
}: {
  id: string;
  title: string;
  summary: string;
  data: readonly { label: string; value: number }[];
  unit?: string;
  t?: Messages;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const rowH = 28;
  const width = 480;
  const labelW = 160;
  return (
    <figure className="ibx-chart">
      <figcaption className="ibx-chart__title">{title}</figcaption>
      <svg
        role="img"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-summary`}
        viewBox={`0 0 ${width} ${data.length * rowH + 8}`}
        className="ibx-chart__svg"
      >
        <title id={`${id}-title`}>{title}</title>
        {data.map((d, i) => {
          const w = Math.round(((width - labelW - 60) * d.value) / max);
          const y = i * rowH + 4;
          return (
            <g key={d.label}>
              <text x={0} y={y + 18} className="ibx-chart__label">
                {d.label}
              </text>
              <rect x={labelW} y={y + 4} width={w} height={rowH - 10} className="ibx-chart__bar" />
              <text x={labelW + w + 6} y={y + 18} className="ibx-chart__value">
                {d.value}
                {unit}
              </text>
            </g>
          );
        })}
      </svg>
      <p id={`${id}-summary`} className="ibx-chart__summary">
        {summary}
      </p>
      <details className="ibx-chart__table">
        <summary>{t.t("ui.chart.view_table")}</summary>
        <DataTable
          caption={title}
          columns={[
            { key: "label", header: "Item", rowHeader: true },
            { key: "value", header: unit ? `Value (${unit})` : "Value", numeric: true },
          ]}
          rows={data.map((d) => ({ label: d.label, value: d.value }))}
        />
      </details>
    </figure>
  );
}
