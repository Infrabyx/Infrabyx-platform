// PR-FBX-1000 and PR-FBX-1002 in a browser: searching as the person types (plan §7.3). The pages
// come from a test origin that records every request, and every URL the page takes is recorded too.
// A protected identifier (Aadhaar, VID, PAN, card number) is cleared and reaches neither; nor does a
// part of one. Also: the chips, the count, no script, 360 and 1280 px, 44 px targets, and axe.
// Chromium and WebKit where installed; CI's WebKit leg (IPB_REQUIRE_WEBKIT=1) fails rather than skips.
// With IPB_SHOTS=<dir> it also writes the pull request's screenshots there.
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright-core";
import type { Theme } from "../tokens/index.js";
import { liveSearchDocument } from "./live-search-page.js";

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

const ORIGIN = "http://ibx.test";
const REFUSED = "Search by name or reference instead.";
/** Longer than the search pause (350 ms); shorter than the clearing one (1.5 s). */
const SEARCH_PAUSE = 600;
let clientJs = "";

/** Synthetic identifiers of each protected class (the contracts' own test values). */
const IDENTIFIERS = [
  "2345 6789 0124",
  "234567890124",
  "9134567890123450",
  "ABCDE1234F",
  "4111 1111 1111 1111",
  "२३४५ ६७८९ ०१२४",
] as const;

const FIELDS = [
  { path: "/loans", input: "#loans-q" },
  { path: "/settings", input: "#finder-q" },
] as const;

