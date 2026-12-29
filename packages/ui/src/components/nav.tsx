// Navigation variants over one filtered tree (PR-FBX-976; IPB-07-05; IPB-06 SC 2.4.1, 2.4.8,
// 3.2.3): the left sidebar of module groups, the page tabs of the current module, and grouped
// expandable sections with one open. All server-rendered: the sections are `<details>` elements
// sharing a `name`, so the browser keeps one open without script. Each item may carry a hint line,
// linked to its link by `aria-describedby`. The module switcher's menu and the tooltip are client
// views (`nav-client.tsx`); `ModuleSwitcher` here checks the tree on the server and renders the
// menu, so the checks and their error catalogue stay out of the browser (PR-FBX-96). No inline
// styles.
import type { ReactNode } from "react";
import { messages, messagesData, type Messages } from "../i18n/messages.js";
import { MAX_TOP_LEVEL_NAV } from "./limits.js";
import { assertNavTree } from "./nav-checks.js";
import { LinkMenu, type LinkMenuSection } from "./link-menu.js";
import { ModuleSwitcherMenu, type ModuleSwitcherProps } from "./nav-client.js";
import { NavLabel, newTabLink } from "./nav-label.js";
import { TabLine } from "./tab-line.js";
import {
  currentNavModule,
  isNavGroup,
  LINK_MENU_KEYS,
  moduleCurrent,
  MODULE_SWITCHER_KEYS,
  navHintId,
  pageLine,
  type NavModule,
  type NavPage,
  type NavTree,
} from "./nav-core.js";

const en = messages("en-IN");

interface NavCommon {
  tree: NavTree;
  /** The landmark's `id`; the skip link targets `navigation`, so one variant per page keeps it. */
  id?: string;
  /** The landmark's name, when a page has more than one navigation landmark. */
  label?: string;
  /** The ceiling: 7, or 4 in simple mode (`MAX_SIMPLE_NAV`). */
  max?: number;
  t?: Messages;
}

function NavLinkItem({
  node,
  prefix,
  className,
  current,
  t,
  inline,
}: {
  node: NavPage;
  prefix: string;
  className: string;
  current: "page" | "true" | undefined;
  t: Messages;
  inline?: boolean | undefined;
}) {
  const hintId = node.hint ? navHintId(prefix, node.id) : undefined;
  return (
    <li className={`${className}__item`}>
      <a
        className={`${className}__link`}
        href={node.href}
        aria-current={current}
        aria-describedby={hintId}
        {...newTabLink(node.newTab)}
      >
        <NavLabel
          label={node.label}
          icon={node.icon}
          count={node.count}
          t={t}
          inline={inline}
          newTab={node.newTab}
        />
      </a>
      {node.hint ? (
        <span className="ibx-nav-hint" id={hintId}>
          {node.hint}
        </span>
      ) : null}
    </li>
  );
}

function moduleItems(
  modules: readonly NavModule[],
  prefix: string,
  className: string,
  t: Messages,
) {
  return modules.map((m) => (
    <NavLinkItem
      key={m.id}
      node={m}
      prefix={prefix}
      className={className}
      current={moduleCurrent(m)}
      t={t}
    />
  ));
}

/** The left sidebar: modules under their group labels, ungrouped modules on their own. */
export function SidebarNav({
  tree,
  id = "navigation",
  label,
  max = MAX_TOP_LEVEL_NAV,
  t = en,
}: NavCommon) {
  assertNavTree(tree, max);
  const groups: ReactNode[] = [];
  let loose: NavModule[] = [];
  const flush = (key: string) => {
    if (!loose.length) return;
    groups.push(
      <ul key={`loose-${key}`} className="ibx-sidenav__list">
        {moduleItems(loose, id, "ibx-sidenav", t)}
      </ul>,
    );
    loose = [];
  };
  for (const e of tree) {
    if (!isNavGroup(e)) {
      loose.push(e);
      continue;
    }
    flush(e.id);
    const labelId = `${id}-${e.id}-label`;
    const hintId = e.hint ? navHintId(id, e.id) : undefined;
    groups.push(
      <div key={e.id} className="ibx-sidenav__group">
        <p className="ibx-sidenav__heading" id={labelId}>
          <NavLabel label={e.label} icon={e.icon} t={t} />
        </p>
        {e.hint ? (
          <p className="ibx-nav-hint" id={hintId}>
            {e.hint}
          </p>
        ) : null}
        <ul className="ibx-sidenav__list" aria-labelledby={labelId} aria-describedby={hintId}>
          {moduleItems(e.modules, id, "ibx-sidenav", t)}
        </ul>
      </div>,
    );
  }
  flush("end");
  return (
    <nav id={id} className="ibx-sidenav" aria-label={label ?? t.t("ui.nav.main")}>
      {groups}
    </nav>
  );
}

