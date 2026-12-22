// A sample staff application in the workbench style (R1-D-480), for the browser test and the
// comparison page. Synthetic and generic: no product's names, screens or icons. The icons are
// simple 24 px stroke drawings made here (1.75 px stroke, `currentColor`).
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AccountMenu,
  AppShell,
  BusinessDateChip,
  CreateMenu,
  GroupedNav,
  Header,
  IconButton,
  ModuleSwitcher,
  PageHeader,
  PageTabs,
  SidebarFrame,
  SidebarMenuButton,
  SidebarNav,
  TopSearch,
  WorkspaceSwitcher,
  COMPONENT_CSS,
  WORKBENCH_CSS,
  type NavTree,
} from "../index.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";

const svg = (d: string) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);
export const ICON: Record<string, ReactNode> = {
  home: svg("M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"),
  file: svg("M6 3h8l4 4v14H6zM14 3v4h4"),
  calendar: svg("M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"),
  wallet: svg("M3 7h18v12H3zM16 13h2M3 7l3-3h12"),
  scale: svg("M12 3v18M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z"),
  chart: svg("M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3"),
  shield: svg("M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"),
  link: svg("M10 14l4-4M8 12l-2 2a3 3 0 0 0 4 4l2-2M16 12l2-2a3 3 0 0 0-4-4l-2 2"),
  report: svg("M5 4h14v16H5zM9 8h6M9 12h6M9 16h3"),
  settings: svg("M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4"),
  help: svg(
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01",
  ),
  inbox: svg("M3 13l3-8h12l3 8v6H3zM3 13h5l1 2h6l1-2h5"),
  bell: svg("M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"),
  plus: svg("M12 5v14M5 12h14"),
  search: svg("M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4"),
  lock: svg("M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3"),
  mark: svg("M4 5h16M4 10h12M4 15h8M4 20h4"),
  upload: svg("M12 16V4M7 9l5-5 5 5M4 20h16"),
};

/** A tree of five top-level entries (two groups count once each, IPB-07-05). */
export const TREE: NavTree = [
  { id: "home", label: "Home", href: "/home", icon: ICON.home, hint: "Your day: what needs you." },
  {
    id: "lend",
    label: "Lend",
    modules: [
      {
        id: "origination",
        label: "Origination",
        href: "/origination",
        icon: ICON.file,
        hint: "From enquiry to disbursement.",
      },
      {
        id: "servicing",
        label: "Loan servicing",
        href: "/servicing",
        icon: ICON.calendar,
        hint: "Loans once they are live.",
      },
    ],
  },
  {
    id: "collect",
    label: "Collect",
    modules: [
      {
        id: "collections",
        label: "Collections",
        href: "/collections",
        icon: ICON.wallet,
        hint: "Follow up on overdue instalments.",
        pages: [
          { id: "overdue", label: "Overdue by bucket", href: "/collections/overdue" },
          {
            id: "calls",
            label: "My call list",
            href: "/collections/calls",
            count: 38,
            current: true,
          },
          { id: "ptp", label: "Promises to pay", href: "/collections/ptp", count: 23 },
          { id: "visits", label: "Field visits", href: "/collections/visits", count: 9 },
          { id: "escalated", label: "Escalated", href: "/collections/escalated", count: 4 },
          { id: "settled", label: "Settled this month", href: "/collections/settled" },
          { id: "written", label: "Written off", href: "/collections/written-off" },
        ],
      },
      {
        id: "recovery",
        label: "Recovery",
        href: "/recovery",
        icon: ICON.scale,
        hint: "Legal recovery.",
      },
    ],
  },
  {
    id: "report",
    label: "Report",
    modules: [
      { id: "returns", label: "Regulatory reporting", href: "/returns", icon: ICON.report },
      { id: "risk", label: "Risk and capital", href: "/risk", icon: ICON.shield },
      { id: "accounts", label: "Accounting", href: "/accounts", icon: ICON.chart },
    ],
  },
  { id: "partners", label: "Partners", href: "/partners", icon: ICON.link },
];

// The switcher layout's sidebar: the current module's pages (the switcher picks the module).
const COLLECTION_PAGES = (() => {
  const g = TREE[2]!;
  return "modules" in g ? (g.modules[0]!.pages ?? []) : [];
})();

const UTILITY: NavTree = [
  { id: "settings", label: "Settings", href: "/settings", icon: ICON.settings },
  { id: "help", label: "Help and tours", href: "/help", icon: ICON.help },
];

/** The sidebar's tree: hints off (the product's "menu hints" setting). */
const strip = <T extends { hint?: string | undefined }>(n: T): T => ({ ...n, hint: undefined });
export const SIDEBAR_TREE: NavTree = TREE.map((e) =>
  "modules" in e ? { ...e, modules: e.modules.map(strip) } : strip(e),
);

