import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "@infrabyx/config/settings";
import { dbUrl, main, settingsRegistryOf } from "./cli.js";

describe("infrabyx-migrate database URL", () => {
  const dir = mkdtempSync(join(tmpdir(), "ipb-migrate-"));
  const file = join(dir, "db_migrate_url");
  writeFileSync(file, "postgres://app_migrate@db.example.test:5432/app\n");

  it("reads --db, or the first line of --db-file (the chart's secrets mount)", () => {
    expect(dbUrl("postgres://a@h/db")).toBe("postgres://a@h/db");
    expect(dbUrl(undefined, file)).toBe("postgres://app_migrate@db.example.test:5432/app");
  });

  it("refuses both or neither", async () => {
    expect(dbUrl("postgres://a@h/db", file)).toBeUndefined();
    expect(dbUrl()).toBeUndefined();
    expect(await main([])).toBe(2);
    expect(await main(["--db", "postgres://a@h/db", "--db-file", file])).toBe(2);
  });
});

describe("infrabyx-migrate --settings (PR-EQ-030)", () => {
  const dir = mkdtempSync(join(tmpdir(), "ipb-migrate-settings-"));
  const module = (name: string, text: string) => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return file;
  };
  const defs = JSON.stringify(defaultRegistry.all().slice(0, 3));

  it("takes the platform's registry, a product's definitions or its registry object", async () => {
    expect(await settingsRegistryOf("platform", "settingsRegistry")).toBe(defaultRegistry);
    const list = module("list.mjs", `export const settingsRegistry = ${defs};`);
    expect((await settingsRegistryOf(list, "settingsRegistry")).all()).toHaveLength(3);
    const object = module(
      "object.mjs",
      "export const mine = { all: () => [], find: () => undefined };",
    );
    expect((await settingsRegistryOf(object, "mine")).all()).toEqual([]);
  });

  it("refuses a module with no registry before it connects", async () => {
    const empty = module("empty.mjs", "export const settingsRegistry = [];");
    await expect(settingsRegistryOf(empty, "settingsRegistry")).rejects.toThrow(
      /exports no settings registry named settingsRegistry/,
    );
    await expect(
      main(["--db", "postgres://a@db.invalid/db", "--settings", join(dir, "absent.mjs")]),
    ).rejects.toThrow(/absent\.mjs/);
  });
});
