// Equator's own theme on the platform's sample pages (PR-EQ-019): axe finds nothing in any of the four
// themes, and the shape tokens reach the parts that wrote these values themselves.
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { blocksDocument } from "./blocks-page.js";
import { workbenchDocument } from "./workbench-page.js";
import { THEMES } from "../tokens/index.js";

const exe = [
  process.env["IPB_CHROMIUM"],
  "/opt/pw-browsers/chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));
let browser: Browser;

describe.skipIf(!exe)("the EQ theme in a browser (PR-EQ-019)", () => {
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: exe!, args: ["--no-sandbox"] });
  });
  afterAll(async () => browser?.close());

  it.each(THEMES)("%s: no axe finding, and Equator's shape", async (theme) => {
    const page = await (
      await browser.newContext({ viewport: { width: 1280, height: 900 } })
    ).newPage();
    const shots = process.env["IPB_EQ_SHOTS"];
    await page.setContent(blocksDocument({ product: "EQ", theme, style: "workbench" }));
    expect(formatFindings(await axeScan(page))).toBe("");
    if (shots) await page.screenshot({ path: `${shots}/eq-blocks-${theme}.png` });
    const style = (sel: string, prop: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
    expect(await style(".ibx-chip", "border-radius")).toBe("999px");
    expect(await style(".ibx-block", "border-radius")).toBe("12px");
    expect(await style("h1", "font-weight")).toBe("600");

    await page.setContent(workbenchDocument({ product: "EQ", theme, variant: "switcher" }));
    expect(formatFindings(await axeScan(page))).toBe("");
    if (shots) await page.screenshot({ path: `${shots}/eq-shell-${theme}.png` });
    expect(await style(".ibx-pagetabs__list", "background-image")).toBe("none");
    const edge = await style(".ibx-topsearch", "border-top-color");
    expect(edge).toBe(
      await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = "var(--color-border-strong)";
        return getComputedStyle(probe).color;
      }),
    );
    await page.context().close();
  });
});
