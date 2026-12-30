// R4 (R1-D-494; FinbyxCl PR-FBX-988 R4): the charts and domain icons as server markup. The browser
// checks (the switch, tooltips on hover and focus, links, axe in four themes) are in
// `__tests__/r4.browser.test.ts`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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
  TIP_RULES,
  niceTicks,
  shortFigure,
  exactFigure,
} from "./index.js";
import { DOMAIN_ICON_DATA, DOMAIN_ICONS, DomainIcon } from "../icons/index.js";
import { buildTheme, contrastFailures, PRODUCTS, THEMES, themeCss } from "../tokens/index.js";
import { messages } from "../i18n/messages.js";
import { spacedLabels } from "./scale.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const CR = 1_000_000_000; // ₹1 crore in paise
const frame = { source: "Loan ledger (synthetic data)", asOf: "30-11-2026" };
const MONTHS = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];

describe("chart figures", () => {
  it("draws ₹ crore on the axis and the exact rupees and paise in names and tables", () => {
    expect(shortFigure({ kind: "inr", unit: "crore" }, 16.9 * CR)).toBe("16.90");
    expect(exactFigure({ kind: "inr", unit: "crore" }, 16_900_000_025)).toBe("₹16,90,00,000.25");
    expect(shortFigure({ kind: "percent" }, 97.84)).toBe("97.8%");
    expect(niceTicks(0, 16.9)).toEqual([0, 5, 10, 15, 20]);
    expect(niceTicks(88, 97.8)).toEqual([88, 90, 92, 94, 96, 98]);
  });

  it("shows counts without decimals and amounts with paise (FinbyxCl's returns dashboard)", () => {
    expect(shortFigure({ kind: "count" }, 3)).toBe("3");
    expect(shortFigure({ kind: "count", unit: "returns" }, 1250)).toBe("1250");
    expect(shortFigure({ kind: "count" }, 2.5)).toBe("2.50");
    expect(exactFigure({ kind: "count" }, 3)).toBe("3");
    expect(shortFigure({ kind: "inr", unit: "lakh" }, 3 * 10_000_000)).toBe("3.00");
    expect(exactFigure({ kind: "inr", unit: "lakh" }, 300)).toBe("₹3.00");
    const counts = html(
      <ColumnChart
        id="rt"
        title="Returns filed"
        summary="S"
        measure={{ kind: "count" }}
        categoryHeader="Month"
        data={[
          { label: "Oct", value: 2 },
          { label: "Nov", value: 3 },
        ]}
        {...frame}
      />,
    );
    expect(counts).not.toMatch(/\b[23]\.00\b/);
    expect(counts).toContain(">3</text>");
    const stacked = html(
      <StackedColumnChart
        id="rs"
        title="Returns by status"
        summary="S"
        measure={{ kind: "count" }}
        categoryHeader="Month"
        categories={["Oct", "Nov"]}
        segments={[
          { name: "Filed", values: [2, 3] },
          { name: "Pending", values: [1, 1] },
        ]}
        {...frame}
      />,
    );
    expect(stacked).not.toMatch(/\b[1-4]\.00\b/);
    expect(stacked).toContain(">4</text>");
    expect(html(<Sparkline values={[1, 2, 3]} />)).toContain('aria-label="Trend from 1 to 3"');
  });
});

