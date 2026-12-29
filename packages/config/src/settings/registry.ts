// Runtime view of the generated registry: exact keys first, then templated patterns.
import { IpbError } from "@infrabyx/contracts/errors";
import { SETTING_DEFS, type SettingKey } from "./registry.generated.js";
import type { SettingDef } from "./types.js";
import { definitionErrors } from "./validate.js";

/** The definition as the law stands at `at`: the last of its `lawLines` that has begun (#395). */
export function inForceAt(def: SettingDef, at: Date): SettingDef {
  if (!def.lawLines?.length) return def;
  // India has one offset and no summer time.
  const day = new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const line = def.lawLines.findLast((l) => l.from <= day) ?? def.lawLines[0]!;
  return { ...def, default: line.value, citation: line.citation };
}

export class SettingsRegistry {
  private readonly exact = new Map<string, SettingDef>();
  private readonly patterns: Array<{ re: RegExp; def: SettingDef }> = [];

  constructor(defs: readonly SettingDef[] = SETTING_DEFS) {
    const problems = defs.flatMap(definitionErrors);
    if (problems.length)
      throw new IpbError("IPB-UX-008", {
        detail: `invalid setting definitions: ${problems.join("; ")}`,
        meta: { problems },
      });
    for (const d of defs) {
      if (d.pattern) this.patterns.push({ re: new RegExp(d.pattern), def: d });
      else this.exact.set(d.key, d);
    }
  }

  /** The definition for a key as it stands today (or at `at`), or undefined when unregistered. */
  find(key: string, at: Date = new Date()): SettingDef | undefined {
    const def = this.exact.get(key) ?? this.patterns.find((p) => p.re.test(key))?.def;
    return def && inForceAt(def, at);
  }

  /** Throws IPB-UX-007 for an unregistered key (IPB-07-36; @IPB-07-AT-05). */
  require(key: string, at?: Date): SettingDef {
    const d = this.find(key, at);
    if (!d)
      throw new IpbError("IPB-UX-007", {
        detail: `setting "${key}" is not registered in settings-tree.yaml`,
        meta: { key },
      });
    return d;
  }

  isRegistered(key: string): key is SettingKey {
    return this.find(key) !== undefined;
  }

  all(): SettingDef[] {
    const now = new Date();
    return [...this.exact.values(), ...this.patterns.map((p) => p.def)].map((d) =>
      inForceAt(d, now),
    );
  }
}

export const defaultRegistry = new SettingsRegistry();
