// R2c in a browser (R1-D-488; FinbyxCl PR-FBX-988 R2c), server-rendered and hydrated, in the
// default and workbench styles, light, dark, hc_light and hc_dark, for two products' token packs.
// @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing on the list, with a drawer open, the virtual
// table, and at 390 px with the sheet and the sidebar drawer open; no horizontal page scroll at
// 1280, 1440 and 390 px.
// @IPB-07-AT-08 (tables, IPB-07-13): a click anywhere on a row opens its record, a click on a row
// action or a checkbox does not; the bulk bar counts the selection, selects all and clears, posts
// the selected ids with the pressed action and posts nothing with none selected; sort links state
// the order; the header and the first column stay in view; a virtual table of 1,000 rows keeps
// fewer than 60 in the page, states the full size, sorts, reaches its last row, and posts a
// selection that is out of view.
// Also: the drawer and the sheet take focus on their title, close on Esc through their close link
// (which carries the opener as its fragment) and focus returns to the opener on the list; the
// sidebar becomes a drawer below 48rem (the native popover: Esc, focus back on the menu button);
// the tab bar shows below 48rem only; under a strict CSP the virtual table still sizes itself.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { tablesDocument } from "./tables-doc.js";
import type { TablesView } from "./tables-page.js";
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
let clientJs = "";

type Win = { clicks: string[]; posts: [string, string][][]; hydrated: Promise<void> };

async function open(o: {
  view?: TablesView;
  product?: Product;
  theme?: (typeof THEMES)[number];
  style?: (typeof STYLES)[number];
  width?: number;
  hash?: string;
  strictCsp?: boolean;
}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.setContent(
    tablesDocument({
      view: o.view ?? "list",
      product: o.product ?? "FBX",
      theme: o.theme ?? "light",
      style: o.style ?? "workbench",
      ...(o.strictCsp ? { strictCsp: true } : {}),
    }),
    { waitUntil: "load" },
  );
  // Record links followed and forms posted instead of leaving the page.
  await page.evaluate((hash) => {
    const w = window as unknown as Win;
    w.clicks = [];
    w.posts = [];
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
    document.addEventListener("submit", (e) => {
      if (!e.defaultPrevented) {
        const f = e.target as HTMLFormElement;
        w.posts.push([...new FormData(f, (e as SubmitEvent).submitter)] as [string, string][]);
      }
      e.preventDefault();
    });
    if (hash) history.replaceState(null, "", `#${hash}`);
  }, o.hash ?? "");
  if (process.env["IPB_REACT_DEV"]) page.on("console", (m) => console.log(m.text().slice(0, 4000)));
  await page.addScriptTag({ content: clientJs });
  await page.evaluate(() => (window as unknown as Win).hydrated);
  return page;
}

const clicks = (page: Page) => page.evaluate(() => (window as unknown as Win).clicks);
const posts = (page: Page) => page.evaluate(() => (window as unknown as Win).posts);
const active = (page: Page) => page.evaluate(() => document.activeElement?.id ?? "");
/** The bulk bar's status once it reads `want` (it follows the selection a render later). */
const count = async (page: Page, want: string, form = "bulk") => {
  await page
    .waitForFunction(
      ([f, w]) => document.querySelector(`#${f} .ibx-bulkbar__count`)?.textContent === w,
      [form, want] as const,
      { timeout: 2000 },
    )
    .catch(() => undefined);
  return page.evaluate(
    (f) => document.querySelector(`#${f} .ibx-bulkbar__count`)!.textContent,
    form,
  );
};

