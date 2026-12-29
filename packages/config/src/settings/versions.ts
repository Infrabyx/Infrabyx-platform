// Effective-dated setting values (Finbyx PR-FBX-15 part (2); R1-D-500, R1-D-503): the earliest
// instant a value may take effect, from the key's `effectiveMode` and `minNoticeDays` and the
// product's calendars. Pure functions; `SettingsService` applies them.
import { IpbError } from "@infrabyx/contracts/errors";
import type { EffectiveMode } from "@infrabyx/contracts/tiers";
import type { SettingDef } from "./types.js";

/** The product's business days (the shape `@infrabyx/workflow` and `@infrabyx/regcalc` declare). */
export interface SettingsBusinessCalendar {
  /** `localDate` is `YYYY-MM-DD` in the tenant's zone. */
  isBusinessDay(localDate: string): boolean;
}

/** The product's accounting periods; the platform keeps none. */
export interface SettingsPeriodCalendar {
  /** The start of the first open accounting period that begins strictly after `after`. */
  nextOpenPeriodStart(tenantId: string, after: Date): Date | Promise<Date>;
}

export interface EffectiveCalendars {
  businessCalendar?: SettingsBusinessCalendar;
  periodCalendar?: SettingsPeriodCalendar;
  /** The tenant's offset from UTC in minutes (default 330, +05:30, as `@infrabyx/workflow`). */
  utcOffsetMinutes?: number;
}

const DAY_MS = 86_400_000;
/** A year of days is the furthest a business date is looked for. */
const MAX_DAYS_AHEAD = 366;

export const effectiveModeOf = (def: SettingDef): EffectiveMode => def.effectiveMode ?? "immediate";

/** The definitions a service cannot honour without a calendar it was not given. */
export function missingCalendars(
  defs: readonly SettingDef[],
  cal: EffectiveCalendars,
): Array<{ key: string; needs: "businessCalendar" | "periodCalendar" }> {
  const out: Array<{ key: string; needs: "businessCalendar" | "periodCalendar" }> = [];
  for (const d of defs) {
    if (d.effectiveMode === "next_business_date" && !cal.businessCalendar)
      out.push({ key: d.key, needs: "businessCalendar" });
    if (d.effectiveMode === "next_open_period" && !cal.periodCalendar)
      out.push({ key: d.key, needs: "periodCalendar" });
  }
  return out;
}

function localDate(at: Date, offsetMin: number): string {
  return new Date(at.getTime() + offsetMin * 60_000).toISOString().slice(0, 10);
}

/** 00:00 in the tenant's zone of `date` (`YYYY-MM-DD`), as a UTC instant. */
function localMidnight(date: string, offsetMin: number): Date {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - offsetMin * 60_000);
}

/**
 * 00:00 of `day` (`YYYY-MM-DD`) in the tenant's zone, for `propose(…, { effectiveFrom })` and `valueAt`:
 * "from 1 April on" (common part C6). India's offset unless another is given.
 */
export function startOfDay(day: string, utcOffsetMinutes = 330): Date {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00.000Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day)
    throw new RangeError("a day is YYYY-MM-DD");
  return localMidnight(day, utcOffsetMinutes);
}

/** 00:00 local of the first business date strictly after the local date of `after`. */
export function nextBusinessDateStart(
  after: Date,
  cal: SettingsBusinessCalendar,
  offsetMin: number,
): Date {
  let day = localDate(after, offsetMin);
  for (let i = 0; i < MAX_DAYS_AHEAD; i++) {
    day = new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
    if (cal.isBusinessDay(day)) return localMidnight(day, offsetMin);
  }
  throw new RangeError(`no business date within ${MAX_DAYS_AHEAD} days of ${after.toISOString()}`);
}

/**
 * The earliest instant a value of `def` approved (or, without maker-checker, submitted) at
 * `decidedAt` may take effect: `decidedAt` plus the key's notice days, then the mode's rule.
 */
export async function earliestEffective(
  def: SettingDef,
  tenantId: string,
  decidedAt: Date,
  cal: EffectiveCalendars,
): Promise<Date> {
  const offset = cal.utcOffsetMinutes ?? 330;
  const base = new Date(decidedAt.getTime() + (def.minNoticeDays ?? 0) * DAY_MS);
  switch (effectiveModeOf(def)) {
    case "immediate":
      return base;
    case "next_business_date":
      return nextBusinessDateStart(base, needCalendar(def, cal.businessCalendar), offset);
    case "next_open_period":
      return new Date(
        (await needCalendar(def, cal.periodCalendar).nextOpenPeriodStart(tenantId, base)).getTime(),
      );
  }
}

/**
 * Whether `at` is an instant of the mode's kind (the maker may choose a later one of the same
 * kind): any instant for `immediate`, 00:00 local of a business date, or an open period's start.
 */
export async function isInstantOfMode(
  def: SettingDef,
  tenantId: string,
  at: Date,
  cal: EffectiveCalendars,
): Promise<boolean> {
  const offset = cal.utcOffsetMinutes ?? 330;
  switch (effectiveModeOf(def)) {
    case "immediate":
      return true;
    case "next_business_date": {
      const day = localDate(at, offset);
      return (
        localMidnight(day, offset).getTime() === at.getTime() &&
        needCalendar(def, cal.businessCalendar).isBusinessDay(day)
      );
    }
    case "next_open_period": {
      const start = await needCalendar(def, cal.periodCalendar).nextOpenPeriodStart(
        tenantId,
        new Date(at.getTime() - 1),
      );
      return start.getTime() === at.getTime();
    }
  }
}

function needCalendar<T>(def: SettingDef, cal: T | undefined): T {
  if (!cal)
    throw new Error(`setting ${def.key} has effective mode ${def.effectiveMode} but no calendar`);
  return cal;
}

/** IPB-UX-013: the chosen instant is before the earliest the key allows. */
export function notRetroactive(def: SettingDef, chosen: Date, earliest: Date): IpbError {
  return new IpbError("IPB-UX-013", {
    detail: `${def.key}: ${chosen.toISOString()} is before the earliest permitted instant ${earliest.toISOString()} (${effectiveModeOf(def)}, ${def.minNoticeDays ?? 0} days' notice); withdraw it and propose a later instant`,
    meta: {
      key: def.key,
      effective_from: chosen.toISOString(),
      earliest: earliest.toISOString(),
      effective_mode: effectiveModeOf(def),
    },
  });
}

/** A reason: trimmed, 1 to 500 characters. */
export function checkReason(reason: string | undefined, required: boolean): string | null {
  if (reason === undefined || reason === null) {
    if (required) throw new RangeError("a reason of 1 to 500 characters");
    return null;
  }
  if (typeof reason !== "string") throw new RangeError("a reason of 1 to 500 characters");
  const r = reason.trim();
  if (r.length < 1 || r.length > 500) throw new RangeError("a reason of 1 to 500 characters");
  return r;
}

/** An ISO 8601 instant or a Date, checked. */
export function instantOf(v: Date | string, field: string): Date {
  const d = v instanceof Date ? new Date(v.getTime()) : new Date(v);
  if (Number.isNaN(d.getTime())) throw new RangeError(`${field} is not an instant`);
  return d;
}
