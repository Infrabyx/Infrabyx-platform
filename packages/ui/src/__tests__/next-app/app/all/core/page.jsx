// Every component of `@infrabyx/ui` (the main entry) rendered once by a server component, as a
// product's page renders them (owner request PR-FBX-995 (a)). A wrapper that hands a function to a
// client component, or calls a client module's export on the server, answers 500 here. Functions
// passed below (`rowId`, `rowHref`, `rowActions`, `selection.label`) go to server components only,
// as their documentation says. Client components (`DataGrid`, `DataGridView`, `ColumnMapper`,
// `LinkMenu`, `Tooltip`) get plain data only: `locale`, not `t`. Synthetic and generic data.
import {
  AccountMenu,
  ActivityTimeline,
  AiLabel,
  AppShell,
  ApprovalQueuePage,
  AutosaveChip,
  Banner,
  BarChart,
  BlockList,
  Breadcrumb,
  BusinessDateChip,
  Button,
  ButtonLink,
  ChangeReview,
  CheckboxField,
  DialogKeys,
  DisclosureKeys,
  ClickToLoad,
  ClickableCard,
  ColumnChooser,
  ColumnMapper,
  CommandPalette,
  ConfirmDialog,
  CreateMenu,
  DashboardPage,
  DataGrid,
  DataGridView,
  DataTable,
  DateDisplay,
  DensityToggle,
  DetailPage,
  Drawer,
  EffectiveDatedHistory,
  EmptyState,
  ErrorMessage,
  ErrorState,
  ErrorSummary,
  Field,
  FieldError,
  FileDrop,
  FilterBar,
  FilterChips,
  Footer,
  GroupedNav,
  Header,
  HelpButton,
  IconButton,
  InfoPopover,
  KeyboardMap,
  LinkMenu,
  ListPage,
  ListRow,
  LiveRegion,
  ModuleSwitcher,
  Notice,
  NotificationCentre,
  SwitchField,
  SwitchForm,
  TopBarPanel,
  NotificationPreferences,
  OptionCardGroup,
  PageHeader,
  PageTabs,
  PermissionDenied,
  SavedViewPicker,
  SearchGuard,
  SearchResults,
  SelectField,
  SettingClassBadge,
  SettingsAttentionBlock,
  SettingsCustomise,
  SettingsCustomisePage,
  SettingsFilterChips,
  SettingsHome,
  SettingsLineRow,
  SettingsLines,
  SettingsRow,
  SettingsSearch,
  SettingsSectionCards,
  SettingsSectionChip,
  SettingsSectionView,
  Sheet,
  SidebarFrame,
  SidebarMenuButton,
  SidebarNav,
  Skeleton,
  SkipLinks,
  StateView,
  StatusChip,
  Stepper,
  StickyActionBar,
  SiteFooter,
  SiteHeader,
  TabBar,
  TableToolbar,
  Tile,
  Toast,
  ToastRegion,
  Tooltip,
  TopSearch,
  VidhiPanel,
  WizardPage,
  WorkspaceSwitcher,
  TypeAheadList,
  messages,
  searchGuardText,
} from "@infrabyx/ui";
import { LoansNavigate } from "./loans-navigate.jsx";

export const dynamic = "force-dynamic";

const icon = (d) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
    <path d={d} />
  </svg>
);
const FOOTER = {
  brand: { name: "Example Co", href: "/", line: "Synthetic footer." },
  groupLink: { label: "Part of the example group", href: "/group" },
  columns: [{ heading: "Company", links: [{ label: "About", href: "/about" }] }],
  contact: {
    registeredOffice: ["1 Example Road", "Example City 000000"],
    phone: "+91 00000 00000",
    email: "help@example.com",
    textChannel: { label: "Chat with us", href: "/chat" },
  },
  entityLine: "Example Co Private Limited · CIN U00000XX2026PTC000000",
  officers: [
    {
      role: "Grievance Officer",
      name: "A. Sample",
      email: "grievance@example.com",
      href: "/grievance",
    },
  ],
  social: [{ network: "LinkedIn", href: "https://example.com/social" }],
  utilities: [{ label: "Accessibility", href: "/accessibility" }],
  disclaimer: "Synthetic data.",
  copyright: "© 2026 Example Co Private Limited. All rights reserved.",
};

