// Every component of `@infrabyx/ui/charts` and `@infrabyx/ui/icons` rendered once by a server
// component (owner request PR-FBX-995 (a)): the charts, the frame with its own marks and tooltips
// (`ChartFrame`, `Mark`, `Tip`), the sparkline and a domain icon. The chart stylesheet is inlined,
// as the root layout inlines the others. Synthetic and generic data.
import {
  AreaChart,
  CHARTS_CSS,
  ChartFrame,
  ColumnChart,
  DonutChart,
  GaugeChart,
  HorizontalBarChart,
  LineChart,
  Mark,
  Sparkline,
  StackedColumnChart,
  Tip,
} from "@infrabyx/ui/charts";
import { messages } from "@infrabyx/ui/i18n";
import { DomainIcon } from "@infrabyx/ui/icons";

export const dynamic = "force-dynamic";

const CR = 1_000_000_000;
const M = ["Jun", "Jul", "Aug", "Sep"];
const src = { source: "Loan ledger (synthetic data)", asOf: "30-11-2026", headingLevel: 2 };
const crore = { kind: "inr", unit: "crore" };
const paise = (v) => Math.round(v * CR);

export default function Page() {
  return (
    <main id="main">
      <style>{CHARTS_CSS}</style>
      <h1>Charts and icons</h1>
      <ColumnChart
        id="col"
        title="Disbursements by month"
        subtitle="₹ crore"
        summary="Monthly disbursements, June to September 2026."
        measure={crore}
        categoryHeader="Month"
        data={[12.4, 13.1, 11.8, 14.6].map((v, i) => ({
          label: M[i],
          value: paise(v),
          href: `/disbursements?m=${M[i]}`,
        }))}
        {...src}
      />
      <LineChart
        id="line"
        title="Collection efficiency"
        summary="Collection efficiency, June to September 2026."
        measure={{ kind: "percent" }}
        categoryHeader="Month"
        floor={88}
        categories={M}
        series={[
          { name: "All channels", values: [96.2, 95.8, 96.9, 97.4] },
          { name: "Field", values: [91.0, 90.4, 92.1, 91.6] },
        ]}
        {...src}
      />
      <AreaChart
        id="area"
        title="Assets under management"
        summary="Assets under management grew from June to September 2026."
        measure={crore}
        categoryHeader="Month"
        categories={M}
        series={[{ name: "AUM", values: [142.1, 148.6, 151.9, 158.3].map(paise) }]}
        {...src}
      />
      <StackedColumnChart
        id="stack"
        title="Overdue by bucket"
        summary="Overdue share of outstanding, June to September 2026."
        measure={{ kind: "percent" }}
        categoryHeader="Month"
        categories={M}
        remainder={{ name: "Standard", values: [91, 90.4, 90.8, 90.1] }}
        segments={[
          { name: "SMA-0", values: [4.6, 4.9, 4.5, 5.0] },
          { name: "NPA", values: [4.4, 4.7, 4.7, 4.9] },
        ]}
        hatchLast
        {...src}
      />
      <HorizontalBarChart
        id="hbar"
        title="Outstanding by branch"
        summary="Branch A is the largest."
        measure={crore}
        categoryHeader="Branch"
        data={[
          { label: "Branch A", value: paise(52.3), href: "/branches/a" },
          { label: "Branch B", value: paise(44.85) },
        ]}
        {...src}
      />
      <DonutChart
        id="donut"
        title="Product mix"
        summary="Business loans are the largest share."
        measure={crore}
        categoryHeader="Product"
        centreLabel="Outstanding"
        data={[
          { label: "Business loans", value: paise(78.8) },
          { label: "Personal loans", value: paise(48) },
          { label: "Other", value: paise(13.7), other: true },
        ]}
        {...src}
      />
      <GaugeChart
        id="gauge"
        title="CRAR"
        summary="CRAR of 21.40 per cent against a limit of 18.00 per cent."
        label="CRAR"
        value={21.4}
        max={30}
        limit={{ label: "Board limit", value: 18 }}
        note="3.40 percentage points above the limit"
        href="/risk/crar"
        {...src}
      />
      <ChartFrame
        id="frame"
        title="A hand-made chart"
        summary="Two marks drawn by the caller."
        t={messages("en-IN")}
        legend={[
          { name: "A", fill: 1 },
          { name: "B", fill: 2 },
        ]}
        plot={{
          linked: true,
          decor: <line x1="44" y1="194" x2="424" y2="194" />,
          marks: [
            <Mark key="a" href="/a" label="A: 1">
              <rect x="80" y="100" width="40" height="94" />
            </Mark>,
            <Mark key="b" label="B: 2">
              <rect x="200" y="60" width="40" height="134" />
            </Mark>,
          ],
          tips: [
            <Tip key="a" x={100} y={100} head="A" body="1" />,
            <Tip key="b" x={220} y={60} head="B" body="2" />,
          ],
        }}
        table={{
          columns: [
            { key: "k", header: "Item", rowHeader: true },
            { key: "v", header: "Value", numeric: true },
          ],
          rows: [
            { k: "A", v: "1" },
            { k: "B", v: "2" },
          ],
        }}
        {...src}
      />
      <p>
        Trend: <Sparkline values={[48.1, 49.0, 50.2, 50.9]} />{" "}
        <DomainIcon name="dpd" label="Days past due" size={24} />
      </p>
    </main>
  );
}
