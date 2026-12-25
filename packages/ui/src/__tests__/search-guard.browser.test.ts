// PR-FBX-997 in a browser: the top bar's search and the command palette check the query before it is
// sent (IPB-07-17, IPB-UX-003). The page is served from a test origin, server-rendered and
// hydrated, and every request the page makes is recorded with its body. A protected identifier
// (Aadhaar, VID, PAN, card number), typed and submitted with Enter or the button, is cleared from the
// field, the field's alert says why, and no request carries it; a query too short is not sent and
// stays; a query that passes is POSTed as before. Without script the form posts and the server's
// `globalSearch` refuses first (its own tests, `search.test.ts`).
// Chromium and WebKit where installed; CI's WebKit leg (IPB_REQUIRE_WEBKIT=1) fails rather than skips.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright-core";
import { renderToString } from "react-dom/server";
import { createElement } from "react";
import { COMPONENT_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import { SearchGuardPage } from "./search-guard-page.js";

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
let clientJs = "";

const page_ = () =>
  `<!doctype html><html lang="en-IN" data-theme="light"><head><meta charset="utf-8"><title>Search</title><style>${themeCss("FBX")}\n${COMPONENT_CSS}</style></head><body><div id="root">${renderToString(createElement(SearchGuardPage))}</div><script src="/client.js"></script></body></html>`;

/** Synthetic identifiers of each protected class (the contracts' own test values). */
const REFUSED = [
  { text: "2345 6789 0124", probes: ["2345", "0124", "234567890124"] },
  { text: "loan for 2345-6789-0124", probes: ["2345", "0124"] },
  { text: "9134567890123450", probes: ["9134", "3450"] },
  { text: "pan abcde1234f please", probes: ["abcde1234f", "ABCDE1234F"] },
  { text: "4111 1111 1111 1111", probes: ["4111"] },
] as const;

const FIELDS = [
  { input: "#top-search", error: "#top-search-error", action: "/search/run", submit: "Enter" },
  {
    input: "#palette-query",
    error: "#palette-refusal",
    action: "/search/palette",
    submit: "#palette-form button[type=submit]",
  },
] as const;

beforeAll(async () => {
  const r = await build({
    entryPoints: [fileURLToPath(new URL("./search-guard-client.tsx", import.meta.url))],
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
  describe(`PR-FBX-997: the search fields check the query before it is sent, in ${engine.name}`, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.type.launch(engine.exe ? { executablePath: engine.exe } : {});
    }, 120_000);
    afterAll(async () => {
      await browser?.close();
    }, 60_000);

    /** Opens the page; every request after the page and its script is recorded with its body. */
    async function open(): Promise<{ page: Page; sent: string[] }> {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const sent: string[] = [];
      await page.route(`${ORIGIN}/**`, async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (path === "/" && req.method() === "GET")
          return route.fulfill({ contentType: "text/html", body: page_() });
        if (path === "/client.js")
          return route.fulfill({ contentType: "text/javascript", body: clientJs });
        sent.push(`${req.method()} ${req.url()} ${req.postData() ?? ""}`);
        return route.fulfill({ contentType: "text/html", body: "<!doctype html><p>results</p>" });
      });
      await page.goto(`${ORIGIN}/`, { waitUntil: "load" });
      await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
      expect(
        await page.evaluate(
          () => (window as unknown as { hydrationErrors?: string[] }).hydrationErrors ?? [],
        ),
      ).toEqual([]);
      return { page, sent };
    }

    async function submit(page: Page, field: (typeof FIELDS)[number]) {
      if (field.submit === "Enter") await page.press(field.input, "Enter");
      else await page.click(field.submit);
    }

    for (const field of FIELDS)
      it(`${field.input}: a protected identifier is cleared, explained and never sent`, async () => {
        const { page, sent } = await open();
        for (const { text, probes } of REFUSED) {
          await page.fill(field.input, text);
          await submit(page, field);
          await page.waitForFunction(
            (sel) => (document.querySelector(sel)?.textContent ?? "") !== "",
            field.error,
            { timeout: 5_000 },
          );
          expect(await page.inputValue(field.input)).toBe("");
          expect(await page.textContent(field.error)).toBe("Search by name or reference instead.");
          expect(await page.getAttribute(field.input, "aria-invalid")).toBe("true");
          expect(await page.evaluate(() => document.activeElement?.id)).toBe(field.input.slice(1));
          // Give a stray navigation or fetch time to happen.
          await page.waitForTimeout(150);
          for (const probe of probes)
            expect(
              sent.filter((s) => s.toLowerCase().includes(probe.toLowerCase())),
              text,
            ).toEqual([]);
        }
        expect(sent, "no request at all left the page").toEqual([]);
        expect(page.url()).toBe(`${ORIGIN}/`);
        await page.context().close();
      }, 30_000);

    for (const field of FIELDS)
      it(`${field.input}: a short query is kept and not sent; typing clears the alert; a good query is POSTed`, async () => {
        const { page, sent } = await open();
        await page.fill(field.input, "ab");
        await submit(page, field);
        await page.waitForFunction(
          (sel) => (document.querySelector(sel)?.textContent ?? "") !== "",
          field.error,
          { timeout: 5_000 },
        );
        expect(await page.inputValue(field.input)).toBe("ab");
        expect(await page.textContent(field.error)).toBe("Type at least 3 characters.");
        await page.type(field.input, "c");
        expect(await page.textContent(field.error)).toBe("");
        expect(await page.getAttribute(field.input, "aria-invalid")).toBeNull();
        expect(sent).toEqual([]);

        await page.fill(field.input, "Borrower 12");
        await Promise.all([page.waitForURL(`${ORIGIN}${field.action}`), submit(page, field)]);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatch(new RegExp(`^POST ${ORIGIN}${field.action} `));
        expect(sent[0]).toContain("q=Borrower+12");
        await page.context().close();
      }, 30_000);

    it("a GSTIN with a person's PAN says why it is refused; a company's is sent (PR-LD-31)", async () => {
      const { page, sent } = await open();
      await page.fill("#top-search", "27ABCPE1234F1Z5");
      await page.press("#top-search", "Enter");
      await page.waitForFunction(
        () =>
          /contains a person's PAN/.test(document.querySelector("#top-search-error")!.textContent!),
        undefined,
        { timeout: 5_000 },
      );
      expect(await page.inputValue("#top-search")).toBe("");
      expect(sent).toEqual([]);
      await page.fill("#top-search", "27ABCCE1234F1Z5");
      await Promise.all([
        page.waitForURL(`${ORIGIN}/search/run`),
        page.press("#top-search", "Enter"),
      ]);
      expect(sent).toHaveLength(1);
      await page.context().close();
    }, 30_000);

    it("a product's own form with the shortest length 1 (PR-LD-32)", async () => {
      const { page, sent } = await open();
      const say = async (q: string) => {
        await page.fill("#own-q", q);
        await page.press("#own-q", "Enter");
        await page.waitForFunction(
          () => document.querySelector("#own-error")!.textContent !== "",
          undefined,
          { timeout: 5_000 },
        );
        return page.textContent("#own-error");
      };
      expect(await say("  ")).toBe("Type what you are looking for.");
      expect(await say("2345 6789 0124")).toBe("Search by name or reference instead.");
      expect(sent).toEqual([]);
      await page.fill("#own-q", "PF");
      await Promise.all([page.waitForURL(`${ORIGIN}/search/own`), page.press("#own-q", "Enter")]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("q=PF");
      await page.context().close();
    }, 30_000);
  });
}
