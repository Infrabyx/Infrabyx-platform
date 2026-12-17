// @infrabyx/ui/virtual-table (R2c, R1-D-488): the table for lists longer than about 200 rows, on
// TanStack Table and TanStack Virtual (R1-D-484), in its own subpath with its own size baseline.
import { messages, type Messages } from "../i18n/messages.js";
import { VirtualTableView, type VirtualTableViewProps } from "./view.js";

export type {
  VirtualColumn,
  VirtualRow,
  VirtualTableStrings,
  VirtualTableViewProps,
} from "./view.js";
export { VirtualTableView };

const en = messages("en-IN");

/**
 * A table for long lists (more than about 200 rows): only the rows in view are in the page. Give
 * each row its cells as text, formatted on the server, with `sortValues` where the text does not
 * sort. Sorting is in the browser; for lists the server pages, use `DataTable` with `sortHref`.
 * Selection posts with a `BulkActionBar` (`@infrabyx/ui/table`) whose `formId` is
 * `selection.form`.
 */
export function VirtualTable({
  t = en,
  ...p
}: Omit<VirtualTableViewProps, "strings"> & { t?: Messages }) {
  return (
    <VirtualTableView
      {...p}
      strings={{
        selectColumn: t.t("ui.table.select_column"),
        selectRow: t.t("ui.table.select_row", { row: "{row}" }),
      }}
    />
  );
}
