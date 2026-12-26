// @vitest-environment node
// PR-EQ-036, 037, 042 and 048 in a real browser: sizes, overflow, the scrim, and what works without script.
import { existsSync, readdirSync } from "node:fs";
import type { ReactNode } from "react";
import { chromium, type Browser } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountMenu,
  AppShell,
  ConfirmDialog,
  Header,
  OptionCardGroup,
  SettingsCustomisePage,
  SidebarNav,
  SwitchField,
  TabBar,
  TopBarPanel,
} from "../index.js";
import { COMPONENT_CSS } from "../styles.js";
import { themeCss } from "../tokens/css.js";
import { WORKBENCH_CSS } from "../workbench.js";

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
const page = (el: ReactNode, attrs = "", theme = "light", wb = false) =>
  `<!doctype html><html lang="en-IN" data-theme="${theme}" ${attrs}${wb ? ' data-ibx-style="workbench"' : ""}><head><meta name="viewport" content="width=device-width"><style>${themeCss("FBX")}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body>${renderToStaticMarkup(el)}</body></html>`;

const exe = findChromium();
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ executablePath: exe! });
});
afterAll(() => browser?.close());

const frame = (
  <AppShell
    sidebarDrawer
    drawerFrom="bottom"
    sidebar={
      <SidebarNav
        tree={[
          { id: "a", label: "Cases", href: "/a" },
          { id: "w", label: "Website", href: "https://www.example.org/", newTab: true },
        ]}
      />
    }
    header={
      <Header
        compact
        brand={{ name: "A product with a long name", href: "/" }}
        switcher={
          <AccountMenu
            id="sw"
            name="An organisation whose name is far longer than any phone is wide, in every way"
            sections={[{ id: "s", items: [{ id: "one", label: "One", href: "/1" }] }]}
          />
        }
        account={
          <TopBarPanel
            id="pl"
            label="Places"
            icon={<svg viewBox="0 0 1 1" />}
            action="/p"
            rows={[{ id: "a", title: "North", post: { name: "place", value: "a" } }]}
          />
        }
      />
    }
    footer={null}
    afterFooter={<TabBar items={[{ label: "Home", href: "/" }]} more={{ skipTarget: true }} />}
  >
    <h1>Page</h1>
  </AppShell>
);

