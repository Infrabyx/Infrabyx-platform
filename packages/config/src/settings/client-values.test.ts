// `clientOverride` (common part C6; R1-D-727): which keys may have it, and the start of a day.
import { describe, expect, it } from "vitest";
import type { SettingDef } from "./types.js";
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

  it("a day begins at midnight in India, unless another offset is given", () => {
    expect(startOfDay("2027-04-01").toISOString()).toBe("2027-03-31T18:30:00.000Z");
    expect(startOfDay("2027-04-01", 0).toISOString()).toBe("2027-04-01T00:00:00.000Z");
    for (const d of ["2027-02-30", "2027-4-1", ""]) expect(() => startOfDay(d)).toThrow(RangeError);
  });
});
