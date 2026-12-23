// The notification centre and preferences in a browser (R1-D-511; owner question #312): server
// markup, no script, in light, dark, hc_light and hc_dark, for two products' token packs and both
// styles. @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing with the panel closed and open, and with
// no notifications; no horizontal scroll at 390 px. @IPB-07-AT-22: the action item's in-app box is
// shown locked. The bell opens and closes the panel with the mouse, Enter and Space; each item is
// one link over its whole row. Runs where Chromium is installed (CI's runners have it).
import { existsSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { notifyDocument } from "./notify-page.js";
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

async function open(o: {
  product?: Product;
  theme?: (typeof THEMES)[number];
  style?: (typeof STYLES)[number];
  width?: number;
  empty?: boolean;
  layout?: "cards" | "table";
}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.setContent(
    notifyDocument({
      product: o.product ?? "FBX",
      theme: o.theme ?? "light",
      style: o.style ?? "default",
      empty: o.empty ?? false,
      layout: o.layout ?? "cards",
    }),
    { waitUntil: "load" },
  );
  return page;
}

const isOpen = (page: Page) =>
  page.evaluate(() => document.querySelector("details.ibx-notify")!.hasAttribute("open"));

describe.skipIf(!exe)(
  "NotificationCentre and NotificationPreferences in Chromium (R1-D-511)",
  () => {
    beforeAll(async () => {
      browser = await chromium.launch({ executablePath: exe! });
    }, 120_000);
    afterAll(async () => {
      await browser?.close();
    }, 60_000);

    for (const product of PRODUCTS)
      for (const theme of THEMES)
        it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing, panel closed and open, both styles`, async () => {
          const findings = [];
          for (const style of STYLES) {
            const page = await open({ product, theme, style });
            findings.push(...(await axeScan(page, { route: `/${style}/closed`, theme })));
            await page.locator(".ibx-notify__bell").click();
            findings.push(...(await axeScan(page, { route: `/${style}/open`, theme })));
            await page.context().close();
            const empty = await open({ product, theme, style, empty: true });
            await empty.locator(".ibx-notify__bell").click();
            findings.push(...(await axeScan(empty, { route: `/${style}/empty`, theme })));
            await empty.context().close();
            const table = await open({ product, theme, style, layout: "table" });
            findings.push(...(await axeScan(table, { route: `/${style}/table`, theme })));
            await table.context().close();
          }
          expect(formatFindings(findings)).toBe("");
        }, 240_000);

    it("the bell opens with the mouse, Enter and Space; unread first; rows are whole links", async () => {
      const page = await open({});
      expect(await page.evaluate(() => document.scripts.length)).toBe(0);
      expect(await isOpen(page)).toBe(false);
      await page.locator(".ibx-notify__bell").click();
      expect(await isOpen(page)).toBe(true);
      await page.locator(".ibx-notify__bell").click();
      expect(await isOpen(page)).toBe(false);
      await page.locator(".ibx-notify__bell").focus();
      await page.keyboard.press("Enter");
      expect(await isOpen(page)).toBe(true);
      await page.keyboard.press("Space");
      expect(await isOpen(page)).toBe(false);
      await page.keyboard.press("Enter");
      const titles = await page.locator(".ibx-notify .ibx-block__link").allTextContents();
      expect(titles).toEqual([
        "Approved: branch limit change",
        "Returned for changes: loan sanction",
        "Scheduled: penal charge rate from 1 January",
      ]);
      expect(await page.locator(".ibx-notify__item--unread").count()).toBe(2);
      // A click on the row's far end lands on its link (the stretched target).
      const row = page.locator(".ibx-notify .ibx-row").first();
      const box = (await row.boundingBox())!;
      const target = await page.evaluate(
        ([x, y]) =>
          (document.elementFromPoint(x!, y!) as HTMLElement).closest("a")?.getAttribute("href") ??
          "",
        [box.x + box.width - 4, box.y + box.height / 2],
      );
      expect(target).toBe("/notifications/inm_3/open");
      // Mark all read is a real form post, with its token.
      expect(await page.locator(".ibx-notify__mark").getAttribute("action")).toBe(
        "/notifications/read-all",
      );
      await page.context().close();
    }, 60_000);

    it("@IPB-07-AT-22 the action item's in-app box is locked and posted; email says why it is off", async () => {
      const page = await open({});
      const inapp = page.getByRole("checkbox", { name: "In the app" }).first();
      expect(await inapp.isChecked()).toBe(true);
      expect(await inapp.isDisabled()).toBe(true);
      const posted = await page.evaluate(() =>
        [
          ...new FormData(
            document.querySelector("form.ibx-notify-prefs") as HTMLFormElement,
          ).entries(),
        ]
          .map(([k, v]) => `${k}=${String(v)}`)
          .filter((x) => x.startsWith("ch.")),
      );
      expect(posted).toEqual(["ch.approval.decided.inapp=yes", "ch.inbox.mention.inapp=yes"]);
      const email = page.getByRole("checkbox", { name: "Email" }).first();
      expect(await email.isDisabled()).toBe(true);
      expect(await email.getAttribute("aria-describedby")).toBeTruthy();
      await page.context().close();
    }, 30_000);

    it("PR-FBX-1006 table layout: each box is named by its class and channel, and posts the same", async () => {
      const page = await open({ layout: "table", width: 390 });
      const box = (name: string) => page.getByRole("checkbox", { name, exact: true });
      expect(await box("Request decided In the app").isDisabled()).toBe(true);
      expect(await box("Mentions Email").isDisabled()).toBe(true);
      await box("Mentions In the app").uncheck();
      const posted = () =>
        page.evaluate(() =>
          [
            ...new FormData(
              document.querySelector("form.ibx-notify-prefs") as HTMLFormElement,
            ).keys(),
          ].filter((x) => x.startsWith("ch.")),
        );
      expect(await posted()).toEqual(["ch.approval.decided.inapp"]);
      // The whole cell-sized label ticks the box, at least 44 px each way.
      const label = page.locator(".ibx-notify-prefs__tick").nth(2);
      const size = (await label.boundingBox())!;
      expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
      await label.click({ position: { x: 3, y: 3 } });
      expect(await posted()).toEqual(["ch.approval.decided.inapp", "ch.inbox.mention.inapp"]);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over).toBeLessThanOrEqual(0);
      if (process.env["IPB_SHOT"]) await page.screenshot({ path: process.env["IPB_SHOT"] });
      await page.context().close();
    }, 30_000);

    it("no horizontal scroll at 390 px with the panel open", async () => {
      for (const style of STYLES) {
        const page = await open({ width: 390, style });
        await page.locator(".ibx-notify__bell").click();
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(over).toBeLessThanOrEqual(0);
        await page.context().close();
      }
    }, 30_000);
  },
);
