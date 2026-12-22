// A list page with a `FilterBar` and a settings finder with a `TypeAheadList` (PR-FBX-1000,
// PR-FBX-1002), as one document the browser test serves from a test origin. The "server" is
// `loansFor`: it filters by the URL, as a product's page would. Synthetic data.
import { renderToString } from "react-dom/server";
import {
  BlockList,
  COMPONENT_CSS,
  FilterBar,
  ListRow,
  TypeAheadList,
  WORKBENCH_CSS,
} from "../index.js";
import { listQuery } from "../search/index.js";
import { themeCss, type Theme } from "../tokens/index.js";

const LOANS = [
  { ref: "LN-0001", name: "Asha Traders", status: "current", bucket: "0" },
  { ref: "LN-0002", name: "Ravi Stores", status: "overdue", bucket: "1-30" },
  { ref: "LN-0003", name: "Asha Dairy", status: "overdue", bucket: "31-60" },
  { ref: "LN-0004", name: "Meena Tailors", status: "closed", bucket: "0" },
] as const;

const ROWS = [
  {
    key: "status",
    label: "Status",
    options: [
      { value: "current", label: "Current" },
      { value: "overdue", label: "Overdue" },
      { value: "restructured", label: "Restructured under the 2026 scheme" },
      { value: "closed", label: "Closed" },
    ],
  },
  {
    key: "bucket",
    label: "DPD bucket",
    options: [
      { value: "0", label: "0" },
      { value: "1-30", label: "1 to 30" },
      { value: "31-60", label: "31 to 60" },
      { value: "61-90", label: "61 to 90" },
      { value: "90+", label: "More than 90" },
    ],
  },
] as const;

const SETTINGS = [
  {
    id: "grace",
    row: {
      title: "Grace period",
      href: "/settings/grace",
      description: "Days after the due date before a late fee applies.",
      facts: ["3 days", "demo.collect.grace_days"],
    },
    text: "Grace period days after the due date late fee demo.collect.grace_days",
  },
  {
    id: "fee",
    row: {
      title: "Late fee cap",
      href: "/settings/fee",
      description: "The most a late fee may be.",
      facts: ["Rs 500.00", "demo.fees.late_cap"],
    },
    text: "Late fee cap demo.fees.late_cap",
  },
  {
    id: "hours",
    row: { title: "Contact hours", href: "/settings/hours", facts: ["8 am to 7 pm"] },
    text: "Contact hours demo.collect.contact_hours",
  },
];

export function ListTestPage({ search }: { search: string }) {
  const query = new URLSearchParams(search);
  const q = listQuery(query.get("q"))?.toLowerCase();
  const loans = LOANS.filter(
    (l) =>
      (!q || `${l.ref} ${l.name}`.toLowerCase().includes(q)) &&
      (!query.get("status") || l.status === query.get("status")) &&
      (!query.get("bucket") || l.bucket === query.get("bucket")),
  );
  return (
    <main className="page">
      <h1>Loans</h1>
      <FilterBar
        id="loans"
        action="/loans"
        query={query}
        search={{ label: "Search loans", hint: "Borrower's name or loan reference" }}
        rows={ROWS}
        count={loans.length}
      />
      <BlockList label="Loans">
        {loans.map((l) => (
          <ListRow key={l.ref} title={l.name} href={`/loans/${l.ref}`} facts={[l.ref, l.status]} />
        ))}
      </BlockList>
    </main>
  );
}

export function FinderTestPage({ search }: { search: string }) {
  return (
    <main className="page">
      <h1>Settings</h1>
      <TypeAheadList
        id="finder"
        action="/settings"
        label="Find a setting"
        hint="Name, key or rule"
        value={new URLSearchParams(search).get("q") ?? undefined}
        items={SETTINGS}
        listLabel="Settings"
      />
    </main>
  );
}

export function liveSearchDocument(o: {
  path: string;
  search: string;
  theme?: Theme;
  workbench?: boolean;
  /** Search as the person types (`FilterBarNavigate`); off: Enter only. */
  live?: boolean;
}): string {
  const finder = o.path === "/settings";
  const body = renderToString(
    finder ? <FinderTestPage search={o.search} /> : <ListTestPage search={o.search} />,
  );
  const wb = o.workbench === true;
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme ?? "light"}"${wb ? ' data-ibx-style="workbench" data-density="compact"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${finder ? "Settings" : "Loans"} · Example Co</title><style>${themeCss("FBX")}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}\n.page { max-width: 72rem; margin: 0 auto; padding: 1rem; }</style></head><body><div id="root" data-live="${o.live === false ? "" : "1"}">${body}</div><script src="/client.js"></script></body></html>`;
}
