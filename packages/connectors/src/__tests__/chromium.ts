// The Chromium of this machine for the live suites that need a browser, found as the suites of
// `@infrabyx/ui` find it. In CI a missing one fails the case; elsewhere the case is skipped.
import { existsSync, readdirSync } from "node:fs";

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
export function testBrowser(): { exe?: string; ci: boolean } {
  const exe = findChromium();
  return { ...(exe ? { exe } : {}), ci: !!process.env["CI"] };
}
