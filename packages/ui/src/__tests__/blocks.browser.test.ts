// The whole-block components in a browser (R1-D-483; FinbyxCl PR-FBX-988 R2a), in the default
// and workbench styles, light, dark, hc_light and hc_dark, for two products' token packs.
// @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing; a click anywhere on a block follows its one
// target and a click on a secondary action does not; Tab reaches each block once and Enter opens
// it; arrow keys move within a radio card group and Space toggles a checkbox card; the 2 px focus
// ring is drawn around the whole block at 3:1 or more; no horizontal page scroll at 1280, 1440 and
// 390 px, with the drawer open too; the drawer is 480 or 640 px wide, the full width on a phone.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { blocksDocument } from "./blocks-page.js";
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
const STYLES = ["default", "workbench"] as const;
let browser: Browser;

async function open(o: {
  product?: Product;
  theme?: (typeof THEMES)[number];
  style?: (typeof STYLES)[number];
  width?: number;
  drawer?: "md" | "lg";
}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 900 } });
  const page = await ctx.newPage();
  const doc = blocksDocument({
    product: o.product ?? "FBX",
    theme: o.theme ?? "light",
    style: o.style ?? "workbench",
    ...(o.drawer ? { drawer: o.drawer } : {}),
  });
  await page.setContent(doc, { waitUntil: "load" });
  // Record where a click went instead of navigating away from the test page.
  await page.evaluate(() => {
    const w = window as unknown as { clicks: string[] };
    w.clicks = [];
    document.addEventListener("click", (e) => {
      const t = e.target as Element;
      const a = t.closest("a");
      const b = t.closest("button");
      if (a) w.clicks.push(`link ${a.getAttribute("href")}`);
      else if (b) w.clicks.push(`button ${b.textContent}`);
      if (a || b) e.preventDefault();
    });
  });
  return page;
}
const clicks = (page: Page) =>
  page.evaluate(() => (window as unknown as { clicks: string[] }).clicks);

const toHex = (rgb: string) => {
  const m = rgb.match(/[\d.]+/g)!.map(Number);
  return `#${m
    .slice(0, 3)
    .map((v) => Math.round(v).toString(16).padStart(2, "0"))
    .join("")}`;
};

/** The ring drawn for the focused element `selector`: on its stretched layer, or on `ringOn`. */
async function ring(page: Page, selector: string, ringOn?: string) {
  await page.focus(selector);
  return page.evaluate(
    ([sel, on]) => {
      const el = document.querySelector(sel!) as HTMLElement;
      const target = on ? (el.closest(on) as HTMLElement) : el;
      const cs = on ? getComputedStyle(target) : getComputedStyle(el, "::after");
      // What the ring is drawn on: the first painted background outside the block.
      const block = on ? target : (el.closest(".ibx-block") as HTMLElement);
      let n: HTMLElement | null = block.parentElement;
      let bg = "";
      while (n) {
        const b = getComputedStyle(n).backgroundColor;
        if (!/rgba\(.*,\s*0\)$/.test(b) && b !== "transparent") {
          bg = b;
          break;
        }
        n = n.parentElement;
      }
      if (!bg) bg = getComputedStyle(document.body).backgroundColor;
      const after = getComputedStyle(el, "::after");
      return {
        visible: el.matches(":focus-visible"),
        width: cs.outlineWidth,
        style: cs.outlineStyle,
        colour: cs.outlineColor,
        bg,
        // The stretched layer covers the block: absolutely placed inside the positioned block.
        covers: on ? true : after.position === "absolute" && el.offsetParent === block,
      };
    },
    [selector, ringOn] as const,
  );
}

