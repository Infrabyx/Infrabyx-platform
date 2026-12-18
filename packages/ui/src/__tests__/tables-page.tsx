// A page of R2c's parts (R1-D-488; FinbyxCl PR-FBX-988 R2c) for the browser tests: a shell whose
// sidebar becomes a drawer below 48rem, with a bottom tab bar; a list with the toolbar, the full
// DataTable (row links, row actions, selection, sort links, sticky header and first column) and
// its bulk bar; optionally a drawer or a sheet over it, or a virtual table of 1,000 rows.
import {
  AppShell,
  Button,
  DataTable,
  DensityToggle,
  Drawer,
  Header,
  PageHeader,
  SavedViewPicker,
  Sheet,
  SidebarMenuButton,
  SidebarNav,
  StatusChip,
  TabBar,
  TableToolbar,
  ColumnChooser,
  type Column,
} from "../index.js";
import { BulkActionBar } from "../table/index.js";
import { VirtualTable, type VirtualRow } from "../virtual-table/index.js";

export type TablesView = "list" | "drawer" | "sheet" | "virtual" | "tabbar64";

const LOANS = [
  ["LN-1001", "Asha Patel", "5,00,000.00", "Active"],
  ["LN-1002", "Ravi Kumar", "12,50,000.00", "Overdue"],
  ["LN-1003", "Meena Iyer", "75,000.00", "Active"],
  ["LN-1004", "Imran Shaikh", "2,40,000.00", "Closed"],
  ["LN-1005", "Kavita Rao", "8,10,000.00", "Active"],
] as const;

const columns: Column[] = [
  { key: "loan", header: "Loan", rowHeader: true, sortHref: "?sort=loan", sort: "ascending" },
  { key: "borrower", header: "Borrower", sortHref: "?sort=borrower" },
  { key: "branch", header: "Branch" },
  { key: "product", header: "Product" },
  { key: "officer", header: "Loan officer" },
  { key: "amount", header: "Outstanding (₹)", numeric: true, sortHref: "?sort=amount" },
  { key: "status", header: "Status" },
];

const tone = { Active: "success", Overdue: "danger", Closed: "neutral" } as const;

const rows = LOANS.map(([loan, borrower, amount, status]) => ({
  loan,
  borrower,
  branch: "Pune Camp",
  product: "Business loan",
  officer: "Sunita Deshpande",
  amount,
  status: <StatusChip tone={tone[status]}>{status}</StatusChip>,
}));

function virtualRows(): VirtualRow[] {
  return Array.from({ length: 1000 }, (_, i) => {
    const n = String(i + 1).padStart(4, "0");
    const paise = ((i * 7919) % 1000) * 1000_00;
    return {
      id: `R${n}`,
      href: `/loans/R${n}`,
      cells: {
        loan: `R-${n}`,
        borrower: `Borrower ${n}`,
        amount: (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
      },
      sortValues: { amount: paise },
    };
  });
}

export function TablesPage({ view }: { view: TablesView }) {
  const list =
    view === "virtual" ? (
      <>
        <VirtualTable
          id="vloans"
          caption="All loans"
          columns={[
            { key: "loan", header: "Loan", rowHeader: true, sortable: true },
            { key: "borrower", header: "Borrower", sortable: true },
            { key: "amount", header: "Outstanding (₹)", numeric: true, sortable: true },
          ]}
          rows={virtualRows()}
          density="compact"
          selection={{ form: "vbulk" }}
        />
        <BulkActionBar formId="vbulk" action="/loans/bulk">
          <Button type="submit" name="intent" value="export">
            Export
          </Button>
        </BulkActionBar>
      </>
    ) : (
      <>
        <TableToolbar
          end={
            <>
              <SavedViewPicker
                personal={[{ id: "mine", name: "My overdue", href: "?view=mine" }]}
                shared={[{ id: "all", name: "All loans", href: "?view=all", isDefault: true }]}
                currentId="all"
              />
              <ColumnChooser action="/loans/columns" columns={columns} />
              <DensityToggle
                current="comfortable"
                compactHref="?density=compact"
                comfortableHref="?density=comfortable"
              />
            </>
          }
        />
        <DataTable
          id="loans"
          caption="Loans"
          columns={columns}
          rows={rows}
          rowId={(r) => String(r["loan"])}
          rowHref={(r) => `?open=${String(r["loan"])}`}
          rowActions={(r) => (
            <a className="ibx-button ibx-button--ghost" href={`/loans/${String(r["loan"])}/edit`}>
              Edit<span className="ibx-visually-hidden"> {String(r["loan"])}</span>
            </a>
          )}
          selection={{ form: "bulk", label: (r) => String(r["loan"]), selected: ["LN-1002"] }}
          stickyHeader
          stickyFirstColumn
        />
        <BulkActionBar formId="bulk" action="/loans/bulk">
          <Button type="submit" name="intent" value="assign">
            Assign
          </Button>
          <Button type="submit" name="intent" value="export">
            Export
          </Button>
        </BulkActionBar>
      </>
    );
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
        <SidebarNav
          label="Modules"
          tree={[
            { id: "home", label: "Home", href: "/" },
            { id: "loans", label: "Loans", href: "/loans", current: true },
            { id: "collections", label: "Collections", href: "/collections" },
          ]}
        />
      }
      head={<PageHeader title="Loans" subtitle="Every loan in the branch" />}
      footer={
        <footer className="ibx-footer">
          <p>Example Co</p>
        </footer>
      }
      afterFooter={
        <>
          <TabBar
            height={view === "tabbar64" ? 64 : 56}
            items={[
              { label: "Home", href: "/" },
              { label: "Loans", href: "/loans", current: true },
              { label: "Tasks", href: "/tasks" },
              { label: "Profile", href: "/profile" },
            ]}
          />
          {view === "drawer" ? (
            <Drawer
              id="loan-drawer"
              title="LN-1002"
              subtitle="Ravi Kumar"
              closeHref="/loans"
              returnFocusId="loans-row-LN-1002"
            >
              <p>Outstanding ₹12,50,000.00, overdue by 12 days.</p>
            </Drawer>
          ) : null}
          {view === "sheet" ? (
            <Sheet
              id="loan-sheet"
              title="Filter loans"
              closeHref="/loans"
              returnFocusId="loans-row-LN-1001"
              footer={
                <Button variant="primary" type="button">
                  Apply
                </Button>
              }
            >
              <p>Choose a status and a branch.</p>
            </Sheet>
          ) : null}
        </>
      }
    >
      {list}
    </AppShell>
  );
}
