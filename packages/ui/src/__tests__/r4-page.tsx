// The R4 test page (R1-D-494): the data-visualisation sheet's charts and the domain icon set, server
// markup only (nothing to hydrate). Synthetic data only.
import { renderToString } from "react-dom/server";
import { COMPONENT_CSS, WORKBENCH_CSS } from "../index.js";
import {
  AreaChart,
  CHARTS_CSS,
  ColumnChart,
  DonutChart,
  GaugeChart,
  HorizontalBarChart,
  LineChart,
  Sparkline,
  StackedColumnChart,
} from "../charts/index.js";
import { DOMAIN_ICON_DATA, DOMAIN_ICONS, DomainIcon } from "../icons/index.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";

const CR = 1_000_000_000;
const M = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];
const src = {
  source: "Loan ledger (synthetic data)",
  asOf: "30-11-2026",
  headingLevel: 2 as const,
};
const crore = { kind: "inr", unit: "crore" } as const;
const paise = (v: number) => Math.round(v * CR);

export function R4Page() {
  return (
    <main id="main" className="r4-grid">
      <h1>Portfolio · Example Co</h1>
      <ColumnChart
        id="disb"
        title="Disbursements by month"
        subtitle="₹ crore"
        summary="Monthly disbursements, June to November 2026: lowest ₹11.80 crore in August, highest ₹16.90 crore in November."
        measure={crore}
        categoryHeader="Month"
        data={[12.4, 13.1, 11.8, 14.6, 15.2, 16.9].map((v, i) => ({
          label: `${M[i]} 2026`,
          value: paise(v),
          href: `/disbursements?month=2026-${String(i + 6).padStart(2, "0")}`,
        }))}
        {...src}
      />
      <LineChart
        id="ce"
        title="Collection efficiency"
        subtitle="Per cent of demand collected"
        summary="Collection efficiency, June to November 2026: all channels 96.20 to 97.80 per cent, field collections 91.00 to 93.40 per cent."
        measure={{ kind: "percent" }}
        categoryHeader="Month"
        floor={88}
        categories={M}
        series={[
          {
            name: "All channels",
            values: [96.2, 95.8, 96.9, 97.4, 96.1, 97.8],
            hrefs: M.map((m) => `/collections?month=${m}`),
          },
          {
            name: "Field collections",
            values: [91.0, 90.4, 92.1, 91.6, 93.0, 93.4],
            hrefs: M.map((m) => `/collections/field?month=${m}`),
          },
        ]}
        {...src}
      />
      <AreaChart
        id="aum"
        title="Assets under management"
        subtitle="₹ crore"
        summary="Assets under management grew from ₹142.10 crore in June to ₹171.40 crore in November 2026."
        measure={crore}
        categoryHeader="Month"
        categories={M}
        series={[{ name: "AUM", values: [142.1, 148.6, 151.9, 158.3, 163.0, 171.4].map(paise) }]}
        {...src}
      />
      <StackedColumnChart
        id="age"
        title="Overdue portfolio by ageing bucket"
        subtitle="Per cent of outstanding · darker is worse; NPA is hatched · Standard is the remainder (see table)"
        summary="Overdue share of outstanding, June to November 2026: 10.9 to 12.0 per cent; NPA 1.8 to 2.0 per cent."
        measure={{ kind: "percent" }}
        categoryHeader="Month"
        categories={M}
        remainder={{ name: "Standard", values: [89.1, 88.6, 88.9, 88.2, 87.9, 88.0] }}
        segments={[
          ["SMA-0", [4.6, 4.9, 4.5, 5.0, 5.1, 5.0]],
          ["SMA-1", [2.9, 3.0, 3.1, 3.1, 3.2, 3.0]],
          ["SMA-2", [1.6, 1.7, 1.6, 1.8, 1.8, 2.0]],
          ["NPA", [1.8, 1.8, 1.9, 1.9, 2.0, 2.0]],
        ].map(([name, values]) => ({
          name: name as string,
          values: values as number[],
          hrefs: M.map((m) => `/overdue?bucket=${name as string}&month=${m}`),
        }))}
        {...src}
      />
      <HorizontalBarChart
        id="branch"
        title="Outstanding by branch"
        subtitle="₹ crore · regional bars, no map"
        summary="Outstanding by branch: Branch A ₹52.30 crore is the largest, Branch E ₹18.30 crore the smallest."
        measure={crore}
        categoryHeader="Branch"
        data={[
          ["Branch A", 52.3],
          ["Branch B", 44.85],
          ["Branch C", 31.2],
          ["Branch D", 24.75],
          ["Branch E", 18.3],
        ].map(([l, v]) => ({
          label: l as string,
          value: paise(v as number),
          href: `/branches/${(l as string).slice(-1)}`,
        }))}
        {...src}
      />
      <HorizontalBarChart
        id="dpd"
        title="Accounts by days past due"
        subtitle="Accounts · long labels size the column or wrap"
        summary="Accounts by days past due: 12 standard accounts, 1 in SMA-0, 4 sub-standard."
        measure={{ kind: "count" }}
        categoryHeader="Bucket"
        data={[
          ["Standard, 12 accounts", 12],
          ["SMA-0 (1–30 days), 1 account", 1],
          ["Sub-standard, 90 to 365 days past due, 4 accounts", 4],
        ].map(([l, v]) => ({ label: l as string, value: v as number }))}
        {...src}
      />
      <DonutChart
        id="mix"
        title="Product mix"
        subtitle="Share of outstanding · four categories at most"
        summary="Product mix of outstanding: business loans 46 per cent, personal 28, gold 18, other 8."
        measure={crore}
        categoryHeader="Product"
        centreLabel="Outstanding"
        centreValue="₹171.40 cr"
        data={[
          { label: "Business loans", value: paise(78.844), href: "/mix/business" },
          { label: "Personal loans", value: paise(47.992), href: "/mix/personal" },
          { label: "Gold loans", value: paise(30.852), href: "/mix/gold" },
          { label: "Other", value: paise(13.712), href: "/mix/other", other: true },
        ]}
        {...src}
      />
      <GaugeChart
        id="crar"
        title="CRAR"
        subtitle="Capital to risk-weighted assets"
        summary="CRAR of 21.40 per cent against a Board limit of 18.00 per cent."
        label="CRAR"
        value={21.4}
        max={30}
        limit={{ label: "Board limit", value: 18 }}
        note="3.40 percentage points above the Board limit"
        href="/risk/crar"
        {...src}
      />
      <section aria-labelledby="spark-h">
        <h2 id="spark-h">Outstanding by branch, ₹ crore</h2>
        <table className="ibx-table">
          <thead>
            <tr>
              <th scope="col">Branch</th>
              <th scope="col">Nov 2026</th>
              <th scope="col">6-month trend</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["Branch A", [48.1, 49.0, 50.2, 50.9, 51.6, 52.3]],
              ["Branch B", [46.2, 45.9, 45.1, 45.4, 44.9, 44.85]],
            ].map(([n, d]) => (
              <tr key={n as string}>
                <th scope="row">{n as string}</th>
                <td>{(d as number[]).at(-1)!.toFixed(2)}</td>
                <td>
                  <Sparkline values={d as number[]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section aria-labelledby="icons-h">
        <h2 id="icons-h">Domain icons</h2>
        <ul className="r4-icons">
          {DOMAIN_ICONS.map((n) => (
            <li key={n}>
              <DomainIcon name={n} size={24} />
              {DOMAIN_ICON_DATA[n].label}
            </li>
          ))}
        </ul>
        <p>
          <DomainIcon name="dpd" label="Days past due" size={32} />
        </p>
      </section>
    </main>
  );
}

export function r4Document(o: {
  product: Product;
  theme: Theme;
  style: "default" | "workbench";
}): string {
  const body = renderToString(<R4Page />);
  const wb = o.style === "workbench";
  const layout =
    "body { margin: 0; } .r4-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 26rem), 1fr)); gap: var(--space-4); padding: var(--space-4); } .r4-grid > h1 { grid-column: 1 / -1; } .r4-icons { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: var(--space-2); list-style: none; padding: 0; } .r4-icons li { display: flex; gap: var(--space-2); align-items: center; }";
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme}"${wb ? ' data-ibx-style="workbench"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Portfolio · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}\n${CHARTS_CSS}\n${layout}</style></head><body>${body}</body></html>`;
}
