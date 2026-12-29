// What `@infrabyx/ui` ships to the browser (Finbyx PR-FBX-96; IPB-06 performance budgets). ui 1.5.0
// added a client view whose imports reached `@infrabyx/contracts/errors`, so every product page
// carried the error catalogue and `zod` (+32 kB gzipped). This test bundles the built client graph
// as a product's bundler would and fails on growth beyond the allowance in `client-size.json`, on a
// figure left well under its baseline, and on any module outside ui's own dist. It reads `dist`, so
// it runs after `build` (turbo's `test` task depends on it).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build, type Metafile } from "esbuild";
import { describe, expect, it } from "vitest";

const pkg = fileURLToPath(new URL("..", import.meta.url));
const dist = join(pkg, "dist");
const budget = JSON.parse(readFileSync(join(pkg, "client-size.json"), "utf8")) as {
  allowanceBytes: number;
  clientGraph: { gzipBytes: number };
  rootImport: { export: string; gzipBytes: number };
  subpaths: Record<string, { gzipBytes: number; packages: string[] }>;
};

/** Client widgets that ship from their own subpath (R1-D-483 (3)), each with its own baseline. */
const SUBPATHS = Object.keys(budget.subpaths);

const USE_CLIENT = /^(?:\s*\/\/[^\n]*\n)*\s*["']use client["']/;

function distModules(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return distModules(p);
    return e.name.endsWith(".js") ? [p] : [];
  });
}

async function bundle(contents: string): Promise<{ gzip: number; inputs: string[] }> {
  const r = await build({
    stdin: { contents, resolveDir: pkg, loader: "js" },
    bundle: true,
    write: false,
    minify: true,
    format: "esm",
    platform: "browser",
    metafile: true,
    external: ["react", "react-dom", "react/jsx-runtime"],
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const out = r.outputFiles[0]!.contents;
  const meta: Metafile = r.metafile;
  const inputs = Object.keys(Object.values(meta.outputs)[0]!.inputs).filter((i) => i !== "<stdin>");
  return { gzip: gzipSync(out, { level: 9 }).length, inputs };
}

const outsideDist = (inputs: string[]) =>
  inputs.filter((i) => relative(dist, join(pkg, i)).startsWith(".."));

/**
 * The only modules outside ui's dist a root client view may reach: the protected-identifier check
 * the search fields repeat in the browser before a query is sent (PR-FBX-997; IPB-07-17). Plain
 * functions with no imports beyond each other: no error catalogue, no zod.
 */
const CLIENT_CONTRACTS = ["contracts/dist/search-refusal.js", "contracts/dist/aadhaar.js"];
const notAllowed = (inputs: string[]) =>
  outsideDist(inputs).filter((i) => !CLIENT_CONTRACTS.some((c) => i.endsWith(`/${c}`)));

/** The npm package an input outside dist belongs to ("@scope/name" or "name"). */
const packageOf = (input: string) => {
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*node_modules\/)/.exec(input);
  return m ? m[1]! : input;
};
const inSubpath = (f: string) =>
  SUBPATHS.some((s) => relative(join(dist, s), f).split("/")[0] !== "..");

function withinBudget(name: string, actual: number, baseline: number) {
  const { allowanceBytes } = budget;
  expect(
    actual,
    `${name}: ${actual} B gzipped, baseline ${baseline} B; more than ${allowanceBytes} B over it. ` +
      "Keep the growth out of the client graph, or raise the baseline in client-size.json with a reason.",
  ).toBeLessThanOrEqual(baseline + allowanceBytes);
  expect(
    actual,
    `${name}: ${actual} B gzipped, more than ${allowanceBytes} B under its baseline ${baseline} B; ` +
      "lower the baseline in client-size.json.",
  ).toBeGreaterThanOrEqual(baseline - allowanceBytes);
}

describe("PR-FBX-96: what ui ships to the browser (IPB-06 performance budgets)", () => {
  if (!existsSync(join(dist, "index.js")))
    throw new Error("client-size.test.ts reads dist: run `pnpm build` in packages/ui first");

  const allClient = distModules(dist).filter((f) => USE_CLIENT.test(readFileSync(f, "utf8")));
  const client = allClient.filter((f) => !inSubpath(f));

  it("finds the client views", () => {
    expect(client.map((f) => relative(dist, f)).sort()).toEqual([
      "components/data-grid.js",
      "components/feedback-client.js",
      "components/link-menu.js",
      "components/live-search-client.js",
      "components/nav-client.js",
      "components/overlay-client.js",
      "components/search-guard.js",
      "components/settings-filter.js",
      "components/tab-line.js",
      "components/upload-client.js",
    ]);
  });

  it("keeps the client graph to ui's own code, within its baseline", async () => {
    const { gzip, inputs } = await bundle(
      client.map((f) => `export * from ${JSON.stringify(f)};`).join("\n"),
    );
    expect(
      notAllowed(inputs),
      "client views must not reach contracts (beyond the search check) or zod",
    ).toEqual([]);
    withinBudget("client graph", gzip, budget.clientGraph.gzipBytes);
  });

  it("keeps the subpaths out of the root export", () => {
    const root = readFileSync(join(dist, "index.js"), "utf8");
    for (const sub of SUBPATHS) expect(root).not.toContain(`./${sub}/`);
  });

  for (const sub of SUBPATHS)
    it(`keeps @infrabyx/ui/${sub} to its approved packages, within its baseline`, async () => {
      const views = allClient.filter((f) => relative(join(dist, sub), f).split("/")[0] !== "..");
      expect(views.length, `${sub} has a client view`).toBeGreaterThan(0);
      const { gzip, inputs } = await bundle(
        views.map((f) => `export * from ${JSON.stringify(f)};`).join("\n"),
      );
      const outside = [...new Set(outsideDist(inputs).map(packageOf))].sort();
      expect(
        outside.filter((p) => !budget.subpaths[sub]!.packages.includes(p)),
        `${sub} may reach only the packages approved for it (R1-D-484)`,
      ).toEqual([]);
      withinBudget(`@infrabyx/ui/${sub}`, gzip, budget.subpaths[sub]!.gzipBytes);
    });

  it("lets a client file import one name from the root without the rest (sideEffects)", async () => {
    const { gzip, inputs } = await bundle(
      `export { ${budget.rootImport.export} } from ${JSON.stringify(join(dist, "index.js"))};`,
    );
    expect(outsideDist(inputs), "the root import must tree-shake contracts and zod away").toEqual(
      [],
    );
    withinBudget(`root import of ${budget.rootImport.export}`, gzip, budget.rootImport.gzipBytes);
  });
});