beforeAll(async () => {
  const r = await build({
    entryPoints: [fileURLToPath(new URL("./live-search-client.tsx", import.meta.url))],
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

interface Opened {
  page: Page;
  /** Every request after the page and its script, and every URL the page took. */
  seen: string[];
}

for (const engine of engines) {
  describe(`search as the person types, in ${engine.name}`, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.type.launch(engine.exe ? { executablePath: engine.exe } : {});
    }, 120_000);
    afterAll(async () => {
      await browser?.close();
    }, 60_000);

    async function open(
      url: string,
      o: {
        script?: boolean;
        live?: boolean;
        theme?: Theme;
        workbench?: boolean;
        width?: number;
        scale?: number;
      } = {},
    ): Promise<Opened> {
      const script = o.script !== false;
      const ctx = await browser.newContext({
        javaScriptEnabled: script,
        viewport: { width: o.width ?? 1280, height: 900 },
        deviceScaleFactor: o.scale ?? 1,
      });
      const page = await ctx.newPage();
      const seen: string[] = [];
      page.on("framenavigated", (f) => seen.push(`url ${decodeURIComponent(f.url())}`));
      await page.route(`${ORIGIN}/**`, async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (u.pathname === "/client.js")
          return route.fulfill({ contentType: "text/javascript", body: clientJs });
        seen.push(
          `${req.method()} ${decodeURIComponent(req.url().replace(/\+/g, " "))} ${req.postData() ?? ""}`,
        );
        if (u.pathname.startsWith("/rsc")) return route.fulfill({ body: "ok" });
        return route.fulfill({
          contentType: "text/html",
          body: liveSearchDocument({ path: u.pathname, search: u.search, ...o }),
        });
      });
      await page.goto(`${ORIGIN}${url}`, { waitUntil: "load" });
      if (script) {
        await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
        expect(
          await page.evaluate(
            () => (window as unknown as { hydrationErrors?: string[] }).hydrationErrors ?? [],
          ),
        ).toEqual([]);
      }
      seen.length = 0;
      return { page, seen };
    }

    const cleared = (page: Page, input: string) =>
      page.waitForFunction(
        ([i, text]) =>
          (document.querySelector(i!) as HTMLInputElement).value === "" &&
          document.querySelector(`${i}-error`)?.textContent === text,
        [input, REFUSED],
        { timeout: 5_000 },
      );

    /** No request or URL holds the identifier, or five or more of its characters in a row, digits among them. */
    const expectNoneOf = (seen: string[], id: string) => {
      const compact = id.replace(/[ -]/g, "").toLowerCase();
      const parts = Array.from({ length: compact.length - 4 }, (_, i) => compact.slice(i, i + 5));
      for (const s of seen) {
        const flat = s.replace(/[ -]/g, "").toLowerCase();
        expect(
          parts.filter((p) => /\p{Nd}/u.test(p) && flat.includes(p)),
          `${id} in ${s}`,
        ).toEqual([]);
      }
    };

    for (const f of FIELDS) {
      it(`${f.path}: an identifier typed key by key and left there is cleared and never sent`, async () => {
        await Promise.all(
          IDENTIFIERS.map(async (id) => {
            const { page, seen } = await open(f.path);
            await page.locator(f.input).pressSequentially(id, { delay: 20 });
            await cleared(page, f.input);
            expect(await page.getAttribute(f.input, "aria-invalid")).toBe("true");
            await page.waitForTimeout(SEARCH_PAUSE);
            expectNoneOf(seen, id);
            await page.context().close();
          }),
        );
      }, 60_000);

      it(`${f.path}: a pause in the middle of an identifier sends no part of it`, async () => {
        const { page, seen } = await open(f.path);
        await page.locator(f.input).pressSequentially("2345 6", { delay: 20 });
        await page.waitForTimeout(SEARCH_PAUSE);
        await page.locator(f.input).pressSequentially("789 01", { delay: 20 });
        await page.waitForTimeout(SEARCH_PAUSE);
        await page.locator(f.input).pressSequentially("24", { delay: 20 });
        await cleared(page, f.input);
        expectNoneOf(seen, "2345 6789 0124");
        // The rest of a longer number, typed on after the refusal.
        await page.locator(f.input).pressSequentially("9876", { delay: 20 });
        await page.waitForTimeout(SEARCH_PAUSE);
        expect(seen.filter((s) => s.includes("9876"))).toEqual([]);
        await page.context().close();
      }, 30_000);

      it(`${f.path}: Enter, a paste and leaving the field each clear an identifier at once`, async () => {
        for (const how of ["enter", "paste", "blur"] as const) {
          const { page, seen } = await open(f.path);
          const input = page.locator(f.input);
          if (how === "paste") {
            await input.focus();
            await page.evaluate((text) => {
              const el = document.activeElement as HTMLInputElement;
              el.value = text;
              el.dispatchEvent(
                new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }),
              );
            }, "4111 1111 1111 1111");
          } else {
            await input.pressSequentially("4111 1111 1111 1111");
            if (how === "enter") await input.press("Enter");
            else await page.locator("h1").click();
          }
          expect(await input.inputValue(), how).toBe("");
          expect(await page.textContent(`${f.input}-error`), how).toBe(REFUSED);
          if (how === "enter")
            expect(await page.evaluate(() => `#${document.activeElement?.id}`)).toBe(f.input);
          await page.waitForTimeout(SEARCH_PAUSE);
          expectNoneOf(seen, "4111 1111 1111 1111");
          expect(new URL(page.url()).search).toBe("");
          await page.context().close();
        }
      }, 30_000);

      it(`${f.path}: without script the browser itself refuses to send an identifier`, async () => {
        for (const id of ["2345 6789 0124", "ABCDE1234F", "4111 1111 1111 1111"]) {
          const { page, seen } = await open(f.path, { script: false });
          await page.locator(f.input).fill(id);
          await page.locator(f.input).press("Enter");
          await page.waitForTimeout(200);
          expect(seen, id).toEqual([]);
          await page.context().close();
        }
      }, 30_000);
    }

    it("a loan account number of 14 digits can be typed, and goes on Enter only", async () => {
      const { page, seen } = await open("/loans");
      await page.locator("#loans-q").pressSequentially("20261200012345", { delay: 30 });
      await page.waitForTimeout(SEARCH_PAUSE);
      expect(seen).toEqual([]);
      expect(await page.textContent("#loans-q-note")).toBe("Press Enter to search.");
      await page.locator("#loans-q").press("Enter");
      await page.waitForURL(`${ORIGIN}/loans?q=20261200012345`);
      await page.context().close();
    }, 30_000);

    it("typing searches after a pause, in place, and the count follows", async () => {
      const { page, seen } = await open("/loans?status=overdue&page=3");
      await page.locator("#loans-q").pressSequentially("asha", { delay: 40 });
      await page.waitForURL(`${ORIGIN}/loans?status=overdue&q=asha`);
      await page.waitForFunction(
        () => document.querySelector(".ibx-livesearch__count")?.textContent === "1 result",
      );
      expect(seen.filter((s) => s.startsWith("GET"))).toEqual([
        `GET ${ORIGIN}/rsc/loans?status=overdue&q=asha `,
      ]);
      expect(await page.inputValue("#loans-q")).toBe("asha");
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("loans-q");
      // The chips keep the search.
      expect(
        await page.getByRole("link", { name: "Closed", exact: true }).getAttribute("href"),
      ).toBe("/loans?status=closed&q=asha");
      await page.locator("#loans-q").fill("");
      await page.waitForURL(`${ORIGIN}/loans?status=overdue`);
      await page.context().close();
    }, 30_000);

    it("the field follows the URL when the page changes under it", async () => {
      const { page } = await open("/loans?q=asha");
      await page.locator("#loans-q").fill("ravi");
      await page.waitForURL(`${ORIGIN}/loans?q=ravi`);
      await page.waitForFunction(
        () => document.querySelector(".ibx-livesearch__count")?.textContent === "1 result",
      );
      await page.evaluate(() =>
        (window as unknown as { go: (h: string) => Promise<void> }).go("/loans?q=asha"),
      );
      await page.waitForFunction(
        () => (document.querySelector("#loans-q") as HTMLInputElement).value === "asha",
      );
      await page.context().close();
    }, 30_000);

    it("a chip followed while a search waits is not replaced by it", async () => {
      const { page, seen } = await open("/loans");
      await page.locator("#loans-q").pressSequentially("as");
      await page.getByRole("link", { name: "Overdue", exact: true }).click();
      await page.waitForURL(`${ORIGIN}/loans?status=overdue`);
      await page.waitForTimeout(SEARCH_PAUSE);
      expect(seen.filter((s) => s.includes("q="))).toEqual([]);
      const group = page.getByRole("group", { name: "Status" });
      expect(await group.locator("[aria-current=true]").allTextContents()).toEqual(["Overdue"]);
      await page.context().close();
    }, 30_000);

    for (const o of [
      { name: "without script", script: false },
      { name: "without a navigation", live: false },
    ])
      it(`${o.name}, Enter sends the form with the other filters`, async () => {
        const { page, seen } = await open("/loans?status=overdue&cursor=abc", o);
        await page.locator("#loans-q").pressSequentially("asha");
        await page.waitForTimeout(SEARCH_PAUSE);
        expect(seen).toEqual([]);
        await page.locator("#loans-q").press("Enter");
        await page.waitForURL(`${ORIGIN}/loans?status=overdue&q=asha`);
        expect(await page.textContent(".ibx-livesearch__count")).toBe("1 result");
        await page.context().close();
      }, 30_000);

    it("the type-ahead narrows its rows, says how many after a pause, and sends nothing", async () => {
      const { page, seen } = await open("/settings");
      const visible = () =>
        page.locator("li[data-ibx-search]:visible .ibx-block__title").allTextContents();
      expect(await visible()).toEqual([]);
      await page.locator("#finder-q").pressSequentially("late fee", { delay: 20 });
      expect(await visible()).toEqual(["Grace period", "Late fee cap"]);
      expect(await page.textContent("#finder-count"), "not on every key").toBe("");
      await page.waitForFunction(
        () => document.querySelector("#finder-count")?.textContent === "2 results",
      );
      expect(await page.getAttribute("#finder-count", "role")).toBe("status");
      await page.locator("#finder-q").fill("nothing here");
      await page.waitForFunction(() =>
        document.querySelector("#finder-count")?.textContent?.startsWith("No results"),
      );
      expect(await visible()).toEqual([]);
      expect(seen).toEqual([]);
      // Each row is one target: a click beside its text follows it.
      await page.locator("#finder-q").fill("contact");
      const row = page.locator("li[data-ibx-search]:visible .ibx-block");
      const box = (await row.boundingBox())!;
      await page.mouse.click(box.x + box.width - 8, box.y + box.height / 2);
      await page.waitForURL(`${ORIGIN}/settings/hours`);
      await page.context().close();
    }, 30_000);

    it("the type-ahead's GET is answered by the server without script", async () => {
      const { page } = await open("/settings", { script: false });
      await page.locator("#finder-q").fill("contact");
      await page.locator("#finder-q").press("Enter");
      await page.waitForURL(`${ORIGIN}/settings?q=contact`);
      expect(await page.locator("li[data-ibx-search]:visible").count()).toBe(1);
      expect(await page.textContent("#finder-count")).toBe("1 result");
      await page.context().close();
    }, 30_000);

    for (const theme of ["light", "dark"] as const)
      it(`fits 360 and 1280 px with 44 px targets, axe clean, in ${theme}`, async () => {
        const shots = process.env["IPB_SHOTS"];
        const cases = [360, 1280].flatMap((width) =>
          [false, true].flatMap((workbench) =>
            ["/loans?status=overdue&q=asha", "/settings?q=late"].map((url) => ({
              width,
              workbench,
              url,
            })),
          ),
        );
        const findings = await Promise.all(
          cases.map(async ({ width, workbench, url }) => {
            const { page } = await open(url, { theme, width, workbench, scale: shots ? 2 : 1 });
            const at = `${url} ${width} ${workbench ? "workbench" : "default"}`;
            expect(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
              ),
              `${at}: no sideways scroll`,
            ).toBe(true);
            const small = await page
              .locator(
                ".ibx-filterbar__chip, .ibx-livesearch__input, li[data-ibx-search] .ibx-block",
              )
              .evaluateAll((els) =>
                els
                  .filter((e) => (e as HTMLElement).offsetParent !== null)
                  .map((e) => ({ r: e.getBoundingClientRect(), t: e.textContent }))
                  .filter(({ r }) => r.width < 43.99 || r.height < 43.99)
                  .map(({ r, t }) => `${t} ${r.width}x${r.height}`),
              );
            expect(small, `${at}: targets`).toEqual([]);
            const found = await axeScan(page, { route: at, theme });
            if (shots && engine.name === "chromium") {
              mkdirSync(shots, { recursive: true });
              const name = url.startsWith("/loans") ? "filter-bar" : "type-ahead";
              await page.screenshot({
                path: `${shots}/${name}-${workbench ? "workbench" : "default"}-${theme}-${width}.png`,
                fullPage: width === 360,
                ...(width === 1280 ? { clip: { x: 0, y: 0, width, height: 560 } } : {}),
              });
            }
            await page.context().close();
            return found;
          }),
        );
        expect(formatFindings(findings.flat())).toBe("");
      }, 120_000);
  });
}
