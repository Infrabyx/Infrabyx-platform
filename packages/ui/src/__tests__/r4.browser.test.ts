// R4 in a browser (R1-D-494; FinbyxCl PR-FBX-988 R4): the data-visualisation sheet's charts and the
// domain icons, server-rendered with no script, in light, dark, hc_light and hc_dark, for two
// products' token packs and both styles.
// @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing in the chart view or the table view; no horizontal
// page scroll at 1280, 1440 and 390 px; printed output shows the table, light.
// @IPB-07-AT-08: the Chart / Table switch works with the mouse and the arrow keys and without
// script; a click on a segment follows its link; Tab reaches each segment, which shows its tooltip
// and a focus ring in the focus colour; hovering a segment shows its tooltip.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { r4Document } from "./r4-page.js";
import { THEMES, type Product } from "../tokens/index.js";

function findChromium(): string | undefined {
  const env = process.env["IPB_CHROMIUM"];
  if (env && existsSync(env)) return env;
  for (const root of ["/opt/pw-browsers", `${process.env["HOME"] ?? ""}/.cache/ms-playwright`]) {
    if (!existsSync(root)) continue;
    for (const d of readdirSync(root)
      .filter((x) => /^chromium-\d+$/.test(x))
      .sort()
      .reverse())
      for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"])
        if (existsSync(`${root}/${d}/${sub}`)) return `${root}/${d}/${sub}`;
  }
  return ["/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
}

const exe = findChromium();
const PRODUCTS: readonly Product[] = ["FBX", "OH"];
const STYLES = ["default", "workbench"] as const;
let browser: Browser;

type Win = { clicks: string[] };

async function open(o: {
  product?: Product;
  theme?: (typeof THEMES)[number];
  style?: (typeof STYLES)[number];
  width?: number;
}): Promise<Page> {
  // No script at all: the charts must work as served.
  const ctx = await browser.newContext({
    viewport: { width: o.width ?? 1280, height: 900 },
    javaScriptEnabled: true,
  });
  const page = await ctx.newPage();
  await page.setContent(
    r4Document({
      product: o.product ?? "FBX",
      theme: o.theme ?? "light",
      style: o.style ?? "default",
    }),
    { waitUntil: "load" },
  );
  // Record links followed instead of leaving the page (the test's own listener, not the page's).
  await page.evaluate(() => {
    const w = window as unknown as Win;
    w.clicks = [];
    document.addEventListener(
      "click",
      (e) => {
        const a = (e.target as Element).closest?.("a");
        if (!a) return;
        w.clicks.push(a.getAttribute("href") ?? "");
        e.preventDefault();
      },
      true,
    );
  });
  return page;
}

const clicks = (page: Page) => page.evaluate(() => (window as unknown as Win).clicks);
const shown = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    return !!el && getComputedStyle(el).display !== "none";
  }, sel);
/** Indices of the tooltips showing in a chart. */
const tipsShowing = (page: Page, id: string) =>
  page.evaluate(
    (i) =>
      [...document.querySelectorAll(`#${i} .ibx-viz__tips > *`)]
        .map((t, n) => (getComputedStyle(t).display !== "none" ? n : -1))
        .filter((n) => n >= 0),
    id,
  );

