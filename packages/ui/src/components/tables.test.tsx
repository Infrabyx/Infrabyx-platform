// R2c (R1-D-488; FinbyxCl PR-FBX-988): the full DataTable (row links, row actions, selection,
// sort links, sticky header and first column, empty state), the toolbar and density toggle, the
// bulk bar and the virtual table as server markup, the tab bar, the sheet, the sidebar drawer and
// the drawer's close link. The browser checks are in `__tests__/tables.browser.test.ts`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AppShell,
  assertCard,
  CARD_COLUMNS,
  COMPONENT_CSS,
  DataTable,
  DensityToggle,
  Drawer,
  Header,
  MAX_TAB_BAR_ITEMS,
  messages,
  overlayCloseHref,
  Sheet,
  SIDEBAR_ID,
  SidebarMenuButton,
  TabBar,
  TableToolbar,
  WORKBENCH_CSS,
} from "../index.js";
import { BulkActionBar } from "../table/index.js";
import { VirtualTable } from "../virtual-table/index.js";
import { BASE_MESSAGE_KEYS, baseCatalogue } from "../i18n/messages.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const cols = [
  { key: "loan", header: "Loan", rowHeader: true },
  { key: "amount", header: "Amount", numeric: true },
];
const rows = [
  { loan: "LN-1", amount: "1,00,000.00" },
  { loan: "LN-2", amount: "2,00,000.00" },
];

describe("DataTable: R2c, markup unchanged without the new props (R1-D-488)", () => {
  it("renders as in 1.9.0 without them", () => {
    expect(html(<DataTable caption="Loans" columns={cols} rows={rows} />)).toBe(
      '<div class="ibx-table-wrap" role="region" aria-label="Loans" tabindex="0"><table class="ibx-table"><caption>Loans</caption><thead><tr><th scope="col">Loan</th><th scope="col" class="ibx-num">Amount</th></tr></thead><tbody><tr><th scope="row">LN-1</th><td class="ibx-num">1,00,000.00</td></tr><tr><th scope="row">LN-2</th><td class="ibx-num">2,00,000.00</td></tr></tbody></table></div>',
    );
  });

  it("links the whole row through its row header, with an id for focus return", () => {
    const out = html(
      <DataTable
        id="loans"
        caption="Loans"
        columns={cols}
        rows={rows}
        rowId={(r) => String(r["loan"])}
        rowHref={(r) => `/loans/${String(r["loan"])}`}
      />,
    );
    expect(out).toContain(
      '<tr class="ibx-table__row--link"><th scope="row"><a class="ibx-table__rowlink" href="/loans/LN-1" id="loans-row-LN-1">LN-1</a></th>',
    );
    expect(out.match(/<a /g)).toHaveLength(2);
  });

  it("puts row actions in their own last column, named for assistive technology", () => {
    const out = html(
      <DataTable
        caption="Loans"
        columns={cols}
        rows={rows}
        rowActions={(r) => <a href={`/e/${String(r["loan"])}`}>Edit</a>}
      />,
    );
    expect(out).toContain(
      '<th scope="col" class="ibx-table__actions"><span class="ibx-visually-hidden">Actions</span></th>',
    );
    expect(out).toContain('<td class="ibx-table__actions"><a href="/e/LN-2">Edit</a></td>');
  });

  it("selection: a named checkbox per row posting with the bulk form, the given ones checked", () => {
    const out = html(
      <DataTable
        caption="Loans"
        columns={cols}
        rows={rows}
        rowId={(r) => String(r["loan"])}
        selection={{ form: "bulk", label: (r) => String(r["loan"]), selected: ["LN-2"] }}
      />,
    );
    expect(out).toContain('class="ibx-table ibx-table--select"');
    expect(out).toContain(
      '<input type="checkbox" class="ibx-table__check" form="bulk" aria-label="Select LN-1" name="ids" value="LN-1"/>',
    );
    expect(out).toContain(
      '<input type="checkbox" class="ibx-table__check" form="bulk" aria-label="Select LN-2" name="ids" checked="" value="LN-2"/>',
    );
  });

  it("sort links: the header is a link and the column states its order", () => {
    const out = html(
      <DataTable
        caption="Loans"
        columns={[
          {
            key: "loan",
            header: "Loan",
            rowHeader: true,
            sortHref: "?sort=-loan",
            sort: "ascending",
          },
          { key: "amount", header: "Amount", numeric: true, sortHref: "?sort=amount" },
        ]}
        rows={rows}
      />,
    );
    expect(out).toContain(
      '<th scope="col" aria-sort="ascending"><a class="ibx-table__sort" href="?sort=-loan">Loan<span class="ibx-table__sortmark" aria-hidden="true">↑</span></a></th>',
    );
    expect(out).toContain('<th scope="col" aria-sort="none" class="ibx-num">');
  });

  it("sticky header and first column, and the empty state across every column", () => {
    const out = html(
      <DataTable
        caption="Loans"
        columns={cols}
        rows={[]}
        stickyHeader
        stickyFirstColumn
        rowActions={() => null}
        empty={<p>No loans match.</p>}
      />,
    );
    expect(out).toContain('class="ibx-table-wrap ibx-table-wrap--sticky"');
    expect(out).toContain('class="ibx-table ibx-table--pin-first"');
    expect(out).toContain(
      '<tr class="ibx-table__empty"><td colSpan="3"><p>No loans match.</p></td></tr>',
    );
  });

  it("toolbar and density toggle: links, the current density marked", () => {
    const out = html(
      <TableToolbar
        end={<DensityToggle current="compact" compactHref="?d=c" comfortableHref="?d=f" />}
      >
        chips
      </TableToolbar>,
    );
    expect(out).toContain('<div class="ibx-segmented" role="group" aria-label="Row density">');
    expect(out).toContain(
      '<a class="ibx-segmented__item" href="?d=c" aria-current="true">Compact</a>',
    );
    expect(out).toContain('<div class="ibx-tabletools__start">chips</div>');
  });
});

