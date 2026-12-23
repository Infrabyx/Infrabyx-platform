#!/usr/bin/env node
// infrabyx-migrate --db <url> | --db-file <path> [--dir <product migrations>] [--name <product>]
//   [--dry-run] [--require-all] [--settings <module>|platform] [--settings-export settingsRegistry]
// Applies the installed platform packages' migrations then the product's own, and names any platform
// package it skipped as not installed; --require-all refuses instead, before connecting (PR-FBX-06).
// --settings loads the rules of the database guard on settings (config/0010; PR-EQ-030) from the
// product's SettingsRegistry, or its SettingDef[], after the migrations: which keys are locked and
// which are under maker-checker. `platform` takes the platform's own registry.
// --db-file reads the URL from a file (the secrets CSI mount in the chart's migration job), so the
// URL and its password never appear in arguments or the environment (IPB-02-28).
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import {
  SettingsRegistry,
  defaultRegistry,
  syncSettingGuard,
  type SettingDef,
} from "@infrabyx/config/settings";
import { migrate, platformSources, type MigrationSource } from "./index.js";

/** The database URL from `--db` or from the first line of `--db-file`; exactly one of them. */
export function dbUrl(db?: string, dbFile?: string): string | undefined {
  if (db && dbFile) return undefined;
  if (dbFile) return readFileSync(dbFile, "utf8").split("\n")[0]?.trim() || undefined;
  return db || undefined;
}

/** The registry `--settings` names: `platform`, or a module's export (a registry or its definitions). */
export async function settingsRegistryOf(
  module: string,
  exportName: string,
): Promise<SettingsRegistry> {
  if (module === "platform") return defaultRegistry;
  const mod = (await import(pathToFileURL(resolve(module)).href)) as Record<string, unknown>;
  const found = mod[exportName];
  if (Array.isArray(found) && found.length > 0)
    return new SettingsRegistry(found as readonly SettingDef[]);
  // By shape: the product may load a second copy of the class.
  const r = found as Partial<SettingsRegistry> | undefined;
  if (typeof r?.all === "function" && typeof r.find === "function") return r as SettingsRegistry;
  throw new Error(`${module} exports no settings registry named ${exportName}`);
}

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      db: { type: "string" },
      "db-file": { type: "string" },
      dir: { type: "string" },
      name: { type: "string", default: "product" },
      "dry-run": { type: "boolean", default: false },
      "require-all": { type: "boolean", default: false },
      settings: { type: "string" },
      "settings-export": { type: "string", default: "settingsRegistry" },
    },
  });
  const db = dbUrl(values.db, values["db-file"]);
  if (!db) {
    process.stderr.write(
      "usage: infrabyx-migrate --db <postgres url> | --db-file <path> [--dir migrations] [--name product] [--dry-run] [--require-all] [--settings <module>|platform] [--settings-export settingsRegistry]\n",
    );
    return 2;
  }
  // Before anything is applied, so a wrong path changes nothing.
  const registry =
    values.settings === undefined
      ? undefined
      : await settingsRegistryOf(values.settings, values["settings-export"]);
  const sources: MigrationSource[] = [
    ...platformSources(process.cwd(), undefined, {
      missing: values["require-all"] ? "error" : "skip",
      onSkipped: (names) => process.stdout.write(`not installed, skipped: ${names.join(", ")}\n`),
    }),
  ];
  if (values.dir) sources.push({ name: values.name, dir: values.dir });
  const client = new pg.Client({ connectionString: db });
  await client.connect();
  try {
    const r = await migrate({
      client,
      sources,
      dryRun: values["dry-run"],
      log: (l) => process.stdout.write(`${l}\n`),
    });
    process.stdout.write(
      `${values["dry-run"] ? "would apply" : "applied"} ${r.applied.length}, already applied ${r.skipped.length}\n`,
    );
    if (registry && !values["dry-run"]) {
      const { rules } = await syncSettingGuard(client, registry);
      process.stdout.write(`settings guard: ${rules} rules\n`);
    }
    return 0;
  } finally {
    await client.end();
  }
}

// pnpm and npm run a bin through a symlink; Node resolves the module to its real path (PR-UDF-005).
const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  main(process.argv.slice(2)).then(
    (c) => process.exit(c),
    (e: unknown) => {
      process.stderr.write(`${(e as Error).message}\n`);
      process.exit(1);
    },
  );
}
