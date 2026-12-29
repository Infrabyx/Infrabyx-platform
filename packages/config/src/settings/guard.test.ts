import { describe, expect, it } from "vitest";
import { settingGuardStatus, settingRules } from "./guard.js";
import { SettingsRegistry, defaultRegistry } from "./registry.js";
import type { SettingDef } from "./types.js";

const def = (key: string, d: Partial<SettingDef> = {}): SettingDef => ({
  key,
  tier: "TENANT",
  type: "bool",
  default: false,
  locked: false,
  userOverride: false,
  change: ["ORG_ADMIN"],
  mc: false,
  source: "PR-EQ-030 fixture",
  ...d,
});

describe("the settings guard's rules (PR-EQ-030)", () => {
  it("gives each key one rule, locked first, patterns by their expression", () => {
    const rules = settingRules(
      new SettingsRegistry([
        def("a.open"),
        def("a.locked", { locked: true, mc: "R2" }),
        def("a.{id}.mc", { pattern: "^a\\.([a-z]+)\\.mc$", mc: "R2" }),
        def("a.off", { mcDeactivate: "R2" }),
      ]),
    );
    expect(rules.map((r) => [r.key, r.isPattern, r.rule])).toEqual([
      ["a.open", false, "open"],
      ["a.locked", false, "locked"],
      ["a.off", false, "governed_off"],
      ["^a\\.([a-z]+)\\.mc$", true, "governed"],
    ]);
  });

  it("covers the whole platform registry", () => {
    const rules = settingRules(defaultRegistry);
    expect(new Set(rules.map((r) => r.key)).size).toBe(rules.length);
    for (const d of defaultRegistry.all().filter((x) => x.locked))
      expect(rules.find((r) => r.key === (d.pattern ?? d.key))?.rule).toBe("locked");
  });

  it("refuses a pattern that PostgreSQL reads differently", () => {
    const rules = (pattern: string) =>
      settingRules(new SettingsRegistry([def("b.{id}", { pattern, mc: "R2" })]));
    expect(rules("^b\\.(?:[a-z\\-]+|\\d+)$")).toHaveLength(1);
    for (const bad of ["^b\\.x\\b", "^b\\.(?=x)", "^b\\.(?<n>x)$", "^\\u0062"])
      expect(() => rules(bad)).toThrow(/PostgreSQL would read/);
  });

  it("names what is missing, different or no longer registered", async () => {
    const registry = new SettingsRegistry([def("a.one"), def("a.two", { locked: true })]);
    const client = (rows: unknown[]) => ({ query: async () => ({ rows }) });
    const row = (key: string, rule: string, position: number) => ({
      key,
      is_pattern: false,
      position,
      rule,
      default_on: false,
      actions: [] as string[],
      markable: rule !== "locked",
    });
    expect(await settingGuardStatus(client([]), registry)).toEqual({
      inSync: false,
      empty: true,
      differing: ["a.one", "a.two"],
    });
    expect(
      await settingGuardStatus(
        client([row("a.two", "open", 1), row("a.gone", "open", 2)]),
        registry,
      ),
    ).toEqual({ inSync: false, empty: false, differing: ["a.gone", "a.one", "a.two"] });
    // The position decides only between patterns.
    expect(
      await settingGuardStatus(
        client([row("a.one", "open", 9), row("a.two", "locked", 1)]),
        registry,
      ),
    ).toEqual({ inSync: true, empty: false, differing: [] });
    // Rules loaded before config/0011 do not say whether the default is on: load them again.
    expect(
      await settingGuardStatus(
        client([{ ...row("a.one", "open", 0), default_on: null }, row("a.two", "locked", 1)]),
        registry,
      ),
    ).toEqual({ inSync: false, empty: false, differing: ["a.one"] });
  });
});
