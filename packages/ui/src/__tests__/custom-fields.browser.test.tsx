// PR-LD-07 (R1-D-614): a tenant's own fields are drawn, checked on the page, posted, and read and checked
// on the server by the same definitions. Runs where Chromium is installed; skipped elsewhere.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright-core";
import { COMPONENT_CSS } from "../index.js";
import { themeCss } from "../tokens/index.js";
import { axeScan, formatFindings } from "@infrabyx/a11y/playwright";
import {
  checkCustomFieldValues,
  readCustomFields,
  type CustomFieldValue,
} from "@infrabyx/contracts/custom-fields";
import { CustomFieldsPage, FIELDS } from "./custom-fields-page.js";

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

type Props = Parameters<typeof CustomFieldsPage>[0];

async function open(props: Props = {}, script = true): Promise<Page> {
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 } })
  ).newPage();
  await page.setContent(
    `<!doctype html><html lang="${props.locale ?? "en-IN"}" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Matter</title><style>${themeCss("OH")}\n${COMPONENT_CSS}</style></head><body><div id="root">${renderToString(<CustomFieldsPage {...props} />)}</div></body></html>`,
  );
  await page.evaluate((p) => {
    const w = window as unknown as { posts: string[]; props: unknown };
    w.posts = [];
    w.props = p;
    document.addEventListener("submit", (e) => {
      if (!e.defaultPrevented)
        w.posts.push(
          new URLSearchParams(new FormData(e.target as HTMLFormElement) as never).toString(),
        );
      e.preventDefault();
    });
  }, props as object);
  if (script) {
    await page.addScriptTag({ content: clientJs });
    await page.evaluate(() => (window as unknown as { hydrated: Promise<void> }).hydrated);
  }
  return page;
}
const posts = (p: Page) => p.evaluate(() => (window as unknown as { posts: string[] }).posts);
const save = (p: Page) => p.getByRole("button", { name: "Save" }).click();
const error = (p: Page, key: string) => p.locator(`#cf-${key}-error`).textContent();

describe.skipIf(!exe)("a tenant's own fields in a form (PR-LD-07)", () => {
  beforeAll(async () => {
    const r = await build({
      entryPoints: [fileURLToPath(new URL("./custom-fields-client.tsx", import.meta.url))],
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

  it("what a person fills in reaches the server as values of the right type", async () => {
    const page = await open();
    expect(
      await page.evaluate(
        () => (window as unknown as { hydrationErrors: string[] }).hydrationErrors,
      ),
    ).toEqual([]);
    expect(await page.locator("#cf-gone").count()).toBe(0);
    await page.fill("#cf-branch_code", "AB1");
    await page.fill("#cf-notes", "one\ntwo");
    await page.fill("#cf-floors", "1,20,000");
    await page.fill("#cf-area", "12.5");
    await page.fill("#cf-visit", "2026-02-28");
    await page.selectOption("#cf-kind", "new");
    await page.getByLabel("Plan").check();
    await page.selectOption("#cf-agreed", "no");
    await save(page);
    const [posted] = await posts(page);
    const r = checkCustomFieldValues(FIELDS, readCustomFields(FIELDS, new URLSearchParams(posted)));
    expect(r.faults).toEqual([]);
    expect(r.values).toEqual({
      branch_code: "AB1",
      notes: "one\ntwo",
      floors: 120000,
      area: 12.5,
      visit: "2026-02-28",
      kind: "new",
      papers: ["plan"],
      agreed: false,
    });
    expect(r.personal).toEqual(["notes"]);
    await page.context().close();
  });

  it("each field says what is wrong before the form is sent", async () => {
    const page = await open();
    await page.fill("#cf-floors", "three");
    await page.fill("#cf-area", "1.2.3");
    await page.fill("#cf-visit", "2025-12-31");
    await save(page);
    expect(await posts(page)).toEqual([]);
    expect(await error(page, "branch_code")).toBe("Fill in this field");
    expect(await error(page, "floors")).toBe("Enter a whole number in digits");
    expect(await error(page, "area")).toBe("Enter a number in digits, like 12.5");
    expect(await error(page, "visit")).toBe("Choose 01-01-2026 or later");
    await page.context().close();
  });

  it("without script the server's answer comes back beside each field, with what was typed", async () => {
    const typed = { branch_code: "ABCDEF", floors: 300000, papers: ["deed"], kind: "withdrawn" };
    const { faults } = checkCustomFieldValues(FIELDS, typed, {
      kind: "withdrawn",
    } as Record<string, CustomFieldValue>);
    const page = await open({ values: typed, faults }, false);
    expect(await page.inputValue("#cf-branch_code")).toBe("ABCDEF");
    expect(await error(page, "branch_code")).toBe("Use 5 characters or fewer");
    expect(await error(page, "floors")).toBe("Enter 2,00,000 or less");
    expect(await page.getByLabel("Deed").isChecked()).toBe(true);
    // An option taken away since stays chosen, so that saving does not lose it.
    expect(await page.inputValue("#cf-kind")).toBe("withdrawn");
    await page.locator('a[href="#cf-floors"]').click();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("cf-floors");
    await page.context().close();
  });

  it("@IPB-06-AT-10 axe finds nothing, in English with errors and in Hindi", async () => {
    const { faults } = checkCustomFieldValues(FIELDS, { visit: "x", papers: ["z"] });
    for (const props of [{ faults }, { locale: "hi-IN" as const }]) {
      const page = await open(props);
      expect(formatFindings(await axeScan(page, { route: "/matters", theme: "light" }))).toBe(
        formatFindings([]),
      );
      if (props.locale) {
        expect(await page.locator("label[for=cf-branch_code]").textContent()).toContain("शाखा कोड");
        expect(await page.locator("#cf-kind").textContent()).toBe("चुनेंनयाOld");
      }
      await page.context().close();
    }
  });
});