describe("ColumnChart", () => {
  const data = [12.4, 13.1, 11.8, 14.6, 15.2, 16.9].map((v, i) => ({
    label: `${MONTHS[i]} 2026`,
    value: Math.round(v * CR),
    href: `/disbursements?month=${i + 6}`,
  }));
  const out = html(
    <ColumnChart
      id="disb"
      title="Disbursements by month"
      subtitle="₹ crore"
      summary="Monthly disbursements rose from ₹12.40 crore in June to ₹16.90 crore in November."
      measure={{ kind: "inr", unit: "crore" }}
      categoryHeader="Month"
      data={data}
      {...frame}
    />,
  );

  it("is a figure with its title, a Chart / Table switch, the plot, the table and Source and As of", () => {
    expect(out).toMatch(/^<figure class="ibx-viz" id="disb" aria-labelledby="disb-title">/);
    expect(out).toContain(
      '<span id="disb-title" class="ibx-viz__title">Disbursements by month</span>',
    );
    expect(out).toContain(
      '<legend class="ibx-visually-hidden">View for Disbursements by month</legend>',
    );
    expect(out).toContain(
      '<input type="radio" class="ibx-viz__view ibx-viz__view--chart" name="disb-view" checked="" value="chart"/>',
    );
    expect(out).toContain('name="disb-view" value="table"/>');
    expect(out).toContain("<caption>Disbursements by month</caption>");
    expect(out).toContain("Source: Loan ledger (synthetic data) · As of 30-11-2026");
  });

  it("makes each segment a named link to its records, with a tooltip in the same position", () => {
    expect(out).toContain('role="group" aria-label="Monthly disbursements rose');
    expect(out).toContain(
      '<a href="/disbursements?month=11" class="ibx-viz__mark ibx-viz__mark--link" aria-label="Nov 2026: ₹16,90,00,000.00">',
    );
    expect(out.match(/class="ibx-viz__mark /g)).toHaveLength(6);
    expect(out.match(/class="ibx-viz__tip"/g)).toHaveLength(6);
    // Decoration and tooltips are hidden from assistive technology; the figures are in the names.
    expect(out).toContain('<g aria-hidden="true" class="ibx-viz__decor">');
    expect(out).toContain('<g aria-hidden="true" class="ibx-viz__tips">');
  });

  it("labels the endpoint only, and tables the unit and the exact amount", () => {
    expect(out.match(/class="ibx-viz__value"/g)).toHaveLength(1);
    expect(out).toContain(">16.90</text>");
    expect(out).toContain("₹ crore</th>");
    expect(out).toContain("Exact amount</th>");
    expect(out).toContain("₹16,90,00,000.00</td>");
  });

  it("is one image when no segment links anywhere", () => {
    const img = html(
      <ColumnChart
        id="d2"
        title="T"
        summary="S"
        measure={{ kind: "count" }}
        categoryHeader="Month"
        data={[{ label: "Jun", value: 3 }]}
        {...frame}
      />,
    );
    expect(img).toContain('role="img" aria-label="S"');
    expect(img).toContain('<g class="ibx-viz__mark"><title>Jun: 3</title>');
    expect(img).not.toContain("<a ");
  });
});

describe("LineChart and AreaChart", () => {
  it("draws up to four series with a legend, a point per value and the endpoint labelled", () => {
    const out = html(
      <LineChart
        id="ce"
        title="Collection efficiency"
        summary="Both channels above 90 per cent."
        measure={{ kind: "percent" }}
        categoryHeader="Month"
        floor={88}
        categories={MONTHS}
        series={[
          { name: "All channels", values: [96.2, 95.8, 96.9, 97.4, 96.1, 97.8] },
          { name: "Field collections", values: [91, 90.4, 92.1, 91.6, 93, 93.4] },
        ]}
        {...frame}
      />,
    );
    expect(out).toContain('<ul class="ibx-viz__legend">');
    expect(out).toContain("ibx-viz__swatch--2");
    expect(out.match(/<circle/g)).toHaveLength(12);
    expect(out).toContain("<title>Field collections · Nov: 93.40%</title>");
    expect(out).toContain(">97.8%</text>");
    expect(out).toContain(">88%</text>");
    expect(out).toContain("All channels (%)</th>");
  });

  it("spaces the end labels of close values, and keeps them inside (PR-FBX-109)", () => {
    // Untouched where there is room.
    expect(spacedLabels([40, 100, 160])).toEqual([40, 100, 160]);
    // The one above gives way, whatever the order of the series.
    expect(spacedLabels([100, 104])).toEqual([90, 104]);
    expect(spacedLabels([104, 100])).toEqual([104, 90]);
    expect(spacedLabels([100, 100, 100])).toEqual([72, 86, 100]);
    // At the top there is no room above: the others move down.
    expect(spacedLabels([6, 6, 8, 9])).toEqual([12, 26, 40, 54]);
    const out = html(
      <LineChart
        id="close"
        title="T"
        summary="S"
        measure={{ kind: "count" }}
        categoryHeader="C"
        categories={["A", "B"]}
        series={[
          { name: "One", values: [1, 80] },
          { name: "Two", values: [2, 81] },
        ]}
        {...frame}
      />,
    );
    const ys = [...out.matchAll(/<text[^>]* y="([\d.]+)"[^>]*class="ibx-viz__value"/g)].map((m) =>
      Number(m[1]),
    );
    expect(ys).toHaveLength(2);
    expect(Math.abs(ys[0]! - ys[1]!)).toBeGreaterThanOrEqual(14);
  });

  it("refuses a fifth series and an area with two", () => {
    const series = [1, 2, 3, 4, 5].map((n) => ({ name: `S${n}`, values: [n] }));
    const props = {
      id: "x",
      title: "T",
      summary: "S",
      measure: { kind: "count" } as const,
      categoryHeader: "C",
      categories: ["A"],
      ...frame,
    };
    expect(() => html(<LineChart {...props} series={series} />)).toThrow(/at most 4/);
    expect(() => html(<AreaChart {...props} series={series.slice(0, 2)} />)).toThrow(/one series/);
    expect(html(<AreaChart {...props} series={series.slice(0, 1)} />)).toContain("ibx-viz__area");
  });
});

describe("StackedColumnChart", () => {
  const BK = ["SMA-0", "SMA-1", "SMA-2", "NPA"];
  const rows = [
    [4.6, 2.9, 1.6, 1.8],
    [5.0, 3.0, 2.0, 2.0],
  ];
  const out = html(
    <StackedColumnChart
      id="age"
      title="Overdue portfolio by ageing bucket"
      subtitle="Per cent of outstanding · NPA is hatched · Standard is the remainder (see table)"
      summary="Overdue 11.0 per cent in June, 12.0 in July."
      measure={{ kind: "percent" }}
      categoryHeader="Month"
      categories={["Jun", "Jul"]}
      segments={BK.map((name, k) => ({
        name,
        values: rows.map((r) => r[k]!),
        hrefs: ["Jun", "Jul"].map((m) => `/overdue?bucket=${name}&month=${m}`),
      }))}
      remainder={{ name: "Standard", values: [89.1, 88.0] }}
      {...frame}
    />,
  );
  it("puts the worst bucket on the darkest steps and hatches NPA", () => {
    expect(out).toContain('<pattern id="age-hatch"');
    expect(out).toContain('fill="url(#age-hatch)"');
    expect(out).toContain("ibx-viz__fill-s2");
    expect(out).not.toContain("ibx-viz__fill-s1");
    expect(out).toContain("ibx-viz__swatch--hatch");
  });
  it("links every segment and keeps the remainder in the table only", () => {
    expect(out.match(/<a href=/g)).toHaveLength(8);
    expect(out).toContain('aria-label="NPA · Jul: 2.00%"');
    expect(out).toContain("Standard (%)</th>");
    expect(out).not.toContain("<title>Standard");
    expect(out).toContain(">12.0%</text>");
  });
});

describe("StackedColumnChart with a zero (PR-FBX-109)", () => {
  const chart = (values: number[][]) =>
    html(
      <StackedColumnChart
        id="z"
        title="T"
        summary="S"
        measure={{ kind: "count" }}
        categoryHeader="Month"
        categories={["Jun", "Jul"]}
        segments={["Open", "Late"].map((name, k) => ({
          name,
          values: values[k]!,
          hrefs: ["/a", "/b"],
        }))}
        {...frame}
      />,
    );
  it("draws and links nothing for it, and the table still says it", () => {
    const out = chart([
      [3, 4],
      [0, 2],
    ]);
    expect(out.match(/<a href=/g)).toHaveLength(3);
    expect(out).not.toContain("Late · Jun");
    expect(out).toContain("Late · Jul: 2");
    expect(out).toMatch(/<td[^>]*>0<\/td>/);
  });
  it("is a picture, not a set of links, when only zeros are linked", () => {
    const out = chart([
      [0, 0],
      [0, 0],
    ]);
    expect(out).not.toContain("<a href=");
  });
});

describe("HorizontalBarChart, DonutChart, GaugeChart, Sparkline", () => {
  it("bars: one row per item with its value at the end", () => {
    const out = html(
      <HorizontalBarChart
        id="br"
        title="Outstanding by branch"
        subtitle="₹ crore"
        summary="Branch A holds the most."
        measure={{ kind: "inr", unit: "crore" }}
        categoryHeader="Branch"
        data={[
          { label: "Branch A", value: 52.3 * CR },
          { label: "Branch B", value: 44.85 * CR },
        ]}
        {...frame}
      />,
    );
    expect(out).toContain(">Branch A</text>");
    expect(out).toContain(">52.30</text>");
    expect(out).toContain("<title>Branch B: ₹44,85,00,000.00</title>");
  });

  it("bars: the caller's own words at the end of a bar get the room they need (PR-FBX-1007)", () => {
    const bars = (valueLabel?: (v: number) => string) =>
      html(
        <HorizontalBarChart
          id="own"
          title="Overdue by branch"
          summary="Branch A has the most overdue."
          measure={{ kind: "inr", unit: "crore" }}
          categoryHeader="Branch"
          data={[
            { label: "Branch A", value: 0.11 * CR },
            { label: "Branch B", value: 0.02 * CR },
          ]}
          {...(valueLabel ? { valueLabel } : {})}
          {...frame}
        />,
      );
    // Where a figure starts, in view-box units; the view is 640 wide.
    const at = (out: string) =>
      Number(/<text x="([\d.]+)"[^>]*class="ibx-viz__value"/.exec(out)?.[1]);
    const plain = bars();
    const own = bars((v) => `${(v / CR).toFixed(2)} crore of 4 loans`);
    expect(own).toContain(">0.11 crore of 4 loans</text>");
    expect(own).toContain("<title>Branch A: ₹11,00,000.00</title>");
    expect(at(own)).toBeLessThan(at(plain));
    // A short word of the caller moves nothing.
    expect(at(bars(() => "0.11"))).toBe(at(plain));
    expect(() => bars(() => "a sentence that is much too long to stand beside a bar")).toThrow(
      /third of the chart/,
    );
  });

  it("bars: the label column sizes to its labels, and a longer label wraps to two lines, never cut", () => {
    const bars = (labels: string[]) =>
      html(
        <HorizontalBarChart
          id="sma"
          title="Accounts by days past due"
          summary="Most accounts are standard."
          measure={{ kind: "count" }}
          categoryHeader="Bucket"
          data={labels.map((label, i) => ({ label, value: 10 - i }))}
          {...frame}
        />,
      );
    const lineX = (out: string) => Number(/<line x1="([\d.]+)" x2="\1" y1="6"/.exec(out)?.[1]);
    // Short labels keep the old 96-unit column.
    expect(lineX(bars(["Branch A", "Branch B"]))).toBe(96);
    // A label like FinbyxCl's fits on one line in a wider column.
    const one = bars(["SMA-0 (1–30 days), 1 account", "Standard, 12 accounts"]);
    expect(one).toContain(">SMA-0 (1–30 days), 1 account</text>");
    expect(lineX(one)).toBeGreaterThan(96);
    expect(lineX(one)).toBeLessThanOrEqual(198);
    // A label too long for 45% of the view wraps, between words, to two lines; nothing is dropped.
    const long = "Sub-standard, 90 to 365 days past due, 4 accounts";
    const two = bars([long, "Standard, 12 accounts"]);
    const spans = [...two.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
    expect(spans).toHaveLength(2);
    expect(spans.join(" ")).toBe(long);
    expect(lineX(two)).toBeLessThanOrEqual(198);
    expect(two).toContain(`<title>${long}: 10</title>`);
  });

  it("donut: four categories at most, Other in its own colour, the total in the centre", () => {
    const data = [
      { label: "Business", value: 46 * CR, href: "/mix/business" },
      { label: "Personal", value: 28 * CR },
      { label: "Gold", value: 18 * CR },
      { label: "Other", value: 8 * CR, other: true },
    ];
    const props = {
      id: "mix",
      title: "Product mix",
      summary: "Business loans are 46 per cent.",
      measure: { kind: "inr", unit: "crore" } as const,
      categoryHeader: "Product",
      centreLabel: "Outstanding",
      ...frame,
    };
    const out = html(<DonutChart {...props} data={data} />);
    expect(out).toContain("ibx-viz__fill-other");
    expect(out).toContain(">₹1,00,00,00,000.00</text>");
    expect(out).toContain('aria-label="Business: 46.00%, ₹46,00,00,000.00"');
    expect(out).toContain("Share (%)</th>");
    expect(() =>
      html(<DonutChart {...props} data={[...data, { label: "Fifth", value: 1 }]} />),
    ).toThrow(/at most 4/);
  });

  it("gauge: the number written out, the limit marked and tabled", () => {
    const out = html(
      <GaugeChart
        id="crar"
        title="CRAR"
        summary="CRAR 21.40 per cent against a Board limit of 18.00 per cent."
        label="CRAR"
        value={21.4}
        max={30}
        limit={{ label: "Board limit", value: 18 }}
        note="3.40 percentage points above the Board limit"
        {...frame}
      />,
    );
    expect(out).toContain(">21.40%</text>");
    expect(out).toContain(">Board limit 18.00%</text>");
    expect(out).toContain("Board limit</th>");
  });

  it("sparkline: an image named with its first and last figures", () => {
    expect(html(<Sparkline values={[48.1, 49, 52.3]} />)).toContain(
      'role="img" aria-label="Trend from 48.10 to 52.30"',
    );
    expect(html(<Sparkline values={[1.5, 2]} t={messages("hi-IN")} />)).toContain(
      'aria-label="1.50 से 2.00 तक का रुझान"',
    );
  });
});

describe("chart tokens and stylesheet", () => {
  it("every product and theme has the palette, with no declared pair below its floor", () => {
    for (const p of PRODUCTS)
      for (const th of THEMES) {
        const set = buildTheme(p, th);
        expect(set.colours["chart-1"]).toMatch(/^#[0-9A-F]{6}$/);
        expect(set.colours["chart-seq-5"]).toMatch(/^#[0-9A-F]{6}$/);
        expect(contrastFailures(set)).toEqual([]);
      }
  });
  it("is one palette for every product and tenant: a locked item", () => {
    const fbx = buildTheme("FBX", "light").colours;
    const ld = buildTheme("LD", "light", { primary: "#7A1F5C" }).colours;
    for (const k of ["chart-1", "chart-2", "chart-3", "chart-4", "chart-seq-5"] as const)
      expect(ld[k]).toBe(fbx[k]);
    // Equator's brand has no green or teal: its fourth series, and only that, is its own ochre.
    const eq = buildTheme("EQ", "light").colours;
    for (const k of ["chart-1", "chart-2", "chart-3", "chart-other", "chart-seq-5"] as const)
      expect(eq[k]).toBe(fbx[k]);
    expect(eq["chart-4"]).toBe("#855B00");
    // Print uses the light palette, whatever theme is on screen: Equator's own fourth series too.
    expect(CHARTS_CSS).toContain("--color-chart-4: var(--chart-4-print, #008F9C);");
    expect(themeCss("EQ")).toContain("--chart-4-print: #855B00;");
    expect(themeCss("EQ").match(/--chart-[\w-]+-print/g)).toEqual(["--chart-4-print"]);
    expect(themeCss("FBX")).not.toMatch(/--chart-[\w-]+-print/);
    // The sheet's values, except series 3 in light, moved to 3:1 against the surface.
    expect(fbx["chart-1"]).toBe("#2A4DB0");
    expect(fbx["chart-3"]).toBe("#5D8EED");
  });
  it("hides the unchosen view only where :has() works, shows tooltips on hover and focus, prints light", () => {
    expect(CHARTS_CSS).toContain("@supports selector(:has(*))");
    expect(CHARTS_CSS).toContain(
      `.ibx-viz__plot:has(.ibx-viz__marks > :nth-child(${TIP_RULES}):is(:hover, :focus-visible))`,
    );
    expect(CHARTS_CSS).toMatch(
      /@media print \{\s*\.ibx-viz \{ break-inside: avoid;[^}]*--color-chart-1: var\(--chart-1-print, #2A4DB0\);/,
    );
    // Numbers never animate; colours come from tokens only (the print block sets the light ones).
    expect(CHARTS_CSS).not.toMatch(/@keyframes|transition|animation/);
    expect(
      CHARTS_CSS.replace(/--color-[\w-]+: (var\(--chart-[\w-]+-print, )?#[0-9A-F]{6}\)?;/g, ""),
    ).not.toMatch(/#[0-9A-Fa-f]{3,8}\b/);
  });
});

describe("domain icons", () => {
  it("has the set's 23 icons on a 24 px grid at 1.75 px", () => {
    expect(DOMAIN_ICONS).toHaveLength(23);
    expect(DOMAIN_ICONS).toContain("dpd");
    expect(DOMAIN_ICONS.some((n) => /fbx/i.test(n))).toBe(false);
    for (const n of DOMAIN_ICONS) {
      const out = html(<DomainIcon name={n} />);
      expect(out).toContain('viewBox="0 0 24 24"');
      expect(out).toContain('stroke-width="1.75"');
      expect(out).toContain('stroke-linecap="round" stroke-linejoin="round"');
      expect(DOMAIN_ICON_DATA[n].sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });
  it("is decorative unless labelled, and then an image with that name", () => {
    expect(html(<DomainIcon name="dpd" />)).toContain('aria-hidden="true"');
    const named = html(<DomainIcon name="dpd" label="बकाया दिन" size={24} />);
    expect(named).toContain('role="img" aria-label="बकाया दिन"');
    expect(named).toContain("<title>बकाया दिन</title>");
    expect(named).toContain('width="24"');
  });
});
