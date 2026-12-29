// @vitest-environment node
// A product's own look in a real browser (PR-LDC-76, 77, 78 and 85): the panel in its own colours, the
// chips' patterns, and one line of page tabs with the rest under "More".
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { ReactNode } from "react";
import { chromium, type Browser, type Page } from "playwright-core";
import { build } from "esbuild";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AppShell,
  GroupedNav,
  Header,
  PageTabs,
  SidebarFrame,
  SidebarNav,
  StatusChip,
  WorkspaceSwitcher,
  type NavTree,
} from "../index.js";
import { showOpenTab } from "../components/tab-line-core.js";
import { COMPONENT_CSS } from "../styles.js";
import { themeCss } from "../tokens/css.js";
import { THEMES, type ProductLook } from "../tokens/themes.js";
import { WORKBENCH_CSS } from "../workbench.js";
import { TAB_LABELS, TabsPage } from "./tabs-page.js";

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
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const exe = findChromium();
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ executablePath: exe! });
});
afterAll(() => browser?.close());

const LOOK: ProductLook = {
  product: "OH",
  colours: Object.fromEntries(
    THEMES.map((t) => [
      t,
      { panel: "#0C0C0C", "on-panel": "#FFFFFF", "on-panel-muted": "#D0D0D0" },
    ]),
  ),
};
const pages = Array.from({ length: 23 }, (_, i) => ({
  id: `p${i}`,
  label: `Register number ${i + 1}`,
  href: `/m/${i}`,
  current: i === 14,
  section: i < 12 ? "Daily work" : "Set-up",
}));
const TREE: NavTree = [
  {
    id: "g",
    label: "Records",
    modules: [
      { id: "m", label: "Registers", href: "/m", current: true, count: 4, pages },
      { id: "n", label: "Filings", href: "/n", hint: "Due this month" },
    ],
  },
];
const TONES = ["success", "warning", "danger", "info", "neutral"] as const;
const ws = { key: "a", label: "Example Co", description: "Head office", href: "/ws/a" };
const screen = (o: { grouped?: boolean; tone?: "panel" | "panel-wide" }) => (
  <AppShell
    header={<Header compact brand={{ name: "Example", href: "/" }} />}
    footer={null}
    sidebarDrawer
    {...(o.tone ? { sidebarTone: o.tone } : {})}
    sidebar={
      <SidebarFrame
        top={<WorkspaceSwitcher assigned={[ws]} current={ws} />}
        nav={o.grouped ? <GroupedNav tree={TREE} /> : <SidebarNav tree={TREE} />}
      />
    }
    tabs={<PageTabs tree={TREE} shown={6} />}
  >
    <h1>Registers</h1>
    <p>
      {TONES.map((t) => (
        <StatusChip key={t} tone={t}>
          {`State ${t}`}
        </StatusChip>
      ))}
    </p>
  </AppShell>
);
const html = (el: ReactNode, theme: string, wb: boolean) =>
  `<!doctype html><html lang="en-IN" data-theme="${theme}" data-ibx-chips="pattern"${wb ? ' data-ibx-style="workbench"' : ""}><head><title>Registers</title><meta name="viewport" content="width=device-width"><style>${themeCss(LOOK)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body>${renderToStaticMarkup(el)}</body></html>`;
const shot = async (p: Page, name: string) => {
  const dir = process.env["IPB_SHOTS"];
  if (dir) await p.screenshot({ path: `${dir}/${name}.png` });
};
const ground = (p: Page, selector: string) =>
  p
    .locator(selector)
    .first()
    .evaluate((e) => getComputedStyle(e).backgroundColor);
type AxeResult = { violations: { id: string; nodes: { html: string }[] }[] };
const BLACK = "rgb(12, 12, 12)";

