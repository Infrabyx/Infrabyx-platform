// Type, bound and tighten checks (IPB-07-38, IPB-02-86).
import { IpbError } from "@infrabyx/contracts/errors";
import {
  EFFECTIVE_MODES,
  SETTING_CLASSES,
  SETTING_TIERS,
  SettingCitation,
  tierRank,
  type SettingTier,
} from "@infrabyx/contracts/tiers";
import { customFieldErrors } from "@infrabyx/contracts/custom-fields";
import { calendarSettingError } from "./calendar.js";
import { tierAllowed } from "./tier-rules.js";
import type { SettingDef, SettingLawLine } from "./types.js";

const CIDR =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\/(?:3[0-2]|[12]?\d)|[0-9a-fA-F:]+\/(?:12[0-8]|1[01]\d|[1-9]?\d))$/;
const LOCALE = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|-\d{3})?$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

/** A day that exists: 2027-02-30 is refused (PR-FBX-107). */
function isDate(v: string): boolean {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}

function isJson(v: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (v === null || typeof v === "boolean" || typeof v === "string") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every((x) => isJson(x, depth + 1));
  if (typeof v === "object") return Object.values(v as object).every((x) => isJson(x, depth + 1));
  return false;
}

/** Returns a reason when the value has the wrong type, or null when it fits. */
export function typeError(def: SettingDef, v: unknown): string | null {
  if (v === null) return null; // null = no value at this tier
  const strs = (a: unknown): a is string[] =>
    Array.isArray(a) && a.every((x) => typeof x === "string");
  switch (def.type) {
    case "bool":
      return typeof v === "boolean" ? null : "expected boolean";
    case "int":
      return Number.isInteger(v) ? null : "expected integer";
    case "decimal":
      return typeof v === "number" && Number.isFinite(v) ? null : "expected number";
    case "string":
      return typeof v === "string" ? null : "expected string";
    case "enum":
      return typeof v === "string" && (def.values ?? []).includes(v)
        ? null
        : `expected one of ${(def.values ?? []).join(", ")}`;
    case "string[]":
      return strs(v) ? null : "expected string[]";
    case "enum[]":
      return strs(v) && v.every((x) => (def.values ?? []).includes(x))
        ? null
        : "expected subset of allowed values";
    case "cidr[]":
      return strs(v) && v.every((x) => CIDR.test(x)) ? null : "expected CIDR list";
    case "json":
      return isJson(v) ? null : "expected JSON value";
    case "locale":
      return typeof v === "string" && LOCALE.test(v) ? null : "expected BCP 47 locale";
    case "route":
      return typeof v === "string" && v.startsWith("/") ? null : "expected route";
    case "time":
      return typeof v === "string" && TIME.test(v) ? null : "expected HH:MM";
    case "range": {
      const [a, b] = typeof v === "string" ? v.split("-") : [];
      return a && b && TIME.test(a) && TIME.test(b) ? null : "expected HH:MM-HH:MM";
    }
    case "date":
      return typeof v === "string" && isDate(v) ? null : "expected a calendar date, YYYY-MM-DD";
  }
}

/** The list types `minItems`, `maxItems` and `uniqueItems` apply to (PR-LDC-56). */
export const LIST_SETTING_TYPES: readonly SettingDef["type"][] = ["string[]", "enum[]", "cidr[]"];

function itemsError(def: SettingDef, v: readonly unknown[]): string | null {
  if (def.minItems !== undefined && v.length < def.minItems)
    return `needs at least ${def.minItems} item${def.minItems === 1 ? "" : "s"}`;
  if (def.maxItems !== undefined && v.length > def.maxItems)
    return `allows at most ${def.maxItems} item${def.maxItems === 1 ? "" : "s"}`;
  if (def.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length)
    return "items must all be different";
  return null;
}

export function boundsError(def: SettingDef, v: unknown): string | null {
  if (Array.isArray(v)) return LIST_SETTING_TYPES.includes(def.type) ? itemsError(def, v) : null;
  if (typeof v !== "number") return null;
  if (def.min !== undefined && v < def.min) return `below floor ${def.min}`;
  if (def.max !== undefined && v > def.max) return `above ceiling ${def.max}`;
  return null;
}