describe.skipIf(!exe)("R4 charts and icons in Chromium (R1-D-494)", () => {
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: exe! });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing, both styles, chart and table views`, async () => {
        const findings = [];
        for (const style of STYLES) {
          const page = await open({ product, theme, style });
          findings.push(...(await axeScan(page, { route: `/${style}/chart`, theme })));
          for (const id of ["disb", "age", "mix"])
            await page.locator(`#${id} .ibx-viz__view--table`).check();
          findings.push(...(await axeScan(page, { route: `/${style}/table`, theme })));
          await page.context().close();
        }
        expect(formatFindings(findings)).toBe("");
      }, 240_000);

  it("@IPB-07-AT-08 the Chart / Table switch: click and arrow keys, no script", async () => {
    const page = await open({});
    expect(await page.evaluate(() => document.scripts.length)).toBe(0);
    expect(await shown(page, "#disb .ibx-viz__chart")).toBe(true);
    expect(await shown(page, "#disb .ibx-viz__table")).toBe(false);
    await page.locator("#disb .ibx-viz__option", { hasText: "Table" }).click();
    expect(await shown(page, "#disb .ibx-viz__chart")).toBe(false);
    expect(await shown(page, "#disb .ibx-viz__table")).toBe(true);
    expect(await page.locator("#disb table caption").textContent()).toBe("Disbursements by month");
    // The other charts keep their own view.
    expect(await shown(page, "#ce .ibx-viz__chart")).toBe(true);
    // A radio group: the arrow key moves the choice back to Chart.
    await page.locator("#disb .ibx-viz__view--table").focus();
    await page.keyboard.press("ArrowLeft");
    expect(await shown(page, "#disb .ibx-viz__chart")).toBe(true);
    expect(await page.locator("#disb .ibx-viz__view--chart").isChecked()).toBe(true);
    await page.context().close();
  }, 30_000);

  it("@IPB-07-AT-08 a click on a segment follows its link", async () => {
    const page = await open({});
    await page.locator("#disb .ibx-viz__mark").nth(5).click();
    await page.locator("#age .ibx-viz__mark").nth(3).click();
    // A donut segment's box centre is off the arc: click the arc itself, at its middle.
    await page.locator("#mix .ibx-viz__plot").scrollIntoViewIfNeeded();
    const p = await page.evaluate(() => {
      const path = document.querySelector<SVGPathElement>("#mix .ibx-viz__mark path")!;
      const len = path.getTotalLength();
      const outer = path.getPointAtLength(len * 0.2);
      const m = path.getScreenCTM()!;
      // Halfway between the outer and inner radius, along the line to the centre (220, 100).
      const x = 220 + (outer.x - 220) * 0.82;
      const y = 100 + (outer.y - 100) * 0.82;
      return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
    });
    await page.mouse.click(p.x, p.y);
    await page.locator("#branch .ibx-viz__mark").nth(1).click();
    expect(await clicks(page)).toEqual([
      "/disbursements?month=2026-11",
      "/overdue?bucket=NPA&month=Jun",
      "/mix/business",
      "/branches/B",
    ]);
    await page.context().close();
  }, 30_000);

  it("@IPB-07-AT-08 hovering a segment shows its tooltip only", async () => {
    const page = await open({});
    expect(await tipsShowing(page, "disb")).toEqual([]);
    await page.locator("#disb .ibx-viz__mark").nth(2).hover();
    expect(await tipsShowing(page, "disb")).toEqual([2]);
    expect(await page.locator("#disb .ibx-viz__tips > *").nth(2).textContent()).toBe(
      "Aug 2026₹11,80,00,000.00",
    );
    await page.locator("#ce .ibx-viz__mark").nth(7).hover();
    expect(await tipsShowing(page, "disb")).toEqual([]);
    expect(await tipsShowing(page, "ce")).toEqual([7]);
    await page.context().close();
  }, 30_000);

  it("@IPB-07-AT-08 Tab reaches each segment: its name, its tooltip and a focus ring", async () => {
    const page = await open({});
    await page.locator("#disb .ibx-viz__view--chart").focus();
    await page.keyboard.press("Tab");
    const focused = () =>
      page.evaluate(() => {
        const a = document.activeElement!;
        const shape = a.querySelector(".ibx-viz__shape");
        return {
          name: a.getAttribute("aria-label"),
          stroke: shape ? getComputedStyle(shape).stroke : "",
        };
      });
    const focus = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--color-focus").trim(),
    );
    const first = await focused();
    expect(first.name).toBe("Jun 2026: ₹12,40,00,000.00");
    expect(await tipsShowing(page, "disb")).toEqual([0]);
    const rgb = await page.evaluate((c) => {
      const d = document.createElement("div");
      d.style.color = c;
      document.body.append(d);
      const v = getComputedStyle(d).color;
      d.remove();
      return v;
    }, focus);
    expect(first.stroke).toBe(rgb);
    await page.keyboard.press("Tab");
    expect((await focused()).name).toBe("Jul 2026: ₹13,10,00,000.00");
    expect(await tipsShowing(page, "disb")).toEqual([1]);
    await page.context().close();
  }, 30_000);

  it("prints the table, light, without the switch", async () => {
    const page = await open({ theme: "dark" });
    await page.emulateMedia({ media: "print" });
    expect(await shown(page, "#disb .ibx-viz__table")).toBe(true);
    expect(await shown(page, "#disb .ibx-viz__chart")).toBe(true);
    expect(await shown(page, "#disb .ibx-viz__switch")).toBe(false);
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.querySelector("#disb")!)
          .getPropertyValue("--color-chart-1")
          .trim(),
      ),
    ).toBe("#2A4DB0");
    await page.context().close();
  }, 30_000);

  it("never cuts a bar chart's labels: each sits whole in the label column at 1440 and 390 px", async () => {
    for (const width of [1440, 390]) {
      const page = await open({ width });
      const got = await page.evaluate(() =>
        ["branch", "dpd"].map((id) => {
          const svg = document.querySelector(`#${id} .ibx-viz__svg`) as SVGSVGElement;
          const edge = Number(svg.querySelector("line")?.getAttribute("x1"));
          const box = svg.getBoundingClientRect();
          const labels = [...svg.querySelectorAll(".ibx-viz__tick")].map((t) => {
            const b = (t as SVGTextElement).getBBox();
            const r = t.getBoundingClientRect();
            return {
              text:
                [...t.querySelectorAll("tspan")].map((s) => s.textContent).join(" ") ||
                t.textContent ||
                "",
              left: b.x,
              right: b.x + b.width,
              onScreen: r.left >= box.left - 0.5 && r.right <= box.right + 0.5,
              lines: t.querySelectorAll("tspan").length || 1,
            };
          });
          return { id, edge, labels };
        }),
      );
      for (const chart of got)
        for (const l of chart.labels) {
          expect(l.left, `${width} ${chart.id} ${l.text}`).toBeGreaterThanOrEqual(0);
          expect(l.right, `${width} ${chart.id} ${l.text}`).toBeLessThanOrEqual(chart.edge);
          expect(l.onScreen, `${width} ${chart.id} ${l.text}`).toBe(true);
        }
      const dpd = got.find((c) => c.id === "dpd")!;
      expect(dpd.labels.map((l) => l.text)).toContain("SMA-0 (1–30 days), 1 account");
      expect(
        dpd.labels.map((l) => l.lines),
        JSON.stringify(dpd),
      ).toEqual([1, 1, 2]);
      await page.context().close();
    }
  }, 60_000);

  it("has no sideways page scroll at 1280, 1440 and 390 px", async () => {
    for (const style of STYLES)
      for (const width of [1280, 1440, 390]) {
        const page = await open({ style, width });
        const { scroll, client } = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }));
        expect(scroll, `${style} ${width}`).toBeLessThanOrEqual(client);
        await page.context().close();
      }
  }, 120_000);
});