const HOME = icon("M3 11l9-7 9 7v9H3z");
const SETTINGS_DEMO = [
  {
    id: "loans",
    title: "Loan terms",
    href: "/settings/loans",
    lines: [
      {
        key: "demo.loan.penal_rate",
        label: "Penal charge rate",
        help: "Charged on overdue instalments.",
        href: "/settings/k/demo.loan.penal_rate",
        kind: "regulatory",
        citation: "Example direction, para 4",
        value: "2.00% a year",
        effectiveFrom: "01-04-2026",
        pending: { effectiveFrom: "01-01-2027" },
        action: { kind: "approve", href: "/settings/v/demo-9" },
      },
    ],
  },
  {
    id: "misc",
    title: "Other",
    href: "/settings/misc",
    lines: [
      {
        key: "demo.misc.timezone",
        label: "Time zone",
        href: "/settings/k/demo.misc.timezone",
        kind: "fixed",
        value: "Asia/Kolkata",
      },
    ],
  },
];
const SETTINGS_HREFS = {
  all: "/settings/loans",
  action: "/settings/loans?filter=action",
  pending: "/settings/loans?filter=pending",
  scheduled: "/settings/loans?filter=scheduled",
  regulatory: "/settings/loans?filter=regulatory",
  recent: "/settings/loans?filter=recent",
};
const PLUS = icon("M12 5v14M5 12h14");

const TREE = [
  { id: "home", label: "Home", href: "/home", icon: HOME, hint: "Your day." },
  {
    id: "lend",
    label: "Lend",
    modules: [
      { id: "origination", label: "Origination", href: "/origination", count: 12 },
      {
        id: "servicing",
        label: "Loan servicing",
        href: "/servicing",
        pages: [
          { id: "loans", label: "Loans", href: "/all/core", current: true },
          { id: "receipts", label: "Receipts", href: "/servicing/receipts", count: 3 },
        ],
      },
    ],
  },
];

const HELP = {
  key: "hlp.loan.amount",
  term: "Loan amount",
  plain: "The amount the borrower asks for, before charges.",
};

const COLUMNS = [
  { key: "loan", header: "Loan", rowHeader: true, sortHref: "/all/core?sort=loan" },
  { key: "borrower", header: "Borrower" },
  { key: "amount", header: "Amount", numeric: true },
  { key: "status", header: "Status" },
];
const ROWS = Array.from({ length: 3 }, (_, i) => ({
  loan: `R-${i + 1}`,
  borrower: `Borrower ${i + 1}`,
  amount: `₹${(i + 1) * 10},000.00`,
  status: <StatusChip tone="success">Active</StatusChip>,
}));
const GRID_ROWS = Array.from({ length: 3 }, (_, i) => ({
  id: `R${i + 1}`,
  loan: `R-${i + 1}`,
  borrower: `Borrower ${i + 1}`,
  amount: (i + 1) * 10_000,
  due: "2026-12-31",
  active: true,
}));
const GRID_COLUMNS = [
  { key: "loan", header: "Loan", type: "text", rowHeader: true, readOnly: true },
  { key: "borrower", header: "Borrower", type: "text", required: true },
  { key: "amount", header: "Amount", type: "number", min: 0 },
  { key: "due", header: "Due", type: "date" },
  { key: "active", header: "Active", type: "boolean" },
];
const MENU = [
  {
    id: "me",
    items: [
      { id: "profile", label: "Your profile", href: "/me" },
      { id: "out", label: "Sign out", href: "/sign-out" },
    ],
  },
];
const WORKSPACES = [
  { key: "north", label: "North branch", href: "/ws/north", description: "Branch manager" },
  { key: "south", label: "South branch", href: "/ws/south" },
];