function superset(next: unknown, base: unknown): boolean {
  if (base === null || base === undefined) return true;
  if (Array.isArray(base))
    return (
      Array.isArray(next) &&
      base.every((b) => next.some((n) => JSON.stringify(n) === JSON.stringify(b)))
    );
  if (typeof base === "object") {
    if (typeof next !== "object" || next === null || Array.isArray(next)) return false;
    return Object.entries(base as Record<string, unknown>).every(([k, bv]) =>
      superset((next as Record<string, unknown>)[k], bv),
    );
  }
  return JSON.stringify(next) === JSON.stringify(base);
}

/** A lower tier may only make `tighten` keys stricter than what it inherits (IPB-07-38). */
export function tightenError(def: SettingDef, inherited: unknown, next: unknown): string | null {
  if (def.tighten === undefined || inherited === null || inherited === undefined || next === null)
    return null;
  switch (def.tighten) {
    case "min":
      return typeof next === "number" && typeof inherited === "number" && next < inherited
        ? `may only be raised from ${inherited}`
        : null;
    case "max":
      return typeof next === "number" && typeof inherited === "number" && next > inherited
        ? `may only be lowered from ${inherited}`
        : null;
    case "superset":
      return superset(next, inherited) ? null : "may only add to the inherited value";
    case "subset":
      return Array.isArray(next) &&
        Array.isArray(inherited) &&
        next.length > 0 &&
        next.every((n) => inherited.some((b) => JSON.stringify(b) === JSON.stringify(n)))
        ? null
        : "may only keep a non-empty part of the inherited value";
    case true:
      return inherited === true && next !== true
        ? "may not be switched off below the tier that switched it on"
        : null;
    case false:
      return inherited === false && next !== false
        ? "may not be switched on below the tier that switched it off"
        : null;
    default:
      return null;
  }
}

/** `REGULATORY_FLOOR` keys: the loosest value any tier may hold (`floor`, else the default). */
export function floorOf(def: SettingDef): unknown {
  return def.floor !== undefined ? def.floor : (def.default ?? null);
}

/**
 * A reason when a `REGULATORY_FLOOR` key's value is looser than its floor, in `tighten`'s direction
 * (PR-FBX-15 part (4), `IPB-UX-015`); null otherwise, and for every other class.
 */
export function floorError(def: SettingDef, next: unknown): string | null {
  if (def.class !== "REGULATORY_FLOOR") return null;
  const why = tightenError(def, floorOf(def), next);
  return why ? `below the regulatory floor: ${why}` : null;
}

/** "Section 4(2) of RBI/DOR/2025-26/362", for a refusal's detail. */
export function citationText(def: SettingDef): string {
  const c = def.citation;
  return c ? `${c.section} of ${c.instrumentRef}` : "no citation";
}

export function assertValid(def: SettingDef, v: unknown): void {
  const t = typeError(def, v);
  if (t) throw new IpbError("IPB-UX-008", { detail: `${def.key}: ${t}`, meta: { key: def.key } });
  const b = boundsError(def, v);
  if (b) throw new IpbError("IPB-UX-008", { detail: `${def.key}: ${b}`, meta: { key: def.key } });
  const [c] = v !== null && isCustomFieldsKey(def.key) ? customFieldErrors(v) : [];
  if (c) throw new IpbError("IPB-UX-008", { detail: `${def.key}: ${c}`, meta: { key: def.key } });
  const d = v === null ? null : calendarSettingError(def.key, v);
  if (d) throw new IpbError("IPB-UX-008", { detail: `${def.key}: ${d}`, meta: { key: def.key } });
}

/** `cst.custom_fields.<record_type>`: the fields a tenant adds (IPB-07-40, PR-LD-07). */
export const isCustomFieldsKey = (key: string): boolean => key.startsWith("cst.custom_fields.");

