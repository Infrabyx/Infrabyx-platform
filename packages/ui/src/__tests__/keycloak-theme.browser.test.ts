// The theme `infrabyx` for Keycloak's own pages, in a browser (PR-EQ-052; IPB-06-21). The markup and
// the PatternFly rules below are copied from Keycloak 26.8's sign-in template and account page, as
// far as the theme touches them; the live pages are served by Keycloak in the connectors' contract
// test. Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import { themeCss } from "../tokens/index.js";

const dir = new URL("../../../../infra/keycloak/customer-otp/theme/shared/", import.meta.url);
const file = (name: string) => readFileSync(new URL(name, dir), "utf8");
const exe = [
  process.env["IPB_CHROMIUM"],
  chromium.executablePath(),
  "/opt/pw-browsers/chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));

const PATTERNFLY = `
.pf-v5-c-login__main-header { border-top: 4px solid var(--keycloak-card-top-color); }
.pf-v5-c-form-control { --pf-v5-c-form-control--focus--after--BorderBottomWidth: 2px; position: relative; display: grid; }
.pf-v5-c-form-control::after { content: ""; position: absolute; inset: 0; pointer-events: none; border-block-end: var(--pf-v5-c-form-control--after--BorderBottomWidth, 1px) solid var(--pf-v5-c-form-control--after--BorderBottomColor); }
.pf-v5-c-form-control:focus-within { --pf-v5-c-form-control--after--BorderBottomWidth: var(--pf-v5-c-form-control--focus--after--BorderBottomWidth); }
.pf-v5-c-form-control > input { border: none; }
.pf-v5-c-form-control > input:focus { outline-offset: -2px; }
.pf-v5-c-helper-text__item-text { color: var(--pf-v5-c-helper-text__item-text--Color); }`;
const SIGN_IN = `<main class="pf-v5-c-login__main"><div class="pf-v5-c-login__main-header"><h1>Sign in</h1></div>
<div class="pf-v5-c-form__group"><label for="username">User name</label>
<span class="pf-v5-c-form-control pf-m-error"><input id="username" type="text" aria-invalid="true"></span>
<div class="pf-v5-c-helper-text__item pf-m-error"><span class="pf-v5-c-helper-text__item-text pf-m-error" id="err">Invalid user name.</span></div></div></main>`;
const ACCOUNT = `<main><h1>Personal info</h1><div class="pf-v5-c-form__group" id="group"><label class="pf-v5-c-form__label" for="attributes.locale"><span>Select a locale</span></label>
<button type="button" class="pf-v5-c-menu-toggle" id="attributes.locale" aria-label="Select a locale"><span id="value">Choose...</span></button></div></main>`;

let browser: Browser;
async function open(body: string, o: { brand?: string; languages?: unknown } = {}): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const css = `${PATTERNFLY}\n${themeCss("GRP")}\n${o.brand ?? ""}\n${file("infrabyx.css")}`;
  await page.route("http://kc.test/**", (route) =>
    route.request().url().includes("/supportedLocales")
      ? route.fulfill({ json: o.languages ?? [] })
      : route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html lang="en"><head><title>Account</title><style>${css}</style><script type="module">${file("language-field.js")}</script></head><body>${body}</body></html>`,
        }),
  );
  await page.goto("http://kc.test/");
  return page;
}
const style = (page: Page, selector: string, property: string, pseudo?: string) =>
  page
    .locator(selector)
    .evaluate((el, [p, s]) => getComputedStyle(el, s || null).getPropertyValue(p!), [
      property,
      pseudo ?? "",
    ] as const);

describe.skipIf(!exe)("Keycloak's pages in the theme `infrabyx` (PR-EQ-052)", () => {
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: exe! });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  it("names a choice list by its label and by what it shows, also after a choice", async () => {
    const page = await open(ACCOUNT);
    const field = () => page.getByRole("button", { name: /^Select a locale / });
    await field().waitFor();
    expect(await page.getByRole("button", { name: "Select a locale Choose..." }).count()).toBe(1);
    await page.evaluate(() => {
      document.getElementById("value")!.textContent = "English";
    });
    expect(await page.getByRole("button", { name: "Select a locale English" }).count()).toBe(1);
    // The page's script may write its label again.
    await page.evaluate(() =>
      document.getElementById("attributes.locale")!.setAttribute("aria-label", "Select a locale"),
    );
    expect(await page.getByRole("button", { name: "Select a locale English" }).count()).toBe(1);
    const found = await axeScan(page);
    expect(found, formatFindings(found)).toEqual([]);
    await page.context().close();
  }, 60_000);

  it.each([
    { languages: ["en"], shown: false },
    { languages: ["en", "hi"], shown: true },
    { languages: { error: "no" }, shown: true },
  ])(
    "shows the language field: $shown, with $languages",
    async ({ languages, shown }) => {
      const page = await open(ACCOUNT, { languages });
      const read = await page.evaluate(async () =>
        (await fetch(new URL("http://kc.test/realms/r/account/supportedLocales?x=1"))).json(),
      );
      expect(read).toEqual(languages); // the page still reads its own answer
      expect(await page.locator("#group").isVisible()).toBe(shown);
      await page.context().close();
    },
    60_000,
  );

  it("draws one focus line, around the whole box, and no bar on the card", async () => {
    const page = await open(SIGN_IN);
    expect(await style(page, ".pf-v5-c-login__main-header", "border-top-width")).toBe("0px");
    expect(await style(page, ".pf-v5-c-form-control", "outline-style")).toBe("none");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("username");
    expect(await style(page, "#username", "outline-style")).toBe("none");
    expect(await style(page, ".pf-v5-c-form-control", "outline-style")).toBe("solid");
    expect(await style(page, ".pf-v5-c-form-control", "outline-width")).toBe("2px");
    expect(await style(page, ".pf-v5-c-form-control", "border-bottom-width", "::after")).toBe(
      "1px",
    );
    await page.context().close();
  }, 60_000);

  it("writes error text in red, or in the text colour where the product's brand says so", async () => {
    const colour = async (brand?: string) => {
      const page = await open(SIGN_IN, brand ? { brand } : {});
      const found = await style(page, "#err", "color");
      const text = await style(page, "body", "color");
      await page.context().close();
      return found === text ? "text" : found;
    };
    expect(await colour()).toBe("rgb(185, 28, 28)");
    expect(await colour(":root { --kc-error-text: var(--color-text); }")).toBe("text");
  }, 60_000);
});
