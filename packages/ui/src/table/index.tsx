// @infrabyx/ui/table (R2c, R1-D-488): the bulk action bar, the form the full DataTable's selection
// posts with, in its own subpath so a page without it loads none of its script. The server
// `DataTable` (root export) keeps rows, links, actions, sorting links and selection checkboxes; the
// table for long lists is `@infrabyx/ui/virtual-table`.
import type { ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { BulkActionBarView } from "./bulk-bar.js";

export type { BulkActionBarStrings, BulkActionBarViewProps } from "./bulk-bar.js";
export { BulkActionBarView };

const en = messages("en-IN");

/**
 * The bar of actions on the selected rows: the form `DataTable`'s `selection.form` (or a
 * `VirtualTable`'s) names. Put it above the table; its submit buttons post the selected ids as
 * `name` (default `ids`) with the button's own `name` and `value`.
 */
export function BulkActionBar({
  formId,
  action,
  method = "post",
  name = "ids",
  csrfToken,
  label,
  children,
  t = en,
}: {
  formId: string;
  action: string;
  method?: "get" | "post";
  name?: string;
  csrfToken?: string;
  /** The form's name; "Actions on selected rows" by default. */
  label?: string;
  children: ReactNode;
  t?: Messages;
}) {
  return (
    <BulkActionBarView
      formId={formId}
      action={action}
      method={method}
      name={name}
      {...(csrfToken ? { csrfToken } : {})}
      strings={{
        label: label ?? t.t("ui.table.bulk_label"),
        selected: t.t("ui.table.selected", { count: "{count}" }),
        none: t.t("ui.table.none_selected"),
        selectFirst: t.t("ui.table.select_first"),
        selectAll: t.t("ui.table.select_all"),
        clear: t.t("ui.table.clear_selection"),
      }}
    >
      {children}
    </BulkActionBarView>
  );
}