/**
 * A definition's own consistency, checked when a registry is built (PR-LDC-56): item bounds only
 * on list types, as non-negative integers with `minItems <= maxItems`, and a default that passes
 * every check a write would make. A product's mistake fails at boot, not on the first write.
 */
export function definitionErrors(def: SettingDef): string[] {
  const out: string[] = [];
  const hasItems =
    def.minItems !== undefined || def.maxItems !== undefined || def.uniqueItems !== undefined;
  if (hasItems && !LIST_SETTING_TYPES.includes(def.type))
    out.push(`${def.key}: minItems, maxItems and uniqueItems apply to list types only`);
  for (const [name, n] of [
    ["minItems", def.minItems],
    ["maxItems", def.maxItems],
  ] as const)
    if (n !== undefined && (!Number.isInteger(n) || n < 0 || n > 10_000))
      out.push(`${def.key}: ${name} is an integer from 0 to 10000`);
  if (def.minItems !== undefined && def.maxItems !== undefined && def.minItems > def.maxItems)
    out.push(`${def.key}: minItems is above maxItems`);
  if (def.uniqueItems !== undefined && typeof def.uniqueItems !== "boolean")
    out.push(`${def.key}: uniqueItems is true or false`);
  if (
    def.effectiveMode !== undefined &&
    !(EFFECTIVE_MODES as readonly string[]).includes(def.effectiveMode)
  )
    out.push(`${def.key}: effectiveMode is one of ${EFFECTIVE_MODES.join(", ")}`);
  if (
    def.minNoticeDays !== undefined &&
    !(Number.isInteger(def.minNoticeDays) && def.minNoticeDays >= 0 && def.minNoticeDays <= 366)
  )
    out.push(`${def.key}: minNoticeDays is an integer from 0 to 366`);
  if (def.mcDeactivate && def.effectiveMode !== undefined && def.effectiveMode !== "immediate")
    out.push(`${def.key}: mcDeactivate needs the immediate effective mode`);
  out.push(...metadataErrors(def));
  if (hasItems && def.default !== null && def.default !== undefined) {
    const e = typeError(def, def.default) ?? boundsError(def, def.default);
    if (e) out.push(`${def.key}: default ${e}`);
  }
  return out;
}

const UI_GROUP = /^[a-z][a-z0-9_]{0,39}$/;
const OWNER_FN = /^FN:[A-Z][A-Z0-9_]{1,39}$/;
const ROLE = /^[A-Z][A-Z0-9_]{1,63}$/;

/** PR-FBX-15 part (3)'s definition metadata (R1-D-509), checked when a registry is built. */
/** `changeAt` (PR-EQ-039): only tiers the key may be set at, and only roles that can hold there. */
function changeAtErrors(def: SettingDef): string[] {
  const k = def.key;
  if (typeof def.changeAt !== "object" || def.changeAt === null || Array.isArray(def.changeAt))
    return [`${k}: changeAt gives a list of roles per tier`];
  if (def.change.some((c) => c === "pipeline" || c === "system"))
    return [`${k}: changeAt is not for a key the pipeline or system changes`];
  const out: string[] = [];
  for (const [tier, roles] of Object.entries(def.changeAt)) {
    const at = `${k}: changeAt.${tier}`;
    if (!(SETTING_TIERS as readonly string[]).includes(tier)) out.push(`${at} is not a tier`);
    else if (!tierAllowed(def, tier as SettingTier)) out.push(`${at}: not settable at that tier`);
    else if (!Array.isArray(roles) || roles.length < 1 || roles.length > 16)
      out.push(`${at} has 1 to 16 roles`);
    else if (new Set(roles).size !== roles.length) out.push(`${at} names a role twice`);
    else if (tier === "USER" ? roles[0] !== "self" || roles.length > 1 : !roles.every(isRole))
      out.push(tier === "USER" ? `${at} is ["self"]` : `${at} holds role names`);
  }
  return out;
}
/** As `tenancy.approval_request.action` takes it. */
const ACTION = /^(?=.{3,120}$)[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/** `approvalActions` (PR-FBX-1011): the product's own approval actions that may carry the value. */
function approvalActionErrors(def: SettingDef): string[] {
  const at = `${def.key}: approvalActions`;
  const actions: unknown = def.approvalActions;
  // A key without maker-checker needs them where a tenant marks it "needs two people" (PR-LD-67).
  if (def.locked) return [`${at} is for a key that is not locked`];
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 8)
    return [`${at} has 1 to 8 actions`];
  const out: string[] = [];
  if (!actions.every((a) => typeof a === "string" && ACTION.test(a)))
    out.push(`${at} holds action names such as com.policy.loosen`);
  if (new Set(actions).size !== actions.length) out.push(`${at} names an action twice`);
  if (actions.includes("settings.setting.change"))
    out.push(`${at}: settings.setting.change always applies and is not named`);
  return out;
}
const isRole = (r: unknown): boolean => typeof r === "string" && ROLE.test(r);