export type Variant = "classic" | "switcher" | "grouped";

export function WorkbenchPage({
  variant,
  compact = false,
}: {
  variant: Variant;
  compact?: boolean;
}) {
  const ws = { key: "ops", label: "Example Co", description: "Operations", href: "/ws/ops" };
  const nav =
    variant === "classic" ? (
      <SidebarNav tree={SIDEBAR_TREE} />
    ) : variant === "grouped" ? (
      <GroupedNav tree={SIDEBAR_TREE} sections="modules" />
    ) : (
      <SidebarNav tree={[{ id: "pages", label: "Collections", modules: COLLECTION_PAGES }]} />
    );
  return (
    <AppShell
      sidebarDrawer={compact}
      {...(compact
        ? {
            menuExtras: (
              <>
                <BusinessDateChip date="2026-11-30" display="30-11-2026" icon={ICON.calendar} />
                <CreateMenu
                  id="create-menu-drawer"
                  icon={ICON.plus}
                  sections={[
                    {
                      id: "new",
                      items: [{ id: "app", label: "Application", href: "/new/application" }],
                    },
                  ]}
                />
              </>
            ),
          }
        : {})}
      header={
        <Header
          compact={compact}
          start={compact ? <SidebarMenuButton /> : undefined}
          narrowUtilities={
            compact ? (
              <IconButton label="Work inbox" icon={ICON.inbox} href="/inbox" badge={7} />
            ) : undefined
          }
          switcher={variant === "switcher" ? <ModuleSwitcher tree={TREE} /> : undefined}
          businessDate={
            <BusinessDateChip date="2026-11-30" display="30-11-2026" icon={ICON.calendar} />
          }
          search={
            <TopSearch
              action="/search"
              placeholder="Search loans, borrowers, returns"
              shortcut="/"
              icon={ICON.search}
            />
          }
          create={
            <CreateMenu
              icon={ICON.plus}
              sections={[
                {
                  id: "new",
                  items: [
                    { id: "app", label: "Application", href: "/new/application" },
                    { id: "receipt", label: "Receipt", href: "/new/receipt" },
                  ],
                },
              ]}
            />
          }
          utilities={
            <>
              <IconButton label="Work inbox" icon={ICON.inbox} href="/inbox" badge={7} />
              <IconButton label="Notifications" icon={ICON.bell} href="/notifications" />
              <IconButton label="Help" icon={ICON.help} href="/help" />
            </>
          }
          account={
            <AccountMenu
              name="Asha Kumar"
              initials="AK"
              sections={[
                {
                  id: "me",
                  items: [
                    { id: "profile", label: "Your profile", href: "/me" },
                    { id: "out", label: "Sign out", href: "/sign-out" },
                  ],
                },
              ]}
            />
          }
        />
      }
      sidebar={
        <SidebarFrame
          top={
            <WorkspaceSwitcher
              assigned={[
                ws,
                { key: "fin", label: "Example Co", description: "Finance", href: "/ws/fin" },
              ]}
              current={ws}
              mark={ICON.mark}
            />
          }
          context={
            <>
              <span className="ibx-nav-icon" aria-hidden="true">
                {ICON.lock}
              </span>
              Sample Lender Ltd · Head office
            </>
          }
          nav={nav}
          footer={<SidebarNav tree={UTILITY} id="utility-nav" label="Settings and help" />}
        />
      }
      head={
        <PageHeader
          breadcrumb={[
            { label: "Collections", href: "/collections" },
            { label: "My call list", href: "/collections/calls" },
          ]}
          title="Collections"
          subtitle="Borrowers to call today, inside their contact window."
          primaryAction={{
            label: "Upload dialler file",
            href: "/collections/upload",
            icon: ICON.upload,
          }}
        />
      }
      tabs={<PageTabs tree={TREE} />}
      footer={
        <footer className="ibx-footer">
          <p>Synthetic data. Example Co.</p>
        </footer>
      }
    >
      <p>
        Thirty-eight accounts are due for a call.{" "}
        <a href="/collections/policy">Read the contact policy</a>.
      </p>
    </AppShell>
  );
}

/** The whole document: the token pack, the default stylesheet, then the workbench style. */
export function workbenchDocument(o: {
  product: Product;
  theme: Theme;
  variant: Variant;
  /** The compact top bar with the sidebar as a drawer (R1-D-530). */
  compact?: boolean;
  /** `false`: the default stylesheet alone, without the workbench style. */
  workbench?: boolean;
}): string {
  const body = renderToStaticMarkup(
    <WorkbenchPage variant={o.variant} compact={o.compact ?? false} />,
  );
  const style = o.workbench === false ? "" : ' data-ibx-style="workbench"';
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme}"${style} data-density="compact"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Collections · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${o.workbench === false ? "" : WORKBENCH_CSS}</style></head><body>${body}</body></html>`;
}
