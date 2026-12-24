// R3 in a browser (R1-D-489; FinbyxCl PR-FBX-988 R3), server-rendered and hydrated, in the default
// and workbench styles, light, dark, hc_light and hc_dark, for two products' token packs.
// @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing on the settings page (stepper, autosave chip,
// settings rows, the maker-checker review, history, timeline, file drop, toasts, the Vidhi panel),
// with the confirmation dialog open, and as the maker; no horizontal page scroll at 1280, 1440 and
// 390 px.
// @IPB-07-AT-08: a click anywhere on a settings row opens it; the confirmation dialog is modal, focus
// starts on Cancel, Esc follows Cancel, confirming posts with the token; Return needs a comment; the
// maker's Approve posts nothing; a success toast closes itself unless hovered, an error toast stays,
// both can be dismissed; the Vidhi panel's Esc follows its close link and its approval posts; the
// drop zone sends a click anywhere on it to the native file input and rings the whole zone on keyboard
// focus.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
// Each test that loads pages has its own time limit: CI runners are several times slower than a laptop.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { r3Document } from "./r3-doc.js";
import type { R3View } from "./r3-page.js";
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
  view?: R3View;
  toastTimeout?: number;
  product?: Product;
  theme?: (typeof THEMES)[number];
  style?: (typeof STYLES)[number];
  width?: number;
  hash?: string;
}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.setContent(
    r3Document({
      view: o.view ?? "page",
      ...(o.toastTimeout ? { toastTimeout: o.toastTimeout } : {}),
      product: o.product ?? "FBX",
      theme: o.theme ?? "light",
      style: o.style ?? "workbench",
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

describe.skipIf(!exe)("R3 components in Chromium (R1-D-489)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./r3-client.tsx", import.meta.url))],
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
    for (const view of ["page", "dialog", "maker"] as const) {
      const page = await open({ view });
      expect(
        await page.evaluate(
          () => (window as unknown as { hydrationErrors?: string[] }).hydrationErrors ?? [],
        ),
        view,
      ).toEqual([]);
      await page.context().close();
    }
  }, 60_000);

  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing, both styles, page, dialog and maker`, async () => {
        const findings = [];
        for (const style of STYLES)
          for (const view of ["page", "dialog", "maker"] as const) {
            const page = await open({ product, theme, style, view });
            findings.push(...(await axeScan(page, { route: `/${style}/${view}`, theme })));
            await page.context().close();
          }
        expect(formatFindings(findings)).toBe("");
      }, 240_000);

  it("@IPB-07-AT-08 a click anywhere on a settings row opens the setting", async () => {
    const page = await open({});
    const row = page.locator(".ibx-setting", { hasText: "Processing fee" });
    // The stretched link takes the click wherever it lands, so Playwright is told not to wait for
    // the value or the description to receive it themselves.
    await row.locator(".ibx-setting__value").click({ force: true });
    await row.locator(".ibx-block__desc").click({ force: true });
    expect(await clicks(page)).toEqual(["/settings/fee", "/settings/fee"]);
    await page.context().close();
  }, 30_000);

  it("the confirmation dialog is modal: focus on Cancel, kept inside, Esc follows Cancel, confirm posts", async () => {
    const page = await open({ view: "dialog" });
    expect(await page.evaluate(() => document.querySelector("#confirm")!.matches(":modal"))).toBe(
      true,
    );
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Cancel");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(
      "Submit write-off for approval",
    );
    // The page behind is inert: clicking it does nothing.
    await page.mouse.click(5, 5);
    expect(
      await page.evaluate(() => document.querySelector("#main")!.contains(document.activeElement)),
    ).toBe(false);
    await page.keyboard.press("Escape");
    expect(await clicks(page)).toEqual(["/settings#write-off"]);
    await page.click("#confirm button[type=submit]");
    expect(await posts(page)).toEqual([[["csrf", "tok"]]]);
    await page.context().close();
  }, 30_000);

  it("Return needs a comment; Approve posts; as the maker, Approve posts nothing and says why", async () => {
    const page = await open({});
    await page.click("text=Return with comment");
    expect(await posts(page)).toEqual([]);
    await page.fill(".ibx-review__return textarea", "Please attach the board note.");
    await page.click("text=Return with comment");
    await page.click(".ibx-review__actions >> text=Approve");
    expect(await posts(page)).toEqual([
      [
        ["csrf", "tok"],
        ["comment", "Please attach the board note."],
      ],
      [["csrf", "tok"]],
    ]);
    await page.context().close();
    const maker = await open({ view: "maker" });
    // `aria-disabled` keeps it focusable; Playwright would wait for it to be enabled.
    await maker.click(".ibx-review__actions >> text=Approve", { force: true });
    expect(await posts(maker)).toEqual([]);
    expect(await maker.locator(".ibx-button__reason").textContent()).toBe(
      "You made this change. A different user must check it.",
    );
    await maker.context().close();
  }, 30_000);

  it("a success toast closes itself unless hovered; an error toast stays; both can be dismissed", async () => {
    const page = await open({ toastTimeout: 400 });
    const ok = page.locator(".ibx-toast--success");
    const bad = page.locator(".ibx-toast--error");
    await ok.hover();
    await page.waitForTimeout(800);
    expect(await ok.count()).toBe(1);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(900);
    expect(await ok.count()).toBe(0);
    expect(await bad.getAttribute("role")).toBe("alert");
    await bad.locator(".ibx-toast__dismiss").click();
    expect(await bad.count()).toBe(0);
    await page.context().close();
  }, 30_000);

  it("the Vidhi panel: Esc follows its close link, the approval posts, its labels stay in view", async () => {
    const page = await open({});
    expect(await active(page)).toBe("vidhi-title");
    expect(await page.locator(".ibx-vidhi__meta").isVisible()).toBe(true);
    await page.click(".ibx-vidhi__proposal >> text=Approve");
    expect(await posts(page)).toEqual([[["csrf", "tok"]]]);
    await page.keyboard.press("Escape");
    expect(await clicks(page)).toEqual(["/settings#ask-vidhi"]);
    await page.context().close();
  }, 30_000);

  it("the drop zone sends a click anywhere on it to the file input and rings the whole zone on keyboard focus", async () => {
    const page = await open({});
    const zone = page.locator(".ibx-filedrop__zone");
    await zone.scrollIntoViewIfNeeded();
    // Every corner of the zone and its middle hit the native input, so a click or a drop anywhere
    // on it reaches the input (opening the chooser is the browser's own behaviour from there).
    const hits = await zone.evaluate((z) => {
      const r = z.getBoundingClientRect();
      const points = [
        [r.left + 4, r.top + 4],
        [r.right - 4, r.top + 4],
        [r.left + 4, r.bottom - 4],
        [r.right - 4, r.bottom - 4],
        [r.left + r.width / 2, r.top + r.height / 2],
      ];
      return points.map(([x, y]) => document.elementFromPoint(x!, y!)?.id ?? "");
    });
    expect(hits).toEqual(["proof", "proof", "proof", "proof", "proof"]);
    await page.focus("#proof");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    expect(await active(page)).toBe("proof");
    expect(await zone.evaluate((z) => getComputedStyle(z).outlineStyle)).toBe("solid");
    await page.context().close();
  }, 30_000);

  it("the drop zone shows and announces the chosen file's name before it is sent (PR-EQ-051)", async () => {
    const page = await open({});
    const line = page.locator(".ibx-filedrop__chosen");
    expect(await line.getAttribute("role")).toBe("status");
    expect(await line.textContent()).toBe("");
    const file = (name: string) => ({
      name,
      mimeType: "application/pdf",
      buffer: Buffer.from("x"),
    });
    await page.setInputFiles("#proof", file("a $& <b>.pdf"));
    expect(await line.textContent()).toBe("Chosen: a $& <b>.pdf");
    await page.setInputFiles("#proof", []);
    expect(await line.textContent()).toBe("");
    await page.evaluate(() => {
      (document.getElementById("proof") as HTMLInputElement).multiple = true;
    });
    await page.setInputFiles("#proof", [file("one.pdf"), file("two.pdf")]);
    expect(await line.textContent()).toBe("2 files chosen: one.pdf, two.pdf");
    await page.context().close();
  }, 60_000);

  it("has no sideways page scroll at 1280, 1440 and 390 px", async () => {
    for (const style of STYLES)
      for (const view of ["page", "dialog"] as const)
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
