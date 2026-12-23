// The generated settings page's rules, as plain functions (PR-FBX-15 part (5), plan §6.1;
// R1-D-514): a section's status, the filters over its rows and the search text. In a plain module so
// a server page and the tests can call them (a "use client" module exports components only).
import type { ReactNode } from "react";

/** A setting's class on the page: regulatory floor (locked to its citation), commercial or fixed. */
export type SettingKind = "regulatory" | "commercial" | "fixed";

/** The maker-checker step the caller may take on a setting, if any. */
export type SettingAction = "propose" | "approve" | "withdraw";

/** The filters over a section's rows (plan §6.1), in the order the chips show them. */
export const SETTINGS_FILTERS = ["action", "pending", "scheduled", "regulatory", "recent"] as const;
export type SettingsFilter = (typeof SETTINGS_FILTERS)[number];

/** A section's status chip: the first that applies, in this order. */
export type SettingsSectionStatus = "pending" | "scheduled" | "setup" | "ok";

/** The most rows the page shows at once in one list (search results or a section). */
export const MAX_SETTINGS_ROWS = 500;

/** One setting as a section row shows it. The product formats every value and date. */
export interface SettingsLine {
  /** The registry key (`lending.loan.max_tenor_months`); searched, shown small. */
  key: string;
  label: string;
  /** The setting's own page (its effective-dated history and the change form). */
  href: string;
  /** The help text, one sentence; searched. */
  help?: string;
  kind: SettingKind;
  /** For a regulatory floor: the rule it comes from, as cited. */
  citation?: string;
  /** The value in force, formatted (never a sealed or CONFIDENTIAL value; read through `explain`). */
  value: ReactNode;
  /** The date the value in force took effect (DD-MM-YYYY), if it has one. */
  effectiveFrom?: string;
  /** A version awaiting a checker, with the date it would take effect. */
  pending?: { effectiveFrom?: string };
  /** A version approved to take effect later. */
  scheduled?: { effectiveFrom: string };
  /** A required key with no value for this tenant yet. */
  setupIncomplete?: boolean;
  /** Changed in the last 30 days, by the product's clock. */
  changedRecently?: boolean;
  /** The step the caller may take, and the page that takes it; none for a fixed setting. */
  action?: { kind: SettingAction; href: string };
}

/** A section of the settings page: one `uiGroup`. */
export interface SettingsSection {
  /** The `uiGroup` id; also the section's id in a saved arrangement. */
  id: string;
  title: string;
  description?: string;
  /** A decorative icon on the section's card (PR-EQ-038). */
  icon?: ReactNode;
  /**
   * The state in a few words of the product's own ("2 changes wait for a checker"), in place of the
   * status word on the card; its colour and icon still follow the section's rows.
   */
  state?: string;
  /** The section's own page. */
  href: string;
  lines: readonly SettingsLine[];
}

/** Needs the caller: a change they may approve, or a required key not set yet. */
export function needsAction(line: SettingsLine): boolean {
  return line.action?.kind === "approve" || line.setupIncomplete === true;
}

/** A section's status: pending, scheduled, setup incomplete or up to date, the first that applies. */
export function settingsSectionStatus(lines: readonly SettingsLine[]): SettingsSectionStatus {
  if (lines.some((l) => l.pending)) return "pending";
  if (lines.some((l) => l.scheduled)) return "scheduled";
  if (lines.some((l) => l.setupIncomplete)) return "setup";
  return "ok";
}

/** What a row is found by: its key, label and help text, folded to lower case. */
export function settingsSearchText(line: SettingsLine): string {
  return [line.key, line.label, line.help ?? ""].join(" ").toLowerCase().replace(/\s+/g, " ");
}

/** Normalises a typed search: trimmed, lower case, inner spaces folded; empty for none. */
export function settingsQuery(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
}

/** Every word of the query appears in the row's search text. */
export function matchesSettingsQuery(line: SettingsLine, query: string): boolean {
  const q = settingsQuery(query);
  if (!q) return true;
  const text = settingsSearchText(line);
  return q.split(" ").every((w) => text.includes(w));
}

/** Reads a filter from the page's query string; anything else is no filter. */
export function settingsFilterFrom(raw: string | null | undefined): SettingsFilter | undefined {
  return (SETTINGS_FILTERS as readonly string[]).includes(raw ?? "")
    ? (raw as SettingsFilter)
    : undefined;
}

const TEST: Record<SettingsFilter, (l: SettingsLine) => boolean> = {
  action: needsAction,
  pending: (l) => l.pending !== undefined,
  scheduled: (l) => l.scheduled !== undefined,
  regulatory: (l) => l.kind === "regulatory",
  recent: (l) => l.changedRecently === true,
};

/** The rows a filter and a search leave, in their order. */
export function filterSettingsLines(
  lines: readonly SettingsLine[],
  filter?: SettingsFilter,
  query?: string,
): SettingsLine[] {
  return lines.filter(
    (l) => (filter ? TEST[filter](l) : true) && (query ? matchesSettingsQuery(l, query) : true),
  );
}

/** How many rows each filter leaves, for the chips' counts. */
export function settingsFilterCounts(
  lines: readonly SettingsLine[],
): Record<SettingsFilter, number> {
  const out = { action: 0, pending: 0, scheduled: 0, regulatory: 0, recent: 0 };
  for (const l of lines) for (const f of SETTINGS_FILTERS) if (TEST[f](l)) out[f] += 1;
  return out;
}