/**
 * The pages of the current module as tabs above the content. They are links (each page has its own
 * address), so they are a navigation landmark with `aria-current`, not an ARIA tab list. With `shown`
 * they keep to one line of at most that many, the open page always among them, and a "More" menu has
 * the others under the names of their sections (PR-LDC-85).
 */
export function PageTabs({
  tree,
  id = "page-tabs",
  shown,
  t = en,
}: {
  tree: NavTree;
  id?: string;
  /** One line of at most this many tabs, the rest under "More". Without it, every page has a tab. */
  shown?: number;
  t?: Messages;
}) {
  const at = currentNavModule(tree);
  const pages = at?.module.pages ?? [];
  if (!at || pages.length < 2) return null;
  const items = (list: readonly NavPage[]) =>
    list.map((p) => (
      <NavLinkItem
        key={p.id}
        node={p}
        prefix={id}
        className="ibx-pagetabs"
        current={p.current ? "page" : undefined}
        t={t}
        inline
      />
    ));
  if (shown !== undefined) {
    const { line, more } = pageLine(pages, shown);
    const menu = (pageSections(more) ?? [{ label: undefined, pages: more }]).map(
      (s, i): LinkMenuSection => ({
        id: `s${i}`,
        label: s.label,
        items: s.pages.map(({ id, label, href, hint, icon, count, newTab }) => ({
          ...{ id, label, href, hint, icon, count, newTab },
        })),
      }),
    );
    return (
      <nav
        id={id}
        className="ibx-pagetabs ibx-pagetabs--line"
        aria-label={t.t("ui.nav.page_tabs", { module: at.module.label })}
      >
        <TabLine current={line.find((p) => p.current)?.id}>{items(line)}</TabLine>
        {more.length ? (
          <LinkMenu
            id={`${id}-more`}
            variant="ibx-switcher--tabs"
            sections={menu}
            button={t.t("ui.nav.more_pages")}
            strings={messagesData(t, LINK_MENU_KEYS)}
          />
        ) : null}
      </nav>
    );
  }
  const sections = pageSections(pages);
  return (
    <nav
      id={id}
      className={sections ? "ibx-pagetabs ibx-pagetabs--sections" : "ibx-pagetabs"}
      aria-label={t.t("ui.nav.page_tabs", { module: at.module.label })}
    >
      {sections ? (
        sections.map((s, i) => {
          const labelId = `${id}-section-${i}`;
          return (
            <div className="ibx-pagetabs__section" key={labelId}>
              {s.label ? (
                <span className="ibx-pagetabs__heading" id={labelId}>
                  {s.label}
                </span>
              ) : null}
              <ul className="ibx-pagetabs__list" aria-labelledby={s.label ? labelId : undefined}>
                {items(s.pages)}
              </ul>
            </div>
          );
        })
      ) : (
        <ul className="ibx-pagetabs__list">{items(pages)}</ul>
      )}
    </nav>
  );
}

/**
 * The page tabs' sub-sections (PR-FBX-985): runs of consecutive pages with the same `section`, in order;
 * `null` when no page has one. A page without a section between labelled runs makes an unlabelled run.
 */
