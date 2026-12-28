// A website's head and foot (PR-LD-38), for a site with more pages than one row of links holds. The
// head: each entry opens a panel with the pages under it, a line of text for each, the pages under
// those, and a note at the side. One list of links serves every width: from 64rem the panels open
// under the bar, below it the whole menu is a full page over the page, with the entries as folds. It
// works without script (native `details` and `popover`); `DisclosureKeys` adds Esc and a press
// outside. The foot: more than one row of columns, and a contact line in place of the contact
// column of `Footer`, whose legal part it shares. Server components; the product passes every word.
import type { ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import {
  FooterContact,
  FooterLegal,
  FooterLinks,
  Link,
  type FooterLink,
  type FooterProps,
} from "./footer.js";
import { SITE_MENU_ID } from "./limits.js";
import { DisclosureKeys, DrawerFocusOut } from "./overlay-client.js";
import { Brand, MenuToggle, type HeaderProps, type NavLink } from "./shell.js";

const en = messages("en-IN");

/** A page in an entry's panel. */
export interface SiteMenuLink extends NavLink {
  /** One line on what the page is about. */
  text?: string;
  /** The pages under it: the second level. */
  links?: readonly NavLink[];
}

export interface SiteMenuEntry {
  label: string;
  /** The entry's own page. An entry without `links` is a plain link to it. */
  href: string;
  /** This page, or one under it, is open. */
  current?: boolean;
  /** One or two sentences at the head of the panel. */
  lead?: ReactNode;
  links?: readonly SiteMenuLink[];
  /** Beside the links: a short note, the steps of a process, one button. */
  note?: ReactNode;
}

export interface SiteHeaderProps {
  brand: NonNullable<HeaderProps["brand"]>;
  menu: readonly SiteMenuEntry[];
  /** At the end of the bar: a language switch, "Sign in", the one main button. */
  actions?: ReactNode;
  /**
   * At the foot of the menu below 64rem. With it, `actions` are hidden there, so a bar with several
   * buttons keeps to one line. Give its controls ids of their own.
   */
  menuActions?: ReactNode;
  t?: Messages;
}

export function SiteHeader({ brand, menu, actions, menuActions, t = en }: SiteHeaderProps) {
  const inMenu = menuActions !== undefined;
  return (
    <header className="ibx-header ibx-siteheader">
      <Brand brand={brand} />
      <nav id="navigation" className="ibx-nav ibx-nav--menu" aria-label={t.t("ui.nav.main")}>
        <MenuToggle t={t} />
        <div className="ibx-nav__menu ibx-nav__menu--page" id={SITE_MENU_ID} popover="auto">
          <MenuToggle t={t} close />
          <ul className="ibx-nav__list ibx-sitenav">
            {menu.map((e) => (
              <li key={e.href} className="ibx-sitenav__item">
                {e.links?.length ? (
                  <details className="ibx-sitenav__entry" name="ibx-site-menu-entry">
                    <summary
                      className="ibx-nav__link ibx-sitenav__button"
                      aria-current={e.current ? "true" : undefined}
                    >
                      {e.label}
                    </summary>
                    <SitePanel entry={e} links={e.links} t={t} />
                  </details>
                ) : (
                  <a
                    className="ibx-nav__link"
                    href={e.href}
                    aria-current={e.current ? "page" : undefined}
                  >
                    {e.label}
                  </a>
                )}
              </li>
            ))}
          </ul>
          {inMenu ? <div className="ibx-nav__menuactions">{menuActions}</div> : null}
        </div>
        <DrawerFocusOut drawerId={SITE_MENU_ID} />
        <DisclosureKeys within={SITE_MENU_ID} />
      </nav>
      {actions !== undefined ? (
        <div className={`ibx-header__actions${inMenu ? " ibx-siteheader__actions--wide" : ""}`}>
          {actions}
        </div>
      ) : null}
    </header>
  );
}

function SitePanel({
  entry: e,
  links,
  t,
}: {
  entry: SiteMenuEntry;
  links: readonly SiteMenuLink[];
  t: Messages;
}) {
  const link = (l: NavLink) => ({
    href: l.href,
    "aria-current": l.current ? ("page" as const) : undefined,
  });
  return (
    <div className="ibx-sitepanel">
      <div className="ibx-sitepanel__inner">
        <div className="ibx-sitepanel__lead">
          {e.lead !== undefined ? <p>{e.lead}</p> : null}
          <a href={e.href}>{t.t("ui.site.all_of", { label: e.label })}</a>
        </div>
        <ul className="ibx-sitepanel__links">
          {links.map((l) => (
            <li key={l.href}>
              <a className="ibx-sitepanel__link" {...link(l)}>
                <span className="ibx-sitepanel__name">{l.label}</span>
                {l.text ? <span className="ibx-sitepanel__text">{l.text}</span> : null}
              </a>
              {l.links?.length ? (
                <ul className="ibx-sitepanel__under" aria-label={l.label}>
                  {l.links.map((u) => (
                    <li key={u.href}>
                      <a {...link(u)}>{u.label}</a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
        {e.note !== undefined ? <div className="ibx-sitepanel__note">{e.note}</div> : null}
      </div>
    </div>
  );
}

/** A paragraph under the columns: text with links in it (PR-UDF-167). */
export interface SiteFooterNote {
  heading?: string;
  text: readonly (string | FooterLink)[];
}

export interface SiteFooterProps extends Omit<FooterProps, "brand" | "columns" | "contact"> {
  /** `logo` (decorative) stands in place of the name, which stays the link's accessible name. */
  brand: FooterProps["brand"] & { logo?: ReactNode };
  /** The rows of columns, from the top. Each has at most what fits; a narrow screen stacks them. */
  rows: readonly { columns: FooterProps["columns"] }[];
  /** Links in one line under the rows: the policies. */
  policies?: readonly FooterLink[];
  /** Under the columns and the policies, for example who lends, or how to complain. */
  notes?: readonly SiteFooterNote[];
  /** A line under the rows, not a column. */
  contact: FooterProps["contact"];
  /** The colours of the panel (dark where the product's panel is) in place of the page's. */
  tone?: "page" | "panel";
}

export function SiteFooter(p: SiteFooterProps) {
  const t = p.t ?? en;
  return (
    <footer
      className={`ibx-footer ibx-sitefooter${p.tone === "panel" ? " ibx-footer--panel" : ""}`}
    >
      <nav aria-label={t.t("ui.nav.footer")}>
        <div className="ibx-footer__brand ibx-sitefooter__brand">
          <a href={p.brand.href} className="ibx-footer__brand-name">
            {p.brand.logo !== undefined ? (
              <>
                <span aria-hidden="true">{p.brand.logo}</span>
                <span className="ibx-visually-hidden">{p.brand.name}</span>
              </>
            ) : (
              p.brand.name
            )}
          </a>
          {p.brand.line ? <p>{p.brand.line}</p> : null}
        </div>
        {p.rows.map((r, i) => (
          <div className="ibx-footer__nav ibx-sitefooter__row" key={i}>
            {r.columns.map((c) => (
              <section className="ibx-footer__col" key={c.heading}>
                <h2 className="ibx-footer__heading">{c.heading}</h2>
                <FooterLinks links={c.links} t={t} />
              </section>
            ))}
          </div>
        ))}
        {p.policies?.length ? (
          <FooterLinks
            links={p.policies}
            className="ibx-footer__utilities ibx-sitefooter__row"
            t={t}
          />
        ) : null}
      </nav>
      {p.notes?.length ? (
        <div className="ibx-sitefooter__notes ibx-sitefooter__row">
          {p.notes.map((n, i) => (
            <section key={i}>
              {n.heading ? <h2 className="ibx-footer__heading">{n.heading}</h2> : null}
              <p>
                {n.text.map((part, k) =>
                  typeof part === "string" ? part : <Link key={k} link={part} t={t} />,
                )}
              </p>
            </section>
          ))}
        </div>
      ) : null}
      <div className="ibx-sitefooter__contact ibx-sitefooter__row">
        <FooterContact contact={p.contact} t={t} />
        {p.groupLink ? <FooterLinks links={[p.groupLink]} t={t} /> : null}
      </div>
      <FooterLegal {...p} t={t} />
    </footer>
  );
}
