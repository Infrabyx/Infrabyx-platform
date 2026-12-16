// Navigation variants over one filtered tree (PR-FBX-976; IPB-07-05; IPB-06 SC 2.4.1, 2.4.8,
// 3.2.3): the left sidebar of module groups, the page tabs of the current module, and grouped
// expandable sections with one open. All server-rendered: the sections are `<details>` elements
// sharing a `name`, so the browser keeps one open without script. Each item may carry a hint line,
// linked to its link by `aria-describedby`. The module switcher's menu and the tooltip are client
// views (`nav-client.tsx`); `ModuleSwitcher` here checks the tree on the server and renders the
// menu, so the checks and their error catalogue stay out of the browser (PR-FBX-96). No inline
// styles.
import type { ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { MAX_TOP_LEVEL_NAV } from "./limits.js";
import { assertNavTree } from "./nav-checks.js";
import { ModuleSwitcherMenu, type ModuleSwitcherProps } from "./nav-client.js";
import {
  currentNavModule,
  isNavGroup,
  moduleCurrent,
  navHintId,
  type NavGroup,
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
}: {
  node: NavPage;
  prefix: string;
  className: string;
  current: "page" | "true" | undefined;
}) {
  const hintId = node.hint ? navHintId(prefix, node.id) : undefined;
  return (
    <li className={`${className}__item`}>
      <a
        className={`${className}__link`}
        href={node.href}
        aria-current={current}
        aria-describedby={hintId}
      >
        {node.label}
      </a>
      {node.hint ? (
        <span className="ibx-nav-hint" id={hintId}>
          {node.hint}
        </span>
      ) : null}
    </li>
  );
}

function moduleItems(modules: readonly NavModule[], prefix: string, className: string) {
  return modules.map((m) => (
    <NavLinkItem
      key={m.id}
      node={m}
      prefix={prefix}
      className={className}
      current={moduleCurrent(m)}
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
        {moduleItems(loose, id, "ibx-sidenav")}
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
          {e.label}
        </p>
        {e.hint ? (
          <p className="ibx-nav-hint" id={hintId}>
            {e.hint}
          </p>
        ) : null}
        <ul className="ibx-sidenav__list" aria-labelledby={labelId} aria-describedby={hintId}>
          {moduleItems(e.modules, id, "ibx-sidenav")}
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
 * address), so they are a navigation landmark with `aria-current`, not an ARIA tab list.
 */
export function PageTabs({
  tree,
  id = "page-tabs",
  t = en,
}: {
  tree: NavTree;
  id?: string;
  t?: Messages;
}) {
  const at = currentNavModule(tree);
  const pages = at?.module.pages ?? [];
  if (!at || pages.length < 2) return null;
  return (
    <nav
      id={id}
      className="ibx-pagetabs"
      aria-label={t.t("ui.nav.page_tabs", { module: at.module.label })}
    >
      <ul className="ibx-pagetabs__list">
        {pages.map((p) => (
          <NavLinkItem
            key={p.id}
            node={p}
            prefix={id}
            className="ibx-pagetabs"
            current={p.current ? "page" : undefined}
          />
        ))}
      </ul>
    </nav>
  );
}

/**
 * Grouped expandable sections: one `<details>` per group, sharing `name` so that opening one closes
 * the others. The group holding the current module starts open.
 */
export function GroupedNav({
  tree,
  id = "navigation",
  label,
  max = MAX_TOP_LEVEL_NAV,
  t = en,
}: NavCommon) {
  assertNavTree(tree, max);
  const open = currentNavModule(tree)?.group?.id;
  const section = (g: NavGroup) => (
    <li key={g.id} className="ibx-groupnav__entry">
      <details className="ibx-groupnav__group" name={`${id}-groups`} open={g.id === open}>
        <summary className="ibx-groupnav__summary">
          <span className="ibx-groupnav__label">{g.label}</span>
          {g.hint ? <span className="ibx-nav-hint">{g.hint}</span> : null}
        </summary>
        <ul className="ibx-groupnav__list">{moduleItems(g.modules, id, "ibx-groupnav")}</ul>
      </details>
    </li>
  );
  return (
    <nav id={id} className="ibx-groupnav" aria-label={label ?? t.t("ui.nav.main")}>
      <ul className="ibx-groupnav__top">
        {tree.map((e) =>
          isNavGroup(e) ? (
            section(e)
          ) : (
            <NavLinkItem
              key={e.id}
              node={e}
              prefix={id}
              className="ibx-groupnav"
              current={moduleCurrent(e)}
            />
          ),
        )}
      </ul>
    </nav>
  );
}

export type { ModuleSwitcherProps };

/**
 * The module switcher: a menu button listing every module of the tree under its group, placed in
 * the header's `switcher` slot. The tree is checked here (`IPB-UX-002` over the ceiling; ids plain
 * and unique), then the client menu renders it.
 */
export function ModuleSwitcher(props: ModuleSwitcherProps) {
  assertNavTree(props.tree, props.max ?? MAX_TOP_LEVEL_NAV);
  return <ModuleSwitcherMenu {...props} />;
}
