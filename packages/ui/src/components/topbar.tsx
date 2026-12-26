// The top bar's parts and the page header (FinbyxCl PR-FBX-988; R1-D-480; IPB-07-05, IPB-07-06):
// a business-date chip, a wide search field with its shortcut hint, a Create menu, icon buttons
// (inbox, notifications, help) with accessible names and badges, an account menu, the sidebar's
// frame and the page header (breadcrumb, title, subtitle, primary action). Server-rendered except
// the two menus, which are `LinkMenu` (client): they hand it the catalogue's templates as data,
// never the translator, which Next.js refuses to send (PR-FBX-991). Generic: the product supplies
// every label, link, icon and count. No inline styles; the look is the stylesheet's
// (`workbench.css` when opted in).
import type { ReactNode } from "react";
import { formatDate, initialsOf } from "../i18n/format.js";
import { messages, messagesData, type Messages } from "../i18n/messages.js";
import { LinkMenu, type LinkMenuSection } from "./link-menu.js";
import { LINK_MENU_KEYS } from "./nav-core.js";
import { CountText } from "./nav-label.js";
import { searchGuardText } from "./search-text.js";
import { SearchGuard } from "./search-guard.js";
import { Breadcrumb, type NavLink } from "./shell.js";

const en = messages("en-IN");

