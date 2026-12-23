// The forms defects Equator and Operations Hub filed on 23 Dec 2026 (R1-D-542), in a browser.
// @IPB-06-AT-03: a date typed in part, an empty required date and an empty required card group are
// found by the browser with the page's own words, and the summary's link moves the focus to each;
// the first press of the submit button is never lost when an error line goes away under it.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { COMPONENT_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import { FormGuardsPage } from "./form-guards-page.js";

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
    `<!doctype html><html lang="en-IN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>New request</title><style>${themeCss("OH")}\n${COMPONENT_CSS}</style></head><body><div id="root">${renderToString(<FormGuardsPage />)}</div></body></html>`,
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
const links = (p: Page) =>
  p.evaluate(() =>
    [...document.querySelectorAll("#app-summary:not([hidden]) a")].map(
      (a) => `${a.getAttribute("href")} ${a.textContent}`,
    ),
  );
const send = (p: Page) => p.getByRole("button", { name: "Send" });
const segment = (p: Page, id: string, n = 0) => p.locator(`#${id} [role=spinbutton]`).nth(n);
const fillDate = async (p: Page, id: string, text: string) => {
  await segment(p, id).focus();
  await p.keyboard.type(text);
};
const focused = (p: Page) =>
  p.evaluate(() => {
    const a = document.activeElement as HTMLElement;
    return `${a.closest("[id]:not([id^=react-aria])")?.id}/${a.getAttribute("data-type") ?? a.getAttribute("value") ?? a.tagName}`;
  });
const pickerError = (p: Page, id: string) =>
  p.evaluate(
    (i) =>
      document.getElementById(i)!.closest(".ibx-datepicker")!.querySelector(".ibx-field__error")
        ?.textContent ?? "",
    id,
  );
const fillRest = async (p: Page) => {
  await p.locator("#who").fill("A");
  await fillDate(p, "starts", "24122026");
  await p.locator("#kind").selectOption("a");
  await p.getByText("Plan A").click();
  await p.getByText("Slow").click();
};

