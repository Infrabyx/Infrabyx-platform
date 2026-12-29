// Every package that our code loads is listed by whoever loads it (PR-OH-47, R1-D-713).
//
// pnpm links every installed package into `node_modules/.pnpm/node_modules`, so a library that asks
// for a package it does not list still finds it here, and so does a flat npm install. In the image
// of a product it is not there, and the service stops at its start. This check takes that help away:
// a bare name is found only beside the package that asks for it, or in the packages it lists.
//
//   node scripts/listed-packages.mjs            after `pnpm build`
//   node --import ./scripts/listed-packages.mjs … the rule alone, for one program
import { spawn } from "node:child_process";
import { existsSync, globSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { builtinModules, registerHooks } from "node:module";
import { availableParallelism } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const nodes = new Set(builtinModules);

/** The name of the package in a bare specifier; null for a path, a URL, `#name` or Node's own. */
export function packageOf(specifier) {
  if (/^(\.{0,2}\/|\.{1,2}$|#|[a-z][a-z0-9+.-]*:)/i.test(specifier)) return null;
  const name = specifier.split("/", specifier.startsWith("@") ? 2 : 1).join("/");
  return nodes.has(specifier) || nodes.has(name) ? null : name;
}

/** Whether the file finds the package without the folder into which pnpm links everything. */
export function finds(file, name) {
  let own = null;
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    if (basename(dir) !== "node_modules" && !dir.endsWith("/node_modules/.pnpm")) {
      const at = join(dir, "node_modules", name);
      if (existsSync(at)) return true;
    }
    // A package may load itself by its name.
    own ??= existsSync(join(dir, "package.json"))
      ? (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name ?? null)
      : null;
    if (own === name) return true;
    // Beyond our own package stands the workspace, whose packages a product does not have.
    if (dirname(dir) === join(root, "packages") || dirname(dir) === dir || dir === root)
      return false;
  }
}

function strict() {
  registerHooks({
    resolve(specifier, context, next) {
      const name = packageOf(specifier);
      if (name && context.parentURL?.startsWith("file:")) {
        const from = realpathSync(fileURLToPath(context.parentURL));
        if (!finds(from, name)) {
          const e = new Error(`Cannot find module '${name}': ${from} does not list it`);
          e.code = context.conditions?.includes("import")
            ? "ERR_MODULE_NOT_FOUND"
            : "MODULE_NOT_FOUND";
          throw e;
        }
      }
      return next(specifier, context);
    },
  });
}

const targetOf = (v) =>
  typeof v === "string" ? v : v && typeof v === "object" ? (v.import ?? v.node ?? v.default) : null;

/** The JavaScript files that a package exports. */
export function exportedFiles(dir, pkg) {
  const targets = Object.values(pkg.exports ?? { ".": pkg.main ?? "./index.js" })
    .map(targetOf)
    .filter((t) => typeof t === "string" && /\.(m?js|cjs)$/.test(t));
  const found = targets.flatMap((t) => (t.includes("*") ? globSync(t, { cwd: dir }) : [t]));
  return [...new Set(found.map((t) => join(dir, t)))];
}

/** What our own files load inside a function, `import("x")` or `require("x")`: once per name. */
export function loadedLater(files) {
  const seen = new Map();
  for (const file of files)
    for (const [, spec] of readFileSync(file, "utf8").matchAll(
      /\b(?:import|require)\(\s*["']([^"'\n]+)["']\s*\)/g,
    ))
      if (packageOf(spec) && !seen.has(spec)) seen.set(spec, { file, spec });
  return [...seen.values()];
}

async function main() {
  const jobs = readdirSync(join(root, "packages")).flatMap((d) => {
    const dir = join(root, "packages", d);
    if (!existsSync(join(dir, "package.json"))) return [];
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (pkg.private) return [];
    const dist = globSync("dist/**/*.js", { cwd: dir }).map((f) => join(dir, f));
    return [
      ...exportedFiles(dir, pkg).map((file) => ({ dir, file, spec: pathToFileURL(file).href })),
      ...loadedLater(dist),
    ].map((j) => ({ ...j, dir, name: pkg.name }));
  });
  const failed = [];
  const load = ({ dir, file, spec, name }) =>
    new Promise((done) => {
      const code = `const { createRequire } = await import("node:module");
        const [file, spec] = ${JSON.stringify([file, spec])};
        if (spec.startsWith("file:")) await import(spec);
        else await import(createRequire(file).resolve(spec)).catch((e) => {
          if (e.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw e;
        });
        process.exit(0);`;
      const p = spawn(
        process.execPath,
        ["--import", import.meta.filename, "--input-type=module", "-e", code],
        {
          cwd: dir,
          stdio: ["ignore", "ignore", "pipe"],
          env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" },
          timeout: 60_000,
        },
      );
      let err = "";
      p.stderr.on("data", (b) => (err += b));
      p.on("close", (status) => {
        if (status !== 0)
          failed.push(
            `${name} ${file.slice(dir.length + 1)}: ${/^\S*Error\b.*/m.exec(err)?.[0] ?? err.slice(0, 300)}`,
          );
        done();
      });
    });
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: availableParallelism() }, async () => {
      for (let j = queue.shift(); j; j = queue.shift()) await load(j);
    }),
  );
  for (const f of failed.sort()) console.error(`listed-packages: ${f}`);
  console.log(`listed-packages: ${jobs.length} exports and later loads, ${failed.length} failed`);
  if (!jobs.length || failed.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await main();
else if (process.execArgv.some((a) => a.endsWith(basename(import.meta.filename)))) strict();
