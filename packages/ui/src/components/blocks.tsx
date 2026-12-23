// Whole-block targets (FinbyxCl PR-FBX-988 R2a; R1-D-483; the product's modern UI/UX standard
// §2): a card, tile or list row that opens or selects one thing is ONE click target over its whole
// area. One real `<a>` (navigation) or `<button>` (action) carries the block's name; its `::after`
// is stretched over the positioned block, so a click anywhere on the block follows it, with no
// script. Secondary actions sit in their own slot above that layer, each its own focus stop, and
// nothing interactive is nested inside the primary target. Hover, pressed, focus (the 2 px token
// ring drawn around the whole block) and selected states belong to the whole block. Server
// components; the look beyond structure is in `workbench.css`.
import { Children, isValidElement, useId, type ReactNode } from "react";
import { formatDateDisplay, isoDate } from "../i18n/format.js";
import { messages, type Messages } from "../i18n/messages.js";
import { FieldError, fieldMessageAttributes, type FieldMessages } from "./forms.js";
import { OverlayKeys } from "./overlay-client.js";

const en = messages("en-IN");

/** A form submission: the block is a `<button>` posting `name=value` (to `form`, if given). */
export interface BlockAction {
  name: string;
  value: string;
  form?: string;
  formAction?: string;
}

/** The primary target of a block: exactly one of these is given. */
export interface BlockTarget {
  /** Navigation: the block is a link. */
  href?: string;
  /** An action posted with a form: the block is a submit button. */
  action?: BlockAction;
  /** An action in a client component: the block is a button. */
  onClick?: () => void;
}

interface BlockBase extends BlockTarget {
  /** The block's name: the link or button text. */
  title: ReactNode;
  /** One short sentence, read after the name (`aria-describedby`). */
  description?: ReactNode;
  /** The current page or record (`aria-current`) in a set of navigation blocks. */
  current?: boolean;
  /** Selected in a set (tinted, with the accent bar); the name gains "Selected". */
  selected?: boolean;
  /** Set to say why the block cannot be opened now; the block then has no target. */
  disabledReason?: string;
  /** Secondary controls (a menu button, "Approve", a checkbox): placed above the click layer. */
  actions?: ReactNode;
  className?: string;
  t?: Messages;
}

function targetOf(p: BlockTarget): "link" | "button" | "none" {
  return p.href !== undefined ? "link" : p.action || p.onClick ? "button" : "none";
}

/** The stretched primary target (or the plain name when disabled). */
function Target({
  p,
  describedBy,
  children,
}: {
  p: BlockBase;
  describedBy: string | undefined;
  children: ReactNode;
}) {
  const kind = p.disabledReason ? "none" : targetOf(p);
  const t = p.t ?? en;
  const state = p.selected ? (
    <span className="ibx-visually-hidden">{`, ${t.t("ui.block.selected")}`}</span>
  ) : null;
  if (kind === "link")
    return (
      <a
        className="ibx-block__link"
        href={p.href}
        aria-describedby={describedBy}
        aria-current={p.current ? "page" : undefined}
      >
        {children}
        {state}
      </a>
    );
  if (kind === "button")
    return (
      <button
        className="ibx-block__link ibx-block__button"
        type={p.action ? "submit" : "button"}
        name={p.action?.name}
        value={p.action?.value}
        form={p.action?.form}
        formAction={p.action?.formAction}
        onClick={p.onClick}
        aria-describedby={describedBy}
        aria-pressed={p.selected === undefined || !p.onClick ? undefined : p.selected}
      >
        {children}
        {p.action ? state : null}
      </button>
    );
  return <span className="ibx-block__name">{children}</span>;
}

