// What `infrabyx-restore-drill` and `infrabyx-crowd` share: they take one JavaScript file whose default
// export is the plan, or a function that gives it, so that addresses and stores come from the product's own
// code and never from the command line.
import { realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export interface PlanCli<T> {
  name: string;
  help: string;
  run: (plan: T) => Promise<{ ok: boolean; lines: string[]; report: unknown }>;
}

/** 0: everything is in order; 1: it ran and something is not; 2: nothing is proven. */
export async function planCli<T>(c: PlanCli<T>, argv: string[]): Promise<number> {
  const say = (s: string) => void process.stderr.write(`${c.name}: ${s}\n`);
  try {
    const { positionals, values } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { out: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
    if (values.help) {
      process.stdout.write(c.help);
      return 0;
    }
    const [file, ...more] = positionals;
    if (!file || more.length) {
      process.stderr.write(c.help);
      return 2;
    }
    const mod = (await import(pathToFileURL(resolve(file)).href)) as { default?: unknown };
    const plan = await (typeof mod.default === "function"
      ? (mod.default as () => unknown)()
      : mod.default);
    if (!plan || typeof plan !== "object") {
      say(`${file} has no plan as its default export`);
      return 2;
    }
    const r = await c.run(plan as T);
    for (const l of r.lines) process.stdout.write(`${l}\n`);
    if (values.out)
      await writeFile(values.out, `${JSON.stringify(r.report, null, 2)}\n`, { mode: 0o600 });
    return r.ok ? 0 : 1;
  } catch (e) {
    say((e as Error).message);
    return 2;
  }
}

/** pnpm and npm run a bin through a symlink; Node resolves the module to its real path (PR-UDF-005). */
export function runAsBin(moduleUrl: string, main: (argv: string[]) => Promise<number>): void {
  const entry = process.argv[1];
  if (entry && moduleUrl === pathToFileURL(realpathSync(entry)).href)
    void main(process.argv.slice(2)).then((code) => process.exit(code));
}
