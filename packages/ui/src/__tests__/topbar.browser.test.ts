// The compact top bar in a browser (R1-D-530; the owner's review of FinbyxCl's screens, 22 Dec
// 2026): at 360 and 390 px the bar is one row of about 56 px (menu, brand, search button, inbox
// with its badge, account); the business date and Create are in the drawer; the search button
// opens the search as a sheet, focus moves to its field, and Esc closes it and returns focus to
// the button. axe (WCAG 2.2 AA) finds nothing with the bar, the sheet and the drawer each shown.
// At 1280 px the bar is the full bar, as before. In the default style and the workbench style.
// Runs where Chromium (and WebKit, when installed) are; skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { COMPONENT_CSS, WORKBENCH_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import { WorkbenchPage } from "./workbench-page.js";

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

function webkitInstalled(): boolean {
  try {
    return existsSync(webkit.executablePath());
  } catch {
    return false;
  }
}

const requireWebkit = process.env["IPB_REQUIRE_WEBKIT"] === "1";
const engines: { name: "chromium" | "webkit"; type: BrowserType; exe?: string }[] = [];
const chromiumExe = findChromium();
if (chromiumExe) engines.push({ name: "chromium", type: chromium, exe: chromiumExe });
if (webkitInstalled() || requireWebkit) engines.push({ name: "webkit", type: webkit });

const STYLES = ["default", "workbench"] as const;
const NARROW = [360, 390] as const;
let clientJs = "";

function topbarDocument(style: (typeof STYLES)[number]): string {
  const body = renderToString(createElement(WorkbenchPage, { variant: "classic", compact: true }));
  const wb = style === "workbench";
  return `<!doctype html><html lang="en-IN" data-theme="light"${wb ? ' data-ibx-style="workbench"' : ""} data-density="compact"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Collections · Example Co</title><style>${themeCss("FBX")}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body><div id="root">${body}</div></body></html>`;
}

type Win = { hydrated: Promise<void>; hydrationErrors?: string[] };