describe.skipIf(!exe && !process.env["CI"])("a product's own look in a browser", () => {
  for (const wb of [false, true])
    it(`the panel keeps its colours in every theme, and all of it is readable (workbench ${wb})`, async () => {
      const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      for (const theme of THEMES)
        for (const grouped of [false, true]) {
          await p.setContent(html(screen({ grouped, tone: "panel" }), theme, wb));
          expect(await ground(p, ".ibx-shell__side")).toBe(BLACK);
          expect(await ground(p, "body")).not.toBe(BLACK);
          await p.addScriptTag({ path: AXE });
          const found = await p.evaluate(async () => {
            const axe = (
              globalThis as unknown as {
                axe: {
                  run(): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }>;
                };
              }
            ).axe;
            return (await axe.run()).violations.map((v) => `${v.id}: ${v.nodes[0]!.html}`);
          });
          expect(found).toEqual([]);
          await shot(p, `panel-${wb ? "wb" : "base"}-${theme}-${grouped ? "grouped" : "list"}`);
        }
      await p.setContent(html(screen({}), "light", wb));
      expect(await ground(p, ".ibx-shell__side")).not.toBe(BLACK);
      await p.close();
    });

  it("on a phone the drawer follows the panel, or with panel-wide the page", async () => {
    const p = await browser.newPage({ viewport: { width: 360, height: 700 } });
    for (const tone of ["panel", "panel-wide"] as const) {
      await p.setContent(html(screen({ tone }), "light", true));
      await p.locator("#ibx-sidebar").evaluate((e) => (e as HTMLElement).showPopover());
      expect((await ground(p, "#ibx-sidebar")) === BLACK).toBe(tone === "panel");
      await shot(p, `drawer-${tone}`);
    }
    await p.close();
  });

  for (const wb of [false, true])
    it(`the tabs stay on one line with More in sight at any width (workbench ${wb})`, async () => {
      const p = await browser.newPage();
      // Also with the wider letters a reader may set (WCAG 1.4.12), whatever font the machine has.
      for (const [width, spacing] of [
        [320, 0],
        [320, 0.12],
        [768, 0.12],
        [1280, 0],
      ]) {
        await p.setViewportSize({ width: width!, height: 700 });
        await p.setContent(html(screen({ tone: "panel" }), "light", wb));
        await p.addStyleTag({ content: `* { letter-spacing: ${spacing}em !important; }` });
        await p.locator("#page-tabs .ibx-pagetabs__list").evaluate(showOpenTab);
        const bar = (await p.locator("#page-tabs").boundingBox())!;
        expect(bar.height).toBeLessThan(70);
        const more = (await p.locator("#page-tabs-more-button").boundingBox())!;
        expect(more.x + more.width).toBeLessThanOrEqual(width!);
        expect(more.height).toBeGreaterThanOrEqual(24);
        // The open page is the last of the line: all of its tab is in sight, and on top.
        const open = p.locator('#page-tabs .ibx-pagetabs__list [aria-current="page"]');
        const at = (await open.boundingBox())!;
        const list = (await p.locator("#page-tabs .ibx-pagetabs__list").boundingBox())!;
        expect(at.x).toBeGreaterThanOrEqual(list.x - 1);
        expect(at.x + at.width).toBeLessThanOrEqual(Math.min(more.x, list.x + list.width) + 1);
        expect(await open.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
        await open.click({ trial: true });
        await p
          .locator("#page-tabs-more-menu")
          .evaluate((e) => ((e as HTMLElement).hidden = false));
        const menu = (await p.locator("#page-tabs-more-menu").boundingBox())!;
        expect(menu.x).toBeGreaterThanOrEqual(0);
        expect(menu.x + menu.width).toBeLessThanOrEqual(width!);
        expect(
          await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        await shot(p, `tabs-${wb ? "wb" : "base"}-${width}-${spacing}`);
      }
      await p.close();
    });

  it("on a phone the open tab lies over no other tab, wherever it stands (PR-LDC-94)", async () => {
    const p = await browser.newPage();
    for (const [width, open] of [320, 360, 390].flatMap((w) => TAB_LABELS.map((_, i) => [w, i]))) {
      const at = `tab ${open} at ${width} px`;
      await p.setViewportSize({ width: width!, height: 700 });
      await p.setContent(html(<TabsPage open={open!} />, "light", true));
      const list = p.locator("#page-tabs .ibx-pagetabs__list");
      const inSight = () =>
        list.evaluate((e) => {
          const [l, t] = [e, e.querySelector('[aria-current="page"]')!].map((x) =>
            x!.getBoundingClientRect(),
          );
          return t!.left >= l!.left - 1 && t!.right <= l!.right + 1;
        });
      // How far the open tab lies over the others.
      const covered = () =>
        list.evaluate((e) => {
          const all = [...e.children].map((x) => ({
            open: !!x.querySelector("[aria-current]"),
            r: x.getBoundingClientRect(),
          }));
          const t = all.find((x) => x.open)!.r;
          return Math.max(
            ...all
              .filter((x) => !x.open)
              .map((x) => Math.min(x.r.right, t.right) - Math.max(x.r.left, t.left)),
          );
        });
      // Without script, in a browser that knows `scroll-initial-target`; then by the script alone.
      expect(await covered(), at).toBeLessThan(1);
      expect(await inSight(), at).toBe(true);
      await list.evaluate((e) => (e.scrollLeft = open === 0 ? e.scrollWidth : 0));
      await list.evaluate(showOpenTab);
      expect(await inSight(), `${at}, by script`).toBe(true);
      expect(await covered(), `${at}, by script`).toBeLessThan(1);
      await p.addScriptTag({ path: AXE });
      const found = await p.evaluate(async () => {
        const axe = (globalThis as unknown as { axe: { run(o: object): Promise<AxeResult> } }).axe;
        const run = await axe.run({ runOnly: ["target-size", "color-contrast"] });
        return run.violations.map((v) => `${v.id}: ${v.nodes[0]!.html}`);
      });
      expect(found, at).toEqual([]);
      await shot(p, `phone-tab-${width}-${open}`);
    }
    await p.close();
  });

  it("the open tab comes into sight again when its letters grow, and stays where a reader scrolls", async () => {
    const built = await build({
      entryPoints: [fileURLToPath(new URL("./tabs-client.tsx", import.meta.url))],
      ...{ bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic" },
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
    });
    const p = await browser.newPage({ viewport: { width: 390, height: 700 } });
    const open = TAB_LABELS.length - 1;
    const page = html(<div id="root">SCREEN</div>, "light", true);
    await p.setContent(page.replace("SCREEN", renderToString(<TabsPage open={open} />)));
    const list = p.locator("#page-tabs .ibx-pagetabs__list");
    const left = () => list.evaluate((e) => Math.round(e.scrollLeft));
    const end = () => list.evaluate((e) => Math.round(e.scrollWidth - e.clientWidth));
    await list.evaluate((e) => (e.scrollLeft = 0));
    await p.evaluate((n) => ((window as unknown as { open: number }).open = n), open);
    await p.addScriptTag({ content: built.outputFiles![0]!.text });
    await p.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
    const before = await end();
    expect(before).toBeGreaterThan(20);
    expect(await left()).toBe(before);
    await p.addStyleTag({ content: "* { letter-spacing: 0.12em !important; }" });
    await expect.poll(async () => (await left()) - (await end())).toBe(0);
    expect(await end()).toBeGreaterThan(before);
    await list.evaluate((e) => (e.scrollLeft = 0));
    await p.waitForTimeout(100);
    expect(await left()).toBe(0);
    await p.close();
  });

  it("each tone has a pattern of its own, on paper and in forced colours too", async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 400 } });
    for (const media of [{}, { media: "print" }, { forcedColors: "active" }] as const) {
      await p.emulateMedia({ media: null, forcedColors: null });
      await p.emulateMedia(media);
      await p.setContent(html(screen({}), "light", true));
      const strips = await p.locator(".ibx-chip").evaluateAll((all) =>
        all.map((e) => {
          const s = getComputedStyle(e, "::before");
          return [s.backgroundImage, s.width, s.printColorAdjust];
        }),
      );
      expect(new Set(strips.map((s) => s[0])).size).toBe(TONES.length);
      expect(strips.every((s) => s[0] !== "none" && s[1] === "7px" && s[2] === "exact")).toBe(true);
      await shot(p, `chips-${Object.values(media)[0] ?? "screen"}`);
    }
    await p.close();
  });
});