describe("DataTable cards below 48rem (PR-FBX-994)", () => {
  const loanCols = [
    { key: "loan", header: "Loan", rowHeader: true },
    { key: "status", header: "Status" },
    { key: "from", header: "From" },
    { key: "branch", header: "Branch" },
    { key: "amount", header: "Amount (₹)", numeric: true },
  ];
  const loanRows = [
    { loan: "LN-1", status: "Overdue", from: "Rohan Verma", branch: "Pune", amount: "7,50,000.00" },
  ];
  const card = { columns: ["from", "amount"], status: "status" };

  it("states every table role, marks the card's parts and labels its fields for sight only", () => {
    const out = html(
      <DataTable
        id="loans"
        caption="Loans"
        columns={loanCols}
        rows={loanRows}
        rowId={(r) => String(r["loan"])}
        rowHref={(r) => `/loans/${String(r["loan"])}`}
        card={card}
      />,
    );
    expect(out).toContain('<div class="ibx-table-wrap ibx-table-wrap--cards"');
    expect(out).toContain('<table class="ibx-table ibx-table--cards" role="table">');
    expect(out).toContain(
      '<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Loan</th>',
    );
    expect(out).toContain('<tbody role="rowgroup"><tr class="ibx-table__row--link" role="row">');
    expect(out).toContain(
      '<th scope="row" role="rowheader" class="ibx-table__cardhead"><a class="ibx-table__rowlink" href="/loans/LN-1" id="loans-row-LN-1">LN-1</a></th>',
    );
    expect(out).toContain('<td role="cell" class="ibx-table__cardstatus">Overdue</td>');
    expect(out).toContain(
      '<td role="cell" class="ibx-table__cardfield"><span class="ibx-table__cardlabel" aria-hidden="true">From</span><span class="ibx-table__cardvalue">Rohan Verma</span></td>',
    );
    expect(out).toContain('<td role="cell" class="ibx-table__cardoff">Pune</td>');
    expect(out).toContain(
      '<td role="cell" class="ibx-num ibx-table__cardfield"><span class="ibx-table__cardlabel" aria-hidden="true">Amount (₹)</span>',
    );
    // Every column header stays: the cells keep their names for a screen reader.
    expect(out.match(/role="columnheader"/g)).toHaveLength(loanCols.length);
  });

  it("keeps selection and row actions as cells of the card", () => {
    const out = html(
      <DataTable
        caption="Loans"
        columns={loanCols}
        rows={loanRows}
        rowId={(r) => String(r["loan"])}
        selection={{ form: "bulk", label: (r) => String(r["loan"]) }}
        rowActions={() => <button type="button">Open</button>}
        card={{ columns: ["from", "branch", "amount"] }}
      />,
    );
    expect(out).toContain(
      '<table class="ibx-table ibx-table--select ibx-table--cards" role="table">',
    );
    expect(out).toContain('<td class="ibx-table__select" role="cell"><input type="checkbox"');
    expect(out).toContain(
      '<td class="ibx-table__actions" role="cell"><button type="button">Open</button></td>',
    );
    expect(out).toContain('<td role="cell" class="ibx-table__cardoff">Overdue</td>');
  });

  it("refuses a card of fewer than two or more than four columns, or a wrong column", () => {
    expect(CARD_COLUMNS).toEqual({ min: 2, max: 4 });
    const bad = [
      { columns: ["from"] },
      { columns: ["from", "branch", "amount", "status", "loan"] },
      { columns: ["from", "from"] },
      { columns: ["from", "nope"] },
      { columns: ["loan", "from"] },
      { columns: ["from", "amount"], status: "loan" },
      { columns: ["from", "amount"], status: "amount" },
      { columns: ["from", "amount"], status: "nope" },
    ];
    for (const c of bad)
      expect(() => assertCard(c, loanCols), JSON.stringify(c)).toThrow(/DataTable card/);
    expect(() =>
      assertCard({ columns: ["from", "branch", "amount"], status: "status" }, loanCols),
    ).not.toThrow();
    expect(() =>
      html(
        <DataTable
          caption="Loans"
          columns={loanCols}
          rows={loanRows}
          card={{ columns: ["from"] }}
        />,
      ),
    ).toThrow(/2 to 4 columns/);
  });

  it("styles the card below 48rem only, and never hides the column headers with display: none", () => {
    expect(COMPONENT_CSS).toContain(".ibx-table__cardlabel { display: none; }");
    const media = COMPONENT_CSS.slice(COMPONENT_CSS.indexOf("/* DataTable cards (PR-FBX-994)"));
    expect(media).toMatch(/@media \(max-width: 48rem\) \{\n {2}\.ibx-table-wrap--cards/);
    expect(media).toMatch(
      /\.ibx-table--cards > thead \{ position: absolute;[^}]*clip-path: inset\(50%\)/,
    );
    expect(media).not.toMatch(/thead \{[^}]*display: none/);
    expect(media).not.toMatch(/cardoff \{[^}]*display: none/);
    expect(media).toMatch(/\.ibx-table\.ibx-table--cards > tbody > tr \{ display: grid;/);
  });
});

describe("@infrabyx/ui/table: the bulk bar and the virtual table (R1-D-488)", () => {
  it("the bulk bar is a plain form without script: count text, the actions, the CSRF token", () => {
    const out = html(
      <BulkActionBar formId="bulk" action="/loans/bulk" csrfToken="tok">
        <button type="submit" name="intent" value="assign">
          Assign
        </button>
      </BulkActionBar>,
    );
    expect(out).toContain(
      '<form id="bulk" class="ibx-bulkbar" aria-label="Actions on selected rows" action="/loans/bulk" method="post">',
    );
    expect(out).toContain('<input type="hidden" name="csrf" value="tok"/>');
    expect(out).toContain(
      '<p class="ibx-bulkbar__count" role="status">Select rows to act on them.</p>',
    );
    expect(out).not.toContain("Select all rows");
  });

  it("the virtual table renders the first rows on the server, with the full size stated", () => {
    const many = Array.from({ length: 500 }, (_, i) => ({
      id: `r${i}`,
      href: `/r/${i}`,
      cells: { name: `Row ${i}` },
    }));
    const out = html(
      <VirtualTable
        id="v"
        caption="Rows"
        columns={[{ key: "name", header: "Name", rowHeader: true, sortable: true }]}
        rows={many}
        selection={{ form: "vb", defaultSelected: ["r3", "r400"] }}
      />,
    );
    expect(out).toContain('aria-rowcount="501"');
    const rendered = out.match(/aria-rowindex="\d+"/g) ?? [];
    expect(rendered.length).toBeGreaterThan(10);
    expect(rendered.length).toBeLessThan(40);
    expect(out).toContain('<a class="ibx-table__rowlink" href="/r/0" id="v-row-r0">Row 0</a>');
    expect(out).toContain('aria-sort="none"');
    // Selected rows out of view still post.
    expect(out).toContain('<input type="hidden" form="vb" name="ids" value="r400"/>');
    expect(out).not.toMatch(/style="/);
  });

  it("is not in the root export", async () => {
    const root = await import("../index.js");
    expect(Object.keys(root)).not.toContain("VirtualTable");
    expect(Object.keys(root)).not.toContain("BulkActionBar");
  });
});

describe("Small screens and overlays (R1-D-488)", () => {
  it("tab bar: a named navigation, the current page marked, at most five", () => {
    const out = html(
      <TabBar
        items={[
          { label: "Home", href: "/" },
          { label: "Loans", href: "/loans", current: true },
        ]}
      />,
    );
    expect(out).toContain('<nav class="ibx-tabbar" aria-label="Main">');
    expect(out).toContain('<a class="ibx-tabbar__link" href="/loans" aria-current="page">');
    const six = Array.from({ length: MAX_TAB_BAR_ITEMS + 1 }, (_, i) => ({
      label: `${i}`,
      href: `/${i}`,
    }));
    expect(() => html(<TabBar items={six} />)).toThrow(/at most 5/);
  });

  it("tab bar: a 64 px option, a 3 px bar on the current tab, no underlined label (PR-FBX-996)", () => {
    const items = [{ label: "Loans", href: "/loans", current: true }];
    expect(html(<TabBar items={items} height={64} />)).toContain(
      '<nav class="ibx-tabbar ibx-tabbar--64" aria-label="Main">',
    );
    expect(html(<TabBar items={items} height={56} />)).toContain(
      '<nav class="ibx-tabbar" aria-label',
    );
    expect(() => html(<TabBar items={items} height={48 as 56} />)).toThrow(/56 or 64/);
    expect(COMPONENT_CSS).toContain(".ibx-tabbar--64 .ibx-tabbar__link { min-height: 4rem; }");
    expect(COMPONENT_CSS).toMatch(
      /\.ibx-tabbar__link\[aria-current="page"\]::before \{[^}]*height: 3px;/,
    );
    for (const css of [COMPONENT_CSS, WORKBENCH_CSS]) {
      const tabRules = css.split("\n").filter((l) => l.includes("ibx-tabbar"));
      expect(tabRules.join("\n")).not.toMatch(/underline/);
    }
    expect(WORKBENCH_CSS).not.toContain("ibx-tabbar__link");
  });

  it("sidebar drawer: the shell's sidebar is a popover the menu button opens", () => {
    const out = html(
      <AppShell
        sidebarDrawer
        header={<Header start={<SidebarMenuButton />} brand={{ name: "X", href: "/" }} />}
        footer={null}
        sidebar={<nav aria-label="Modules">n</nav>}
      >
        c
      </AppShell>,
    );
    expect(out).toContain(
      `<div class="ibx-shell__side ibx-shell__side--drawer" id="${SIDEBAR_ID}" popover="auto">`,
    );
    expect(out).toContain(`popoverTarget="${SIDEBAR_ID}"`);
    expect(out).toContain('<span class="ibx-visually-hidden">Menu</span>');
    expect(out.indexOf("ibx-menubutton")).toBeLessThan(out.indexOf("ibx-header__brand"));
  });

  it("drawer and sheet: the close link carries the opener as its fragment and is marked for Esc", () => {
    expect(overlayCloseHref("/loans", "loans-row-LN-1")).toBe("/loans#loans-row-LN-1");
    expect(overlayCloseHref("/loans#x", "y")).toBe("/loans#x");
    const d = html(
      <Drawer id="d" title="LN-1" closeHref="/loans" returnFocusId="loans-row-LN-1">
        b
      </Drawer>,
    );
    expect(d).toContain('<h2 class="ibx-drawer__title" id="d-title" tabindex="-1">LN-1</h2>');
    expect(d).toContain('href="/loans#loans-row-LN-1" data-ibx-close=""');
    const s = html(
      <Sheet id="s" title="Filter" closeHref="/loans">
        b
      </Sheet>,
    );
    expect(s).toContain('<section class="ibx-sheet" id="s" aria-labelledby="s-title">');
    expect(s).toContain('href="/loans" data-ibx-close=""');
  });
});

describe("Catalogue and styles (R1-D-488)", () => {
  it("has every new key in English and Hindi", () => {
    const hi = baseCatalogue("hi-IN")!;
    for (const k of BASE_MESSAGE_KEYS.filter((k) => /^ui\.(table|tabbar|sidebar)\./.test(k)))
      expect(hi[k], k).toBeTruthy();
    expect(messages("hi-IN").t("ui.table.selected", { count: 3 })).toBe("3 चुनी गईं");
  });

  it("keeps the base stylesheet to base tokens and the look under the workbench attribute", () => {
    const base = COMPONENT_CSS.slice(COMPONENT_CSS.indexOf("R2c (R1-D-488)"));
    for (const token of ["--color-hover", "--color-pressed", "--color-primary-tint"])
      expect(base).not.toContain(token);
    const wb = WORKBENCH_CSS.slice(WORKBENCH_CSS.indexOf("R2c (R1-D-488)"));
    for (const line of wb
      .split("\n")
      .filter((l) => l.startsWith(".ibx") || l.startsWith("[data-ibx-style")))
      expect(line.startsWith('[data-ibx-style="workbench"]'), line).toBe(true);
  });
});
