// @infrabyx/ui/table (R2c, R1-D-488): the bulk action bar, the form the full DataTable's selection
// posts with, in its own subpath so a page without it loads none of its script. The server
// `DataTable` (root export) keeps rows, links, actions, sorting links and selection checkboxes; the
// table for long lists is `@infrabyx/ui/virtual-table`.
import type { ReactNode } from "react";
import { Button, type ButtonVariant } from "../components/forms.js";
import { messages, type Messages } from "../i18n/messages.js";
import { BulkActionBarView } from "./bulk-bar.js";

export type { BulkActionBarStrings, BulkActionBarViewProps } from "./bulk-bar.js";
export { BulkActionBarView };

const en = messages("en-IN");

/** One action on the selected rows (PR-EQ-042). */
export interface BulkAction {
  /** Posted as `name` (default `intent`) with this value. */
  value: string;
  name?: string;
  label: string;
  variant?: ButtonVariant;
  /** What it does to the rows, in one short sentence, shown under the button and read with it. */
  consequence?: string;
  /** Why it is off for this person or this list; the button then posts nothing. */
  disabledReason?: string;
}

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
  actions = [],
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
  /** The actions, each with its consequence and, when it is off, why. */
  actions?: readonly BulkAction[];
  /** Submit buttons of the product's own, after `actions`. */
  children?: ReactNode;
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
      {actions.map((a) => {
        const about = a.consequence
          ? `${formId}-${a.name ?? "intent"}-${a.value}-about`
          : undefined;
        return (
          <span className="ibx-bulkbar__action" key={`${a.name ?? "intent"}=${a.value}`}>
            <Button
              type="submit"
              name={a.name ?? "intent"}
              value={a.value}
              {...(a.variant ? { variant: a.variant } : {})}
              {...(about ? { describedBy: about } : {})}
              {...(a.disabledReason !== undefined ? { disabledReason: a.disabledReason } : {})}
              t={t}
            >
              {a.label}
            </Button>
            {about ? (
              <span className="ibx-bulkbar__about" id={about}>
                {a.consequence}
              </span>
            ) : null}
          </span>
        );
      })}
      {children}
    </BulkActionBarView>
  );
}
