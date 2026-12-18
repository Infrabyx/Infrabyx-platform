// A page for the owner's addendum of 18 Dec 2026 (R1-D-495; FinbyxCl PR-FBX-993, PR-FBX-994,
// P14-B093) in a browser: a shell whose sidebar becomes a drawer below 48rem, with the workspace
// switcher's described menu in the sidebar, and a work inbox whose DataTable shows each row as a
// card below 48rem (the item as the row link, its type as the status chip, From, age and Amount).
import {
  AppShell,
  DataTable,
  Header,
  PageHeader,
  SidebarMenuButton,
  SidebarNav,
  StatusChip,
  WorkspaceSwitcher,
  type Column,
} from "../index.js";

const ITEMS = [
  ["APP-2026-004812", "Sanction", "info", "Rohan Verma", "2 h", "Pune Camp", "7,50,000.00"],
  ["FBX-LN-000912", "Write-off", "danger", "Sunita Rao", "26 h", "Nashik", "1,12,875.25"],
  ["FBX-LN-001205", "Restructure", "warning", "Arjun Mehta", "31 h", "Pune Camp", "7,80,000.00"],
  ["RB-1130-03", "Receipts", "info", "Field team Jaipur", "1 h", "Jaipur", "4,12,300.00"],
  ["Processing fee (%)", "Setting", "neutral", "Rohan Verma", "5 h", "Head office", "\u2014"],
] as const;

export const CARD_PAGE_COLUMNS: Column[] = [
  { key: "item", header: "Item", rowHeader: true },
  { key: "type", header: "Type" },
  { key: "from", header: "From" },
  { key: "age", header: "Age" },
  { key: "branch", header: "Branch" },
  { key: "amount", header: "Amount (₹)", numeric: true },
];

const rows = ITEMS.map(([item, type, tone, from, age, branch, amount]) => ({
  item,
  type: <StatusChip tone={tone}>{type}</StatusChip>,
  from,
  age,
  branch,
  amount,
}));

export const CARD_PAGE_ROWS = ITEMS.length;
export const CARD_PAGE_SIDEBAR_LINKS = ["Home", "Work inbox", "Loans", "Collections"];

export function CardsPage() {
  return (
    <AppShell
      sidebarDrawer
      header={
        <Header
          start={<SidebarMenuButton />}
          brand={{ name: "Example Co", href: "/" }}
          actions={<a href="/help">Help</a>}
        />
      }
      sidebar={
        <>
          <WorkspaceSwitcher
            assigned={[
              { key: "L", label: "Lending", href: "/ws/L", description: "Credit officer" },
              { key: "A", label: "Administration", href: "/ws/A", description: "Tenant admin" },
            ]}
            current={{ key: "L", label: "Lending", href: "/ws/L", description: "Credit officer" }}
          />
          <SidebarNav
            label="Modules"
            tree={[
              { id: "home", label: "Home", href: "/" },
              { id: "inbox", label: "Work inbox", href: "/inbox", current: true },
              { id: "loans", label: "Loans", href: "/loans" },
              { id: "collections", label: "Collections", href: "/collections" },
            ]}
          />
        </>
      }
      head={<PageHeader title="Work inbox" subtitle="Items waiting for you" />}
      footer={
        <footer className="ibx-footer">
          <p>Example Co</p>
        </footer>
      }
    >
      <DataTable
        id="inbox"
        caption="Work inbox"
        columns={CARD_PAGE_COLUMNS}
        rows={rows}
        rowId={(r) => String(r["item"]).replace(/[^\w-]/g, "")}
        rowHref={(r) => `/inbox/${encodeURIComponent(String(r["item"]))}`}
        stickyFirstColumn
        card={{ columns: ["from", "age", "amount"], status: "type" }}
      />
    </AppShell>
  );
}