export default function Page() {
  return (
    <AppShell
      header={
        <Header
          start={<SidebarMenuButton />}
          brand={{ name: "Example Co", href: "/" }}
          nav={[
            { label: "Home", href: "/" },
            { label: "Loans", href: "/all/core", current: true },
          ]}
          switcher={<ModuleSwitcher tree={TREE} />}
          businessDate={<BusinessDateChip date="2026-11-30" />}
          search={<TopSearch action="/search" shortcut="/" />}
          create={
            <CreateMenu
              icon={PLUS}
              sections={[
                { id: "new", items: [{ id: "app", label: "Application", href: "/new/app" }] },
              ]}
            />
          }
          utilities={<IconButton label="Work inbox" icon={HOME} href="/inbox" badge={2} />}
          account={<AccountMenu name="A. Sample" sections={MENU} />}
        />
      }
      footer={<Footer {...FOOTER} />}
      beforeMain={
        <Breadcrumb
          items={[
            { label: "Home", href: "/" },
            { label: "Loans", href: "/all/core", current: true },
          ]}
        />
      }
      afterFooter={
        <TabBar
          items={[
            { label: "Home", href: "/", icon: HOME, current: true },
            { label: "Loans", href: "/all/core", icon: HOME, count: 2 },
          ]}
          more={{ current: true }}
        />
      }
      sidebar={
        <SidebarFrame
          top={<WorkspaceSwitcher assigned={WORKSPACES} current={WORKSPACES[0]} mark={HOME} />}
          context="Synthetic entity"
          nav={<SidebarNav tree={TREE} id="sidebar-nav" label="Modules" />}
          footer={<GroupedNav tree={TREE} id="grouped-nav" label="Sections" sections="modules" />}
        />
      }
      tabs={<PageTabs tree={TREE} id="page-tabs" />}
      head={
        <PageHeader
          title="Every component"
          subtitle="Synthetic data."
          primaryAction={{ label: "New loan", href: "/new/app", icon: PLUS }}
          actions={<ButtonLink href="/export">Export</ButtonLink>}
        />
      }
      sidebarDrawer
    >
      <SkipLinks filters table />
      <Banner tone="info" name="SANDBOX" printWatermark="SANDBOX">
        Synthetic data only.
      </Banner>

      <section aria-label="Forms">
        <ErrorSummary errors={[{ fieldId: "f-name", message: "Enter a name." }]} />
        <form id="core-form" action="/save" method="post">
          <Field
            id="f-name"
            label="Borrower name"
            helpKey="hlp.borrower.name"
            help={HELP}
            error="Enter a name."
            validation={{ valueMissing: "Enter a name." }}
            required
          />
          <FieldError id="f-other-error" live />
          <SelectField
            id="f-branch"
            label="Branch"
            helpKey="hlp.branch"
            options={[
              { value: "north", label: "North" },
              { value: "south", label: "South" },
            ]}
          />
          <CheckboxField id="f-consent" label="I agree" helpKey="hlp.consent" />
          <SwitchField id="f-hints" label="Show hints" helpKey="hlp.hints" checked />
          <OptionCardGroup
            legend="Product"
            name="product"
            options={[
              { value: "business", label: "Business loan", icon: HOME },
              { value: "gold", label: "Gold loan", disabledReason: "Not offered here." },
            ]}
            defaultValue="business"
          />
          <FileDrop id="f-proof" label="Income proof" name="proof" hint="PDF, up to 10 MB" />
          <HelpButton entry={HELP} label="Loan amount" />
          <p>
            Overdue EMIs{" "}
            <InfoPopover label="Overdue EMIs" reference={{ placeholder: "Being sourced." }}>
              Instalments not paid by their due date.
            </InfoPopover>
          </p>
          <AutosaveChip state="saved" time="10:42 IST" />
          <StickyActionBar status="Saved 2 minutes ago">
            <Button type="submit" variant="primary">
              Save
            </Button>
            <Button disabledReason="Nothing to submit yet.">Submit</Button>
          </StickyActionBar>
        </form>
        <ErrorMessage
          code="IPB-UX-001"
          whatHappened="The loan was not saved."
          why="A synthetic reason."
          whatToDo="Try again."
          helpKey="hlp.errors"
          correlationId="corr-1"
        />
      </section>

      <section aria-label="Status">
        <LiveRegion>Synthetic update.</LiveRegion>
        <Notice tone="info" title="Note">
          Synthetic notice.
        </Notice>
        <AiLabel />
        <SettingClassBadge value="regulatory" />
        <Stepper steps={["Applicant", "Loan", "Review"]} current={1} />
        <ToastRegion>
          <Toast tone="success">Saved.</Toast>
        </ToastRegion>
      </section>

      <section aria-label="Tables">
        <TableToolbar
          end={
            <>
              <SavedViewPicker
                personal={[{ id: "v1", name: "Mine", href: "/all/core?view=v1" }]}
                shared={[{ id: "v2", name: "Team", href: "/all/core?view=v2", isDefault: true }]}
                currentId="v1"
                saveAction="/views"
              />
              <ColumnChooser action="/columns" columns={COLUMNS} visible={["loan", "amount"]} />
              <DensityToggle
                current="compact"
                compactHref="/all/core?density=compact"
                comfortableHref="/all/core?density=comfortable"
              />
            </>
          }
        >
          <FilterChips
            chips={[{ label: "Status: Active", removeHref: "/all/core" }]}
            clearHref="/all/core"
          />
        </TableToolbar>
        <DataTable
          id="loans"
          caption="Loans"
          columns={COLUMNS}
          rows={ROWS}
          rowId={(row) => String(row.loan)}
          rowHref={(row) => `/loans/${String(row.loan)}`}
          rowActions={(row) => (
            <LinkMenu
              id={`act-${String(row.loan)}`}
              button="Actions"
              sections={[{ id: "a", items: [{ id: "open", label: "Open", href: "/loans/x" }] }]}
            />
          )}
          selection={{ form: "bulk", label: (row) => `Select ${String(row.loan)}` }}
          stickyHeader
          card={{ columns: ["borrower", "amount"], status: "status" }}
        />
        <BarChart
          id="bar"
          title="Loans by branch"
          summary="North has the most loans."
          data={[
            { label: "North", value: 12 },
            { label: "South", value: 8 },
          ]}
          unit="loans"
        />
        <DataGrid
          id="grid"
          label="Loan grid"
          columns={GRID_COLUMNS}
          rows={GRID_ROWS}
          selection="multiple"
          defaultSelected={["R1"]}
          locale="en-IN"
        />
        <DataGridView
          id="grid-view"
          label="Loan grid, server view"
          columns={GRID_COLUMNS}
          rows={GRID_ROWS}
          state={{ row: 0, col: 0, editing: null, selected: [], scrollTop: 0 }}
          locale="en-IN"
        />
        <ColumnMapper
          id="mapper"
          label="Map the file's columns"
          sources={[
            { key: "c1", label: "Name", sample: "Borrower 1" },
            { key: "c2", label: "Amt", sample: "10000" },
          ]}
          targets={[
            { key: "borrower", label: "Borrower", required: true },
            { key: "amount", label: "Amount" },
          ]}
          defaultMapping={{ borrower: "c1", amount: null }}
          name="map"
          locale="en-IN"
        />
        <KeyboardMap
          groups={[{ id: "global", label: "Global" }]}
          shortcuts={[{ id: "search", label: "Search", combo: "/", group: "global" }]}
          remapHref="/settings/keys"
        />
      </section>

      <section aria-label="Search and media">
        <CommandPalette action="/search/run" recent={[{ label: "R-1", href: "/loans/R1" }]} />
        {/* A search form of the product's own, with the platform's check beside it (PR-LD-32). */}
        <form id="own-search" action="/search/run">
          <label htmlFor="own-query">Find a matter</label>
          <input id="own-query" name="q" aria-describedby="own-error" />
          <p id="own-error" role="alert" />
        </form>
        <SearchGuard
          formId="own-search"
          inputId="own-query"
          errorId="own-error"
          minLength={2}
          text={searchGuardText(messages("en"), { minLength: 2 })}
        />
        <SearchResults
          result={{
            status: "ok",
            groups: [{ id: "loans", label: "Loans", hits: [{ label: "R-1", href: "/loans/R1" }] }],
            failed: [],
          }}
        />
        <ClickToLoad
          id="video"
          provider="youtube"
          providerName="YouTube"
          videoId="abc123"
          title="A synthetic video"
          duration="2:10"
        />
        <p>
          <Tooltip content="Opens the policy.">
            <a href="/policy">Contact policy</a>
          </Tooltip>
        </p>
      </section>

      <section aria-label="States">
        <EmptyState purpose="Loans you create show here." action={{ label: "New", href: "/new" }} />
        <Skeleton shape="table" rows={2} />
        <ErrorState
          whatFailed="The list could not be loaded"
          saved="nothing_to_save"
          correlationId="corr-2"
        />
        <PermissionDenied code="IPB-SEC-005" reason="You do not have the role." />
        <StateView state={{ kind: "ready" }}>
          <p>Ready.</p>
        </StateView>
      </section>

      <section aria-label="Templates">
        <ListPage title="List" toolbar={<p>Filters</p>}>
          <p>Rows.</p>
        </ListPage>
        <DetailPage title="R-1" facts={[{ label: "Borrower", value: "Borrower 1" }]}>
          <p>Sections.</p>
        </DetailPage>
        <WizardPage title="New loan" steps={["Applicant", "Loan"]} current={0}>
          <p>Step.</p>
        </WizardPage>
        <ApprovalQueuePage
          title="Approvals"
          items={[
            {
              id: "a1",
              summary: "Write off R-1",
              maker: "A. Sample",
              submitted: "30-11-2026",
              href: "/approvals/a1",
            },
          ]}
        />
        <DashboardPage
          title="Dashboard"
          widgets={[
            {
              id: "w1",
              title: "Loans",
              body: <p>3</p>,
              evidence: { class: "LEDGER", href: "/loans" },
            },
          ]}
        />
      </section>

      <section aria-label="Blocks">
        <BlockList layout="cards" heading="Cards" level={2} count={1}>
          <ClickableCard
            href="/loans/R1"
            title="R-1"
            description="Borrower 1"
            eyebrow="Loan"
            status={<StatusChip tone="warning">Overdue</StatusChip>}
          />
        </BlockList>
        <BlockList layout="tiles" label="Tiles">
          <Tile href="/queue" title="Overdue" value="12" context="+2 since yesterday" trend="up" />
        </BlockList>
        <BlockList layout="rows" label="Rows">
          <ListRow
            href="/loans/R2"
            title="R-2"
            facts={["Borrower 2"]}
            aside={<DateDisplay date="2026-11-30" />}
          />
        </BlockList>
      </section>

      <section aria-label="Changes">
        <SettingsRow
          title="Processing fee (%)"
          href="/settings/fee"
          settingClass="commercial"
          value="1.50"
          effectiveFrom="01-12-2026"
          pending
        />
        <ChangeReview
          title="Change awaiting approval: Processing fee (%)"
          changes={[{ label: "Processing fee (%)", before: "1.50", after: "2.00" }]}
          effectiveFrom="01-12-2026"
          consequences={["Applies to new loans."]}
          maker={{ name: "A. Sample", at: "30-11-2026 10:42 IST" }}
          approve={{ action: "/approve", csrfToken: "tok" }}
          returnTo={{ action: "/return", csrfToken: "tok" }}
        />
        <EffectiveDatedHistory
          name="Processing fee (%)"
          entries={[
            { effectiveFrom: "01-12-2026", value: "2.00", state: "proposed" },
            { effectiveFrom: "01-04-2026", value: "1.50", state: "current" },
          ]}
        />
        <SwitchForm action="/mode" name="simple" label="Simple view" on={false} />
        <TopBarPanel
          id="places"
          label="Places"
          text="North desk"
          action="/switch"
          rows={[
            { id: "n", title: "North desk", post: { name: "place", value: "n" }, selected: true },
            { id: "s", title: "South desk", href: "/south" },
          ]}
          aside={<a href="/places">All places</a>}
          sections={[
            {
              id: "recent",
              heading: "Opened lately",
              rows: [{ id: "e", title: "East desk", href: "/east" }],
            },
          ]}
        />
        <SiteHeader
          brand={{ name: "Example Co", href: "/" }}
          menu={[
            {
              label: "Services",
              href: "/services",
              links: [{ label: "Advice", href: "/advice", text: "One question, answered." }],
            },
          ]}
          actions={<a href="/sign-in">Sign in</a>}
        />
        <SiteFooter {...FOOTER} rows={[{ columns: FOOTER.columns }]} policies={[]} tone="panel" />
        <DisclosureKeys within="no-such-panel" />
        <DialogKeys dialogId="no-such-dialog" />
        <NotificationCentre
          icon={<span aria-hidden="true">!</span>}
          unread={1}
          markAllReadAction="/notifications/read-all"
          csrf={{ name: "csrf", value: "tok" }}
          timeZone="Asia/Kolkata"
          items={[
            {
              id: "inm_1",
              title: "Request decided: loan sanction",
              href: "/notifications/inm_1/open",
              createdAt: "2026-12-21T10:00:00+05:30",
              readAt: null,
            },
          ]}
        />
        <NotificationPreferences
          action="/settings/notifications"
          emailAvailable={false}
          quietHours="21:00-08:00"
          digestTime="08:30"
          value={{}}
          classes={[
            {
              id: "approval.decided",
              label: "Request decided",
              helpKey: "hlp.notify.approval.decided",
              channels: ["inapp", "email"],
              actionItem: true,
            },
          ]}
        />
        <SettingsSearch action="/all/core" scopeId="settings-demo" id="settings-demo-q" />
        <div id="settings-demo">
          <SettingsLines lines={SETTINGS_DEMO[0].lines} label="Loan terms" />
        </div>
        <SettingsAttentionBlock
          pending={{ count: 1, href: "/settings?attention=pending" }}
          drafts={{ count: 0, href: "/settings?attention=drafts" }}
          scheduled={{ count: 0, href: "/settings?attention=scheduled" }}
          setup={{ count: 0, href: "/settings?attention=setup" }}
          withinDays={7}
          level={3}
        />
        <SettingsSectionChip status="ok" />
        <SettingsSectionCards sections={SETTINGS_DEMO} />
        <SettingsLineRow line={SETTINGS_DEMO[0].lines[0]} />
        <SettingsFilterChips lines={SETTINGS_DEMO[0].lines} hrefs={SETTINGS_HREFS} />
        <SettingsCustomise sections={SETTINGS_DEMO} action="/settings/customise" />
        <SettingsCustomisePage
          sections={SETTINGS_DEMO}
          action="/settings/customise"
          backHref="/settings"
        />
        <SettingsHome sections={SETTINGS_DEMO} searchAction="/settings" id="settings-home-demo" />
        <SettingsSectionView
          section={SETTINGS_DEMO[0]}
          searchAction="/settings/loans"
          filterHrefs={SETTINGS_HREFS}
          id="settings-section-demo"
        />
        <ActivityTimeline
          items={[
            {
              id: "t1",
              at: "2026-11-30T10:42:00+05:30",
              atText: "30-11-2026 10:42 IST",
              actor: "System",
              children: "Created.",
            },
          ]}
        />
      </section>

      <Drawer title="R-1" closeHref="/all/core" id="drawer" returnFocusId="loans-row-R-1">
        <p>Synthetic details.</p>
      </Drawer>
      <Sheet title="Filters" closeHref="/all/core" id="sheet">
        <p>Synthetic filters.</p>
      </Sheet>
      <FilterBar
        id="loans"
        action="/all/core"
        query={{ status: "overdue" }}
        search={{ label: "Search loans" }}
        rows={[
          { key: "status", label: "Status", options: [{ value: "overdue", label: "Overdue" }] },
        ]}
        count={2}
      />
      <LoansNavigate />
      <TypeAheadList
        id="finder"
        action="/all/core"
        label="Find a setting"
        items={[{ id: "grace", row: { title: "Grace period", href: "/settings/grace" } }]}
      />
      <VidhiPanel
        id="vidhi"
        dataClass="Confidential"
        autonomy="Suggest only"
        closeHref="/all/core"
        sources={[{ label: "Loan ledger, R-1", href: "/loans/R1" }]}
        why="A synthetic reason."
        proposal={{
          text: "Send a reminder.",
          approve: { action: "/vidhi/approve" },
          dismiss: { action: "/vidhi/dismiss" },
        }}
      >
        <p>A synthetic answer.</p>
      </VidhiPanel>
      <ConfirmDialog
        id="confirm"
        title="Write off R-1?"
        confirmLabel="Submit for approval"
        action="/loans/1/write-off"
        csrfToken="tok"
        cancelHref="/all/core"
        destructive
      >
        <p>Synthetic.</p>
      </ConfirmDialog>
    </AppShell>
  );
}
