// @vitest-environment node
// The stage board in a browser (Operations Hub PR-OH-29; @IPB-06-AT-03: SC 2.1.1, 2.5.7, 1.4.10,
// 2.5.8): the menu, the keyboard and dragging post the same form, with and without script.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { StageBoard } from "../board/index.js";
import { COMPONENT_CSS } from "../styles.js";
import { themeCss } from "../tokens/css.js";
import { BoardPage } from "./board-page.js";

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
let browser: Browser;
let clientJs = "";

async function open({ width = 1280, script = true, theme = "light" } = {}): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  await page.setContent(
    `<!doctype html><html lang="en-IN" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tickets</title><style>${themeCss("OH")}\n${COMPONENT_CSS}</style></head><body><div id="root">${renderToString(<BoardPage />)}</div></body></html>`,
  );
  await page.evaluate(() => {
    const w = window as unknown as { posts: string[] };
    w.posts = [];
    document.addEventListener("submit", (e) => {
      const f = e.target as HTMLFormElement;
      w.posts.push(
        `${f.getAttribute("action")} ${new URLSearchParams(new FormData(f, e.submitter) as never).toString()}`,
      );
      e.preventDefault();
    });
  });
  if (script) {
    await page.addScriptTag({ content: clientJs });
    await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
  }
  return page;
}
const posts = (p: Page) => p.evaluate(() => (window as unknown as { posts: string[] }).posts);
const MOVE = "/tickets/move csrf=tok&card=T1&from=new&version=3&to=";
const stage = (p: Page, id: string) => p.locator(`[data-ibx-stage="${id}"]`);
const card = (p: Page, id: string) => p.locator(`[data-ibx-card="${id}"]`);

describe.skipIf(!exe && !process.env["CI"])("the stage board (PR-OH-29)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./board-client.tsx", import.meta.url))],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });
    clientJs = r.outputFiles[0]!.text;
    browser = await chromium.launch({ executablePath: exe! });
  }, 60_000);
  afterAll(() => browser?.close());

  it.each([true, false])("moves a card by its menu, script %s", async (script) => {
    const p = await open({ script });
    await p.locator("summary", { hasText: "Broken link" }).click();
    await card(p, "T1").getByRole("button", { name: "Move to Done" }).click();
    expect(await posts(p)).toEqual([`${MOVE}done`]);
  });

  it("moves a card by the keyboard alone, and Escape closes the menu", async () => {
    const p = await open();
    const menu = p.locator("summary", { hasText: "Broken link" });
    await menu.focus();
    await p.keyboard.press("Enter");
    await p.keyboard.press("Tab");
    await p.keyboard.press("Escape");
    expect(await card(p, "T1").locator("details").getAttribute("open")).toBeNull();
    expect(await menu.evaluate((e) => e === document.activeElement)).toBe(true);
    await p.keyboard.press("Enter");
    await p.keyboard.press("Tab");
    await p.keyboard.press("Enter");
    expect(await posts(p)).toEqual([`${MOVE}doing`]);
  });

  it("moves a card by dragging it, with the same post", async () => {
    const p = await open();
    await card(p, "T1").dragTo(stage(p, "done"));
    expect(await posts(p)).toEqual([`${MOVE}done`]);
    expect(await p.locator("[data-ibx-over]").count()).toBe(0);
  });

  it("posts nothing for its own stage, a stage it may not go to, or a fixed card", async () => {
    const p = await open();
    await card(p, "T1").dragTo(stage(p, "new"));
    await card(p, "T2").dragTo(stage(p, "done"));
    await card(p, "T3").dragTo(stage(p, "done"));
    expect(await posts(p)).toEqual([]);
    expect(await card(p, "T2").locator("button").count()).toBe(1);
    expect(await card(p, "T3").locator("details").count()).toBe(0);
    await expect(card(p, "T3").innerText()).resolves.toContain("The month is closed.");
  });

  it("shows one column after another on a phone, without scrolling sideways", async () => {
    const p = await open({ width: 320 });
    const box = async (id: string) => (await stage(p, id).boundingBox())!;
    const [a, b] = [await box("new"), await box("doing")];
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(b.x).toBe(a.x);
    expect(
      await p.evaluate(() => {
        const e = document.querySelector(".ibx-board")!;
        return [document.documentElement.scrollWidth - innerWidth, e.scrollWidth - e.clientWidth];
      }),
    ).toEqual([0, 0]);
    await p.getByRole("link", { name: "Done", exact: true }).click();
    expect(await p.evaluate(() => document.activeElement?.id)).toBe("tickets-stage-3");
    for (const s of await p.locator("summary, .ibx-board__jump a").all())
      expect((await s.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

  it("stands side by side on a wide screen, and says how many each stage holds", async () => {
    const p = await open();
    const [a, b] = [await stage(p, "new").boundingBox(), await stage(p, "doing").boundingBox()];
    expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width);
    expect(await p.getByRole("heading", { level: 2 }).allTextContents()).toEqual([
      "New 1212 items",
      "In progress 11 item",
      "Done 00 items",
    ]);
  });

  it.each([
    ["light", 1280],
    ["dark", 1280],
    ["light", 360],
    ["dark", 360],
  ])("has no accessibility fault, menus open (%s, %s px)", async (theme, width) => {
    const p = await open({ theme, width });
    await p.locator("summary").first().click();
    const f = await axeScan(p);
    expect(f, formatFindings(f)).toEqual([]);
    expect(
      await p.evaluate(() => (window as unknown as { hydrationErrors: string[] }).hydrationErrors),
    ).toEqual([]);
  });
});

describe("a board that cannot be right", () => {
  const stages = [{ id: "a", label: "A" }];
  const draw = (o: Partial<Parameters<typeof StageBoard>[0]>) => () =>
    renderToString(<StageBoard id="b" label="B" action="/m" stages={stages} cards={[]} {...o} />);
  it("refuses a card without a stage and two stages with one id", () => {
    expect(draw({ cards: [{ id: "1", stage: "x", title: "X" }] })).toThrow(/not a stage/);
    expect(draw({ stages: [...stages, ...stages] })).toThrow(/one id/);
    expect(draw({})()).toContain("Nothing in this stage.");
  });
});