/** `clientOverride` (common part C6): a range that nobody can pass, and two people. */
function clientOverrideErrors(def: SettingDef): string[] {
  const at = `${def.key}: clientOverride`;
  if (typeof def.clientOverride !== "boolean") return [`${at} is true or false`];
  if (!def.clientOverride) return [];
  const out: string[] = [];
  if (tierRank(def.tier) < tierRank("TENANT")) out.push(`${at} needs a key set at TENANT or below`);
  if (!def.mc) out.push(`${at} needs maker-checker (mc)`);
  const number = def.type === "int" || def.type === "decimal";
  if (
    number ? def.min === undefined || def.max === undefined : !["enum", "bool"].includes(def.type)
  )
    out.push(`${at} needs a range: a number with min and max, an enum or a bool`);
  return out;
}

/** `lawLines` (owner answer #395): each line with its first day, value and source, oldest first. */
function lawLineErrors(def: SettingDef): string[] {
  const at = `${def.key}: lawLines`;
  const lines = def.lawLines;
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 50)
    return [`${at} has 1 to 50 lines`];
  const out: string[] = [];
  if (def.class !== "REGULATORY_FLOOR" || (def.type !== "int" && def.type !== "decimal"))
    out.push(`${at} is for REGULATORY_FLOOR numbers only`);
  if (def.floor !== undefined) out.push(`${at} takes the place of floor`);
  if (def.default !== undefined && !lines.some((l) => l?.value === def.default))
    out.push(`${at}: the default is the value of a line`);
  lines.forEach((l: SettingLawLine, i) => {
    if (typeof l?.from !== "string" || !isDate(l.from))
      out.push(`${at}[${i}].from is a day, YYYY-MM-DD`);
    else if (i > 0 && !(lines[i - 1]!.from < l.from))
      out.push(`${at}[${i}] begins after the line before it`);
    const e = typeError(def, l?.value) ?? boundsError(def, l?.value);
    if (e) out.push(`${at}[${i}].value ${e}`);
    if (!SettingCitation.safeParse(l?.citation).success) out.push(`${at}[${i}] cites its rule`);
  });
  return out;
}

