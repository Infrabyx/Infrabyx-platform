// The website's head and foot, and what lies over an application's page, in a real browser (PR-LD-35
// to 38, PR-EQ-058, PR-UDF-150, 155, 157): one list of links at every width, Esc and a press outside,
// what works without script, sizes at 320 px, and axe (WCAG 2.2 AA) with each part open. Runs where
// Chromium is. With IPB_SHOTS set it saves screenshots there.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright-core";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { COMPONENT_CSS } from "../styles.js";
import { themeCss } from "../tokens/css.js";
import { WORKBENCH_CSS } from "../workbench.js";
import { SITE_PAGES } from "./site-page.js";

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
const shots = process.env["IPB_SHOTS"];
let browser: Browser;
let clientJs = "";

const html = (name: keyof typeof SITE_PAGES, theme: string, wb: boolean) =>
  `<!doctype html><html lang="en-IN" data-theme="${theme}"${wb ? ' data-ibx-style="workbench"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Example Co</title><style>${themeCss("FBX")}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body><div id="root" data-page="${name}">${renderToString(createElement(SITE_PAGES[name]))}</div></body></html>`;

interface Opts {
  width?: number;
  theme?: string;
  wb?: boolean;
  script?: boolean;
}
async function open(name: keyof typeof SITE_PAGES, o: Opts = {}): Promise<Page> {
  const script = o.script ?? true;
  const context = await browser.newContext({
    viewport: { width: o.width ?? 1280, height: 800 },
    javaScriptEnabled: script,
    reducedMotion: "reduce",
  });
  const p = await context.newPage();
  await p.setContent(html(name, o.theme ?? "light", o.wb ?? false));
  if (script) {
    await p.addScriptTag({ content: clientJs });
    await p.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
    expect(
      await p.evaluate(() => (window as unknown as { hydrationErrors: string[] }).hydrationErrors),
    ).toEqual([]);
  }
  return p;
}
const shot = (p: Page, name: string) =>
  shots ? p.screenshot({ path: `${shots}/${name}.png` }) : Promise.resolve();
const width = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth);
const focused = (p: Page) =>
  p.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 40));

