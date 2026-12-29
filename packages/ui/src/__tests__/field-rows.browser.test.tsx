// The repeatable rows (PR-FBX-943) and the field that posts a file's fingerprint and never the file
// (PR-FBX-944; R1-D-752), in a browser. Runs where Chromium is installed (CI's runners have it);
// skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { COMPONENT_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import { readFieldRows } from "../form/index.js";
import { FieldRowsPage } from "./field-rows-page.js";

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

const SHA_OF_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

// Served by the test itself at localhost: WebCrypto is only there on a secure page.
async function open(o: { width?: number; script?: boolean } = {}): Promise<Page> {
  const page = await (
    await browser.newContext({
      viewport: { width: o.width ?? 1280, height: 900 },
      javaScriptEnabled: o.script !== false,
    })
  ).newPage();
  await page.route("**/*", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="en-IN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Limits</title><style>${themeCss("OH")}\n${COMPONENT_CSS}</style></head><body><div id="root">${renderToString(<FieldRowsPage />)}</div></body></html>`,
    }),
  );
  await page.goto("http://localhost/");
  if (o.script === false) return page;
  await page.evaluate(() => {
    const w = window as unknown as { posts: [string, string][][] };
    w.posts = [];
    document.addEventListener("submit", (e) => {
      if (!e.defaultPrevented)
        w.posts.push(
          [...new FormData(e.target as HTMLFormElement)].map(([k, v]) => [
            k,
            typeof v === "string" ? v : "a file",
          ]),
        );
      e.preventDefault();
    });
  });
  await page.addScriptTag({ content: clientJs });
  await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
  await page.getByRole("button", { name: "Add band" }).waitFor();
  return page;
}
const posts = (p: Page) =>
  p.evaluate(() => (window as unknown as { posts: [string, string][][] }).posts);
const links = (p: Page) =>
  p.evaluate(() =>
    [...document.querySelectorAll("#limits-summary:not([hidden]) a")].map((a) => a.textContent),
  );
const focusedId = (p: Page) =>
  p.evaluate(() => document.activeElement?.id || document.activeElement?.textContent);
const titles = (p: Page) => p.locator(".ibx-rows__title").allTextContents();
const add = (p: Page) => p.getByRole("button", { name: "Add band" });
const choose = (p: Page, name: string, body: string | Buffer) =>
  p.locator("#report-file").setInputFiles({
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(body as string),
  });

describe.skipIf(!exe)("rows of fields and a file's fingerprint in Chromium (R1-D-752)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./field-rows-client.tsx", import.meta.url))],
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

  it("hydrates without a mismatch, and axe finds nothing at 1280 px and at 360 px", async () => {
    for (const width of [1280, 360]) {
      const page = await open({ width });
      expect(
        await page.evaluate(
          () => (window as unknown as { hydrationErrors: string[] }).hydrationErrors,
        ),
      ).toEqual([]);
      expect(formatFindings(await axeScan(page))).toBe("");
      await add(page).click();
      await add(page).click();
      await page.getByRole("button", { name: "Save" }).click();
      expect(formatFindings(await axeScan(page))).toBe("");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide).toBeLessThanOrEqual(width);
      await page.context().close();
    }
  }, 60_000);

  it("adds an empty row by the keyboard, moves the focus into it, and stops at the most", async () => {
    const page = await open();
    expect(await titles(page)).toEqual(["Band 1", "Band 2"]);
    await add(page).focus();
    await page.keyboard.press("Enter");
    expect(await titles(page)).toEqual(["Band 1", "Band 2", "Band 3"]);
    expect(await focusedId(page)).toBe("bands-2-upTo");
    expect(await page.getByText("Band 3 added.").count()).toBe(1);
    await add(page).click();
    expect(await add(page).getAttribute("aria-disabled")).toBe("true");
    expect(await page.getByText("You can enter at most 4.").count()).toBe(1);
    await add(page).click({ force: true });
    expect(await titles(page)).toHaveLength(4);
    await page.context().close();
  }, 30_000);

  it("removes a row with its errors, counts again, and never brings its values back", async () => {
    const page = await open();
    expect(await links(page)).toEqual(["The share is above the law's limit"]);
    await page.getByRole("button", { name: "Remove band 2" }).click();
    expect(await links(page)).toEqual([]);
    expect(await page.getByText("Band 2 removed. 1 left.").count()).toBe(1);
    expect(await focusedId(page)).toBe("Add band");
    // One row is the least: nothing to remove it with.
    expect(await page.getByRole("button", { name: /^Remove/ }).count()).toBe(0);
    await add(page).click();
    expect(await page.locator("#bands-2-share").inputValue()).toBe("");
    await page.getByRole("button", { name: "Remove band 1" }).click();
    expect(await titles(page)).toEqual(["Band 1"]);
    expect(await focusedId(page)).toBe("bands-2-upTo");
    await page.context().close();
  }, 30_000);

  it("Enter in a field posts the form, the rows come in the page's order, and no file is posted", async () => {
    const page = await open();
    await page.getByRole("button", { name: "Remove band 1" }).click();
    await page.locator("#bands-1-share").fill("70");
    await add(page).click();
    await page.keyboard.type("3000");
    await page.locator("#bands-2-share").fill("60");
    await choose(page, "report.pdf", "abc");
    await page.getByText("Fingerprint of report.pdf filled in.").waitFor();
    await page.locator("#bands-2-share").focus();
    await page.keyboard.press("Enter");
    const [post] = await posts(page);
    expect(post).toHaveLength(5);
    expect(readFieldRows(post!, "bands", { fields: ["upTo", "share"], max: 4 })).toEqual({
      tooMany: false,
      rows: [
        { slot: 1, values: { upTo: "2,000.00", share: "70" } },
        { slot: 2, values: { upTo: "3,000.00", share: "60" } },
      ],
    });
    expect(post!.at(-1)).toEqual(["report", SHA_OF_ABC]);
    await page.context().close();
  }, 30_000);

  it("says why a file has no fingerprint, and asks for one before it posts", async () => {
    const page = await open();
    await page.getByRole("button", { name: "Save" }).click();
    expect(await links(page)).toContain("Choose the file, or enter its fingerprint");
    await choose(page, "none.pdf", "");
    await page.getByText("none.pdf is empty. Choose another file.").waitFor();
    await choose(page, "big.pdf", Buffer.alloc(1024 * 1024 + 1));
    await page.getByText("big.pdf is larger than 1 MB. Choose a smaller file.").waitFor();
    expect(await page.locator("#report").inputValue()).toBe("");
    await choose(page, "report.pdf", "abc");
    await page.getByText("Fingerprint of report.pdf filled in.").waitFor();
    expect(await links(page)).not.toContain("Choose the file, or enter its fingerprint");
    await page.locator("#report").fill("abc");
    await page.keyboard.press("Tab");
    expect(await page.locator("#report-error").textContent()).toBe(
      "Enter the 64 characters of the fingerprint, 0 to 9 and a to f",
    );
    expect(await posts(page)).toEqual([]);
    await page.context().close();
  }, 30_000);

  it("shows the rows and the text field without script, and no button that does nothing", async () => {
    const page = await open({ script: false });
    expect(await titles(page)).toEqual(["Band 1", "Band 2"]);
    expect(await page.locator("#report").count()).toBe(1);
    expect(await page.locator("#report-file").count()).toBe(0);
    expect(await page.getByRole("button").allTextContents()).toEqual(["Save"]);
    await page.context().close();
  }, 30_000);
});
