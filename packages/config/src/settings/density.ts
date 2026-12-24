// The third density, for a product that offers it (PR-EQ-032).
import type { SettingDef } from "./types.js";

/**
 * The definitions with `spacious` among the values of `ux.density`: larger rows and controls for people who need
 * bigger targets. A product that offers it builds its registry from this; without it `spacious` is refused, as before.
 * `new SettingsRegistry(withSpaciousDensity([...defaultRegistry.all(), ...ownDefs]))`
 */
export function withSpaciousDensity(defs: readonly SettingDef[]): SettingDef[] {
  return defs.map((d) =>
    d.key === "ux.density" && !d.values?.includes("spacious")
      ? { ...d, values: [...(d.values ?? []), "spacious"] }
      : d,
  );
}