function blockClass(base: string, p: BlockBase) {
  return [
    "ibx-block",
    base,
    p.current || p.selected ? "ibx-block--selected" : "",
    p.disabledReason ? "ibx-block--disabled" : "",
    p.className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

const ids = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(" ") || undefined;

export interface ClickableCardProps extends BlockBase {
  /** The heading level of the title in the page's outline (default 3). */
  level?: 2 | 3 | 4;
  /** A small line above the title (a type or a reference). */
  eyebrow?: ReactNode;
  /** A leading icon (decorative; the name carries the meaning). */
  icon?: ReactNode;
  /** Key facts under the description. */
  meta?: ReactNode;
  /** A status chip, shown on the right of the title. */
  status?: ReactNode;
}

/** A card that opens or selects one thing over its whole area (standard §2.1–2.5). */
export function ClickableCard(p: ClickableCardProps) {
  const id = useId();
  const H = `h${p.level ?? 3}` as "h2" | "h3" | "h4";
  const desc = p.description ? `${id}-d` : undefined;
  const reason = p.disabledReason ? `${id}-r` : undefined;
  return (
    <div className={blockClass("ibx-card", p)}>
      {p.icon ? (
        <span className="ibx-block__icon" aria-hidden="true">
          {p.icon}
        </span>
      ) : null}
      <div className="ibx-block__body">
        {p.eyebrow ? <p className="ibx-block__eyebrow">{p.eyebrow}</p> : null}
        <div className="ibx-block__titlerow">
          <H className="ibx-block__title">
            <Target p={p} describedBy={ids(desc, reason)}>
              {p.title}
            </Target>
          </H>
          {p.status ? <span className="ibx-block__status">{p.status}</span> : null}
        </div>
        {p.description ? (
          <p className="ibx-block__desc" id={desc}>
            {p.description}
          </p>
        ) : null}
        {p.meta ? <div className="ibx-block__meta">{p.meta}</div> : null}
        {p.disabledReason ? (
          <p className="ibx-block__reason" id={reason}>
            {p.disabledReason}
          </p>
        ) : null}
      </div>
      {p.actions ? <div className="ibx-block__actions">{p.actions}</div> : null}
    </div>
  );
}

export interface TileProps extends Omit<BlockBase, "description"> {
  /** The figure, already formatted (`formatAmountInr`, `formatAmountShortInr`, a count). */
  value: ReactNode;
  /** The context or trend line ("+4 since yesterday", "Due by 31-12-2026"). */
  context?: ReactNode;
  /** An arrow beside the context line; its meaning is in the context text. */
  trend?: "up" | "down" | "flat";
}

const TREND = { up: "\u2191", down: "\u2193", flat: "\u2192" } as const;

/** A KPI or queue tile: label, value, context; the whole tile drills down (standard §4). */
export function Tile(p: TileProps) {
  const id = useId();
  const reason = p.disabledReason ? `${id}-r` : undefined;
  return (
    <div className={blockClass("ibx-tile", p)}>
      <div className="ibx-tile__label">
        <Target p={p} describedBy={ids(`${id}-v`, p.context ? `${id}-c` : undefined, reason)}>
          {p.title}
        </Target>
      </div>
      <div className="ibx-tile__value" id={`${id}-v`}>
        {p.value}
      </div>
      {p.context ? (
        <p className={`ibx-tile__context${p.trend ? ` ibx-tile__context--${p.trend}` : ""}`}>
          {p.trend ? (
            <span className="ibx-tile__trend" aria-hidden="true">
              {TREND[p.trend]}
            </span>
          ) : null}
          <span id={`${id}-c`}>{p.context}</span>
        </p>
      ) : null}
      {p.disabledReason ? (
        <p className="ibx-block__reason" id={reason}>
          {p.disabledReason}
        </p>
      ) : null}
      {p.actions ? <div className="ibx-block__actions">{p.actions}</div> : null}
    </div>
  );
}

export interface ListRowProps extends BlockBase {
  /** A leading icon or avatar (decorative). */
  icon?: ReactNode;
  /** Key facts, shown in one line after the title. */
  facts?: readonly ReactNode[];
  /** A status chip. */
  status?: ReactNode;
  /** Age or due date (a `<DateDisplay>` or "3 d"). */
  aside?: ReactNode;
}

/** A row of a list or queue (inbox items, search results, approvals): the whole row opens it. */
export function ListRow(p: ListRowProps) {
  const id = useId();
  const desc = p.description ? `${id}-d` : undefined;
  const facts = p.facts?.length ? `${id}-f` : undefined;
  const reason = p.disabledReason ? `${id}-r` : undefined;
  return (
    <div className={blockClass("ibx-row", p)}>
      {p.icon ? (
        <span className="ibx-block__icon" aria-hidden="true">
          {p.icon}
        </span>
      ) : null}
      <div className="ibx-block__body">
        <div className="ibx-block__title">
          <Target p={p} describedBy={ids(desc, facts, reason)}>
            {p.title}
          </Target>
        </div>
        {p.description ? (
          <p className="ibx-block__desc" id={desc}>
            {p.description}
          </p>
        ) : null}
        {p.facts?.length ? (
          <ul className="ibx-row__facts" id={facts}>
            {p.facts.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        ) : null}
        {p.disabledReason ? (
          <p className="ibx-block__reason" id={reason}>
            {p.disabledReason}
          </p>
        ) : null}
      </div>
      {p.status ? <span className="ibx-block__status">{p.status}</span> : null}
      {p.aside ? <span className="ibx-row__aside">{p.aside}</span> : null}
      {p.actions ? <div className="ibx-block__actions">{p.actions}</div> : null}
    </div>
  );
}

/**
 * A list of blocks: each child in its own `<li>`, with an optional heading (a group header) and a
 * count. `cards` and `tiles` lay out in a responsive grid; `rows` stack.
 */
export function BlockList({
  layout = "rows",
  heading,
  level = 2,
  count,
  label,
  children,
}: {
  layout?: "rows" | "cards" | "tiles";
  heading?: ReactNode;
  level?: 2 | 3 | 4;
  /** Shown after the heading ("· 12"). */
  count?: number;
  /** The list's name when there is no heading. */
  label?: string;
  children: ReactNode;
}) {
  const id = useId();
  const H = `h${level}` as "h2" | "h3" | "h4";
  const items = Children.toArray(children).filter(isValidElement);
  return (
    <section className={`ibx-blocklist ibx-blocklist--${layout}`}>
      {heading ? (
        <H className="ibx-blocklist__heading" id={`${id}-h`}>
          {heading}
          {count === undefined ? null : <span className="ibx-blocklist__count">{count}</span>}
        </H>
      ) : null}
      <ul
        className="ibx-blocklist__list"
        aria-labelledby={heading ? `${id}-h` : undefined}
        aria-label={heading ? undefined : label}
      >
        {items.map((c, i) => (
          <li className="ibx-blocklist__item" key={c.key ?? i}>
            {c}
          </li>
        ))}
      </ul>
    </section>
  );
}

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";
const CHIP_ICON: Record<StatusTone, string> = {
  success: "\u2713",
  warning: "!",
  danger: "\u2715",
  info: "i",
  neutral: "\u2022",
};

/** A status: colour, an icon and text, never colour alone (standard §4; IPB-06 SC 1.4.1). */
export function StatusChip({
  tone,
  children,
  icon,
}: {
  tone: StatusTone;
  children: ReactNode;
  /** Replaces the default glyph (decorative). */
  icon?: ReactNode;
}) {
  return (
    <span className={`ibx-chip ibx-chip--${tone}`}>
      <span className="ibx-chip__icon" aria-hidden="true">
        {icon ?? CHIP_ICON[tone]}
      </span>
      {children}
    </span>
  );
}

export interface FilterChip {
  /** "Status: Overdue". */
  label: string;
  /** The URL of this page without this filter. */
  removeHref: string;
}

/**
 * The active filters above a list: each chip is a link to the same page without its filter, so
 * the URL is the state (shareable, back-button safe), with "Clear all" (standard §7).
 */
export function FilterChips({
  chips,
  clearHref,
  label,
  t = en,
}: {
  chips: readonly FilterChip[];
  clearHref?: string;
  label?: string;
  t?: Messages;
}) {
  if (chips.length === 0) return null;
  return (
    <div className="ibx-filterchips" role="group" aria-label={label ?? t.t("ui.filters.active")}>
      <ul className="ibx-filterchips__list">
        {chips.map((c) => (
          <li key={c.removeHref}>
            <a
              className="ibx-fchip"
              href={c.removeHref}
              aria-label={t.t("ui.filters.remove", { filter: c.label })}
            >
              <span className="ibx-fchip__label">{c.label}</span>
              <span className="ibx-fchip__x" aria-hidden="true">
                {"\u00D7"}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {clearHref ? (
        <a className="ibx-filterchips__clear" href={clearHref}>
          {t.t("ui.filters.clear_all")}
        </a>
      ) : null}
    </div>
  );
}

export interface FilterField {
  /** The query parameter. */
  key: string;
  /** Its label ("Status"). */
  label: string;
  /** The label of a value ("overdue" → "Overdue"); the raw value otherwise. */
  valueLabel?: (value: string) => string;
}

/**
 * The chips for the filters in a query string: one chip per value of each known parameter, each
 * linking to `pathname` with that value removed (and `page` reset), plus the "Clear all" link.
 * Unknown parameters (sort, view) are kept.
 */
export function filterChipsFromQuery(
  pathname: string,
  search: string | URLSearchParams,
  fields: readonly FilterField[],
): { chips: FilterChip[]; clearHref: string | undefined } {
  const params = new URLSearchParams(search);
  const href = (q: URLSearchParams) => {
    q.delete("page");
    const s = q.toString();
    return s ? `${pathname}?${s}` : pathname;
  };
  const chips: FilterChip[] = [];
  for (const f of fields)
    for (const v of params.getAll(f.key)) {
      if (v === "") continue;
      const q = new URLSearchParams(params);
      q.delete(f.key);
      for (const other of params.getAll(f.key)) if (other !== v) q.append(f.key, other);
      chips.push({ label: `${f.label}: ${f.valueLabel?.(v) ?? v}`, removeHref: href(q) });
    }
  if (chips.length === 0) return { chips, clearHref: undefined };
  const all = new URLSearchParams(params);
  for (const f of fields) all.delete(f.key);
  return { chips, clearHref: href(all) };
}

export interface OptionCard {
  value: string;
  label: ReactNode;
  description?: ReactNode;
  /** Decorative. */
  icon?: ReactNode;
  /**
   * A picture as wide as the card, above its text (PR-EQ-037): a layout, a colour scheme. Decorative,
   * so the label and description say what it shows.
   */
  picture?: ReactNode;
  /** Why it cannot be chosen; the option is then disabled. */
  disabledReason?: string;
}

/**
 * Radio or checkbox cards: native inputs whose label is the whole card, so a click anywhere on it
 * chooses, Space toggles, arrow keys move within a radio group and the form posts without script
 * (standard §2.7).
 */
export function OptionCardGroup({
  id: groupId,
  legend,
  name,
  type = "radio",
  options,
  defaultValue,
  required,
  hint,
  error,
  validation,
  columns,
  t = en,
}: {
  /** The fieldset's id, for the error summary's link (PR-FBX-1001); `name` works there too. */
  id?: string;
  legend: ReactNode;
  name: string;
  type?: "radio" | "checkbox";
  options: readonly OptionCard[];
  /** The chosen value(s) when the page loads. */
  defaultValue?: string | readonly string[];
  required?: boolean;
  hint?: ReactNode;
  /** Inline validation message (also listed in the page's error summary). */
  error?: string;
  /** Messages for `ValidatedForm`'s check of a required radio group (PR-OH-20, PR-EQ-022 (1)). */
  validation?: FieldMessages;
  t?: Messages;
  /** Cards per row on wide screens (default: as many as fit). */
  columns?: 1 | 2 | 3;
}) {
  const id = useId();
  const chosen = new Set(
    defaultValue === undefined
      ? []
      : typeof defaultValue === "string"
        ? [defaultValue]
        : defaultValue,
  );
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-err` : undefined;
  const checked = type === "radio" && required === true;
  const words = checked
    ? fieldMessageAttributes({ valueMissing: t.t("ui.options.missing"), ...validation })
    : {};
  return (
    <fieldset
      id={groupId}
      className={`ibx-options${error ? " ibx-options--error" : ""}${columns ? ` ibx-options--cols-${columns}` : ""}`}
      // A plain fieldset is a "group", which may not carry aria-required (PR-FBX-990).
      role={type === "radio" && required ? "radiogroup" : undefined}
      aria-describedby={ids(hintId, errorId)}
      aria-required={type === "radio" && required ? true : undefined}
    >
      <legend className="ibx-options__legend">{legend}</legend>
      {hint ? (
        <p className="ibx-field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      <FieldError id={`${id}-err`} error={error} live={checked} />
      <div className="ibx-options__list">
        {options.map((o, i) => {
          const d = o.description || o.disabledReason ? `${id}-${i}-d` : undefined;
          return (
            <label
              className={`ibx-option${o.picture ? " ibx-option--picture" : ""}${o.disabledReason ? " ibx-option--disabled" : ""}`}
              key={o.value}
            >
              {o.picture ? (
                <span className="ibx-option__picture" aria-hidden="true">
                  {o.picture}
                </span>
              ) : null}
              <input
                className="ibx-option__input"
                type={type}
                name={name}
                value={o.value}
                defaultChecked={chosen.has(o.value)}
                disabled={o.disabledReason ? true : undefined}
                required={type === "radio" && required ? true : undefined}
                aria-describedby={d}
                aria-invalid={error ? true : undefined}
                {...words}
              />
              {o.icon ? (
                <span className="ibx-option__icon" aria-hidden="true">
                  {o.icon}
                </span>
              ) : null}
              <span className="ibx-option__text">
                <span className="ibx-option__label">{o.label}</span>
                {d ? (
                  <span className="ibx-option__desc" id={d}>
                    {o.description}
                    {o.description && o.disabledReason ? " " : null}
                    {o.disabledReason}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The close link's target: the list's URL, with the opener's id as its fragment (focus return). */
export function overlayCloseHref(closeHref: string, returnFocusId?: string): string {
  return returnFocusId && !closeHref.includes("#")
    ? `${closeHref}#${encodeURIComponent(returnFocusId)}`
    : closeHref;
}

/**
 * A side drawer for a record's details or a quick edit, beside the list it came from (standard
 * §3): 30–40 rem on wide screens, the full width below 48rem. The URL names the open record; the
 * product's route renders the drawer, and "Close" links back to the list's URL, so the back
 * button, a reload and a shared link all work without script. With script, focus moves to the
 * title when it opens, Esc closes it, and focus returns to `returnFocusId` (the row link that
 * opened it: `DataTable` gives row links the id `{tableId}-row-{rowId}`).
 */
export function Drawer({
  title,
  closeHref,
  children,
  footer,
  subtitle,
  size = "md",
  id,
  returnFocusId,
  t = en,
}: {
  title: ReactNode;
  closeHref: string;
  children: ReactNode;
  /** The drawer's actions (a `StickyActionBar` is not needed: the footer stays in view). */
  footer?: ReactNode;
  subtitle?: ReactNode;
  /** `md` 30rem (480 px), `lg` 40rem (640 px). */
  size?: "md" | "lg";
  id?: string;
  /** The id of the element that opened the drawer; focus returns to it on close. */
  returnFocusId?: string;
  t?: Messages;
}) {
  const auto = useId();
  const sid = id ?? `ibx-drawer-${auto.replace(/[^\w-]/g, "")}`;
  const hid = `${sid}-title`;
  return (
    <section className={`ibx-drawer ibx-drawer--${size}`} id={sid} aria-labelledby={hid}>
      <div className="ibx-drawer__head">
        <div className="ibx-drawer__titles">
          <h2 className="ibx-drawer__title" id={hid} tabIndex={-1}>
            {title}
          </h2>
          {subtitle ? <p className="ibx-drawer__subtitle">{subtitle}</p> : null}
        </div>
        <a
          className="ibx-iconbutton ibx-drawer__close"
          href={overlayCloseHref(closeHref, returnFocusId)}
          data-ibx-close=""
        >
          <span aria-hidden="true">{"\u00D7"}</span>
          <span className="ibx-visually-hidden">{t.t("ui.drawer.close")}</span>
        </a>
      </div>
      <div className="ibx-drawer__body">{children}</div>
      {footer ? <div className="ibx-drawer__foot">{footer}</div> : null}
      <OverlayKeys containerId={sid} titleId={hid} {...(returnFocusId ? { returnFocusId } : {})} />
    </section>
  );
}

/**
 * The page's actions kept in view at the bottom of a long form or review screen: one primary and
 * its secondaries (standard §3). Put it last inside the form it submits.
 */
export function StickyActionBar({
  children,
  label,
  status,
  t = en,
}: {
  children: ReactNode;
  label?: string;
  /** A short status on the left ("Saved 2 minutes ago"). */
  status?: ReactNode;
  t?: Messages;
}) {
  return (
    <div className="ibx-actionbar" role="group" aria-label={label ?? t.t("ui.actionbar.label")}>
      {status ? <p className="ibx-actionbar__status">{status}</p> : null}
      <div className="ibx-actionbar__actions">{children}</div>
    </div>
  );
}

/** A date on screen: DD-MM-YYYY in tabular figures, with its ISO date for machines (standard §10). */
export function DateDisplay({ date, timeZone }: { date: Date | string; timeZone?: string }) {
  const o = timeZone ? { timeZone } : {};
  return (
    <time className="ibx-date" dateTime={isoDate(date, o)}>
      {formatDateDisplay(date, o)}
    </time>
  );
}
