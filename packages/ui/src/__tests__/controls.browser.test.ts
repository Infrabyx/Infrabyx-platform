// The R2b form controls in a browser (R1-D-487; FinbyxCl PR-FBX-988 R2b), server-rendered and
// hydrated, in the default and workbench styles, light, dark, hc_light and hc_dark, for two
// products' token packs.
// @IPB-06-AT-10: axe (WCAG 2.2 AA) finds nothing, with the error summary shown and the calendar
// open; no horizontal page scroll at 1280, 1440 and 390 px.
// @IPB-06-AT-03 (errors identified and described, SC 3.3.1, 3.3.3): a changed field is checked
// when left and its error line filled and linked; an untouched field is not; submit with errors
// posts nothing, lists each error as a link in the summary and moves focus there; the server's
// summary gets focus on load; nothing typed is cleared.
// Also: the amount field's words and its formatting on blur; the date picker's DD-MM-YYYY entry,
// its ISO value, the struck non-business days, the business date, Esc returning focus; the info
// popover opening on click, closing on Esc with focus back on its button; a button with a reason
// stays focusable and posts nothing; under a strict CSP (no style attributes) the native date
// input React Aria adds stays hidden.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { controlsDocument } from "./controls-doc.js";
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

async function open(o: {
  product?: Product;
  theme?: (typeof THEMES)[number];
  style?: (typeof STYLES)[number];
  width?: number;
  serverErrors?: boolean;
  groups?: boolean;
  strictCsp?: boolean;
}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.setContent(
    controlsDocument({
      product: o.product ?? "FBX",
      theme: o.theme ?? "light",
      style: o.style ?? "workbench",
      ...(o.serverErrors ? { serverErrors: true } : {}),
      ...(o.groups ? { groups: true } : {}),
      ...(o.strictCsp ? { strictCsp: true } : {}),
    }),
    { waitUntil: "load" },
  );
  // Record a post instead of leaving the page.
  await page.evaluate(() => {
    const w = window as unknown as { posts: number };
    w.posts = 0;
    document.addEventListener("submit", (e) => {
      if (!e.defaultPrevented) w.posts += 1;
      e.preventDefault();
    });
  });
  // IPB_REACT_DEV=1 bundles React's development build and prints its diagnostics.
  if (process.env["IPB_REACT_DEV"]) page.on("console", (m) => console.log(m.text().slice(0, 4000)));
  await page.addScriptTag({ content: clientJs });
  await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
  return page;
}

const posts = (page: Page) => page.evaluate(() => (window as unknown as { posts: number }).posts);
const active = (page: Page) => page.evaluate(() => document.activeElement?.id ?? "");
const errorLine = (page: Page, id: string) =>
  page.evaluate((i) => {
    const line = document.getElementById(`${i}-error`)!;
    const input = document.getElementById(i)!;
    return {
      text: line.hidden ? "" : line.textContent,
      invalid: input.getAttribute("aria-invalid"),
      described: (input.getAttribute("aria-describedby") ?? "").split(" ").includes(`${i}-error`),
    };
  }, id);
const summary = (page: Page) =>
  page.evaluate(() => {
    const s = document.getElementById("app-summary")!;
    return {
      shown: !s.hidden,
      links: [...s.querySelectorAll("a")].map((a) => `${a.getAttribute("href")} ${a.textContent}`),
    };
  });