describe.skipIf(!exe && !process.env["CI"])("frame, text size and switches in a browser", () => {
  it.each([false, true])(
    "on a phone, More opens the drawer from the bottom, without script (workbench %s)",
    async (wb) => {
      const c = await browser.newContext({
        viewport: { width: 360, height: 700 },
        javaScriptEnabled: true,
      });
      const p = await c.newPage();
      await p.setContent(page(frame, "", "light", wb));
      await p.getByRole("button", { name: "More" }).click();
      const drawer = p.locator("#ibx-sidebar");
      const box = (await drawer.boundingBox())!;
      // It stands on the tab bar, 56 px and its line.
      const bar = (await p.locator(".ibx-tabbar").boundingBox())!;
      expect(Math.abs(box.y + box.height - bar.y)).toBeLessThanOrEqual(1);
      expect(Math.round(box.width)).toBe(360);
      expect(box.y).toBeGreaterThan(100);
      await p.keyboard.press("Escape");
      expect(await drawer.isVisible()).toBe(false);
      await c.close();
    },
  );

  it.each([false, true])(
    "nothing in a compact header runs past a phone's screen (workbench %s)",
    async (wb) => {
      const p = await browser.newPage({ viewport: { width: 320, height: 640 } });
      await p.setContent(page(frame, "", "light", wb));
      await p.evaluate(() =>
        document.querySelectorAll<HTMLElement>("#sw-menu, [role=menu]").forEach((m) => {
          m.hidden = false;
        }),
      );
      await p.locator("#pl > summary").click();
      const right = await p.evaluate(() =>
        [...document.querySelectorAll("header, header *")]
          .filter((e) => !e.closest(".ibx-visually-hidden"))
          .map((e) => e.getBoundingClientRect())
          .reduce((a, r) => Math.max(a, r.right, -r.left), 0),
      );
      expect(right).toBeLessThanOrEqual(320);
      expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await p.close();
    },
  );

  it.each(["light", "dark", "hc_light", "hc_dark"])(
    "the scrim is dark in the %s theme",
    async (theme) => {
      const p = await browser.newPage();
      await p.setContent(page(<dialog className="ibx-dialog">x</dialog>, "", theme));
      const bg = await p.evaluate(() => {
        const d = document.querySelector("dialog")!;
        d.showModal();
        return getComputedStyle(d, "::backdrop").backgroundColor;
      });
      expect(bg).toBe("rgba(0, 0, 0, 0.55)");
      await p.close();
    },
  );

  it.each([false, true])(
    "text size: 150 per cent is one and a half times, and the header wraps (workbench %s)",
    async (wb) => {
      const p = await browser.newPage({ viewport: { width: 360, height: 700 } });
      const at = async (attrs: string) => {
        await p.setContent(page(frame, attrs, "light", wb));
        return p.evaluate(() => ({
          h1: parseFloat(getComputedStyle(document.querySelector("h1")!).fontSize),
          body: parseFloat(getComputedStyle(document.body).fontSize),
          wrap: getComputedStyle(document.querySelector("header")!).flexWrap,
          wide: document.documentElement.scrollWidth,
        }));
      };
      const one = await at("");
      const big = await at('data-text-scale="150"');
      expect(big.h1 / one.h1).toBeCloseTo(1.5, 1);
      expect(big.body / one.body).toBeCloseTo(1.5, 1);
      expect([one.wrap, big.wrap]).toEqual(["nowrap", "wrap"]);
      expect((await at('data-text-scale="200"')).wide).toBeLessThanOrEqual(360);
      await p.close();
    },
  );

  it("a switch shows its state in words and changes without script", async () => {
    const c = await browser.newContext({ javaScriptEnabled: false });
    const p = await c.newPage();
    await p.setContent(page(<SwitchField id="s" label="Hints" helpKey="h" checked={false} />));
    const sw = p.getByRole("switch", { name: "Hints" });
    const word = (w: string) => p.locator(`.ibx-switch__${w}`).isVisible();
    expect([await word("on"), await word("off")]).toEqual([false, true]);
    await sw.press("Space");
    expect(await sw.isChecked()).toBe(true);
    expect([await word("on"), await word("off")]).toEqual([true, false]);
    await c.close();
  });

  it("a wrong word does not post, with script off", async () => {
    const c = await browser.newContext({ javaScriptEnabled: false });
    const p = await c.newPage();
    const posts: string[] = [];
    await p.route("http://localhost/**", (r) => {
      if (r.request().method() === "POST") posts.push(r.request().postData() ?? "");
      return r.fulfill({
        contentType: "text/html",
        body: page(
          <ConfirmDialog
            title="Close?"
            confirmLabel="Close it"
            action="/close"
            cancelHref="/"
            typeWord={{ word: "CLOSE" }}
            children="It cannot be reopened."
          />,
        ),
      });
    });
    await p.goto("http://localhost/");
    const field = p.getByLabel("Type CLOSE to confirm");
    await p.getByRole("button", { name: "Close it" }).click();
    await field.fill("close");
    await p.getByRole("button", { name: "Close it" }).click();
    expect(posts).toEqual([]);
    await field.fill("CLOSE");
    await p.getByRole("button", { name: "Close it" }).click();
    await expect.poll(() => posts).toEqual(["confirm_word=CLOSE"]);
    await c.close();
  });

  it.each([false, true])(
    "pictures fill the card and customise buttons are 44 px in the compact density (workbench %s)",
    async (wb) => {
      const p = await browser.newPage();
      const el = (
        <main>
          <OptionCardGroup
            legend="Layout"
            name="l"
            options={[{ value: "a", label: "Wide", picture: <svg viewBox="0 0 160 90" /> }]}
          />
          <SettingsCustomisePage
            sections={[
              { id: "a", title: "Money" },
              { id: "b", title: "People" },
            ]}
            action="/c"
            backHref="/s"
          />
        </main>
      );
      await p.setContent(page(el, 'data-density="compact"', "light", wb));
      const m = await p.evaluate(() => {
        const card = document.querySelector(".ibx-option")!;
        const cs = getComputedStyle(card);
        return {
          inner: card.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
          pic: card.querySelector(".ibx-option__picture")!.getBoundingClientRect().width,
          small: [...document.querySelectorAll("button")].filter(
            (b) => b.getBoundingClientRect().height < 44,
          ).length,
        };
      });
      expect(Math.abs(m.pic - m.inner)).toBeLessThanOrEqual(1);
      expect(m.small).toBe(0);
      await p.close();
    },
  );
});
