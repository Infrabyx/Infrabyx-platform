// PR-EQ-035 (R1-D-584): a date typed in part is never posted as empty, whatever the form around the
// picker is, and `checkFields` checks one step of a form of the page's own. In a browser.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { COMPONENT_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import { FormPlainPage } from "./form-plain-page.js";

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

async function open(width = 1280): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  await page.setContent(
    `<!doctype html><html lang="en-IN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Dates</title><style>${themeCss("OH")}\n${COMPONENT_CSS}</style></head><body><div id="root">${renderToString(<FormPlainPage />)}</div></body></html>`,
  );
  await page.evaluate(() => {
    const w = window as unknown as { posts: string[] };
    w.posts = [];
    document.addEventListener("submit", (e) => {
      if (!e.defaultPrevented)
        w.posts.push(
          new URLSearchParams(new FormData(e.target as HTMLFormElement) as never).toString(),
        );
      e.preventDefault();
    });
  });
  await page.addScriptTag({ content: clientJs });
  await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
  return page;
}
const posts = (p: Page) => p.evaluate(() => (window as unknown as { posts: string[] }).posts);
const type = async (p: Page, id: string, text: string) => {
  await p.locator(`#${id} [role=spinbutton]`).first().focus();
  await p.keyboard.type(text);
};
const press = (p: Page, name: string) => p.getByRole("button", { name }).click();
const text = (p: Page, id: string) => p.locator(`#${id}`).textContent();
const inside = (p: Page, id: string) =>
  p.evaluate((i) => !!document.activeElement?.closest(`#${i}`), id);
const errorOf = (p: Page, id: string) =>
  p.locator(`.ibx-datepicker:has(#${id}) .ibx-field__error`).allTextContents();
const PART = "Enter the whole date, as DD-MM-YYYY";

describe.skipIf(!exe)("a date picker outside ValidatedForm (PR-EQ-035)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./form-plain-client.tsx", import.meta.url))],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
    });
    clientJs = r.outputFiles[0]!.text;
    browser = await chromium.launch({ executablePath: exe! });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  it("@IPB-06-AT-03 a plain form does not post a date typed in part or an empty required one", async () => {
    const page = await open();
    await type(page, "from", "3112");
    await press(page, "Send plain");
    expect(await posts(page)).toEqual([]);
    expect(await errorOf(page, "from")).toEqual([PART]);
    expect(await errorOf(page, "to")).toHaveLength(1);
    expect(await inside(page, "from")).toBe(true);
    await type(page, "from", "31122026");
    await press(page, "Send plain");
    expect(await posts(page)).toEqual([]);
    expect(await inside(page, "to")).toBe(true);
    await type(page, "to", "31122026");
    await press(page, "Send plain");
    expect(await posts(page)).toEqual(["from=2026-12-31&to=2026-12-31"]);
    await page.context().close();
  });

  it("the form's own submit handlers do not run on a stopped post, as with the browser's check", async () => {
    const page = await open();
    await page.evaluate(() => {
      const w = window as unknown as { ran: number };
      w.ran = 0;
      document.getElementById("plain")!.addEventListener("submit", () => (w.ran += 1));
    });
    const ran = () => page.evaluate(() => (window as unknown as { ran: number }).ran);
    await type(page, "from", "31");
    await press(page, "Send plain");
    expect(await ran()).toBe(0);
    // "Leave" carries formNoValidate: it posts without the check, as in ValidatedForm (PR-OH-27).
    await press(page, "Leave plain");
    expect(await ran()).toBe(1);
    expect(await posts(page)).toHaveLength(1);
    await page.context().close();
  });

  it("@IPB-06-AT-03 checkFields checks one step, shows its errors and lets it go on once right", async () => {
    const page = await open();
    await type(page, "born", "0101");
    await press(page, "Next");
    expect(await text(page, "found")).toBe(`who: Enter the name | born: ${PART}`);
    expect(await text(page, "step")).toBe("1");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("who");
    expect(await page.locator("#who-error").textContent()).toBe("Enter the name");
    expect(await errorOf(page, "born")).toEqual([PART]);
    await page.locator("#who").fill("A");
    await press(page, "Next");
    expect(await inside(page, "born")).toBe(true);
    await type(page, "born", "01012026");
    await press(page, "Next");
    expect(await text(page, "found")).toBe("");
    expect(await text(page, "step")).toBe("2");
    await page.context().close();
  });

  it("a noValidate form's handler still runs, the post is stopped, and a disabled step is left out", async () => {
    const page = await open();
    await page.locator("#who").fill("A");
    // Step 2 is off, so its empty required date is no error and nothing of it is posted.
    await type(page, "born", "01");
    await press(page, "Send steps");
    expect(await text(page, "found")).toBe(`born: ${PART}`);
    expect(await posts(page)).toEqual([]);
    await type(page, "born", "01012026");
    await press(page, "Send steps");
    expect(await text(page, "found")).toBe("");
    expect(await posts(page)).toEqual(["who=A&born=2026-01-01"]);
    await page.context().close();
  });
});
