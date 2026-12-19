// Type, bound and tighten checks (IPB-07-38, IPB-02-86).
import { IpbError } from "@infrabyx/contracts/errors";
import { EFFECTIVE_MODES } from "@infrabyx/contracts/tiers";
import type { SettingDef } from "./types.js";

const CIDR =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\/(?:3[0-2]|[12]?\d)|[0-9a-fA-F:]+\/(?:12[0-8]|1[01]\d|[1-9]?\d))$/;
const LOCALE = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|-\d{3})?$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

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
      return typeof v === "string" && DATE.test(v) ? null : "expected YYYY-MM-DD";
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

export function assertValid(def: SettingDef, v: unknown): void {
  const t = typeError(def, v);
  if (t) throw new IpbError("IPB-UX-008", { detail: `${def.key}: ${t}`, meta: { key: def.key } });
  const b = boundsError(def, v);
  if (b) throw new IpbError("IPB-UX-008", { detail: `${def.key}: ${b}`, meta: { key: def.key } });
}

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
  if (hasItems && def.default !== null && def.default !== undefined) {
    const e = typeError(def, def.default) ?? boundsError(def, def.default);
    if (e) out.push(`${def.key}: default ${e}`);
  }
  return out;
}
