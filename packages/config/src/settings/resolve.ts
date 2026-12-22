// Scope precedence PLATFORM → PLAN → BRAND → TENANT → ENTITY → PRODUCT → BRANCH → ROLE → UNIT → USER
// (IPB-07-38, amended for PR-042: UNIT is an organisation unit, department or function, several
// resolving outermost first, so the innermost wins; and for PR-FBX-15 part (1), owner answer #320:
// PRODUCT a lender product, BRANCH a branch, ROLE one of the person's roles, several in the order the
// product gives).
import { SETTING_TIERS, tierRank, type SettingTier } from "@infrabyx/contracts/tiers";
import type { ResolutionScope, SettingDef, SettingScopeRef, StoredSetting } from "./types.js";
import { boundsError, floorError, tightenError, typeError } from "./validate.js";

/** The tiers a key opts into, and the flag that says it does. */
const OPT_IN: Partial<
  Record<SettingTier, "productOverride" | "branchOverride" | "roleOverride" | "unitOverride">
> = {
  PRODUCT: "productOverride",
  BRANCH: "branchOverride",
  ROLE: "roleOverride",
  UNIT: "unitOverride",
};

/** Whether a value may be stored for `def` at `tier`. */
export function tierAllowed(def: SettingDef, tier: SettingTier): boolean {
  if (def.levelsAllowed && !def.levelsAllowed.includes(tier)) return false;
  // PRODUCT, BRANCH, ROLE and UNIT only for a key that declares it, and only below the tenant (a
  // TENANT, ENTITY or USER key).
  const optIn = OPT_IN[tier];
  if (optIn) return def[optIn] === true && tierRank(def.tier) >= tierRank("TENANT");
  if (tier === "USER" && def.tier !== "USER") return def.userOverride;
  return tierRank(tier) <= tierRank(def.tier);
}

/** The scope references a read consults, in precedence order. */
export function scopeChain(scope: ResolutionScope): SettingScopeRef[] {
  const refs: SettingScopeRef[] = [{ tier: "PLATFORM", scopeId: null }];
  if (scope.planId) refs.push({ tier: "PLAN", scopeId: scope.planId });
  if (scope.brandId) refs.push({ tier: "BRAND", scopeId: scope.brandId });
  if (scope.tenantId) refs.push({ tier: "TENANT", scopeId: scope.tenantId });
  if (scope.entityId) refs.push({ tier: "ENTITY", scopeId: scope.entityId });
  if (scope.productCode) refs.push({ tier: "PRODUCT", scopeId: scope.productCode });
  if (scope.branchId) refs.push({ tier: "BRANCH", scopeId: scope.branchId });
  for (const r of scope.roleIds ?? []) refs.push({ tier: "ROLE", scopeId: r });
  for (const u of scope.unitIds ?? []) refs.push({ tier: "UNIT", scopeId: u });
  if (scope.userId) refs.push({ tier: "USER", scopeId: scope.userId });
  return refs;
}

export interface Resolution {
  value: unknown;
  /** Tier that supplied the value, or "default". */
  from: SettingTier | "default";
  /** The scope id that supplied it (the product code, branch, role, unit…); null for PLATFORM or the default. */
  fromScopeId?: string | null;
  /** Every scope the read consulted, in precedence order (set by `explain`). */
  consulted?: SettingScopeRef[];
  /** Stored rows ignored because they would loosen a floor (should not exist; writes refuse them). */
  ignored: Array<{ tier: SettingTier; reason: string }>;
}

/** Resolve a value; `upTo` stops before a tier (used to find what a write at that tier inherits). */
export function resolve(
  def: SettingDef,
  rows: readonly StoredSetting[],
  upTo?: SettingTier,
): Resolution {
  let value: unknown = def.default ?? null;
  let from: Resolution["from"] = "default";
  let fromScopeId: string | null = null;
  const ignored: Resolution["ignored"] = [];
  if (def.locked) return { value, from, fromScopeId, ignored };
  // Stable: rows of one tier (several units) keep the order they were given in, outermost first.
  const ordered = [...rows].sort((a, b) => tierRank(a.tier) - tierRank(b.tier));
  for (const r of ordered) {
    if (upTo && tierRank(r.tier) >= tierRank(upTo)) break;
    if (!tierAllowed(def, r.tier) || r.value === null) continue;
    const why =
      typeError(def, r.value) ??
      boundsError(def, r.value) ??
      floorError(def, r.value) ??
      tightenError(def, value, r.value);
    if (why) {
      ignored.push({ tier: r.tier, reason: why });
      continue;
    }
    value = r.value;
    from = r.tier;
    fromScopeId = r.scopeId;
  }
  return { value, from, fromScopeId, ignored };
}

/** `rows` in the order of `refs` (the scope chain), so several ROLE or UNIT rows keep their order. */
export function inChainOrder(
  rows: readonly StoredSetting[],
  refs: readonly SettingScopeRef[],
): StoredSetting[] {
  const at = (r: StoredSetting) =>
    refs.findIndex((x) => x.tier === r.tier && x.scopeId === r.scopeId);
  return [...rows].sort((a, b) => at(a) - at(b));
}

const UNIT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_UNITS = 8;
/** At most 8 roles in a read's chain, as for units (owner answer #320). */
export const MAX_ROLES = 8;

/** A checked list of scope ids: at most `max` distinct ids of 1 to 64 of [A-Za-z0-9_-]. */
function idList(ids: readonly string[] | undefined, max: number, what: string): string[] {
  const list = [...(ids ?? [])];
  if (list.length > max) throw new RangeError(`at most ${max} ${what}s`);
  if (list.some((u) => typeof u !== "string" || !UNIT_ID.test(u)))
    throw new RangeError(`each ${what} id is 1 to 64 of [A-Za-z0-9_-]`);
  if (new Set(list).size !== list.length)
    throw new RangeError(`the same ${what} appears twice in the chain`);
  return list;
}

/** The caller's unit chain, checked: at most 8 distinct ids of 1 to 64 of [A-Za-z0-9_-]. */
export function unitChain(unitIds: readonly string[] | undefined): string[] {
  return idList(unitIds, MAX_UNITS, "organisation unit");
}

/** A read's roles, checked as units are. */
export function roleChain(roleIds: readonly string[] | undefined): string[] {
  return idList(roleIds, MAX_ROLES, "role");
}

/** Whether `id` is a scope id: 1 to 64 of [A-Za-z0-9_-]. */
export const isScopeId = (id: unknown): id is string => typeof id === "string" && UNIT_ID.test(id);

/** A product code or branch id given in a resolution scope: 1 to 64 of [A-Za-z0-9_-]. */
export function scopeId(id: string | undefined, what: string): string | undefined {
  if (id === undefined) return undefined;
  if (typeof id !== "string" || !UNIT_ID.test(id))
    throw new RangeError(`the ${what} is 1 to 64 of [A-Za-z0-9_-]`);
  return id;
}

export const TIERS = SETTING_TIERS;