describe.skipIf(!exe)("forms defects of 23 Dec 2026 in Chromium (R1-D-542)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./form-guards-client.tsx", import.meta.url))],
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

  it("hydrates without a mismatch, and axe finds nothing before and after a refused submit", async () => {
    const page = await open();
    expect(
      await page.evaluate(
        () => (window as unknown as { hydrationErrors: string[] }).hydrationErrors,
      ),
    ).toEqual([]);
    expect(formatFindings(await axeScan(page))).toBe("");
    await send(page).click();
    expect(formatFindings(await axeScan(page))).toBe("");
    await page.context().close();
  }, 30_000);

  it("@IPB-06-AT-03 lists every empty required field in the page's words and order (PR-OH-20)", async () => {
    const page = await open();
    await send(page).click();
    expect(await posts(page)).toEqual([]);
    expect(await links(page)).toEqual([
      "#who Enter the name",
      "#starts Enter the start date",
      "#kind Choose the kind",
      "#plan Choose a plan",
      "#speed Choose an option",
    ]);
    expect(await pickerError(page, "starts")).toBe("Enter the start date");
    expect(
      await page
        .locator("#plan .ibx-field__error")
        .evaluate((e) => [e.textContent, e.hasAttribute("hidden")]),
    ).toEqual(["Choose a plan", false]);
    // Each fix takes its line out of the summary.
    await page.getByText("Plan A").click();
    await page.getByText("Fast").click();
    await fillDate(page, "starts", "24122026");
    expect(await links(page)).toEqual(["#who Enter the name", "#kind Choose the kind"]);
    await page.context().close();
  });

  it("@IPB-06-AT-03 the summary's link to a date moves the focus to its first part (PR-EQ-020 (1))", async () => {
    const page = await open();
    await send(page).click();
    await page.locator('a[href="#starts"]').click();
    expect(await focused(page)).toBe("starts/day");
    await page.locator('a[href="#plan"]').click();
    expect(await focused(page)).toBe("plan/a");
    await page.context().close();
  });

  it("refuses a date typed in part, optional or not, and posts it once whole or empty (PR-EQ-020 (4))", async () => {
    const page = await open();
    await fillRest(page);
    await fillDate(page, "ends", "3112");
    await page.locator("#who").focus();
    expect(await pickerError(page, "ends")).toBe("Enter the whole date, as DD-MM-YYYY");
    await send(page).click();
    expect(await posts(page)).toEqual([]);
    expect(await links(page)).toEqual(["#ends Enter the whole date, as DD-MM-YYYY"]);
    await segment(page, "ends", 2).focus();
    await page.keyboard.type("2026");
    expect(await links(page)).toEqual([]);
    expect(await pickerError(page, "ends")).toBe("");
    await send(page).click();
    expect((await posts(page)).at(-1)).toContain("ends=2026-12-31");
    // One part cleared from a whole date: the old day is never posted without a word.
    await segment(page, "ends", 0).focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await send(page).click();
    expect(await posts(page)).toHaveLength(1);
    await page.context().close();
  });

  it("posts without the check from a button with formNoValidate (PR-OH-27)", async () => {
    const page = await open();
    await page.locator("#who").focus();
    await page.getByRole("button", { name: "Back" }).click();
    expect(await posts(page)).toHaveLength(1);
    expect(await links(page)).toEqual([]);
    // The other button still checks.
    await send(page).click();
    expect(await posts(page)).toHaveLength(1);
    expect(await links(page)).not.toEqual([]);
    // And a form already refused can still go back.
    await page.getByRole("button", { name: "Back" }).click();
    expect(await posts(page)).toHaveLength(2);
    await page.context().close();
  });

  it("does not lose the first press on the submit button when an error goes away (PR-EQ-026 (2), PR-OH-21)", async () => {
    const page = await open();
    await fillRest(page);
    await page.locator("#who").fill("");
    await send(page).click();
    expect(await links(page)).toEqual(["#who Enter the name"]);
    await page.locator("#who").fill("B");
    const b = (await send(page).boundingBox())!;
    await page.mouse.move(b.x + 5, b.y + 3);
    await page.mouse.down();
    await page.waitForTimeout(120);
    await page.mouse.up();
    await expect.poll(async () => (await posts(page)).length).toBe(1);
    // The field is checked once the press has ended, in a task after the post (form/press.ts).
    await expect.poll(() => links(page)).toEqual([]);
    // Pressed and let go elsewhere: the field is still checked.
    await page.locator("#who").fill("");
    await page.mouse.move(b.x + 5, b.y + 3);
    await send(page).hover();
    await page.mouse.down();
    await page.mouse.move(5, 880);
    await page.mouse.up();
    await expect.poll(() => page.locator("#who").getAttribute("aria-invalid")).toBe("true");
    expect(await posts(page)).toHaveLength(1);
    await page.context().close();
  });

  it("says nothing about struck dates when none can be struck (PR-EQ-020 (3))", async () => {
    const page = await open();
    await page.locator("#ends ~ button, #ends button").first().click();
    expect(await page.locator(".ibx-calendar__legend").textContent()).toBe(
      "Business date 23-12-2026.",
    );
    await page.context().close();
  });

  it("shows a marker that turns when a disclosure opens (PR-EQ-020 (2))", async () => {
    const page = await open();
    const marker = () =>
      page.locator("#more > summary").evaluate((e) => {
        const s = getComputedStyle(e, "::before");
        return { shown: s.content !== "none" && parseFloat(s.width) > 0, turn: s.transform };
      });
    const closed = await marker();
    expect(closed.shown).toBe(true);
    await page.locator("#more > summary").click();
    await page.waitForTimeout(300);
    expect((await marker()).turn).not.toBe(closed.turn);
    await page.context().close();
  });

  it("keeps the date's hint and error on lines of their own (PR-OH-20)", async () => {
    const page = await open();
    await send(page).click();
    const [hint, error] = await page.locator("#starts").evaluate((g) => {
      const f = g.closest(".ibx-datepicker")!;
      return [".ibx-field__hint", ".ibx-field__error"].map((s) =>
        f.querySelector(s)!.getBoundingClientRect().toJSON(),
      );
    });
    expect(error.top).toBeGreaterThanOrEqual(hint.bottom - 1);
    await page.context().close();
  });

  it("skips to the menu button when the navigation is in a closed drawer (PR-OH-15)", async () => {
    for (const [width, to] of [
      [1280, "#navigation"],
      [390, "#sidebar-menu"],
    ] as const) {
      const page = await open(width);
      const shown = await page
        .locator(".ibx-skip__link")
        .evaluateAll((l) =>
          l
            .filter((e) => getComputedStyle(e).display !== "none")
            .map((e) => e.getAttribute("href")),
        );
      expect(shown).toHaveLength(2);
      expect(shown[0]).toBe("#main");
      expect(shown[1]!.startsWith(to)).toBe(true);
      if (width === 390) {
        await page.locator(`a[href="${shown[1]}"]`).focus();
        await page.keyboard.press("Enter");
        expect(await page.evaluate(() => document.activeElement?.className)).toContain(
          "ibx-menubutton",
        );
      }
      await page.context().close();
    }
  });

  it("leaves out the skip link when there is no navigation to skip to (PR-OH-15)", async () => {
    const page = await open();
    await page.locator("#navigation").evaluate((n) => n.replaceChildren());
    expect(
      await page
        .locator('.ibx-skip__link[href="#navigation"]')
        .evaluate((e) => getComputedStyle(e).display),
    ).toBe("none");
    await page.context().close();
  });

  it("keeps a preference's label beside its box on a phone (PR-OH-22 (3))", async () => {
    const page = await open(360);
    const rows = await page.locator(".ibx-notify-prefs__channels .ibx-check").evaluateAll((l) =>
      l.map((e) => {
        const box = e.querySelector("input")!.getBoundingClientRect();
        const label = e.querySelector("label")!.getBoundingClientRect();
        return label.left >= box.right - 1 && label.top < box.bottom;
      }),
    );
    expect(rows).toEqual([true, true, true]);
    await page.context().close();
  });

  it("renders no inline style attribute a stylesheet can carry (PR-OH-18, PR-EQ-022 (2))", () => {
    const html = renderToString(<FormGuardsPage />);
    const styled = html.match(/<[^>]+ style="[^"]*"[^>]*>/g) ?? [];
    // One is left for each picker: the container of React Aria's own hidden date input.
    expect(styled.filter((s) => !s.includes("data-react-aria-prevent-focus"))).toEqual([]);
  });
});
