// One staff screen made of every server wrapper that hands work to a client component: the top
// bar's menus (module switcher, Create, account), the tooltip, the form controls (R2b), the bulk
// bar and the virtual table (R2c), the dialog, toasts, Vidhi panel and file drop (R3), and the
// feedback widget. A server component, as a product's page is: whatever a wrapper passes to a
// client component must be something React can send to the browser (no functions).
// Synthetic and generic: no product's names or screens.
import {
  AccountMenu,
  AppShell,
  BusinessDateChip,
  Button,
  ConfirmDialog,
  CreateMenu,
  FileDrop,
  Header,
  IconButton,
  ModuleSwitcher,
  PageHeader,
  SidebarFrame,
  SidebarNav,
  Toast,
  ToastRegion,
  Tooltip,
  TopSearch,
  VidhiPanel,
} from "@infrabyx/ui";
import { BusinessDatePicker } from "@infrabyx/ui/date-picker";
import { AmountField, ValidatedForm } from "@infrabyx/ui/form";
import { BulkActionBar } from "@infrabyx/ui/table";
import { VirtualTable } from "@infrabyx/ui/virtual-table";

const icon = (d) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
    <path d={d} />
  </svg>
);
const HOME = icon("M3 11l9-7 9 7v9H3z");
const PLUS = icon("M12 5v14M5 12h14");

const TREE = [
  { id: "home", label: "Home", href: "/home", icon: HOME, hint: "Your day." },
  {
    id: "lend",
    label: "Lend",
    modules: [
      { id: "origination", label: "Origination", href: "/origination", count: 12 },
      { id: "servicing", label: "Loan servicing", href: "/", current: true },
    ],
  },
];

const ROWS = Array.from({ length: 50 }, (_, i) => ({
  id: `R${i + 1}`,
  href: `/loans/R${i + 1}`,
  cells: { loan: `R-${i + 1}`, borrower: `Borrower ${i + 1}` },
}));

export function Screen({ t, dialog = false }) {
  const tt = t ? { t } : {};
  return (
    <AppShell
      header={
        <Header
          switcher={<ModuleSwitcher tree={TREE} {...tt} />}
          businessDate={<BusinessDateChip date="2026-11-30" display="30-11-2026" {...tt} />}
          search={<TopSearch action="/search" shortcut="/" {...tt} />}
          create={
            <CreateMenu
              icon={PLUS}
              sections={[
                {
                  id: "new",
                  items: [
                    { id: "app", label: "Application", href: "/new/application", count: 2 },
                    { id: "receipt", label: "Receipt", href: "/new/receipt" },
                  ],
                },
              ]}
              {...tt}
            />
          }
          utilities={<IconButton label="Work inbox" icon={HOME} href="/inbox" badge={7} {...tt} />}
          account={
            <AccountMenu
              name="A. Sample"
              initials="AS"
              sections={[
                {
                  id: "me",
                  items: [
                    { id: "profile", label: "Your profile", href: "/me" },
                    { id: "out", label: "Sign out", href: "/sign-out" },
                  ],
                },
              ]}
              {...tt}
            />
          }
          {...tt}
        />
      }
      sidebar={<SidebarFrame nav={<SidebarNav tree={TREE} {...tt} />} {...tt} />}
      head={<PageHeader title="Loan servicing" subtitle="Synthetic data." {...tt} />}
      {...tt}
    >
      <p>
        <Tooltip content="Opens the policy.">
          <a href="/policy">Contact policy</a>
        </Tooltip>
      </p>
      <ValidatedForm id="app" action="/applications" {...tt}>
        <AmountField id="amount" label="Loan amount" required defaultValue="500000" {...tt} />
        <BusinessDatePicker
          id="value-date"
          label="Value date"
          businessDate="2026-11-30"
          defaultValue="2026-11-27"
          weeklyOff={[0]}
          {...tt}
        />
        <FileDrop id="proof" label="Income proof" name="income" {...tt} />
        <Button type="submit" variant="primary">
          Submit
        </Button>
      </ValidatedForm>
      <VirtualTable
        id="vloans"
        caption="All loans"
        columns={[
          { key: "loan", header: "Loan", rowHeader: true, sortable: true },
          { key: "borrower", header: "Borrower", sortable: true },
        ]}
        rows={ROWS}
        selection={{ form: "vbulk" }}
        {...tt}
      />
      <BulkActionBar formId="vbulk" action="/loans/bulk" {...tt}>
        <Button type="submit" name="intent" value="export">
          Export
        </Button>
      </BulkActionBar>
      <VidhiPanel
        id="vidhi"
        dataClass="Confidential"
        autonomy="Suggest only"
        closeHref="/"
        why="A synthetic reason."
        {...tt}
      >
        <p>A synthetic answer.</p>
      </VidhiPanel>
      <ToastRegion {...tt}>
        <Toast tone="success" {...tt}>
          Saved.
        </Toast>
      </ToastRegion>
      {dialog ? (
        <ConfirmDialog
          id="confirm"
          title="Write off R-1?"
          confirmLabel="Submit for approval"
          action="/loans/1/write-off"
          csrfToken="tok"
          cancelHref="/"
          destructive
          {...tt}
        >
          <p>Synthetic.</p>
        </ConfirmDialog>
      ) : null}
    </AppShell>
  );
}