export function pageSections(
  pages: readonly NavPage[],
): { label: string | undefined; pages: NavPage[] }[] | null {
  if (!pages.some((p) => p.section)) return null;
  const runs: { label: string | undefined; pages: NavPage[] }[] = [];
  for (const p of pages) {
    const last = runs.at(-1);
    if (last && last.label === (p.section || undefined)) last.pages.push(p);
    else runs.push({ label: p.section || undefined, pages: [p] });
  }
  return runs;
}

type SectionHead = { label: string; icon?: ReactNode | undefined; hint?: string | undefined };

/**
 * Grouped expandable sections: one `<details>` per section, sharing `name` so that opening one closes
 * the others. The section holding the current page starts open. `sections="groups"` (the default)
 * makes each group a section listing its modules; `sections="modules"` makes each module with pages
 * a section listing its pages (a group then shows as a heading over its modules), so the sidebar
 * opens a module to show its pages (R1-D-480). A section's summary is not a link: its pages are.
 */
export function GroupedNav({
  tree,
  id = "navigation",
  label,
  max = MAX_TOP_LEVEL_NAV,
  sections = "groups",
  t = en,
}: NavCommon & { sections?: "groups" | "modules" }) {
  assertNavTree(tree, max);
  const at = currentNavModule(tree);
  const open = sections === "groups" ? at?.group?.id : at?.module.id;
  const summary = (node: SectionHead) => (
    <summary className="ibx-groupnav__summary">
      <span className="ibx-groupnav__label">
        <NavLabel label={node.label} icon={node.icon} t={t} />
      </span>
      {node.hint ? <span className="ibx-nav-hint">{node.hint}</span> : null}
    </summary>
  );
  const section = (key: string, node: SectionHead, items: ReactNode) => (
    <li key={key} className="ibx-groupnav__entry">
      <details className="ibx-groupnav__group" name={`${id}-groups`} open={key === open}>
        {summary(node)}
        <ul className="ibx-groupnav__list">{items}</ul>
      </details>
    </li>
  );
  const link = (m: NavModule) => (
    <NavLinkItem
      key={m.id}
      node={m}
      prefix={id}
      className="ibx-groupnav"
      current={moduleCurrent(m)}
      t={t}
    />
  );
  const moduleEntry = (m: NavModule) =>
    m.pages && m.pages.length > 0
      ? section(
          m.id,
          m,
          m.pages.map((p) => (
            <NavLinkItem
              key={p.id}
              node={p}
              prefix={id}
              className="ibx-groupnav"
              current={p.current ? "page" : undefined}
              t={t}
            />
          )),
        )
      : link(m);
  const entries =
    sections === "groups"
      ? tree.map((e) => (isNavGroup(e) ? section(e.id, e, e.modules.map(link)) : link(e)))
      : tree.map((e) => {
          if (!isNavGroup(e)) return moduleEntry(e);
          const labelId = `${id}-${e.id}-label`;
          return (
            <li key={e.id} className="ibx-groupnav__entry ibx-groupnav__entry--heading">
              <p className="ibx-sidenav__heading" id={labelId}>
                <NavLabel label={e.label} icon={e.icon} t={t} />
              </p>
              <ul className="ibx-groupnav__top" aria-labelledby={labelId}>
                {e.modules.map(moduleEntry)}
              </ul>
            </li>
          );
        });
  return (
    <nav id={id} className="ibx-groupnav" aria-label={label ?? t.t("ui.nav.main")}>
      <ul className="ibx-groupnav__top">{entries}</ul>
    </nav>
  );
}

export type { ModuleSwitcherProps };

/**
 * The module switcher: a menu button listing every module of the tree under its group, placed in
 * the header's `switcher` slot. The tree is checked here (`IPB-UX-002` over the ceiling; ids plain
 * and unique), then the client menu renders it.
 */
export function ModuleSwitcher({ t = en, strings: _strings, ...props }: ModuleSwitcherProps) {
  assertNavTree(props.tree, props.max ?? MAX_TOP_LEVEL_NAV);
  // The templates, never the translator: Next.js refuses a function from a server component
  // (PR-FBX-991).
  return <ModuleSwitcherMenu {...props} strings={messagesData(t, MODULE_SWITCHER_KEYS)} />;
}