/** The business date the system is working on: text, not a control. `date` is `YYYY-MM-DD`. */
export function BusinessDateChip({
  date,
  display,
  icon,
  t = en,
}: {
  date: string;
  /** The date as shown; by default the platform's date format. */
  display?: string;
  icon?: ReactNode;
  t?: Messages;
}) {
  return (
    <p className="ibx-bizdate">
      {icon !== undefined ? (
        <span className="ibx-nav-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="ibx-bizdate__label">{t.t("ui.topbar.business_date")}</span>{" "}
      <time className="ibx-bizdate__value" dateTime={date}>
        {display ?? formatDate(`${date}T12:00:00+05:30`)}
      </time>
    </p>
  );
}

/**
 * One search field for the top bar. The query is POSTed, as the command palette's is, so it never
 * reaches a URL. In the browser the query is checked before it is sent (PR-FBX-997): a protected
 * identifier is cleared and never sent, and the field's alert says why; without script the server's
 * own check (`globalSearch`) still refuses it. `shortcut` is shown as a key hint and set as
 * `aria-keyshortcuts`; the product binds the key (its `ShortcutRegistry`) to focus `#<id>`.
 */
export function TopSearch({
  action,
  placeholder,
  shortcut,
  csrfToken,
  icon,
  id = "top-search",
  minLength,
  t = en,
}: {
  action: string;
  placeholder?: string;
  /** The key that focuses the field, as shown (`/`, `Ctrl+K`). */
  shortcut?: string;
  csrfToken?: string;
  icon?: ReactNode;
  id?: string;
  /** The shortest query (default 3); give your `globalSearch` the same number. */
  minLength?: number;
  t?: Messages;
}) {
  const hintId = shortcut ? `${id}-hint` : undefined;
  const formId = `${id}-form`;
  const errorId = `${id}-error`;
  return (
    <form className="ibx-topsearch" id={formId} method="post" action={action} role="search">
      {csrfToken ? <input type="hidden" name="csrf" value={csrfToken} /> : null}
      <label className="ibx-visually-hidden" htmlFor={id}>
        {t.t("ui.search.label")}
      </label>
      {icon !== undefined ? (
        <span className="ibx-nav-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <input
        className="ibx-topsearch__input"
        id={id}
        name="q"
        type="search"
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        placeholder={placeholder}
        aria-describedby={hintId ? `${hintId} ${errorId}` : errorId}
        aria-keyshortcuts={shortcut ? shortcut.replace(/^Ctrl\+/i, "Control+") : undefined}
      />
      {shortcut ? (
        <>
          <kbd className="ibx-kbd ibx-topsearch__key" aria-hidden="true">
            {shortcut}
          </kbd>
          <span className="ibx-visually-hidden" id={hintId}>
            {t.t("ui.topbar.search_shortcut", { key: shortcut })}
          </span>
        </>
      ) : null}
      <p
        className="ibx-field__error ibx-search-error ibx-topsearch__error"
        id={errorId}
        role="alert"
      />
      <SearchGuard
        formId={formId}
        inputId={id}
        errorId={errorId}
        text={searchGuardText(t, { minLength })}
        minLength={minLength}
      />
    </form>
  );
}

/**
 * An icon-only link or button. `label` is its accessible name (hidden text, so it is also what a
 * translator and a voice user see); `badge` adds a count, read as "(3 new)".
 */
export function IconButton({
  label,
  icon,
  href,
  badge,
  type = "button",
  t = en,
}: {
  label: string;
  icon: ReactNode;
  /** A link when given; a button otherwise. */
  href?: string;
  badge?: number;
  type?: "button" | "submit";
  t?: Messages;
}) {
  const body = (
    <>
      <span className="ibx-nav-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="ibx-visually-hidden">{label}</span>
      {badge !== undefined && badge > 0 ? (
        <span className="ibx-iconbutton__badge">
          <CountText count={badge} t={t} kind="new" />
        </span>
      ) : null}
    </>
  );
  return href ? (
    <a className="ibx-iconbutton" href={href}>
      {body}
    </a>
  ) : (
    <button className="ibx-iconbutton" type={type}>
      {body}
    </button>
  );
}

/** The Create menu: a menu button of links to the forms that create something. */
export function CreateMenu({
  sections,
  label,
  icon,
  id = "create-menu",
  t = en,
}: {
  sections: readonly LinkMenuSection[];
  /** The button's text; "Create" by default. */
  label?: string;
  icon?: ReactNode;
  id?: string;
  t?: Messages;
}) {
  return (
    <LinkMenu
      id={id}
      sections={sections}
      variant="ibx-switcher--create"
      strings={messagesData(t, LINK_MENU_KEYS)}
      button={
        <>
          {icon !== undefined ? (
            <span className="ibx-nav-icon" aria-hidden="true">
              {icon}
            </span>
          ) : null}
          {label ?? t.t("ui.topbar.create")}
        </>
      }
    />
  );
}

/**
 * The account menu: initials (or a picture) on the button, the person's name as its accessible
 * name, and links (profile, preferences). "Sign out" is an entry with a `form`, which posts to the
 * product with the form's token (PR-LD-35).
 */
export function AccountMenu({
  name,
  initials = initialsOf(name),
  picture,
  sections,
  id = "account-menu",
  t = en,
}: {
  name: string;
  /** Shown on the button; by default from `name` ("Asha Kumar" → "AK"; PR-FBX-989). */
  initials?: string;
  /** A decorative picture, shown instead of the initials. */
  picture?: ReactNode;
  sections: readonly LinkMenuSection[];
  id?: string;
  t?: Messages;
}) {
  return (
    <LinkMenu
      id={id}
      sections={sections}
      variant="ibx-switcher--account"
      strings={messagesData(t, LINK_MENU_KEYS)}
      button={
        <>
          <span className="ibx-avatar" aria-hidden="true">
            {picture ?? initials}
          </span>
          <span className="ibx-visually-hidden">
            {t.t("ui.topbar.account")}: {name}
          </span>
        </>
      }
    />
  );
}

/**
 * The sidebar's frame: the workspace switcher on top, a context line (the entity in use), the
 * navigation, and Settings and Help at the foot (they live in the shell, not in the seven,
 * IPB-07-05), in one complementary landmark. Pass it as `AppShell`'s `sidebar`.
 */
export function SidebarFrame({
  top,
  context,
  nav,
  footer,
  label,
  t = en,
}: {
  top?: ReactNode;
  context?: ReactNode;
  nav: ReactNode;
  footer?: ReactNode;
  /** The region's name; "Workspace" by default. */
  label?: string;
  t?: Messages;
}) {
  // A complementary landmark, so the workspace and context lines are inside a landmark too.
  return (
    <aside className="ibx-sideframe" aria-label={label ?? t.t("ui.workspace.label")}>
      {top !== undefined ? <div className="ibx-sideframe__top">{top}</div> : null}
      {context !== undefined ? <div className="ibx-sideframe__context">{context}</div> : null}
      <div className="ibx-sideframe__nav">{nav}</div>
      {footer !== undefined ? <div className="ibx-sideframe__foot">{footer}</div> : null}
    </aside>
  );
}

export interface PageAction {
  label: string;
  href: string;
  /** Decorative. */
  icon?: ReactNode;
}

/**
 * The page header: breadcrumb, the page's one `h1`, a one-line subtitle, and the primary action on
 * the right (one per page, IPB-07-06), with any secondary actions before it.
 */
export function PageHeader({
  title,
  subtitle,
  breadcrumb,
  primaryAction,
  actions,
  t = en,
}: {
  title: string;
  subtitle?: string;
  breadcrumb?: readonly NavLink[];
  primaryAction?: PageAction;
  actions?: ReactNode;
  t?: Messages;
}) {
  return (
    <div className="ibx-pagehead">
      <div className="ibx-pagehead__text">
        {breadcrumb ? <Breadcrumb items={breadcrumb} t={t} /> : null}
        <h1 className="ibx-pagehead__title">{title}</h1>
        {subtitle ? <p className="ibx-pagehead__subtitle">{subtitle}</p> : null}
      </div>
      {primaryAction || actions ? (
        <div className="ibx-pagehead__actions">
          {actions}
          {primaryAction ? (
            <a className="ibx-button ibx-button--primary" href={primaryAction.href}>
              {primaryAction.icon !== undefined ? (
                <span className="ibx-nav-icon" aria-hidden="true">
                  {primaryAction.icon}
                </span>
              ) : null}
              {primaryAction.label}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
