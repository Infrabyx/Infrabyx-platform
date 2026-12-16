// The workbench style in a browser (R1-D-480; FinbyxCl PR-FBX-988): the sample shell in its three
// navigation layouts, in light, dark, hc_light and hc_dark, for two products' token packs.
// @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing, with the menus closed and open; no horizontal
// page scroll at 1280, 1440 and 390 px; the tab bar keeps one row and scrolls inside itself; the
// focus ring is 2 px and at least 3:1 against what it is drawn on; reduced motion removes the
// transitions. Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { workbenchDocument, type Variant } from "./workbench-page.js";
import { contrastRatio, THEMES, type Product } from "../tokens/index.js";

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
const VARIANTS: readonly Variant[] = ["classic", "switcher", "grouped"];
const WIDTHS = [1280, 1440, 390] as const;
let browser: Browser;

async function open(
  o: { product: Product; theme: (typeof THEMES)[number]; variant: Variant; width: number },
  reducedMotion: "reduce" | "no-preference" = "no-preference",
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: o.width, height: 900 },
    reducedMotion,
  });
  const page = await ctx.newPage();
  await page.setContent(workbenchDocument(o), { waitUntil: "load" });
  return page;
}

const toHex = (rgb: string) => {
  const m = rgb.match(/[\d.]+/g)!.map(Number);
  return `#${m
    .slice(0, 3)
    .map((v) => Math.round(v).toString(16).padStart(2, "0"))
    .join("")}`;
};

/** The focus ring of the element `selector` after it takes focus: width, colour and backdrop. */
async function ring(page: Page, selector: string) {
  await page.focus(selector);
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement;
    const cs = getComputedStyle(el);
    const inside = parseFloat(cs.outlineOffset) < 0;
    let n: HTMLElement | null = inside ? el : el.parentElement;
    let bg = "rgba(0, 0, 0, 0)";
    while (n) {
      const b = getComputedStyle(n).backgroundColor;
      if (!/rgba\(.*,\s*0\)$/.test(b) && b !== "transparent") {
        bg = b;
        break;
      }
      n = n.parentElement;
    }
    if (bg === "rgba(0, 0, 0, 0)") bg = getComputedStyle(document.body).backgroundColor;
    return {
      visible: el.matches(":focus-visible"),
      width: cs.outlineWidth,
      style: cs.outlineStyle,
      colour: cs.outlineColor,
      bg,
    };
  }, selector);
}

describe.skipIf(!exe)("workbench style in Chromium (R1-D-480)", () => {
  // A cold Chromium start on a busy CI runner takes longer than the 10 s unit-test hook default.
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: exe! });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing in the three layouts, menus closed and open`, async () => {
        const findings = [];
        for (const variant of VARIANTS) {
          const page = await open({ product, theme, variant, width: 1280 });
          const o = { route: `/${variant}`, theme };
          findings.push(...(await axeScan(page, o)));
          // The menus' server markup, shown as a click would show it.
          await page.evaluate(() => {
            for (const m of document.querySelectorAll<HTMLElement>(".ibx-switcher__menu"))
              m.hidden = false;
            for (const d of document.querySelectorAll("details")) d.open = true;
          });
          findings.push(...(await axeScan(page, { route: `/${variant}#open`, theme })));
          await page.context().close();
        }
        expect(formatFindings(findings)).toBe("");
      }, 120_000);

  it("never scrolls the page sideways at 1280, 1440 and 390 px; the tab bar keeps one row", async () => {
    const bad: string[] = [];
    for (const variant of VARIANTS)
      for (const width of WIDTHS)
        for (const theme of ["light", "hc_dark"] as const) {
          const page = await open({ product: "FBX", theme, variant, width });
          const r = await page.evaluate(() => {
            const tops = [...document.querySelectorAll<HTMLElement>(".ibx-pagetabs__item")].map(
              (li) => li.offsetTop,
            );
            const list = document.querySelector<HTMLElement>(".ibx-pagetabs__list");
            return {
              scroll: document.documentElement.scrollWidth,
              inner: window.innerWidth,
              rows: new Set(tops).size,
              listScrolls: list ? list.scrollWidth > list.clientWidth : false,
            };
          });
          if (r.scroll > r.inner)
            bad.push(`${variant} ${width} ${theme}: page ${r.scroll} > ${r.inner}`);
          if (r.rows > 1) bad.push(`${variant} ${width} ${theme}: tabs on ${r.rows} rows`);
          if (width === 390 && !r.listScrolls)
            bad.push(`${variant} 390 ${theme}: the tab list should scroll inside itself`);
          await page.context().close();
        }
    expect(bad).toEqual([]);
  }, 120_000);

  it("draws a 2 px focus ring at 3:1 or more on rows, tabs, icon buttons and menu buttons, in four themes", async () => {
    const bad: string[] = [];
    const targets = [
      ".ibx-sidenav__link[aria-current]",
      ".ibx-sidenav__link:not([aria-current])",
      ".ibx-pagetabs__link[aria-current]",
      ".ibx-iconbutton",
      ".ibx-switcher--create .ibx-switcher__button",
      ".ibx-switcher--account .ibx-switcher__button",
      ".ibx-workspace__summary",
    ];
    for (const product of PRODUCTS)
      for (const theme of THEMES) {
        const page = await open({ product, theme, variant: "classic", width: 1280 });
        for (const sel of targets) {
          const f = await ring(page, sel);
          const ratio = contrastRatio(toHex(f.colour), toHex(f.bg));
          if (!f.visible || f.style !== "solid" || f.width !== "2px" || ratio < 3)
            bad.push(`${product} ${theme} ${sel}: ${f.style} ${f.width} ${ratio.toFixed(2)}:1`);
        }
        await page.context().close();
      }
    expect(bad).toEqual([]);
  }, 120_000);

  it("removes the transitions under reduced motion (IPB-06-34)", async () => {
    const page = await open(
      { product: "FBX", theme: "light", variant: "classic", width: 1280 },
      "reduce",
    );
    const d = await page.evaluate(() =>
      [".ibx-sidenav__link", ".ibx-pagetabs__link", ".ibx-iconbutton"].map(
        (s) => getComputedStyle(document.querySelector(s)!).transitionDuration,
      ),
    );
    expect(d).toEqual(["0s", "0s", "0s"]);
    await page.context().close();
  });

  it.skipIf(!process.env["IPB_WORKBENCH_SHOTS"])(
    "writes screenshots for the comparison page",
    async () => {
      const dir = process.env["IPB_WORKBENCH_SHOTS"]!;
      for (const variant of VARIANTS)
        for (const width of [1440, 390]) {
          const page = await open({ product: "FBX", theme: "light", variant, width });
          await page.screenshot({
            path: `${dir}/${variant}-${width}.png`,
            fullPage: width === 390,
          });
          if (variant === "switcher" && width === 1440) {
            await page.evaluate(() => {
              document.querySelector<HTMLElement>(
                ".ibx-switcher--modules .ibx-switcher__menu",
              )!.hidden = false;
            });
            await page.screenshot({ path: `${dir}/${variant}-menu-${width}.png` });
          }
          await page.context().close();
        }
      for (const theme of ["dark", "hc_light", "hc_dark"] as const) {
        const page = await open({ product: "FBX", theme, variant: "classic", width: 1440 });
        await page.screenshot({ path: `${dir}/classic-${theme}-1440.png` });
        await page.context().close();
      }
    },
    120_000,
  );
});
