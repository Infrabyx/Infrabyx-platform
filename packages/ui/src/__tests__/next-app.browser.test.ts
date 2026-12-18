// The shell inside a Next.js app (PR-FBX-991): `ui` 1.8.0's Create and account menus handed the
// translator (an object with a function) to the client menu, and Next.js refuses a function from a
// server component, so every signed-in staff page answered 500. The other browser tests render with
// `react-dom/server` and hydrate, which accepts functions; only a real App Router render applies
// the rule. This test builds the app in `next-app/` against the built package (`dist`, what a product
// installs), serves it, asks for each page as a server component renders it, then opens the menus in
// Chromium.
// Every server wrapper that hands work to a client component is on the screen (`next-app/screen.jsx`),
// with the default catalogue (`/`), with a translator passed (`/hi`), and with the dialog open
// (`/dialog`).
// The build and the HTTP checks run everywhere; the browser part where Chromium is installed (CI's
// runners have it). The build takes about a minute on a slow runner, so the hook has five.
import { spawn, type ChildProcess } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, "..", "..");
const require = createRequire(import.meta.url);
const pkgDir = (name: string) => dirname(require.resolve(`${name}/package.json`));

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

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => (typeof a === "object" && a ? resolve(a.port) : reject(new Error("no port"))));
    });
  });

/** Runs `next <args>` in `cwd`; resolves with its output, rejects with it on a non-zero exit. */
function next(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [join(pkgDir("next"), "dist/bin/next"), ...args], {
      cwd,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" },
    });
    let out = "";
    p.stdout.on("data", (b: Buffer) => (out += b.toString()));
    p.stderr.on("data", (b: Buffer) => (out += b.toString()));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(out))));
  });
}

const exe = findChromium();
let dir = "";
let server: ChildProcess | undefined;
let serverLog = "";
let base = "";
let browser: Browser | undefined;

describe("the shell inside a Next.js app (PR-FBX-991)", () => {
  beforeAll(async () => {
    if (!existsSync(join(pkgRoot, "dist", "index.js")))
      throw new Error("build @infrabyx/ui first (turbo runs `build` before `test`)");
    dir = mkdtempSync(join(tmpdir(), "ibx-ui-next-"));
    cpSync(join(here, "next-app"), dir, { recursive: true });
    mkdirSync(join(dir, "node_modules", "@infrabyx"), { recursive: true });
    for (const name of ["next", "react", "react-dom"])
      symlinkSync(pkgDir(name), join(dir, "node_modules", name), "dir");
    symlinkSync(pkgRoot, join(dir, "node_modules", "@infrabyx", "ui"), "dir");
    await next(dir, ["build", "--webpack"]);
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = spawn(
      process.execPath,
      [join(pkgDir("next"), "dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"],
      { cwd: dir, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" } },
    );
    server.stdout?.on("data", (b: Buffer) => (serverLog += b.toString()));
    server.stderr?.on("data", (b: Buffer) => (serverLog += b.toString()));
    const until = Date.now() + 60_000;
    for (;;) {
      try {
        await fetch(`${base}/favicon.ico`);
        break;
      } catch {
        if (Date.now() > until) throw new Error(`next start did not answer:\n${serverLog}`);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (exe) browser = await chromium.launch({ executablePath: exe });
  }, 300_000);

  afterAll(async () => {
    await browser?.close();
    server?.kill();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  for (const path of ["/", "/hi", "/dialog"])
    it(`${path} renders as a server component: 200, no error in the server's log`, async () => {
      const before = serverLog.length;
      const res = await fetch(`${base}${path}`);
      const html = await res.text();
      const log = serverLog.slice(before);
      expect(res.status, log).toBe(200);
      expect(log).not.toMatch(/Error|cannot be passed/i);
      expect(html).toContain('id="create-menu-button"');
      expect(html).toContain('id="account-menu-button"');
      expect(html).toContain('id="module-switcher-button"');
    });

  it.skipIf(!exe)(
    "hydrates without an error, and the Create, account and module menus open with their entries",
    async () => {
      for (const path of ["/", "/hi"]) {
        const page = await browser!.newPage();
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (m) => {
          // The fixture has no favicon; the browser's request for one is not the page's error.
          if (m.type() === "error" && !m.location().url.endsWith("/favicon.ico"))
            errors.push(`${m.text()} ${m.location().url}`);
        });
        await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
        for (const [menu, entry] of [
          ["create-menu", "/new/application"],
          ["account-menu", "/me"],
          ["module-switcher", "/home"],
        ] as const) {
          await page.click(`#${menu}-button`);
          await page.waitForSelector(`#${menu}-menu:not([hidden])`);
          // The first entry has focus, as the APG menu button puts it there.
          await page.waitForFunction(
            (href) => document.activeElement?.getAttribute("href") === href,
            entry,
          );
          await page.keyboard.press("Escape");
          await page.waitForSelector(`#${menu}-menu[hidden]`, { state: "attached" });
        }
        // A count inside a menu keeps its hidden text ("(2 items)"), from the catalogue in use.
        const count = await page.textContent("#create-menu-menu .ibx-visually-hidden");
        expect(count).toMatch(/\(\s*\S*2\S*\s.+\)/);
        expect(errors, path).toEqual([]);
        await page.close();
      }
    },
    120_000,
  );
});
