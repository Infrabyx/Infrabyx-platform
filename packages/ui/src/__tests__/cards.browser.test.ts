// The owner's addendum of 18 Dec 2026 in a browser (R1-D-495), in Chromium and in WebKit (Safari's
// engine), server-rendered and hydrated:
// - DataTable cards (FinbyxCl PR-FBX-994): at 390 px each row is a card (the row header as the
//   stretched link, the status chip beside it, the chosen columns as label and value, the other
//   columns not shown) inside the page width; the table keeps its semantics: every row, row header,
//   column header and cell is still in the table (Chromium: read from the browser's own
//   accessibility tree; both engines: the explicit roles and Playwright's ARIA snapshot); a click
//   anywhere on a card opens its record; at 1280 px it is a plain table again.
// - The sidebar drawer (P14-B093), keyboard only: Tab past its last control or Shift+Tab before its
//   first closes it and puts focus on the menu button; Tab is never trapped.
// - @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing at 390 px with the cards, drawer closed and open.
// Each engine runs where it is installed. CI installs WebKit and sets IPB_REQUIRE_WEBKIT=1 on one
// leg, so there a missing WebKit fails the run instead of skipping it.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { renderToString } from "react-dom/server";
import { createElement } from "react";
import { COMPONENT_CSS, WORKBENCH_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import {
  CardsPage,
  CARD_PAGE_COLUMNS,
  CARD_PAGE_ROWS,
  CARD_PAGE_SIDEBAR_LINKS,
} from "./cards-page.js";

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
let clientJs = "";

function cardsDocument(style: (typeof STYLES)[number], theme = "light"): string {
  const body = renderToString(createElement(CardsPage));
  const wb = style === "workbench";
  return `<!doctype html><html lang="en-IN" data-theme="${theme}"${wb ? ' data-ibx-style="workbench" data-density="comfortable"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Work inbox · Example Co</title><style>${themeCss("FBX")}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body><div id="root">${body}</div></body></html>`;
}

type Win = { clicks: string[]; hydrated: Promise<void>; hydrationErrors?: string[] };

beforeAll(async () => {
  const r = await build({
    entryPoints: [fileURLToPath(new URL("./cards-client.tsx", import.meta.url))],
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

for (const engine of engines) {
  describe(`addendum of 18 Dec 2026 in ${engine.name} (R1-D-495)`, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.type.launch(engine.exe ? { executablePath: engine.exe } : {});
    }, 120_000);
    afterAll(async () => {
      await browser?.close();
    }, 60_000);

    async function open(
      width: number,
      style: (typeof STYLES)[number] = "default",
      theme = "light",
    ) {
      const ctx = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await ctx.newPage();
      await page.setContent(cardsDocument(style, theme), { waitUntil: "load" });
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
      await page.addScriptTag({ content: clientJs });
      await page.evaluate(() => (window as unknown as Win).hydrated);
      expect(await page.evaluate(() => (window as unknown as Win).hydrationErrors ?? [])).toEqual(
        [],
      );
      return page;
    }

    for (const style of STYLES)
      it(`${style}: at 390 px every row is a card inside the page width, with its parts`, async () => {
        const page = await open(390, style);
        const r = await page.evaluate(() => {
          const rows = [...document.querySelectorAll<HTMLElement>("#inbox tbody tr")];
          const thead = document.querySelector<HTMLElement>("#inbox thead")!;
          const shown = (el: Element | null) =>
            !!el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
          return {
            scroll: document.documentElement.scrollWidth,
            inner: window.innerWidth,
            displays: rows.map((tr) => getComputedStyle(tr).display),
            rights: rows.map((tr) => Math.round(tr.getBoundingClientRect().right)),
            theadDisplay: getComputedStyle(thead).display,
            theadHeight: thead.getBoundingClientRect().height,
            labels: rows.map((tr) =>
              [...tr.querySelectorAll(".ibx-table__cardlabel")]
                .filter(shown)
                .map((l) => l.textContent),
            ),
            off: rows.map((tr) => {
              const c = tr.querySelector(".ibx-table__cardoff")!;
              return getComputedStyle(c).display !== "none" && c.getBoundingClientRect().width <= 1;
            }),
            status: rows.map((tr) =>
              shown(
                tr.querySelector(".ibx-table__cardstatus .ibx-chip, .ibx-table__cardstatus > *"),
              ),
            ),
            headTop: rows.map(
              (tr) =>
                Math.round(tr.querySelector(".ibx-table__cardhead")!.getBoundingClientRect().top) -
                Math.round(tr.querySelector(".ibx-table__cardstatus")!.getBoundingClientRect().top),
            ),
          };
        });
        expect(r.scroll).toBeLessThanOrEqual(r.inner);
        expect(r.displays).toEqual(Array(5).fill("grid"));
        for (const right of r.rights) expect(right).toBeLessThanOrEqual(390);
        expect(r.theadDisplay).not.toBe("none");
        expect(r.theadHeight).toBeLessThanOrEqual(1);
        expect(r.labels).toEqual(Array(5).fill(["From", "Age", "Amount (₹)"]));
        // A column not on the card is visually hidden, still a cell under its column header.
        expect(r.off).toEqual(Array(5).fill(true));
        expect(r.status).toEqual(Array(5).fill(true));
        // The status chip sits on the row header's line.
        for (const d of r.headTop) expect(Math.abs(d)).toBeLessThanOrEqual(12);
      }, 30_000);

    it("keeps every row, row header, column header and cell in the table", async () => {
      const page = await open(390);
      const want = {
        row: CARD_PAGE_ROWS + 1,
        rowheader: CARD_PAGE_ROWS,
        columnheader: CARD_PAGE_COLUMNS.length,
        cell: CARD_PAGE_ROWS * (CARD_PAGE_COLUMNS.length - 1),
      };
      // Every element states its role: what keeps the semantics in WebKit, which drops a table's
      // roles when CSS changes its display (Chromium keeps them either way, so its tree below
      // cannot tell; Playwright cannot read WebKit's own tree).
      const stated = await page.evaluate(() => ({
        table: document.querySelectorAll('#inbox table[role="table"]').length,
        rowgroup: document.querySelectorAll('#inbox :is(thead, tbody)[role="rowgroup"]').length,
        row: document.querySelectorAll('#inbox tr[role="row"]').length,
        rowheader: document.querySelectorAll('#inbox th[scope="row"][role="rowheader"]').length,
        columnheader: document.querySelectorAll('#inbox th[scope="col"][role="columnheader"]')
          .length,
        cell: document.querySelectorAll('#inbox td[role="cell"]').length,
        bare: document.querySelectorAll("#inbox :is(thead, tbody, tr, th, td):not([role])").length,
      }));
      expect(stated).toEqual({ table: 1, rowgroup: 2, ...want, bare: 0 });
      // Playwright's ARIA reading of the explicit roles (both engines).
      for (const [role, n] of Object.entries(want))
        expect(await page.getByRole(role as "row", { includeHidden: false }).count(), role).toBe(n);
      const snap = await page.locator("#inbox table").ariaSnapshot();
      expect(snap).toMatch(/^- table "Work inbox"/);
      expect(snap).toContain('- rowheader "APP-2026-004812"');
      expect(snap).toContain('- columnheader "Amount (₹)"');
      if (engine.name === "chromium") {
        // The browser's own accessibility tree, with the cards laid out.
        const cdp = await page.context().newCDPSession(page);
        const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
          nodes: { role?: { value?: string }; ignored?: boolean }[];
        };
        const count = (r: string) => nodes.filter((n) => !n.ignored && n.role?.value === r).length;
        expect(count("table")).toBe(1);
        expect(count("row")).toBe(want.row);
        expect(count("rowheader")).toBe(want.rowheader);
        expect(count("columnheader")).toBe(want.columnheader);
        expect(count("cell") + count("gridcell")).toBe(want.cell);
      }
    }, 30_000);

    it("opens a card's record from a click anywhere on it, at 390 px", async () => {
      const page = await open(390);
      const rows = page.locator("#inbox tbody tr");
      for (const i of [0, 1, 4]) {
        await rows.nth(i).scrollIntoViewIfNeeded();
        const box = (await rows.nth(i).boundingBox())!;
        await page.mouse.click(box.x + box.width - 8, box.y + box.height - 6);
        await page.mouse.click(box.x + 12, box.y + box.height - 6);
      }
      expect(await page.evaluate(() => (window as unknown as Win).clicks)).toEqual([
        "/inbox/APP-2026-004812",
        "/inbox/APP-2026-004812",
        "/inbox/FBX-LN-000912",
        "/inbox/FBX-LN-000912",
        `/inbox/${encodeURIComponent("Processing fee (%)")}`,
        `/inbox/${encodeURIComponent("Processing fee (%)")}`,
      ]);
    }, 30_000);

    it("is a plain table at 1280 px", async () => {
      const page = await open(1280);
      const r = await page.evaluate(() => ({
        rows: [...document.querySelectorAll("#inbox tbody tr")].map(
          (tr) => getComputedStyle(tr).display,
        ),
        thead: document.querySelector("#inbox thead")!.getBoundingClientRect().height,
        labels: [...document.querySelectorAll("#inbox .ibx-table__cardlabel")].map(
          (l) => getComputedStyle(l).display,
        ),
        off: getComputedStyle(document.querySelector("#inbox .ibx-table__cardoff")!).display,
      }));
      expect(r.rows).toEqual(Array(5).fill("table-row"));
      expect(r.thead).toBeGreaterThan(20);
      expect(new Set(r.labels)).toEqual(new Set(["none"]));
      expect(r.off).toBe("table-cell");
    }, 30_000);

    describe("the sidebar drawer, keyboard only (P14-B093)", () => {
      const state = (page: Page) =>
        page.evaluate(() => ({
          open: document.getElementById("ibx-sidebar")!.matches(":popover-open"),
          inDrawer: document.getElementById("ibx-sidebar")!.contains(document.activeElement),
          onButton: document.activeElement?.classList.contains("ibx-menubutton") ?? false,
          text: (document.activeElement?.textContent ?? "").trim(),
        }));
      /** Tab from the top of the page to the menu button, and open the drawer with Enter. */
      async function openByKeyboard(page: Page) {
        for (let i = 0; i < 10 && !(await state(page)).onButton; i++)
          await page.keyboard.press("Tab");
        expect((await state(page)).onButton).toBe(true);
        await page.keyboard.press("Enter");
        expect((await state(page)).open).toBe(true);
      }

      it("Tab past the last control closes it and returns focus to the menu button", async () => {
        const page = await open(390);
        await openByKeyboard(page);
        const seen: string[] = [];
        let s: Awaited<ReturnType<typeof state>> | undefined;
        for (let i = 0; i < 20; i++) {
          await page.keyboard.press("Tab");
          s = await state(page);
          if (!s.inDrawer) break;
          seen.push(s.text);
        }
        // Every control of the drawer was reached in order before it closed: no trap, no skip.
        expect(seen[0]).toContain("Lending");
        expect(seen.slice(-CARD_PAGE_SIDEBAR_LINKS.length)).toEqual(CARD_PAGE_SIDEBAR_LINKS);
        await page.waitForFunction(
          () => !document.getElementById("ibx-sidebar")!.matches(":popover-open"),
        );
        s = await state(page);
        expect(s.open).toBe(false);
        expect(s.onButton).toBe(true);
        // It opens again from the button, by keyboard.
        await page.keyboard.press("Enter");
        expect((await state(page)).open).toBe(true);
      }, 30_000);

      it("Shift+Tab before the first control closes it and returns focus to the menu button", async () => {
        const page = await open(390);
        await openByKeyboard(page);
        await page.keyboard.press("Tab");
        expect((await state(page)).inDrawer).toBe(true);
        await page.keyboard.press("Shift+Tab");
        await page.waitForFunction(
          () => !document.getElementById("ibx-sidebar")!.matches(":popover-open"),
        );
        const s = await state(page);
        expect(s.open).toBe(false);
        expect(s.onButton).toBe(true);
      }, 30_000);

      it("Esc still closes it, and at 1280 px Tab moves through the sidebar as before", async () => {
        const page = await open(390);
        await openByKeyboard(page);
        await page.keyboard.press("Tab");
        await page.keyboard.press("Escape");
        expect((await state(page)).open).toBe(false);
        const wide = await open(1280);
        for (let i = 0; i < 30; i++) {
          await wide.keyboard.press("Tab");
          const s = await state(wide);
          if (s.text === "Collections") break;
        }
        expect((await state(wide)).text).toBe("Collections");
        await wide.keyboard.press("Tab");
        expect((await state(wide)).inDrawer).toBe(false);
        expect((await state(wide)).onButton).toBe(false);
      }, 30_000);
    });

    if (engine.name === "chromium")
      it("@IPB-06-AT-10 axe finds nothing at 390 px, cards and drawer, light and dark", async () => {
        const findings = [];
        for (const theme of ["light", "dark"])
          for (const style of STYLES) {
            const page = await open(390, style, theme);
            findings.push(...(await axeScan(page, { route: `/${style}`, theme })));
            await openByKeyboardSimple(page);
            findings.push(...(await axeScan(page, { route: `/${style}#drawer`, theme })));
          }
        expect(findings, formatFindings(findings)).toEqual([]);
      }, 120_000);
  });
}

/** Open the drawer from its button (for the axe pass; the keyboard path is tested above). */
async function openByKeyboardSimple(page: Page) {
  await page.focus(".ibx-menubutton");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    document.getElementById("ibx-sidebar")!.matches(":popover-open"),
  );
}

describe.skipIf(engines.length > 0)("addendum browser tests", () => {
  it("need Chromium or WebKit", () => undefined);
});
