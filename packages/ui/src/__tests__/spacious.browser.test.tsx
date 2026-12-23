// @vitest-environment node
// The third density (PR-EQ-032): larger rows, controls and targets with the text unchanged, on a
// mouse and on touch, and nothing new for a page that does not ask for it.
import { existsSync, readdirSync } from "node:fs";
import { chromium, type Browser } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Button } from "../components/forms.js";
import { DataTable, DensityToggle } from "../components/data.js";
import { ColumnChooser } from "../components/table-views.js";
import { COMPONENT_CSS } from "../styles.js";
import { themeCss } from "../tokens/css.js";
import { WORKBENCH_CSS } from "../workbench.js";

const columns = [{ key: "a", header: "Name", rowHeader: true }];
const body = renderToStaticMarkup(
  <main>
    <DataTable caption="Items" columns={columns} rows={[{ a: "One" }]} />
    <Button>Save</Button>
  </main>,
);
const page = (density: string, wb: boolean) =>
  `<!doctype html><html lang="en-IN" data-theme="light" data-density="${density}"${wb ? ' data-ibx-style="workbench"' : ""}><head><meta name="viewport" content="width=device-width"><style>${themeCss("FBX")}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body>${body}</body></html>`;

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
beforeAll(async () => {
  browser = await chromium.launch({ executablePath: exe! });
});
afterAll(() => browser?.close());

describe.skipIf(!exe && !process.env["CI"])("the spacious density (PR-EQ-032)", () => {
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("workbench %s, touch %s: bigger rows and controls, the same text", async (wb, touch) => {
    const p = await browser.newPage({ hasTouch: touch, isMobile: touch });
    const measure = async (density: string) => {
      await p.setContent(page(density, wb));
      return p.evaluate(() => {
        const row = document.querySelector("tbody tr")!;
        const cell = row.querySelector("th, td")!;
        const button = document.querySelector("button")!;
        return {
          row: row.getBoundingClientRect().height,
          button: button.getBoundingClientRect().height,
          cellText: getComputedStyle(cell).fontSize,
          buttonText: getComputedStyle(button).fontSize,
        };
      });
    };
    const normal = await measure("comfortable");
    const wide = await measure("spacious");
    expect(wide.row).toBeGreaterThanOrEqual(56);
    expect(wide.row).toBeGreaterThan(normal.row);
    expect(wide.button).toBeGreaterThanOrEqual(52);
    expect([wide.cellText, wide.buttonText]).toEqual([normal.cellText, normal.buttonText]);
    await p.close();
  });

  it("is offered only when the product asks for it", () => {
    const links = { current: "comfortable", compactHref: "?d=c", comfortableHref: "?" } as const;
    expect(renderToStaticMarkup(<DensityToggle {...links} />)).not.toContain("Spacious");
    expect(renderToStaticMarkup(<DensityToggle {...links} spaciousHref="?d=s" />)).toContain(
      "Spacious",
    );
    const chooser = { action: "/x", columns };
    expect(renderToStaticMarkup(<ColumnChooser {...chooser} />)).not.toContain("spacious");
    expect(renderToStaticMarkup(<ColumnChooser {...chooser} offerSpacious />)).toContain(
      'value="spacious"',
    );
  });
});