describe.skipIf(!exe)("the website frame and the panels over a page", () => {
  beforeAll(async () => {
    const out = await build({
      entryPoints: [fileURLToPath(new URL("./site-client.tsx", import.meta.url))],
      bundle: true,
      write: false,
      format: "iife",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });
    clientJs = out.outputFiles[0]!.text;
    browser = await chromium.launch({ executablePath: exe! });
  }, 60_000);
  afterAll(() => browser?.close());

  it("site header, wide: a panel under the bar, one at a time; Esc and a press outside close it", async () => {
    const p = await open("site");
    const services = p.locator("summary", { hasText: "Services" });
    const learn = p.locator("summary", { hasText: "Learn" });
    await services.click();
    const panel = p.locator(".ibx-sitepanel").first();
    expect(await panel.isVisible()).toBe(true);
    const bar = (await p.locator("header").boundingBox())!;
    const box = (await panel.boundingBox())!;
    expect(Math.abs(box.y - (bar.y + bar.height))).toBeLessThanOrEqual(1);
    expect(Math.round(box.width)).toBe(1280);
    expect(await p.getByRole("link", { name: "All of Services" }).isVisible()).toBe(true);
    await shot(p, "site-1280");
    await learn.click();
    expect(await panel.isVisible()).toBe(false);
    await p.keyboard.press("Escape");
    expect(await p.locator("details[open]").count()).toBe(0);
    expect(await focused(p)).toBe("Learn");
    await services.click();
    await p.mouse.click(1270, 790);
    expect(await p.locator("details[open]").count()).toBe(0);
    // Focus that moves on closes it too, so nothing focused lies under the panel.
    await learn.click();
    await p.getByRole("link", { name: "Get started" }).focus();
    expect(await p.locator("details[open]").count()).toBe(0);
    await p.context().close();
  });

  it.each([true, false])(
    "site header, narrow: the whole menu is a page over the page (script %s)",
    async (script) => {
      const p = await open("site", { width: 360, script });
      expect(await p.locator("summary", { hasText: "Services" }).isVisible()).toBe(false);
      expect(await p.getByRole("link", { name: "Get started" }).isVisible()).toBe(false);
      await p.getByRole("button", { name: "Menu" }).click();
      const menu = p.locator("#ibx-site-menu");
      expect(Math.round((await menu.boundingBox())!.height)).toBe(800);
      await p.locator("summary", { hasText: "Services" }).click();
      expect(await p.getByRole("link", { name: "For companies" }).isVisible()).toBe(true);
      expect(await menu.getByRole("link", { name: "Sign in" }).isVisible()).toBe(true);
      expect(await width(p)).toBeLessThanOrEqual(360);
      await shot(p, `site-360-${script ? "script" : "plain"}`);
      await p.keyboard.press("Escape");
      expect(await menu.isVisible()).toBe(false);
      expect(await focused(p)).toBe("Menu");
      await p.getByRole("button", { name: "Menu" }).click();
      await menu.getByRole("button", { name: "Close" }).click();
      expect(await menu.isVisible()).toBe(false);
      await p.context().close();
    },
  );

  it("a plain header's links fold behind Menu below 64rem and stand in the bar from there", async () => {
    const wide = await open("plain");
    expect(await wide.getByRole("button", { name: "Menu" }).isVisible()).toBe(false);
    expect(await wide.getByRole("link", { name: "Pricing" }).isVisible()).toBe(true);
    await wide.context().close();
    const p = await open("plain", { width: 320 });
    expect(await p.getByRole("link", { name: "Pricing" }).isVisible()).toBe(false);
    expect((await p.locator("header").boundingBox())!.height).toBeLessThan(140);
    await p.getByRole("button", { name: "Menu" }).click();
    expect(await p.getByRole("link", { name: "Pricing" }).isVisible()).toBe(true);
    expect(await width(p)).toBeLessThanOrEqual(320);
    await shot(p, "plain-320");
    await p.context().close();
  });

  it.each(["places", "notifications"])(
    "the %s panel closes on Esc, with focus back, and on a press outside",
    async (id) => {
      const p = await open("panels");
      const details = p.locator(`#${id}`);
      const isOpen = () => details.evaluate((d) => (d as HTMLDetailsElement).open);
      await details.locator("summary").first().click();
      expect(await isOpen()).toBe(true);
      await shot(p, `panel-${id}`);
      await p.keyboard.press("Escape");
      expect(await isOpen()).toBe(false);
      expect(
        await details.evaluate((d) => d.querySelector("summary") === document.activeElement),
      ).toBe(true);
      await p.keyboard.press("Enter");
      expect(await isOpen()).toBe(true);
      await p.getByRole("button", { name: "Outside" }).click();
      expect(await isOpen()).toBe(false);
      await p.context().close();
    },
  );

  it("Sign out in the account menu posts its form with the token, by the keys alone", async () => {
    const p = await open("panels");
    const posts: string[] = [];
    await p.route("**/sign-out", (r) => {
      posts.push(r.request().postData() ?? "");
      return r.fulfill({ contentType: "text/html", body: "out" });
    });
    await p.evaluate(() => {
      const base = document.createElement("base");
      base.href = "http://localhost/";
      document.head.append(base);
    });
    await p.getByRole("button", { name: "Account: Asha Kumar" }).focus();
    await p.keyboard.press("ArrowUp");
    expect(await focused(p)).toBe("Sign out");
    await p.keyboard.press("Enter");
    await expect.poll(() => posts).toEqual(["csrf=tok"]);
    await p.context().close();
  });

  it.each([false, true])(
    "a press on an entry's hint follows its link, and the mark covers both lines (workbench %s)",
    async (wb) => {
      const p = await open("panels", { wb });
      const nav = p.locator("#navigation, .ibx-sidenav").first();
      const hint = nav.getByText("Who takes part");
      const target = await hint.evaluate((h) => {
        const r = h.getBoundingClientRect();
        return document
          .elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          ?.closest("a")
          ?.getAttribute("href");
      });
      expect(target).toBe("/b");
      const mark = await hint.evaluate((h) => getComputedStyle(h.closest("li")!).boxShadow);
      expect(mark).toMatch(/inset/);
      await shot(p, `hints-${wb ? "workbench" : "default"}`);
      await p.context().close();
    },
  );

  it("tab bar: the count is read, and the mark stands on More while the drawer is open", async () => {
    const p = await open("panels", { width: 360 });
    const bar = p.locator(".ibx-tabbar");
    expect(await bar.getByRole("link", { name: "Cases (3 items)" }).isVisible()).toBe(true);
    const marked = (sel: string) =>
      bar
        .locator(sel)
        .evaluate((e) =>
          ["none", ""].includes(getComputedStyle(e, "::before").content) ||
          getComputedStyle(e, "::before").display === "none"
            ? false
            : true,
        );
    expect([await marked("[aria-current]"), await marked(".ibx-tabbar__more")]).toEqual([
      true,
      false,
    ]);
    await shot(p, "tabbar-360");
    await bar.getByRole("button", { name: "More" }).click();
    expect([await marked("[aria-current]"), await marked(".ibx-tabbar__more")]).toEqual([
      false,
      true,
    ]);
    await shot(p, "tabbar-360-more");
    await p.context().close();
  });

  const cases = (["light", "dark", "hc_light", "hc_dark"] as const).flatMap((theme) =>
    ([false, true] as const).map((wb) => ({ theme, wb })),
  );
  it.each(cases)(
    "@IPB-06-AT-10 axe finds nothing with each part open ($theme, workbench $wb)",
    async ({ theme, wb }) => {
      const scan = async (p: Page, what: string) =>
        expect(formatFindings(await axeScan(p)), `${what} ${theme}`).toBe("");
      const wide = await open("site", { theme, wb });
      await wide.locator("summary", { hasText: "Services" }).click();
      await scan(wide, "site panel");
      await wide.keyboard.press("Escape");
      await wide.locator("footer").scrollIntoViewIfNeeded();
      await shot(wide, `site-footer-${theme}-${wb ? "wb" : "default"}`);
      await wide.context().close();
      const narrow = await open("site", { theme, wb, width: 360 });
      await narrow.getByRole("button", { name: "Menu" }).click();
      await narrow.locator("summary", { hasText: "Services" }).click();
      await scan(narrow, "site menu");
      await narrow.context().close();
      const panels = await open("panels", { theme, wb });
      await panels.locator("#places > summary").click();
      await scan(panels, "places");
      await panels.keyboard.press("Escape");
      await panels.getByRole("button", { name: "Account: Asha Kumar" }).click();
      await scan(panels, "account");
      await panels.context().close();
      const phone = await open("panels", { theme, wb, width: 360 });
      await scan(phone, "tab bar");
      await phone.context().close();
    },
    60_000,
  );
});
