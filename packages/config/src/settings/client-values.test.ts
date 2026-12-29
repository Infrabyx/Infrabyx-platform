// `clientOverride` (common part C6; R1-D-727): which keys may have it, and the start of a day.
import { describe, expect, it } from "vitest";
import { inForceAt } from "./registry.js";
import { resolve } from "./resolve.js";
import type { SettingDef, StoredSetting } from "./types.js";
import { definitionErrors } from "./validate.js";
import { startOfDay } from "./versions.js";

const def: SettingDef = {
  key: "eqr.test.days",
  tier: "ENTITY",
  type: "int",
  default: 30,
  min: 7,
  max: 60,
  locked: false,
  userOverride: false,
  clientOverride: true,
  change: ["ORG_ADMIN"],
  mc: "R2",
  source: "test fixture",
};

describe("a value for one client", () => {
  const { min: _min, max: _max, ...open } = def;
  it("needs a range, two people and a key below the platform", () => {
    const wrong = (over: Partial<SettingDef>, base: SettingDef = def) =>
      definitionErrors({ ...base, ...over }).join(" ");
    expect(wrong({})).toBe("");
    expect(wrong({ type: "bool", default: false }, open)).toBe("");
    expect(wrong({ min: 7 }, open)).toMatch(/needs a range/);
    expect(wrong({ type: "string", default: "x" })).toMatch(/needs a range/);
    expect(wrong({ mc: false })).toMatch(/needs maker-checker/);
    expect(wrong({ mc: false, mcDeactivate: "R2" })).toMatch(/needs maker-checker/);
    expect(wrong({ tier: "PLATFORM" })).toMatch(/TENANT or below/);
    expect(wrong({ clientOverride: "yes" as never })).toMatch(/true or false/);
    expect(wrong({ clientOverride: false, mc: false }, open)).toBe("");
  });

  it("goes before a unit's value, and a limit of the law before both (owner answer #398)", () => {
    const row = (tier: StoredSetting["tier"], value: number) =>
      ({ key: def.key, tier, scopeId: "x", value, version: 1 }) as StoredSetting;
    const d: SettingDef = { ...def, unitOverride: true };
    expect(resolve(d, [row("CLIENT", 20), row("UNIT", 10)])).toMatchObject({
      value: 20,
      from: "CLIENT",
    });
    const law: SettingDef = {
      ...d,
      class: "REGULATORY_FLOOR",
      tighten: "max",
      citation: { instrumentRef: "Example Rules", section: "Rule 1" },
    };
    // The law allows 30 days at most.
    expect(resolve(law, [row("UNIT", 25), row("CLIENT", 45)]).value).toBe(25);
    expect(resolve(law, [row("UNIT", 25), row("CLIENT", 20)]).value).toBe(20);
  });

  it("keeps to the line of the law that is in force on the day (owner answers #395, #398)", () => {
    const citation = { instrumentRef: "Example Rules", section: "Rule 1" };
    const law: SettingDef = {
      ...def,
      class: "REGULATORY_FLOOR",
      tighten: "max",
      citation,
      lawLines: [
        { from: "2026-01-01", value: 30, citation },
        { from: "2027-04-01", value: 15, citation },
      ],
    };
    expect(definitionErrors(law)).toEqual([]);
    const client = [
      { key: def.key, tier: "CLIENT", scopeId: "x", value: 20, version: 1 },
    ] as StoredSetting[];
    expect(resolve(inForceAt(law, startOfDay("2027-03-31")), client)).toMatchObject({
      value: 20,
      from: "CLIENT",
    });
    // From its first day the new line holds, and the value that is now too long is left out.
    expect(resolve(inForceAt(law, startOfDay("2027-04-01")), client)).toMatchObject({
      value: 15,
      from: "default",
      ignored: [{ tier: "CLIENT", looser: true }],
    });
  });

  it("a day begins at midnight in India, unless another offset is given", () => {
    expect(startOfDay("2027-04-01").toISOString()).toBe("2027-03-31T18:30:00.000Z");
    expect(startOfDay("2027-04-01", 0).toISOString()).toBe("2027-04-01T00:00:00.000Z");
    for (const d of ["2027-02-30", "2027-4-1", ""]) expect(() => startOfDay(d)).toThrow(RangeError);
  });
});
