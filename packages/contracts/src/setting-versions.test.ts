// Effective-dated setting versions (PR-FBX-15 part (2); R1-D-500, R1-D-503).
import { describe, expect, it } from "vitest";
import { ERROR_CATALOGUE } from "./error-catalogue.js";
import { ID_PREFIXES, idSchema } from "./ids.js";
import {
  EFFECTIVE_MODES,
  EffectiveMode,
  IN_FORCE_VERSION_STATUSES,
  SETTING_VERSION_STATUSES,
  SettingVersionStatus,
} from "./tiers.js";

describe("setting versions (PR-FBX-15 part (2))", () => {
  it("lists the lifecycle and the statuses in force", () => {
    expect(SETTING_VERSION_STATUSES).toEqual([
      "DRAFT",
      "PENDING_APPROVAL",
      "SCHEDULED",
      "ACTIVE",
      "SUPERSEDED",
      "REJECTED",
      "WITHDRAWN",
    ]);
    expect(IN_FORCE_VERSION_STATUSES).toEqual(["SCHEDULED", "ACTIVE", "SUPERSEDED"]);
    expect(SettingVersionStatus.safeParse("LIVE").success).toBe(false);
  });
  it("names the three effective modes", () => {
    expect(EFFECTIVE_MODES).toEqual(["immediate", "next_business_date", "next_open_period"]);
    expect(EffectiveMode.parse("next_business_date")).toBe("next_business_date");
  });
  it("registers the stv prefix and IPB-UX-013 and -014 as conflicts", () => {
    expect(ID_PREFIXES).toHaveProperty("stv");
    expect(idSchema("stv").safeParse("stv_01J9ZC9Q2K7M8N3P4R5S6T7V8W").success).toBe(true);
    expect(ERROR_CATALOGUE["IPB-UX-013"]).toMatchObject({ status: 409 });
    expect(ERROR_CATALOGUE["IPB-UX-014"]).toMatchObject({ status: 409 });
  });
});
