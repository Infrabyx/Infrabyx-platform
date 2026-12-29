// Where a key may be set, and by whom at each tier.
import { tierRank, type SettingTier } from "@infrabyx/contracts/tiers";
import type { SettingDef } from "./types.js";

/** The tiers a key opts into, and the flag that says it does. */
const OPT_IN: Partial<
  Record<
    SettingTier,
    "productOverride" | "branchOverride" | "roleOverride" | "unitOverride" | "clientOverride"
  >
> = {
  PRODUCT: "productOverride",
  BRANCH: "branchOverride",
  ROLE: "roleOverride",
  UNIT: "unitOverride",
  CLIENT: "clientOverride",
};

/** Whether a value may be stored for `def` at `tier`. */
export function tierAllowed(def: SettingDef, tier: SettingTier): boolean {
  if (def.levelsAllowed && !def.levelsAllowed.includes(tier)) return false;
  // PRODUCT, BRANCH, ROLE, UNIT and CLIENT only for a key that declares it, and only below the tenant (a
  // TENANT, ENTITY or USER key).
  const optIn = OPT_IN[tier];
  if (optIn) return def[optIn] === true && tierRank(def.tier) >= tierRank("TENANT");
  if (tier === "USER" && def.tier !== "USER") return def.userOverride;
  return tierRank(tier) <= tierRank(def.tier);
}

/** The roles that may change `def` at `tier`: its `changeAt` list for that tier, else `change`. */
export function changeRolesAt(def: SettingDef, tier: SettingTier): readonly string[] {
  return def.changeAt?.[tier] ?? def.change;
}
