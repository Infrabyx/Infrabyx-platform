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
};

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

  const client = distModules(dist).filter((f) => USE_CLIENT.test(readFileSync(f, "utf8")));

  it("finds the client views", () => {
    expect(client.map((f) => relative(dist, f)).sort()).toEqual([
      "components/data-grid.js",
      "components/link-menu.js",
      "components/nav-client.js",
    ]);
  });

  it("keeps the client graph to ui's own code, within its baseline", async () => {
    const { gzip, inputs } = await bundle(
      client.map((f) => `export * from ${JSON.stringify(f)};`).join("\n"),
    );
    expect(outsideDist(inputs), "client views must not reach contracts or zod").toEqual([]);
    withinBudget("client graph", gzip, budget.clientGraph.gzipBytes);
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