beforeAll(async () => {
  const r = await build({
    entryPoints: [fileURLToPath(new URL("./topbar-client.tsx", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent",
  });
  clientJs = r.outputFiles[0]!.text;
}, 120_000);

/** What a person sees in the bar: each visible part's box, and the bar's own. */
function barLayout(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector(".ibx-header")!;
    const shown = (el: Element | null) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const box = (sel: string) => {
      const el = header.querySelector(sel);
      if (!shown(el)) return null;
      const r = el!.getBoundingClientRect();
      return {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        mid: r.top + r.height / 2,
      };
    };
    const hb = header.getBoundingClientRect();
    return {
      height: hb.height,
      width: document.documentElement.clientWidth,
      pageScrollsSideways:
        document.documentElement.scrollWidth > document.documentElement.clientWidth,
      parts: {
        menu: box(".ibx-menubutton"),
        search: box(".ibx-searchbutton"),
        inbox: box('.ibx-header__utilities--narrow a[href="/inbox"]'),
        badge: box(".ibx-header__utilities--narrow .ibx-iconbutton__badge"),
        account: box(".ibx-switcher--account .ibx-switcher__button"),
      },
      hidden: {
        date: !shown(header.querySelector(".ibx-bizdate")),
        create: !shown(header.querySelector(".ibx-switcher--create")),
        field: !shown(header.querySelector(".ibx-topsearch__input")),
        notifications: !shown(header.querySelector('a[href="/notifications"]')),
      },
    };
  });
}

for (const engine of engines) {
  describe(`the compact top bar in ${engine.name} (R1-D-530)`, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.type.launch(engine.exe ? { executablePath: engine.exe } : {});
    }, 120_000);
    afterAll(async () => {
      await browser?.close();
    }, 60_000);

    async function open(width: number, style: (typeof STYLES)[number]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await ctx.newPage();
      await page.setContent(topbarDocument(style), { waitUntil: "load" });
      await page.addScriptTag({ content: clientJs });
      await page.evaluate(() => (window as unknown as Win).hydrated);
      expect(await page.evaluate(() => (window as unknown as Win).hydrationErrors ?? [])).toEqual(
        [],
      );
      return page;
    }

    for (const style of STYLES)
      for (const width of NARROW)
        describe(`${style} style at ${width} px`, () => {
          it("is one row of about 56 px: menu, brand, search, inbox with its badge, account", async () => {
            const page = await open(width, style);
            const l = await barLayout(page);
            await page.context().close();
            if (process.env["IPB_DEBUG"]) console.log(width, style, JSON.stringify(l));
            expect(l.height).toBeGreaterThanOrEqual(52);
            expect(l.height).toBeLessThanOrEqual(60);
            expect(l.pageScrollsSideways).toBe(false);
            for (const [name, b] of Object.entries(l.parts)) {
              expect(b, `${name} is shown`).not.toBeNull();
              expect(b!.left, `${name} starts inside`).toBeGreaterThanOrEqual(0);
              expect(b!.right, `${name} ends inside`).toBeLessThanOrEqual(l.width);
              expect(b!.bottom, `${name} sits in the bar`).toBeLessThanOrEqual(l.height + 1);
            }
            const mids = ["menu", "search", "inbox", "account"].map(
              (k) => l.parts[k as keyof typeof l.parts]!.mid,
            );
            expect(Math.max(...mids) - Math.min(...mids)).toBeLessThanOrEqual(2);
            expect(l.parts.menu!.right).toBeLessThan(l.parts.search!.left);
            expect(l.parts.search!.right).toBeLessThanOrEqual(l.parts.inbox!.left);
            expect(l.parts.inbox!.right).toBeLessThanOrEqual(l.parts.account!.left);
            expect(l.hidden).toEqual({
              date: true,
              create: true,
              field: true,
              notifications: true,
            });
          });

          it("opens the search as a sheet: focus in the field, Esc closes it and returns to the button", async () => {
            const page = await open(width, style);
            await page.click(".ibx-searchbutton");
            await page.waitForFunction(
              () =>
                document.getElementById("ibx-search-sheet")!.matches(":popover-open") &&
                document.activeElement?.classList.contains("ibx-topsearch__input"),
              undefined,
              { timeout: 5000 },
            );
            const s = await page.evaluate(() => {
              const input = document.querySelector<HTMLInputElement>(".ibx-topsearch__input")!;
              const r = input.getBoundingClientRect();
              return {
                focused: document.activeElement === input,
                top: r.top,
                right: r.right,
                height: r.height,
                width: document.documentElement.clientWidth,
              };
            });
            expect(s.focused).toBe(true);
            expect(s.top).toBeGreaterThanOrEqual(0);
            expect(s.top).toBeLessThan(80);
            expect(s.right).toBeLessThanOrEqual(s.width);
            expect(s.height).toBeGreaterThan(0);
            const scan = await axeScan(page, { route: `/${style}#search`, theme: "light" });
            expect(scan, formatFindings(scan)).toEqual([]);
            await page.keyboard.press("Escape");
            const after = await page.evaluate(() => ({
              open: document.getElementById("ibx-search-sheet")!.matches(":popover-open"),
              onButton: document.activeElement?.classList.contains("ibx-searchbutton") ?? false,
            }));
            await page.context().close();
            expect(after).toEqual({ open: false, onButton: true });
          });

          it("carries the business date and Create in the drawer; axe finds nothing", async () => {
            const page = await open(width, style);
            const closed = await axeScan(page, { route: `/${style}`, theme: "light" });
            await page.click(".ibx-menubutton");
            await page.waitForFunction(() =>
              document.getElementById("ibx-sidebar")!.matches(":popover-open"),
            );
            const d = await page.evaluate(() => {
              const drawer = document.getElementById("ibx-sidebar")!;
              const shown = (sel: string) => {
                const el = drawer.querySelector(sel);
                if (!el) return false;
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && r.left >= 0;
              };
              return {
                date: shown(".ibx-shell__menuextras .ibx-bizdate"),
                create: shown(".ibx-shell__menuextras .ibx-switcher--create .ibx-switcher__button"),
              };
            });
            const opened = await axeScan(page, { route: `/${style}#drawer`, theme: "light" });
            await page.context().close();
            expect(closed, formatFindings(closed)).toEqual([]);
            expect(opened, formatFindings(opened)).toEqual([]);
            expect(d).toEqual({ date: true, create: true });
          });
        });

    for (const style of STYLES)
      it(`${style} style at 1280 px: the full bar as before, no search button, nothing extra`, async () => {
        const page = await open(1280, style);
        const w = await page.evaluate(() => {
          const header = document.querySelector(".ibx-header")!;
          const shown = (el: Element | null) => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          };
          return {
            height: header.getBoundingClientRect().height,
            date: shown(header.querySelector(".ibx-bizdate")),
            field: shown(header.querySelector(".ibx-topsearch__input")),
            create: shown(header.querySelector(".ibx-switcher--create")),
            notifications: shown(header.querySelector('a[href="/notifications"]')),
            searchButton: shown(header.querySelector(".ibx-searchbutton")),
            narrowInbox: shown(header.querySelector(".ibx-header__utilities--narrow")),
            menuExtras: shown(document.querySelector(".ibx-shell__menuextras")),
          };
        });
        const scan = await axeScan(page, { route: `/${style}@1280`, theme: "light" });
        await page.context().close();
        expect(scan, formatFindings(scan)).toEqual([]);
        expect(w).toMatchObject({
          date: true,
          field: true,
          create: true,
          notifications: true,
          searchButton: false,
          narrowInbox: false,
          menuExtras: false,
        });
        expect(w.height).toBeLessThanOrEqual(72);
      });
  });
}

describe.skipIf(engines.length > 0)("the compact top bar (no browser here)", () => {
  it.skip("needs Chromium", () => {});
});