describe.skipIf(!exe)("R2b form controls in Chromium (R1-D-487)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./controls-client.tsx", import.meta.url))],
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

  it("hydrates the server markup without a mismatch", async () => {
    for (const serverErrors of [false, true]) {
      const page = await open({ serverErrors });
      expect(
        await page.evaluate(
          () => (window as unknown as { hydrationErrors?: string[] }).hydrationErrors ?? [],
        ),
      ).toEqual([]);
      await page.context().close();
    }
    // Under React's development build; slower runners need more than the default 10 s.
  }, 60_000);

  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`@IPB-06-AT-10 ${product} ${theme}: axe finds nothing, both styles, with errors and the calendar open`, async () => {
        const findings = [];
        for (const style of STYLES) {
          const page = await open({ product, theme, style, serverErrors: true });
          findings.push(...(await axeScan(page, { route: `/${style}#errors`, theme })));
          await page.click(".ibx-datepicker__button");
          await page.waitForSelector(".ibx-calendar");
          findings.push(...(await axeScan(page, { route: `/${style}#calendar`, theme })));
          await page.keyboard.press("Escape");
          await page.click(".ibx-info__button");
          findings.push(...(await axeScan(page, { route: `/${style}#info`, theme })));
          await page.context().close();
        }
        expect(formatFindings(findings)).toBe("");
      }, 180_000);

  it("@IPB-06-AT-03 checks a changed field on leaving it, never an untouched one, and clears a fixed one", async () => {
    const page = await open({});
    await page.focus("#borrower");
    await page.keyboard.press("Tab");
    expect(await errorLine(page, "borrower")).toEqual({
      text: "",
      invalid: null,
      described: false,
    });
    await page.fill("#pan", "ABCDE12");
    await page.keyboard.press("Tab");
    expect(await errorLine(page, "pan")).toEqual({
      text: "Enter the PAN as 5 letters, 4 digits and 1 letter",
      invalid: "true",
      described: true,
    });
    expect(await page.inputValue("#pan")).toBe("ABCDE12");
    await page.fill("#pan", "ABCDE1234F");
    await page.keyboard.press("Tab");
    expect(await errorLine(page, "pan")).toEqual({ text: "", invalid: null, described: false });
    // The hint stays linked throughout.
    expect(await page.getAttribute("#pan", "aria-describedby")).toBe("pan-hint");
    await page.context().close();
  });

  it("@IPB-06-AT-03 refuses a submit with errors: summary of links, focus on it, nothing cleared", async () => {
    const page = await open({});
    await page.fill("#pan", "bad");
    await page.fill("#amount", "12.345");
    await page.click('button[type="submit"]');
    expect(await posts(page)).toBe(0);
    expect(await summary(page)).toEqual({
      shown: true,
      links: [
        "#borrower Enter the borrower's name",
        "#pan Enter the PAN as 5 letters, 4 digits and 1 letter",
        "#amount Enter paise as two digits at most, like 5,00,000.50",
      ],
    });
    expect(await active(page)).toBe("app-summary");
    expect(await page.inputValue("#pan")).toBe("bad");
    expect(await page.inputValue("#amount")).toBe("12.345");
    // A link takes the person to the field.
    await page.click('#app-summary a[href="#pan"]');
    expect(await active(page)).toBe("pan");
    // Fixing a field takes it off the summary when it is left.
    await page.fill("#pan", "ABCDE1234F");
    await page.keyboard.press("Tab");
    expect((await summary(page)).links).not.toContain(
      "#pan Enter the PAN as 5 letters, 4 digits and 1 letter",
    );
    // All fixed: the form posts.
    await page.fill("#borrower", "A Sample");
    await page.fill("#amount", "5,00,000");
    await page.click('button[type="submit"]');
    expect(await posts(page)).toBe(1);
    await page.context().close();
  });

  it("@IPB-06-AT-03 focuses the server's summary on load, with the typed amount kept", async () => {
    const page = await open({ serverErrors: true });
    expect(await active(page)).toBe("app-summary");
    expect((await summary(page)).links[0]).toBe("#borrower Enter the borrower's name");
    expect(await page.inputValue("#amount")).toBe("5,00,0x");
    expect(await errorLine(page, "amount")).toMatchObject({ invalid: "true", described: true });
    await page.context().close();
  });

  it("writes the amount in words as it is typed and formats it on leaving, never while typing", async () => {
    const page = await open({});
    const words = () => page.textContent("#amount-words");
    expect(await words()).toBe("Rupees five lakh only");
    await page.fill("#amount", "");
    await page.type("#amount", "1250000.5");
    expect(await page.inputValue("#amount")).toBe("1250000.5");
    expect(await words()).toBe("Rupees twelve lakh fifty thousand and fifty paise only");
    await page.keyboard.press("Tab");
    expect(await page.inputValue("#amount")).toBe("12,50,000.50");
    // Out of bounds: the minimum is ₹100.00.
    await page.fill("#amount", "99");
    await page.keyboard.press("Tab");
    expect((await errorLine(page, "amount")).text).toBe("Enter ₹100.00 or more");
    await page.context().close();
  });

  it("takes a typed DD-MM-YYYY date, posts it as ISO and refuses a non-business day", async () => {
    const page = await open({});
    const hidden = () => page.inputValue('input[type="hidden"][name="value-date"]');
    expect(await hidden()).toBe("2026-11-27");
    const day = page.locator('.ibx-datepicker__segment[data-type="day"]');
    await day.click();
    await page.keyboard.type("25112026");
    expect(await hidden()).toBe("2026-11-25");
    const text = await page.locator(".ibx-datepicker__input").innerText();
    expect(text.replace(/\s/g, "")).toBe("25-11-2026");
    // A Sunday (weekly off) and a listed holiday are refused with the date in the message.
    await day.click();
    await page.keyboard.type("29");
    await page.keyboard.press("Tab");
    expect(await page.locator(".ibx-datepicker .ibx-field__error").innerText()).toBe(
      "29-11-2026 is not a business day. Choose another date",
    );
    await page.context().close();
  });

  it("opens the calendar on the business date's month: struck days, the business date, Esc returns focus", async () => {
    const page = await open({ style: "workbench" });
    await page.click(".ibx-datepicker__button");
    await page.waitForSelector(".ibx-calendar");
    expect(await page.textContent(".ibx-calendar__title")).toBe("November 2026");
    const cells = await page.$$eval(".ibx-calendar__cell", (els) =>
      els
        .filter((e) => !e.hasAttribute("data-outside-month"))
        .map((e) => ({
          day: e.textContent,
          struck: getComputedStyle(e).textDecorationLine.includes("line-through"),
          business: e.classList.contains("ibx-calendar__cell--business"),
        })),
    );
    expect(cells.filter((c) => c.struck).map((c) => c.day)).toEqual([
      "1",
      "8",
      "15",
      "22",
      "24",
      "29",
    ]);
    expect(cells.filter((c) => c.business).map((c) => c.day)).toEqual(["30"]);
    expect(await page.textContent(".ibx-calendar__legend")).toBe(
      "Struck dates are non-business days. Business date 30-11-2026.",
    );
    // Weeks start on Monday.
    expect(await page.$$eval(".ibx-calendar__grid th", (th) => th[0]!.textContent)).toMatch(/^M/);
    // React Aria (react-aria 3.54.0, `FocusScope`'s `useRestoreFocus`) gives focus back to the
    // button in the animation frame after the calendar is removed, not as it is removed. On a busy
    // runner that frame came after the check, which read `body` (main after #662, 18 Dec 2026).
    // The next frame is held back here, as a busy runner holds it, and the test waits for focus to
    // arrive: the order is fixed, not left to the runner's speed.
    await page.evaluate(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => raf((t) => setTimeout(() => cb(t), 300));
    });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".ibx-calendar", { state: "detached" });
    expect(
      await page.evaluate(() => document.activeElement === document.body),
      "focus is given back after the calendar is removed",
    ).toBe(true);
    await page.waitForFunction(
      () => document.activeElement?.classList.contains("ibx-datepicker__button"),
      undefined,
      { timeout: 5_000 },
    );
    await page.context().close();
  });

  it("gives the calendar button at least 44 x 44 px in every style and density, the field keeping its height (PR-FBX-995 (b))", async () => {
    for (const style of STYLES) {
      for (const width of [1280, 390]) {
        const page = await open({ style, width });
        for (const density of ["comfortable", "compact"]) {
          const m = await page.evaluate((d) => {
            document.documentElement.dataset["density"] = d;
            const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
            const b = box(".ibx-datepicker__button");
            const g = box(".ibx-datepicker__group");
            return {
              button: { w: b.width, h: b.height },
              group: g.height,
              inside:
                b.top >= g.top - 0.5 && b.bottom <= g.bottom + 0.5 && b.right <= g.right + 0.5,
              amount: box("#amount").height,
            };
          }, density);
          const at = `${style} ${width} ${density}`;
          expect(m.button.w, at).toBeGreaterThanOrEqual(44);
          expect(m.button.h, at).toBeGreaterThanOrEqual(44);
          expect(m.inside, at).toBe(true);
          // Comfortable fields are 44 px, so the date field stays level with the amount beside it.
          if (density === "comfortable") expect(Math.round(m.group), at).toBe(Math.round(m.amount));
        }
        await page.context().close();
      }
    }
  }, 60_000);

  it("opens the info popover on click below its button; Esc closes it and focus returns", async () => {
    const page = await open({});
    await page.click(".ibx-info__button");
    const pop = page.locator(".ibx-info__popover");
    expect(await pop.isVisible()).toBe(true);
    const [b, p] = await Promise.all([
      page.locator(".ibx-info__button").boundingBox(),
      pop.boundingBox(),
    ]);
    expect(p!.y).toBeGreaterThanOrEqual(b!.y + b!.height - 1);
    expect(Math.abs(p!.x - b!.x)).toBeLessThan(400);
    await page.keyboard.press("Escape");
    expect(await pop.isVisible()).toBe(false);
    expect(
      await page.evaluate(() => document.activeElement?.classList.contains("ibx-info__button")),
    ).toBe(true);
    await page.context().close();
  });

  it("keeps a button with a reason focusable, says why, and posts nothing", async () => {
    const page = await open({});
    const approve = page.getByRole("button", { name: "Approve" });
    await approve.focus();
    expect(await approve.evaluate((e) => e === document.activeElement)).toBe(true);
    expect(
      await approve.evaluate(
        (e) => document.getElementById(e.getAttribute("aria-describedby")!)!.textContent,
      ),
    ).toContain("A different user must check it.");
    // Playwright waits for an aria-disabled control to become enabled; a person's click does not.
    await approve.click({ force: true });
    expect(await posts(page)).toBe(0);
    expect(await page.getAttribute(".ibx-button--loading", "aria-busy")).toBe("true");
    await page.context().close();
  });

  it("PR-FBX-1001 (a) treats a radio or checkbox group as one field: a choice clears its error everywhere", async () => {
    const page = await open({ groups: true });
    const group = (name: string) =>
      page.evaluate((n) => {
        const inputs = [...document.querySelectorAll<HTMLInputElement>(`input[name="${n}"]`)];
        const set = inputs[0]!.closest("fieldset")!;
        const line = set.querySelector<HTMLElement>(".ibx-field__error");
        return {
          look: set.classList.contains("ibx-options--error"),
          line: !!line && !line.hidden && line.getClientRects().length > 0,
          invalid: inputs.filter((i) => i.getAttribute("aria-invalid") === "true").length,
          describedByLine: (set.getAttribute("aria-describedby") ?? "")
            .split(" ")
            .includes(line?.id ?? "?"),
          hint: !!set.getAttribute("aria-describedby"),
        };
      }, name);
    const shown = { look: true, line: true, invalid: 2, describedByLine: true, hint: true };
    const clear = { look: false, line: false, invalid: 0, describedByLine: false, hint: false };
    for (const n of ["repay", "channels", "plan-code"]) expect(await group(n), n).toEqual(shown);
    const all = [
      "#repay-field Choose how to pay",
      "#channels Choose at least one channel",
      "#plan Choose a plan",
    ];
    expect((await summary(page)).links).toEqual(all);

    // The summary's link takes the person to the group's first choice, whatever the error names.
    for (const [link, name] of [
      ["#repay-field", "repay"],
      ["#channels", "channels"],
      ["#plan", "plan-code"],
    ] as const) {
      await page.click(`#app-summary a[href="${link}"]`);
      expect(
        await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name),
      ).toBe(name);
    }
    // Leaving the group without a choice clears nothing.
    await page.focus("#mobile");
    expect((await summary(page)).links).toEqual(all);

    // A choice clears that group only: the summary's entry, the line, the look, aria-invalid. Its
    // hint stays described.
    await page.check('input[name="repay"][value="part"]');
    expect(await group("repay")).toEqual({ ...clear, hint: true });
    expect((await summary(page)).links).toEqual(all.slice(1));
    expect(await group("channels")).toEqual(shown);
    await page.check('input[name="channels"][value="email"]');
    expect(await group("channels")).toEqual(clear);
    await page.check('input[name="plan-code"][value="b"]');
    expect(await group("plan-code")).toEqual(clear);
    expect(await summary(page)).toEqual({ shown: false, links: [] });
    await page.context().close();
  });

  it("PR-FBX-1001 (b) keeps the date format on one line at 390 and 360 px, in both styles", async () => {
    for (const style of STYLES)
      for (const width of [390, 360]) {
        const page = await open({ style, width });
        const lines = await page.evaluate(() => {
          const span = [...document.querySelectorAll(".ibx-datepicker .ibx-nowrap")].at(-1);
          return { text: span?.textContent, lines: span?.getClientRects().length };
        });
        expect(lines, `${style} ${width}`).toEqual({ text: "DD-MM-YYYY, IST", lines: 1 });
        await page.context().close();
      }
  });

  it("PR-FBX-983 puts Field's prefix beside the input, 44 px high, axe clean, posting only the number", async () => {
    for (const style of STYLES) {
      const page = await open({ style, width: 360, groups: true });
      const box = await page.evaluate(() => {
        const i = document.getElementById("mobile")!.getBoundingClientRect();
        const p = document.querySelector(".ibx-field__prefix")!.getBoundingClientRect();
        return { gap: i.left - p.right, h: i.height, ph: p.height };
      });
      expect(Math.abs(box.gap)).toBeLessThanOrEqual(1);
      expect(box.h).toBeGreaterThanOrEqual(44);
      expect(Math.abs(box.h - box.ph)).toBeLessThanOrEqual(1);
      await page.fill("#mobile", "9000000001");
      expect(
        await page.evaluate(() =>
          new FormData(document.getElementById("app") as HTMLFormElement).get("mobile"),
        ),
      ).toBe("9000000001");
      const findings = await axeScan(page, { route: `/${style}#prefix`, theme: "light" });
      expect(findings, formatFindings(findings)).toEqual([]);
      await page.context().close();
    }
  });

  it("keeps React Aria's native date input hidden under a strict CSP", async () => {
    const page = await open({ strictCsp: true });
    const box = await page
      .locator(".ibx-datepicker-wrap > [data-react-aria-prevent-focus]")
      .boundingBox();
    expect(box === null || (box.width <= 1 && box.height <= 1), JSON.stringify(box)).toBe(true);
    await page.context().close();
  });

  it("has no sideways page scroll at 1280, 1440 and 390 px, with errors shown", async () => {
    for (const style of STYLES)
      for (const width of [1280, 1440, 390]) {
        const page = await open({ style, width, serverErrors: true });
        const { scroll, client } = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }));
        expect(scroll, `${style} ${width}`).toBeLessThanOrEqual(client);
        await page.context().close();
      }
  }, 120_000);
});
