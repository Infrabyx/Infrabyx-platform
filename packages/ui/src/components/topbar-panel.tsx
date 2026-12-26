// A top-bar panel (PR-EQ-036): a button in the bar that opens a list whose rows open a page or post
// an action, each with a chip if it has a state. A `<details>` disclosure, as the notification centre
// is, and not a menu: its rows may hold a description and a status, which menu items may not. It
// works without script; panels that share the page open one at a time (`name`), and with script Esc
// and a press outside close it (PR-EQ-058, PR-UDF-150). Server component.
import type { ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { BlockList, ListRow } from "./blocks.js";
import { CountText } from "./nav-label.js";
import { DisclosureKeys } from "./overlay-client.js";

const en = messages("en-IN");

interface PanelRowBase {
  id: string;
  title: ReactNode;
  /** One short line under the title. */
  description?: ReactNode;
  /** Decorative. */
  icon?: ReactNode;
  /** A `StatusChip`: the row's state in words. */
  chip?: ReactNode;
  /** The entry in use now (the entity being worked in): tinted, and "Selected" is read. */
  selected?: boolean;
  /** Why it cannot be used now. */
  disabledReason?: string;
}

/** A row that opens a page (`href`), or posts `name` = `value` to the panel's `action`. */
export type TopBarPanelRow = PanelRowBase &
  ({ href: string; post?: never } | { post: { name: string; value: string }; href?: never });

/** A list of rows with a name of its own (PR-EQ-058). */
export interface TopBarPanelSection {
  id: string;
  heading: string;
  rows: readonly TopBarPanelRow[];
}

export interface TopBarPanelProps {
  id: string;
  /** The panel's heading and the button's accessible name. */
  label: string;
  /** The button's content: an icon (decorative), or `text` shown beside it. */
  icon?: ReactNode;
  text?: string;
  /** A count on the button, read as "(3 new)". */
  badge?: number;
  rows?: readonly TopBarPanelRow[];
  /** After `rows`: more lists, each under its own heading. */
  sections?: readonly TopBarPanelSection[];
  /** Beside the panel's heading: one button or link. */
  aside?: ReactNode;
  /** Where the posting rows go; required when a row has `post`. */
  action?: string;
  /** A hidden field the product's form handling needs (a CSRF token). */
  csrf?: { name: string; value: string };
  /** Under the rows: a link to the whole list, a short note. */
  footer?: ReactNode;
  t?: Messages;
}

export function TopBarPanel(p: TopBarPanelProps) {
  const t = p.t ?? en;
  const rows = p.rows ?? [];
  const posts = [...rows, ...(p.sections ?? []).flatMap((s) => s.rows)].some((r) => r.post);
  if (posts && p.action === undefined)
    throw new Error("TopBarPanel: a row that posts needs the panel's action");
  if (p.icon === undefined && !p.text) throw new Error("TopBarPanel: give an icon or a text");
  const formId = `${p.id}-form`;
  // The hidden name is not repeated when the visible text already is the name.
  const named = p.text !== undefined && p.text === p.label;
  const row = (r: TopBarPanelRow) => (
    <ListRow
      key={r.id}
      title={r.title}
      {...(r.post ? { action: { ...r.post, form: formId } } : { href: r.href })}
      {...(r.description !== undefined ? { description: r.description } : {})}
      {...(r.icon !== undefined ? { icon: r.icon } : {})}
      {...(r.chip !== undefined ? { status: r.chip } : {})}
      {...(r.selected ? { selected: true } : {})}
      {...(r.disabledReason !== undefined ? { disabledReason: r.disabledReason } : {})}
      t={t}
    />
  );
  return (
    <details className="ibx-panel" id={p.id} name="ibx-topbar-panel">
      <summary className={`${p.text ? "ibx-button" : "ibx-iconbutton"} ibx-panel__button`}>
        {p.icon !== undefined ? (
          <span className="ibx-nav-icon" aria-hidden="true">
            {p.icon}
          </span>
        ) : null}
        {named ? null : (
          <span className="ibx-visually-hidden">{p.text ? `${p.label}: ` : p.label}</span>
        )}
        {p.text ? <span className="ibx-panel__text">{p.text}</span> : null}
        {p.badge !== undefined && p.badge > 0 ? (
          <span className={p.text ? undefined : "ibx-iconbutton__badge"}>
            <CountText count={p.badge} t={t} kind="new" />
          </span>
        ) : null}
      </summary>
      <section className="ibx-panel__body" aria-labelledby={`${p.id}-h`}>
        <div className="ibx-panel__head">
          <h2 className="ibx-panel__heading" id={`${p.id}-h`}>
            {p.label}
          </h2>
          {p.aside}
        </div>
        {posts ? (
          <form id={formId} method="post" action={p.action}>
            {p.csrf ? <input type="hidden" name={p.csrf.name} value={p.csrf.value} /> : null}
          </form>
        ) : null}
        {rows.length ? <BlockList label={p.label}>{rows.map(row)}</BlockList> : null}
        {(p.sections ?? []).map((s) => (
          <BlockList key={s.id} heading={s.heading} level={3}>
            {s.rows.map(row)}
          </BlockList>
        ))}
        {p.footer !== undefined ? <div className="ibx-panel__foot">{p.footer}</div> : null}
      </section>
      <DisclosureKeys within={p.id} />
    </details>
  );
}
