// PR-FBX-1008: a date and a time are typed, posted as YYYY-MM-DDTHH:MM, and never posted in part. In a
// browser. Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { COMPONENT_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import { DateTimePage } from "./date-time-page.js";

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
    `<!doctype html><html lang="en-IN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Times</title><style>${themeCss("OH")}\n${COMPONENT_CSS}</style></head><body><div id="root">${renderToString(<DateTimePage />)}</div></body></html>`,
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
const send = (p: Page) => p.getByRole("button", { name: "Send" }).click();
const error = (p: Page) => p.locator("#seen-problem").textContent();
const focused = (p: Page) =>
  p.evaluate(() => document.activeElement?.getAttribute("data-type") ?? null);

describe.skipIf(!exe)("a date and a time in India time (PR-FBX-1008)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./date-time-client.tsx", import.meta.url))],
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

  it("LDC-96 hides the browser's own field under a strict policy, before any script runs", async () => {
    const page = await browser.newPage();
    // The page's own stylesheet comes with the nonce; everything that React Aria writes is refused.
    await page.setContent(
      `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="style-src 'nonce-kit'"><title>Times</title><style nonce="kit">${themeCss("OH")}\n${COMPONENT_CSS}</style></head><body>${renderToString(<DateTimePage />)}</body></html>`,
    );
    const boxes = await page.locator("[data-react-aria-prevent-focus]").evaluateAll((els) =>
      els.map((e) => {
        const { width, height } = e.getBoundingClientRect();
        return { width, height, clip: getComputedStyle(e).clipPath };
      }),
    );
    expect(boxes).toEqual([1, 2].map(() => ({ width: 1, height: 1, clip: "inset(50%)" })));
    await page.close();
  });

  it("@IPB-06-AT-03 takes the whole date and time from the keyboard and posts them without a zone", async () => {
    const page = await open();
    // One run of digits for the date, Tab past the calendar button, then the time.
    await type(page, "seen", "24122026");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.type("0915");
    await send(page);
    expect(await posts(page)).toEqual(["seen=2026-12-24T09%3A15&kept=2026-12-20T07%3A05"]);
    await page.context().close();
  });

  it("does not post a date without its time, nor fill the time in from the calendar", async () => {
    const page = await open();
    await page.getByRole("button", { name: /Choose date: Received/ }).click();
    await page.locator('.ibx-calendar__cell:text-is("15")').click();
    await send(page);
    expect(await posts(page)).toEqual([]);
    expect(await error(page)).toBe("Enter the whole date and time, as DD-MM-YYYY and HH:MM");
    expect(await focused(page)).toBe("hour");
    await page.keyboard.type("2359");
    await send(page);
    expect(await posts(page)).toEqual(["seen=2026-12-15T23%3A59&kept=2026-12-20T07%3A05"]);
    await page.context().close();
  });

  it("counts the time on the first and the last day allowed", async () => {
    const page = await open();
    for (const [typed, message] of [
      ["011220260929", "Choose 01-12-2026 09:30 or later"],
      ["241220261801", "Choose 24-12-2026 18:00 or earlier"],
    ] as const) {
      await type(page, "seen", typed.slice(0, 8));
      await page
        .locator("[data-ibx-widget=seen] .ibx-datepicker__time [role=spinbutton]")
        .first()
        .focus();
      await page.keyboard.type(typed.slice(8));
      await send(page);
      expect(await posts(page)).toEqual([]);
      expect(await error(page)).toBe(message);
    }
    await page.keyboard.press("Tab");
    await page
      .locator("[data-ibx-widget=seen] .ibx-datepicker__time [role=spinbutton]")
      .first()
      .focus();
    await page.keyboard.type("1800");
    await send(page);
    expect(await posts(page)).toHaveLength(1);
    await page.context().close();
  });

  it("names both parts for a screen reader, with the zone, and fits a phone", async () => {
    const page = await open(320);
    const group = page.getByRole("group", { name: "Received", exact: true }).first();
    expect(await group.count()).toBe(1);
    expect(await page.getByText("Time (HH:MM, 24-hour, IST)").count()).toBe(2);
    const names = await page
      .locator("[data-ibx-widget=seen] .ibx-datepicker__time [role=spinbutton]")
      .evaluateAll((els) =>
        els.map((e) =>
          (e.getAttribute("aria-labelledby") ?? "")
            .split(" ")
            .map((i) => document.getElementById(i))
            .map((x) => x?.getAttribute("aria-label") ?? x?.textContent ?? "")
            .join(" "),
        ),
      );
    expect(names).toHaveLength(2);
    for (const n of names) expect(n).toContain("Time (HH:MM, 24-hour, IST)");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.context().close();
  });
});