function metadataErrors(def: SettingDef): string[] {
  const out: string[] = [];
  const k = def.key;
  if (def.class !== undefined && !(SETTING_CLASSES as readonly string[]).includes(def.class))
    out.push(`${k}: class is one of ${SETTING_CLASSES.join(", ")}`);
  if (def.citation !== undefined && !SettingCitation.safeParse(def.citation).success)
    out.push(`${k}: citation is { instrumentRef, section, url? } with an https url`);
  if (def.class === "REGULATORY_FLOOR") {
    if (def.tighten === undefined) out.push(`${k}: a REGULATORY_FLOOR key declares tighten`);
    if (def.citation === undefined) out.push(`${k}: a REGULATORY_FLOOR key cites its rule`);
    const floor = floorOf(def);
    if (floor === null) out.push(`${k}: a REGULATORY_FLOOR key needs a floor or a default`);
    else {
      const e = typeError(def, floor) ?? boundsError(def, floor);
      if (e) out.push(`${k}: floor ${e}`);
      const d = def.default ?? null;
      if (d !== null && tightenError(def, floor, d))
        out.push(`${k}: the default is looser than the floor`);
    }
  } else if (def.floor !== undefined) out.push(`${k}: floor is for REGULATORY_FLOOR keys only`);
  if (def.lawLines !== undefined) out.push(...lawLineErrors(def));
  if (def.class === "FIXED" && !def.change.every((c) => c === "pipeline" || c === "system"))
    out.push(`${k}: a FIXED key is changed only by the pipeline or system`);
  if (def.changeAt !== undefined) out.push(...changeAtErrors(def));
  if (def.owner !== undefined && !OWNER_FN.test(def.owner))
    out.push(`${k}: owner is a function such as FN:CCO`);
  if (def.checkerRole !== undefined) {
    if (!def.mc && !def.mcDeactivate) out.push(`${k}: checkerRole needs maker-checker (mc)`);
    if (!ROLE.test(def.checkerRole)) out.push(`${k}: checkerRole is a role name`);
  }
  if (def.approvalActions !== undefined) out.push(...approvalActionErrors(def));
  if (def.checkerLevels !== undefined) {
    const levels = def.checkerLevels;
    if (!def.mc && !def.mcDeactivate) out.push(`${k}: checkerLevels needs maker-checker (mc)`);
    if (def.checkerRole !== undefined)
      out.push(`${k}: checkerLevels replaces checkerRole; set one`);
    if (!Array.isArray(levels) || levels.length < 1 || levels.length > 10)
      out.push(`${k}: checkerLevels has 1 to 10 levels`);
    else
      levels.forEach((l, i) => {
        const roles = l?.checkerRoles as readonly string[] | undefined;
        if (!Array.isArray(roles) || roles.length < 1 || roles.length > 16)
          out.push(`${k}: checkerLevels[${i}] has 1 to 16 checkerRoles`);
        else if (!roles.every((r) => typeof r === "string" && ROLE.test(r)))
          out.push(`${k}: checkerLevels[${i}] holds role names`);
        else if (new Set(roles).size !== roles.length)
          out.push(`${k}: checkerLevels[${i}] names a role twice`);
        if (
          l?.checkers !== undefined &&
          !(Number.isInteger(l.checkers) && l.checkers >= 1 && l.checkers <= 3)
        )
          out.push(`${k}: checkerLevels[${i}].checkers is 1 to 3`);
      });
  }
  if (def.uiGroup !== undefined && !UI_GROUP.test(def.uiGroup))
    out.push(`${k}: uiGroup is a lowercase slug of 1 to 40 characters`);
  if (def.levelsAllowed !== undefined) {
    const tiers = def.levelsAllowed as readonly string[];
    if (
      tiers.length === 0 ||
      new Set(tiers).size !== tiers.length ||
      !tiers.every((t) => (SETTING_TIERS as readonly string[]).includes(t))
    )
      out.push(`${k}: levelsAllowed is a non-empty list of distinct tiers`);
  }
  // PRODUCT, BRANCH and ROLE values (PR-FBX-15 part (1), owner answer #320): opt-in flags, only on a
  // key set below the platform tiers (a TENANT, ENTITY or USER key), as `unitOverride`.
  for (const f of ["productOverride", "branchOverride", "roleOverride"] as const) {
    const v = def[f];
    if (v === undefined) continue;
    if (typeof v !== "boolean") out.push(`${k}: ${f} is true or false`);
    else if (v && tierRank(def.tier) < tierRank("TENANT"))
      out.push(`${k}: ${f} needs a key set at TENANT or below`);
  }
  if (def.clientOverride !== undefined) out.push(...clientOverrideErrors(def));
  if (def.stepUp !== undefined && typeof def.stepUp !== "boolean")
    out.push(`${k}: stepUp is true or false`);
  if (def.required !== undefined && typeof def.required !== "boolean")
    out.push(`${k}: required is true or false`);
  if (
    def.required &&
    (tierRank(def.tier) < tierRank("TENANT") ||
      (def.levelsAllowed !== undefined && !def.levelsAllowed.includes("TENANT")))
  )
    out.push(`${k}: a required key is settable at TENANT`);
  return out;
}
