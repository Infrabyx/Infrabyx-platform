// The mark "needs two people" for one tenant and setting (LawDocs PR-LD-67; R1-D-741): the setting
// `org.settings.two_people.<key>`, set by one person and taken off by two (`mcDeactivate`).
import { IpbError } from "@infrabyx/contracts/errors";
import type { SettingTier } from "@infrabyx/contracts/tiers";
import type { SettingsRegistry } from "./registry.js";
import type { SettingDef } from "./types.js";

export const TWO_PEOPLE_PREFIX = "org.settings.two_people.";

/** The mark of a setting: it counts for that key and for every key that begins with it and a dot. */
export const twoPeopleKey = (key: string): string => `${TWO_PEOPLE_PREFIX}${key}`;

/**
 * Whether a mark can count for this key: people may change it. A locked key, one that only the
 * system or the pipeline changes, and the marks themselves have rules of their own.
 */
export const markable = (def: SettingDef): boolean =>
  !def.locked &&
  def.change.some((c) => c !== "system" && c !== "pipeline") &&
  !def.key.startsWith(TWO_PEOPLE_PREFIX);

/** A mark is the tenant's, and a person's own choice stays theirs. */
export const markedTier = (tier: SettingTier): boolean =>
  ["TENANT", "ENTITY", "PRODUCT", "BRANCH", "ROLE", "UNIT", "CLIENT"].includes(tier);

/** The marks that count for a key, the nearest first: `a.b.c`, `a.b`, `a`. */
export function marksOf(key: string): string[] {
  const seg = key.split(".");
  return seg.map((_, i) => twoPeopleKey(seg.slice(0, seg.length - i).join(".")));
}

/** A mark names a setting that people may change here, or the beginning of one. */
export function assertMark(registry: SettingsRegistry, markKey: string): void {
  const named = markKey.slice(TWO_PEOPLE_PREFIX.length);
  const own = registry.find(named);
  if (own && markable(own)) return;
  if (!own && registry.all().some((d) => markable(d) && d.key.startsWith(`${named}.`))) return;
  throw new IpbError("IPB-UX-008", {
    detail: `${markKey}: ${named} is no setting that people may change`,
    meta: { key: markKey },
  });
}