describe.skipIf(!exe)("whole-block components in Chromium (R1-D-483)", () => {
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: exe! });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing, both styles, drawer closed and open`, async () => {
        const findings = [];
        for (const style of STYLES)
          for (const drawer of [undefined, "md"] as const) {
            const page = await open({ product, theme, style, ...(drawer ? { drawer } : {}) });
            findings.push(
              ...(await axeScan(page, { route: `/${style}${drawer ? "#drawer" : ""}`, theme })),
            );
            await page.context().close();
          }
        expect(formatFindings(findings)).toBe("");
      }, 120_000);

  it("follows the block's one target from anywhere on it; secondary actions stay separate", async () => {
    for (const style of STYLES) {
      const page = await open({ style });
      const corner = async (sel: string) => {
        const box = (await page.locator(sel).boundingBox())!;
        await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6);
      };
      // Bottom-right corner: away from the title, on the description or padding.
      await corner(".ibx-blocklist--cards .ibx-blocklist__item:nth-child(1) .ibx-block");
      await corner(".ibx-blocklist--tiles .ibx-blocklist__item:nth-child(2) .ibx-block");
      // On a fact and on the date: the stretched layer is over them, so the row's link takes it.
      const at = async (sel: string) => {
        const box = (await page.locator(sel).first().boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      };
      await at(".ibx-row >> text=Second follow-up");
      await at(".ibx-row >> text=14-12-2026");
      await at(".ibx-row .ibx-block__actions button");
      await at(".ibx-tile .ibx-help__button");
      // A disabled block opens nothing.
      await corner(".ibx-blocklist--cards .ibx-block--disabled");
      expect(await clicks(page), style).toEqual([
        "link /work/new/visit",
        "link /work?status=overdue",
        "link /work/101",
        "link /work/101",
        "button Assign",
        "button i",
      ]);
      await page.context().close();
    }
  }, 60_000);

  it("is one Tab stop per block (then its actions); Enter opens; cursor is a pointer", async () => {
    const page = await open({});
    const stops: string[] = [];
    await page.focus("#main h1 + p a");
    for (let i = 0; i < 9; i++) {
      await page.keyboard.press("Tab");
      stops.push(
        await page.evaluate(() => {
          const a = document.activeElement as HTMLElement;
          return `${a.tagName.toLowerCase()} ${a.getAttribute("href") ?? a.textContent}`;
        }),
      );
    }
    expect(stops).toEqual([
      "a /work?status=due",
      "button i",
      "a /work?status=overdue",
      "a /work/amounts",
      "a /work?branch=north&sort=age",
      "a /work?status=overdue&sort=age",
      "a /work?sort=age",
      "a /work/101",
      "button Assign",
    ]);
    await page.focus('a[href="/work/102"]');
    await page.keyboard.press("Enter");
    expect(await clicks(page)).toEqual(["link /work/102"]);
    const cursor = await page.evaluate(() => {
      const a = document.querySelector('a[href="/work/103"]')!;
      return getComputedStyle(a, "::after").cursor;
    });
    expect(cursor).toBe("pointer");
    await page.context().close();
  });

  it("moves through radio cards with the arrow keys and toggles checkbox cards with Space", async () => {
    const page = await open({});
    await page.focus('input[name="channel"][value="sms"]');
    await page.keyboard.press("ArrowRight");
    expect(await page.isChecked('input[name="channel"][value="mail"]')).toBe(true);
    // The disabled card is skipped.
    await page.keyboard.press("ArrowRight");
    expect(await page.isChecked('input[name="channel"][value="sms"]')).toBe(true);
    await page.focus('input[name="include"][value="history"]');
    await page.keyboard.press("Space");
    expect(await page.isChecked('input[name="include"][value="history"]')).toBe(true);
    // A click anywhere on the card chooses it.
    const card = (await page.locator('label:has(input[value="mail"])').boundingBox())!;
    await page.mouse.click(card.x + card.width - 8, card.y + card.height - 8);
    expect(await page.isChecked('input[name="channel"][value="mail"]')).toBe(true);
    await page.context().close();
  });

  it("draws a 2 px ring at 3:1 or more around the whole block, in four themes and both styles", async () => {
    const bad: string[] = [];
    const targets: [string, string?][] = [
      [".ibx-tile .ibx-block__link"],
      [".ibx-row .ibx-block__link"],
      [".ibx-row.ibx-block--selected .ibx-block__link"],
      [".ibx-card.ibx-block--selected .ibx-block__link"],
      [".ibx-card:not(.ibx-block--selected) .ibx-block__link"],
      ['input[name="channel"][value="sms"]', ".ibx-option"],
      ['input[name="include"][value="history"]', ".ibx-option"],
    ];
    for (const product of PRODUCTS)
      for (const theme of THEMES)
        for (const style of STYLES) {
          const page = await open({ product, theme, style });
          await page.keyboard.press("Tab");
          for (const [sel, on] of targets) {
            const f = await ring(page, sel, on);
            const ratio = contrastRatio(toHex(f.colour), toHex(f.bg));
            if (!f.visible || !f.covers || f.style !== "solid" || f.width !== "2px" || ratio < 3)
              bad.push(
                `${product} ${theme} ${style} ${sel}: ${f.style} ${f.width} ${ratio.toFixed(2)}:1 covers=${f.covers}`,
              );
          }
          await page.context().close();
        }
    expect(bad).toEqual([]);
  }, 120_000);

  it("never scrolls the page sideways at 1280, 1440 and 390 px; the drawer is 480/640 px or full width", async () => {
    const bad: string[] = [];
    for (const style of STYLES)
      for (const width of [1280, 1440, 390])
        for (const drawer of [undefined, "md", "lg"] as const) {
          const page = await open({ style, width, ...(drawer ? { drawer } : {}) });
          const r = await page.evaluate(() => ({
            scroll: document.documentElement.scrollWidth,
            inner: window.innerWidth,
            drawer: document.querySelector<HTMLElement>(".ibx-drawer")?.getBoundingClientRect()
              .width,
          }));
          if (r.scroll > r.inner)
            bad.push(`${style} ${width} ${drawer ?? "-"}: page ${r.scroll} > ${r.inner}`);
          if (drawer) {
            const want = width === 390 ? 390 : drawer === "md" ? 480 : 640;
            if (Math.round(r.drawer!) !== want)
              bad.push(`${style} ${width} ${drawer}: drawer ${r.drawer} ≠ ${want}`);
          }
          await page.context().close();
        }
    expect(bad).toEqual([]);
  }, 120_000);

  it.skipIf(!process.env["IPB_WORKBENCH_SHOTS"])(
    "writes screenshots for the comparison page",
    async () => {
      const dir = process.env["IPB_WORKBENCH_SHOTS"]!;
      for (const theme of THEMES) {
        const page = await open({ theme, width: 1440 });
        await page.screenshot({ path: `${dir}/blocks-${theme}-1440.png`, fullPage: true });
        await page.context().close();
      }
      for (const [width, drawer] of [
        [1440, "md"],
        [390, undefined],
      ] as const) {
        const page = await open({ width, ...(drawer ? { drawer } : {}) });
        await page.hover(".ibx-blocklist--cards .ibx-blocklist__item:nth-child(1) .ibx-block");
        await page.screenshot({
          path: `${dir}/blocks-${drawer ?? "page"}-${width}.png`,
          fullPage: width === 390,
        });
        await page.context().close();
      }
      const page = await open({ style: "default", width: 1440 });
      await page.screenshot({ path: `${dir}/blocks-default-1440.png`, fullPage: true });
      await page.context().close();
    },
    120_000,
  );
});
