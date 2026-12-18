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
// It now covers every exported component (owner request PR-FBX-995 (a), 18 Dec 2026): `ui` 1.11.0's
// BusinessDatePicker, a server component, called `displayIso` from its own "use client" module, so
// every page using it answered 500 and only a real App Router render showed it. The pages under
// `next-app/app/all/` render each component of every subpath (`@infrabyx/ui`, `/form`,
// `/date-picker`, `/table`, `/virtual-table`, `/charts`, `/icons`, `/studio`) as a server component
// renders it; each page must answer 200 with nothing in the server's log and hydrate without an
// error, and a coverage check fails, naming them, when a component the built package exports is in
// none of the fixture's `.jsx` files.
// The build and the HTTP checks run everywhere; the browser part where Chromium is installed (CI's
// runners have it). The build takes about a minute on a slow runner, so the hook has five.
import { spawn, type ChildProcess } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

/** The pages rendering every exported component: one per directory of `next-app/app/all/`. */
const ALL_PAGES = readdirSync(join(here, "next-app", "app", "all"), { withFileTypes: true })
  .filter(
    (e) => e.isDirectory() && existsSync(join(here, "next-app", "app", "all", e.name, "page.jsx")),
  )
  .map((e) => `/all/${e.name}`)
  .sort();

/** Every `.jsx` file of the fixture app, as text. */
function fixtureSources(d = join(here, "next-app")): string[] {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? fixtureSources(join(d, e.name))
      : e.name.endsWith(".jsx")
        ? [readFileSync(join(d, e.name), "utf8")]
        : [],
  );
}

/**
 * The components each built entry point exports: its runtime exports whose names start with a
 * capital letter and are functions, leaving out classes (`FieldProblem` in `/studio` is an `Error`,
 * not a component). The entry points are the package's `exports` whose `default` is an `index.js`.
 */
async function exportedComponents(): Promise<Map<string, string[]>> {
  const pkg = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")) as {
    exports: Record<string, string | { default?: string }>;
  };
  const out = new Map<string, string[]>();
  for (const [sub, target] of Object.entries(pkg.exports)) {
    const file = typeof target === "string" ? target : target.default;
    if (!file?.endsWith("index.js")) continue;
    const mod = (await import(pathToFileURL(join(pkgRoot, file)).href)) as Record<string, unknown>;
    const names = Object.entries(mod)
      .filter(
        ([name, value]) =>
          /^[A-Z]/.test(name) &&
          typeof value === "function" &&
          !/^class\b/.test(Function.prototype.toString.call(value)),
      )
      .map(([name]) => name)
      .sort();
    if (names.length > 0)
      out.set(sub === "." ? "@infrabyx/ui" : `@infrabyx/ui${sub.slice(1)}`, names);
  }
  return out;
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

  for (const path of ALL_PAGES)
    describe(`every exported component: ${path} (PR-FBX-995 (a))`, () => {
      it("renders as a server component: 200, no error in the server's log", async () => {
        const before = serverLog.length;
        const res = await fetch(`${base}${path}`);
        const html = await res.text();
        const log = serverLog.slice(before);
        expect(res.status, log).toBe(200);
        expect(log).not.toMatch(/Error|cannot be passed|Attempted to call/i);
        expect(html).toContain("<h1");
      }, 30_000);

      it.skipIf(!exe)(
        "hydrates without an error",
        async () => {
          const page = await browser!.newPage();
          const errors: string[] = [];
          page.on("pageerror", (e) => errors.push(e.message));
          page.on("console", (m) => {
            // The fixture has no favicon; the browser's request for one is not the page's error.
            if (m.type() === "error" && !m.location().url.endsWith("/favicon.ico"))
              errors.push(`${m.text()} ${m.location().url}`);
          });
          const res = await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
          expect(res?.status()).toBe(200);
          await page.waitForFunction(() => document.readyState === "complete");
          expect(errors, path).toEqual([]);
          await page.close();
        },
        60_000,
      );
    });
});

describe("every exported component is in the Next.js app (PR-FBX-995 (a))", () => {
  it("finds the fixture pages", () => {
    expect(ALL_PAGES).toEqual(
      expect.arrayContaining(["/all/charts", "/all/core", "/all/forms", "/all/studio"]),
    );
  });

  it("renders each component the built package exports in a page of `next-app/`", async () => {
    if (!existsSync(join(pkgRoot, "dist", "index.js")))
      throw new Error("build @infrabyx/ui first (turbo runs `build` before `test`)");
    const exported = await exportedComponents();
    // The entry points are read (an empty list would pass the check below for nothing).
    expect(exported.get("@infrabyx/ui")?.length ?? 0).toBeGreaterThanOrEqual(50);
    expect(exported.has("@infrabyx/ui/studio")).toBe(true);
    const text = fixtureSources().join("\n");
    const missing = [...exported].flatMap(([entry, names]) =>
      names.filter((n) => !new RegExp(`<${n}[\\s/>]`).test(text)).map((n) => `${entry}: ${n}`),
    );
    expect(missing, `exported but rendered by no page of next-app/: ${missing.join(", ")}`).toEqual(
      [],
    );
  }, 30_000);
});