describe.skipIf(!exe)("R2c tables and small screens in Chromium (R1-D-488)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./tables-client.tsx", import.meta.url))],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      jsx: "automatic",
      define: {
        "process.env.NODE_ENV": JSON.stringify(
          process.env["IPB_REACT_DEV"] ? "development" : "production",
        ),
      },
      logLevel: "silent",
    });
    clientJs = r.outputFiles[0]!.text;
    browser = await chromium.launch({ executablePath: exe! });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  it("hydrates every view without a mismatch", async () => {
    for (const view of ["list", "drawer", "sheet", "virtual"] as const) {
      const page = await open({ view });
      expect(
        await page.evaluate(
          () => (window as unknown as { hydrationErrors?: string[] }).hydrationErrors ?? [],
        ),
        view,
      ).toEqual([]);
      await page.context().close();
    }
    // Four page loads under React's development build, one with a thousand rows: slower runners need
    // more than the default 10 s.
  }, 60_000);

  it("a control in any cell of a row that opens a record can be pressed (PR-EQ-062)", async () => {
    for (const [style, width] of [
      ["default", 1280],
      ["workbench", 1280],
      ["workbench", 700],
    ] as const) {
      const page = await open({ style, width });
      const at = await page.evaluate(() => {
        // Without a pinned column the link's area is the whole row.
        document.querySelector("#loans table")!.classList.remove("ibx-table--pin-first");
        const cells = document.querySelectorAll("#loans tbody tr:first-child td");
        const cell = cells[cells.length - 3]!; // Not the actions, which were always above the link.
        cell.innerHTML =
          '<a href="/own" id="own-link">Own</a> <button type="button" id="own-button">Do</button>' +
          ' <label id="own-label"><input type="checkbox" id="own-box"> Pick</label>' +
          ' <span class="ibx-visually-hidden" tabindex="-1" id="own-hidden">note</span>';
        cell.scrollIntoView({ inline: "center", block: "nearest" });
        const hit = (id: string) => {
          const r = document.getElementById(id)!.getBoundingClientRect();
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id;
        };
        return {
          hits: ["own-link", "own-button", "own-box"].map(hit),
          hidden: getComputedStyle(document.getElementById("own-hidden")!).position,
        };
      });
      expect(at, `${style} ${width}`).toEqual({
        hits: ["own-link", "own-button", "own-box"],
        hidden: "absolute",
      });
      await page.click("#own-link");
      await page.click("#own-button");
      expect(await clicks(page)).toEqual(["/own"]);

      // Scrolled sideways, the control goes under the pinned first cell, and never over it.
      const over = await page.evaluate(() => {
        const wrap = document.getElementById("loans")!;
        document.querySelector("#loans table")!.classList.add("ibx-table--pin-first");
        const own = document.getElementById("own-link")!;
        const pinned = document.querySelector("#loans tbody tr:first-child .ibx-table__rowlink")!;
        wrap.style.width = "20rem";
        const middle = (e: Element) => {
          const r = e.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        };
        wrap.scrollLeft += middle(own).x - middle(pinned).x;
        const p = middle(own);
        return document.elementFromPoint(p.x, p.y)?.id;
      });
      expect(over, `${style} ${width}`).not.toBe("own-link");
      await page.context().close();
    }
  }, 60_000);

  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing, both styles, list, drawer, virtual, sheet and sidebar drawer`, async () => {
        const findings = [];
        for (const style of STYLES) {
          for (const view of ["list", "drawer", "virtual"] as const) {
            const page = await open({ product, theme, style, view });
            findings.push(...(await axeScan(page, { route: `/${style}/${view}`, theme })));
            await page.context().close();
          }
          const page = await open({ product, theme, style, view: "sheet", width: 390 });
          findings.push(...(await axeScan(page, { route: `/${style}/sheet@390`, theme })));
          await page.click(".ibx-menubutton");
          await page.waitForSelector("#ibx-sidebar:popover-open");
          findings.push(...(await axeScan(page, { route: `/${style}/sidebar@390`, theme })));
          await page.context().close();
        }
        expect(formatFindings(findings)).toBe("");
      }, 240_000);

  it("@IPB-07-AT-08 a click anywhere on a row opens its record; an action or a checkbox does not", async () => {
    const page = await open({});
    const row = page.locator("#loans tbody tr", { hasText: "LN-1003" });
    await row.locator("td.ibx-num").click();
    await row.locator("td", { hasText: "Pune Camp" }).click();
    expect(await clicks(page)).toEqual(["?open=LN-1003", "?open=LN-1003"]);
    await row.locator(".ibx-table__actions a").click();
    await row.locator(".ibx-table__check").click();
    expect(await clicks(page)).toEqual(["?open=LN-1003", "?open=LN-1003", "/loans/LN-1003/edit"]);
    expect(await row.locator(".ibx-table__check").isChecked()).toBe(true);
    // One Tab stop for the record, then its action.
    await page.focus("#loans-row-LN-1003");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Edit LN-1003");
    await page.context().close();
  });

  it("@IPB-07-AT-08 the bulk bar counts, selects all, clears, posts the ids with the action, and posts nothing with none", async () => {
    const page = await open({});
    expect(await count(page, "1 selected")).toBe("1 selected");
    await page.click('[aria-label="Select LN-1001"]');
    expect(await count(page, "2 selected")).toBe("2 selected");
    await page.click(".ibx-bulkbar__all input");
    expect(await count(page, "5 selected")).toBe("5 selected");
    expect(await page.locator("#loans .ibx-table__check:checked").count()).toBe(5);
    await page.click("text=Clear selection");
    expect(await count(page, "Select rows to act on them.")).toBe("Select rows to act on them.");
    await page.click("button[value=assign]");
    expect(await posts(page)).toEqual([]);
    expect(await count(page, "Select at least one row first.")).toBe(
      "Select at least one row first.",
    );
    await page.click('[aria-label="Select LN-1004"]');
    await page.click('[aria-label="Select LN-1005"]');
    await page.click("button[value=assign]");
    expect(await posts(page)).toEqual([
      [
        ["ids", "LN-1004"],
        ["ids", "LN-1005"],
        ["intent", "assign"],
      ],
    ]);
    // The bar stays in view while rows are selected.
    expect(await page.locator(".ibx-bulkbar--active").count()).toBe(1);
    await page.context().close();
  });

  it("sort links state the order", async () => {
    const page = await open({});
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll("#loans thead th")].map((th) => th.getAttribute("aria-sort")),
      ),
    ).toEqual([null, "ascending", "none", null, null, null, "none", null, null]);
    await page.click("#loans thead >> text=Borrower");
    expect(await clicks(page)).toEqual(["?sort=borrower"]);
    await page.context().close();
  });

  it("keeps the first column in view when the table scrolls sideways at 390 px", async () => {
    const page = await open({ width: 390 });
    const pos = await page.evaluate(() => {
      const region = document.getElementById("loans")!;
      region.scrollLeft = 400;
      const th = region.querySelector<HTMLElement>("tbody th")!;
      return {
        scrolled: region.scrollLeft,
        left: th.getBoundingClientRect().left - region.getBoundingClientRect().left,
      };
    });
    expect(pos.scrolled).toBeGreaterThan(100);
    expect(Math.round(pos.left)).toBe(48);
    await page.context().close();
  });

  it("@IPB-07-AT-08 the virtual table: few rows in the page, the full size, its last row, sorting, header in view", async () => {
    const page = await open({ view: "virtual" });
    const table = page.locator("#vloans table");
    expect(await table.getAttribute("aria-rowcount")).toBe("1001");
    expect(await page.locator("#vloans tbody tr[aria-rowindex]").count()).toBeLessThan(60);
    await page.evaluate(() => {
      const r = document.getElementById("vloans")!;
      r.scrollTop = r.scrollHeight;
    });
    await page.waitForSelector('#vloans tr[aria-rowindex="1001"]');
    expect(await page.locator('#vloans tr[aria-rowindex="1001"] th').textContent()).toBe("R-1000");
    expect(await page.locator("#vloans tbody tr[aria-rowindex]").count()).toBeLessThan(60);
    const gap = await page.evaluate(() => {
      const r = document.getElementById("vloans")!;
      return (
        r.querySelector("thead th")!.getBoundingClientRect().top - r.getBoundingClientRect().top
      );
    });
    expect(Math.abs(gap)).toBeLessThan(2);
    await page.evaluate(() => (document.getElementById("vloans")!.scrollTop = 0));
    await page.click("#vloans thead >> text=Outstanding");
    expect(await page.locator("#vloans thead th").nth(3).getAttribute("aria-sort")).toBe(
      "ascending",
    );
    await page.waitForSelector('#vloans tr[aria-rowindex="2"] td.ibx-num');
    expect(await page.locator('#vloans tr[aria-rowindex="2"] td.ibx-num').textContent()).toBe(
      "0.00",
    );
    await page.click("#vloans thead >> text=Outstanding");
    expect(await page.locator("#vloans thead th").nth(3).getAttribute("aria-sort")).toBe(
      "descending",
    );
    await page.context().close();
  });

  it("@IPB-07-AT-08 the virtual table's selection posts rows that are out of view", async () => {
    const page = await open({ view: "virtual" });
    expect(await count(page, "Select rows to act on them.", "vbulk")).toBe(
      "Select rows to act on them.",
    );
    await page.click('[aria-label="Select R-0002"]');
    expect(await count(page, "1 selected", "vbulk")).toBe("1 selected");
    await page.click("#vbulk .ibx-bulkbar__all input");
    expect(await count(page, "1000 selected", "vbulk")).toBe("1000 selected");
    await page.click("#vbulk button[value=export]");
    const sent = await posts(page);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.filter(([k]) => k === "ids")).toHaveLength(1000);
    await page.click("#vbulk >> text=Clear selection");
    expect(await count(page, "Select rows to act on them.", "vbulk")).toBe(
      "Select rows to act on them.",
    );
    await page.context().close();
  });

  it("the drawer takes focus, closes on Esc through its link, and focus returns to the row on the list", async () => {
    const page = await open({ view: "drawer" });
    expect(await active(page)).toBe("loan-drawer-title");
    await page.keyboard.press("Escape");
    expect(await clicks(page)).toEqual(["/loans#loans-row-LN-1002"]);
    await page.context().close();
    const list = await open({ view: "list", hash: "loans-row-LN-1002" });
    expect(await active(list)).toBe("loans-row-LN-1002");
    await list.context().close();
  });

  it("the sheet at 390 px: focus on its title, Esc through its close link", async () => {
    const page = await open({ view: "sheet", width: 390 });
    expect(await active(page)).toBe("loan-sheet-title");
    expect(await page.locator(".ibx-sheet").isVisible()).toBe(true);
    await page.keyboard.press("Escape");
    expect(await clicks(page)).toEqual(["/loans#loans-row-LN-1001"]);
    await page.context().close();
  });

  it("the sidebar is a drawer below 48rem (Esc, focus back on the menu button) and always shown from 48rem", async () => {
    for (const style of STYLES) {
      const small = await open({ style, width: 390 });
      expect(await small.locator("#ibx-sidebar").isVisible(), style).toBe(false);
      await small.click(".ibx-menubutton");
      expect(await small.locator("#ibx-sidebar").isVisible(), style).toBe(true);
      await small.keyboard.press("Escape");
      expect(await small.locator("#ibx-sidebar").isVisible(), style).toBe(false);
      expect(
        await small.evaluate(() => document.activeElement?.classList.contains("ibx-menubutton")),
      ).toBe(true);
      await small.context().close();
      const wide = await open({ style, width: 1280 });
      expect(await wide.locator("#ibx-sidebar").isVisible(), style).toBe(true);
      expect(await wide.locator(".ibx-menubutton").isVisible(), style).toBe(false);
      await wide.context().close();
    }
  });

  it("the tab bar shows below 48rem only, the current page marked", async () => {
    for (const [width, shown] of [
      [390, true],
      [1280, false],
    ] as const) {
      const page = await open({ width });
      expect(await page.locator(".ibx-tabbar").isVisible(), String(width)).toBe(shown);
      await page.context().close();
    }
    const page = await open({ width: 390 });
    expect(await page.locator('.ibx-tabbar [aria-current="page"]').textContent()).toBe("Loans");
    await page.context().close();
  });

  it("the tab bar is 56 or 64 px tall; the current tab has a 3 px bar and an accent label, never underlined (PR-FBX-996)", async () => {
    for (const style of STYLES) {
      for (const [view, tall] of [
        ["list", 56],
        ["tabbar64", 64],
      ] as const) {
        const page = await open({ view, style, width: 390 });
        const m = await page.evaluate(() => {
          const links = [...document.querySelectorAll<HTMLElement>(".ibx-tabbar__link")];
          const cur = document.querySelector<HTMLElement>(
            '.ibx-tabbar__link[aria-current="page"]',
          )!;
          const bar = getComputedStyle(cur, "::before");
          const label = cur.querySelector<HTMLElement>(".ibx-tabbar__label")!;
          const probe = document.createElement("span");
          probe.style.color = "var(--color-primary)";
          document.body.append(probe);
          const primary = getComputedStyle(probe).color;
          probe.remove();
          const underlined = links.some((a) =>
            [a, ...a.querySelectorAll("*")].some((e) =>
              getComputedStyle(e).textDecorationLine.includes("underline"),
            ),
          );
          return {
            heights: links.map((a) => Math.round(a.getBoundingClientRect().height)),
            bar: {
              content: bar.content,
              height: bar.height,
              top: bar.top,
              bg: bar.backgroundColor,
            },
            labelColor: getComputedStyle(label).color,
            primary,
            underlined,
            bodyPad: parseFloat(getComputedStyle(document.body).paddingBottom),
          };
        });
        const at = `${style} ${view}`;
        expect(new Set(m.heights), at).toEqual(new Set([tall]));
        expect(m.bar.content, at).toBe('""');
        expect(m.bar.height, at).toBe("3px");
        expect(m.bar.top, at).toBe("0px");
        expect(m.bar.bg, at).toBe(m.primary);
        expect(m.labelColor, at).toBe(m.primary);
        expect(m.underlined, at).toBe(false);
        expect(m.bodyPad, at).toBeGreaterThanOrEqual(tall);
        await page.context().close();
      }
    }
  }, 60_000);

  it("under a strict CSP (no style attributes) the virtual table still sizes and reaches its end", async () => {
    const page = await open({ view: "virtual", strictCsp: true });
    const h = await page.evaluate(() => document.getElementById("vloans")!.scrollHeight);
    expect(h).toBeGreaterThan(30_000);
    await page.evaluate(() => {
      const r = document.getElementById("vloans")!;
      r.scrollTop = r.scrollHeight;
    });
    await page.waitForSelector('#vloans tr[aria-rowindex="1001"]');
    await page.context().close();
  });

  it("has no sideways page scroll at 1280, 1440 and 390 px", async () => {
    for (const style of STYLES)
      for (const view of ["list", "virtual"] as const)
        for (const width of [1280, 1440, 390]) {
          const page = await open({ style, view, width });
          const { scroll, client } = await page.evaluate(() => ({
            scroll: document.documentElement.scrollWidth,
            client: document.documentElement.clientWidth,
          }));
          expect(scroll, `${style} ${view} ${width}`).toBeLessThanOrEqual(client);
          await page.context().close();
        }
  }, 120_000);
});
