// The generated settings page in a browser (PR-FBX-15 part (5), plan §6.1; R1-D-514): server
// markup, hydrated where the test needs script, in light, dark, hc_light and hc_dark, for two
// products' token packs and both styles. @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing on the home,
// the home while searching, Customise open and a section; no horizontal scroll at 390 px. Search as
// you type narrows the settings without sending anything; a protected identifier is never sent
// (IPB-07-17); the cards and rows are whole-box links. Runs where Chromium is installed.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { settingsDocument } from "./settings-page-fixture.js";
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
const ORIGIN = "http://ibx.test";
let browser: Browser;
let clientJs = "";

/** Opens a page from a test origin; every request after the page and its script is recorded. */
async function open(o: {
  product?: Product;
  theme?: (typeof THEMES)[number];
  style?: (typeof STYLES)[number];
  view?: "home" | "section";
  query?: string;
  width?: number;
  script?: boolean;
}): Promise<{ page: Page; sent: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 900 } });
  const page = await ctx.newPage();
  const sent: string[] = [];
  const doc = settingsDocument({
    product: o.product ?? "FBX",
    theme: o.theme ?? "light",
    style: o.style ?? "default",
    view: o.view ?? "home",
    ...(o.query ? { query: o.query } : {}),
    script: o.script ?? false,
  });
  await page.route(`${ORIGIN}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/" && req.method() === "GET")
      return route.fulfill({ contentType: "text/html", body: doc });
    if (path === "/client.js")
      return route.fulfill({ contentType: "text/javascript", body: clientJs });
    sent.push(`${req.method()} ${req.url()} ${req.postData() ?? ""}`);
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><p>ok</p>" });
  });
  await page.goto(`${ORIGIN}/`, { waitUntil: "load" });
  if (o.script) {
    await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
    expect(
      await page.evaluate(
        () => (window as unknown as { hydrationErrors?: string[] }).hydrationErrors ?? [],
      ),
    ).toEqual([]);
  }
  return { page, sent };
}

const visibleKeys = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-ibx-search]"))
      .filter((el) => el.offsetParent !== null)
      .map((el) => el.querySelector("code")?.textContent ?? ""),
  );

describe.skipIf(!exe)("the generated settings page in Chromium (R1-D-514)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./settings-page-client.tsx", import.meta.url))],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      logLevel: "silent",
    });
    clientJs = r.outputFiles[0]!.text;
    browser = await chromium.launch({ executablePath: exe! });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing on the home, a search, Customise and a section`, async () => {
        const findings = [];
        for (const style of STYLES) {
          const { page } = await open({ product, theme, style });
          findings.push(...(await axeScan(page, { route: `/${style}/home`, theme })));
          await page.locator(".ibx-settings-customise > summary").click();
          await page.locator(".ibx-settings-hidden > summary").click();
          findings.push(...(await axeScan(page, { route: `/${style}/customise`, theme })));
          await page.context().close();
          const q = await open({ product, theme, style, query: "tenor" });
          findings.push(...(await axeScan(q.page, { route: `/${style}/search`, theme })));
          await q.page.context().close();
          const s = await open({ product, theme, style, view: "section" });
          findings.push(...(await axeScan(s.page, { route: `/${style}/section`, theme })));
          await s.page.context().close();
        }
        expect(formatFindings(findings)).toBe("");
      }, 240_000);

  it("search as you type narrows the settings, says how many, and sends nothing", async () => {
    const { page, sent } = await open({ script: true });
    const results = page.locator("[data-ibx-show-on-search]");
    const home = page.locator("[data-ibx-hide-on-search]");
    expect(await results.isHidden()).toBe(true);
    expect(await home.isVisible()).toBe(true);
    await page.locator("#settings-home-q").pressSequentially("grace");
    expect(await results.isVisible()).toBe(true);
    expect(await home.isHidden()).toBe(true);
    expect(await visibleKeys(page)).toEqual(["demo.collect.grace_days"]);
    expect(await page.textContent("#settings-home-q-status")).toBe("1 setting matches");
    await page.fill("#settings-home-q", "the");
    await page.locator("#settings-home-q").dispatchEvent("input");
    expect((await visibleKeys(page)).length).toBe(3);
    expect(await page.textContent("#settings-home-q-status")).toBe("3 settings match");
    await page.fill("#settings-home-q", "zzz");
    expect(await visibleKeys(page)).toEqual([]);
    expect(await page.textContent("#settings-home-q-status")).toBe(
      "No settings match. Try another word.",
    );
    await page.fill("#settings-home-q", "");
    expect(await results.isHidden()).toBe(true);
    expect(await home.isVisible()).toBe(true);
    expect(await page.textContent("#settings-home-q-status")).toBe("");
    expect(sent).toEqual([]);
  });

  it("a protected identifier typed in the search is never sent", async () => {
    const { page, sent } = await open({ script: true });
    await page.fill("#settings-home-q", "2345 6789 0124");
    await page.press("#settings-home-q", "Enter");
    await page.waitForFunction(
      () => (document.querySelector("#settings-home-q-error")?.textContent ?? "") !== "",
      undefined,
      { timeout: 5_000 },
    );
    expect(await page.inputValue("#settings-home-q")).toBe("");
    expect(sent.filter((s) => s.includes("2345"))).toEqual([]);
    await page.fill("#settings-home-q", "tenor");
    await page.press("#settings-home-q", "Enter");
    await page.waitForFunction(() => document.body.textContent === "ok", undefined, {
      timeout: 5_000,
    });
    expect(sent).toEqual([`GET ${ORIGIN}/settings?q=tenor `]);
  });

  it("without script, a page sent with q shows its matches; cards and rows are whole-box links", async () => {
    const { page } = await open({ query: "penal" });
    expect(await page.evaluate(() => document.scripts.length)).toBe(0);
    expect(await visibleKeys(page)).toEqual(["demo.loan.penal_rate"]);
    const home = await open({});
    const order = await home.page.locator(".ibx-settings-card .ibx-block__link").allTextContents();
    expect(order).toEqual(["Collections", "Loan terms", "Sender and brand", "Other"]);
    const card = home.page.locator(".ibx-settings-card").nth(1);
    const box = (await card.boundingBox())!;
    const target = await home.page.evaluate(
      ([x, y]) =>
        (document.elementFromPoint(x!, y!) as HTMLElement).closest("a")?.getAttribute("href") ?? "",
      [box.x + box.width - 6, box.y + box.height - 6],
    );
    expect(target).toBe("/settings/loans");
    const s = await open({ view: "section" });
    const row = s.page.locator(".ibx-setting").first();
    const rb = (await row.boundingBox())!;
    const rowTarget = await s.page.evaluate(
      ([x, y]) =>
        (document.elementFromPoint(x!, y!) as HTMLElement).closest("a")?.getAttribute("href") ?? "",
      [rb.x + rb.width / 2, rb.y + rb.height - 6],
    );
    expect(rowTarget).toBe("/settings/k/demo.loan.max_tenor_months");
    expect(await s.page.locator('.ibx-settings-filter[aria-current="true"]').textContent()).toBe(
      "All2",
    );
  });

  it("@IPB-06-AT-10 no horizontal scroll at 390 px, home and section", async () => {
    for (const view of ["home", "section"] as const) {
      const { page } = await open({ view, width: 390 });
      if (view === "home") await page.locator(".ibx-settings-customise > summary").click();
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, view).toBeLessThanOrEqual(0);
      await page.context().close();
    }
  });
});
